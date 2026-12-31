"""Local opt-in integration check with real sandboxed LAMMPS and fixture scheduling.

No SSH, external cluster credentials, or user projects. Requires an installed
MD environment with Python, OVITO, LAMMPS and MPI. Does not qualify a profile.
"""
from __future__ import annotations

import argparse
import itertools
import json
import os
import platform
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from backend.local_api.desktop_server import DesktopApplication, handler_for
from backend.local_api.domain.api import PhyniteApi
from backend.local_api.domain.project_workflow import ProjectWorkflowApi
from backend.local_api.hpc_profiles import HpcProfileStore
from backend.local_api.hpc_qualification import PREFIX, MdQualifications
from backend.local_api.sandbox import NativeSandbox
from backend.local_worker import worker
from backend.local_worker.hpc_remote import HpcRemoteJobManager, HpcRemoteWorker
from backend.local_worker.remote_md import digest, qualification_input, verify


class Cluster:
    def __init__(self, root: Path, prefix: Path, scheduler: str):
        self.root = root
        self.scheduler = scheduler
        self.prefix = prefix
        self.jobs = {}
        self.sandbox = NativeSandbox(root, (prefix,))
        if not self.sandbox.probe()["available"]:
            raise RuntimeError("The native isolation probe failed")

    def checked(self, path):
        resolved = Path(path).resolve()
        if not resolved.is_relative_to(self.root):
            raise ValueError("Expected disposable cluster path")
        return resolved

    def run_command(self, args):
        if args[0] == "mkdir":
            self.checked(args[-1]).mkdir(parents=True, exist_ok=True)
        elif args[:2] == ["bash", "-c"]:
            if not args[2].startswith("umask 077; mkdir") or str(self.root) not in args[2]:
                raise ValueError("Expected private staging")
        elif args[0] == "find":
            directory = self.checked(args[1])
            return 0, "\n".join(str(p.relative_to(directory)) for p in directory.rglob("*") if p.is_file()), ""
        elif args[0] == "stat":
            return 0, str(self.checked(args[-1]).stat().st_size), ""
        else:
            raise ValueError("Unexpected transport command")
        return 0, "", ""

    def sftp_upload(self, src, dst):
        shutil.copyfile(src, self.checked(dst))

    def sftp_download(self, src, dst):
        shutil.copyfile(self.checked(src), dst)

    def scheduler_command(self, args):
        if args[0] in ("qsub", "sbatch"):
            number = str(1000 + len(self.jobs))
            if self.scheduler == "pbs":
                number += ".test"
            self.jobs[number] = [self.checked(args[-1]).parent, None]
            return 0, number, ""
        if args[0] == "squeue":
            number = args[-1]
            return 0, number + "|phynite-" + self.jobs[number][0].name[:40], ""
        if args[0] in ("qdel", "scancel"):
            number = args[-1]
            assert self.jobs[number][1] is None
            self.jobs[number][1] = "cancelled"
            return 0, "", ""
        if args[0] == "sacct":
            number = args[args.index("--jobs") + 1]
            status = self.jobs[number][1]
            if status == "cancelled":
                return 0, number + "|CANCELLED|0:15", ""
            return 0, number + ("|PENDING|0:0" if status is None else "|COMPLETED|0:0"), ""
        if args[0] == "qstat":
            number = args[-1]
            status = self.jobs[number][1]
            record = {"job_state": "Q"} if status is None else {"job_state": "F", "Exit_status": 0}
            record["Job_Name"] = "phynite-" + self.jobs[number][0].name[:15]
            if status == "cancelled":
                record["Exit_status"] = 271
            return 0, json.dumps({"Jobs": {number: record}}), ""
        raise ValueError("Unexpected scheduler command")

    def execute(self, ranks):
        number = list(self.jobs)[-1]
        folder, status = self.jobs[number]
        assert status is None
        interface = "lo0" if platform.system() == "Darwin" else "lo"
        env = dict(HOME=str(folder), TMPDIR=str(folder / ".tmp"), PATH=str(self.prefix / "bin") + ":/usr/bin:/bin",
                   OMPI_MCA_btl="self,tcp", OMPI_MCA_btl_tcp_if_include=interface)
        if self.scheduler == "slurm":
            env.update(SLURM_JOB_ID=number, SLURM_JOB_NUM_NODES="1", SLURM_NTASKS=str(ranks))
        else:
            (folder / "nodes").write_text("fixture\n" * ranks)
            env.update(PBS_JOBID=number, PBS_NODEFILE=str(folder / "nodes"))
        command = self.sandbox.command(folder, ["/bin/bash", "submit.sh"])
        outcome = subprocess.run(command, cwd=folder, env=env, timeout=90)
        if outcome.returncode:
            raise RuntimeError("Sandboxed integration failed. " + (folder / "runner.out").read_text()[-1200:])
        self.jobs[number][1] = 0


def submit(app, profile, ranks):
    owner = app.services.owner
    api = PhyniteApi(app.services)
    project = json.loads(api.create_project(owner, {"name": "Argon smoke test"})["body"])["project"]["id"]
    atoms = [{"id": f"a{i}", "species": "Ar", "x": x, "y": y, "z": z}
             for i, (x, y, z) in enumerate(itertools.product((0.35, 0.55), repeat=3))]
    structure = {"name": "Ar", "lattice": {"a": 20, "b": 20, "c": 20, "alpha": 90, "beta": 90, "gamma": 90,
                 "periodic": [True] * 3}, "atoms": atoms}
    saved = json.loads(api.create_structure(owner, project, structure)["body"])["structure"]
    selection = {"clusterId": profile["id"], "profileSha256": profile["profileSha256"],
                 "nodes": 1, "ranksPerNode": ranks, "memoryMiBPerNode": 2048, "wallSeconds": 300}
    configuration = {"computeTarget": "hpc", "hpc": selection,
                     "execution": {"name": "Argon", "computeTarget": "personal", "workflow": qualification_input("example")[0]["workflow"]}}
    graph = {"version": 1, "projectId": project, "groups": [], "nodes": [
        {"id": "source", "kind": "structure", "name": "Ar", "position": {"x": 0, "y": 0},
         "resources": [{"kind": "structure", "id": saved["id"], "sha256": saved["sha256"]}], "configuration": {"structure": structure}},
        {"id": "solver", "kind": "md", "name": "Argon", "position": {"x": 300, "y": 0},
         "resources": [], "configuration": configuration}],
        "edges": [{"id": "source-input", "source": "source", "target": "solver", "port": "structure"}]}
    flow = ProjectWorkflowApi(api)
    flow.save(owner, project, {"workflow": graph, "baseRevision": 0})
    request = {"revision": 1, "targets": ["solver"], "idempotencyKey": "hpc_md_integration_demo"}
    plan, _ = flow.plan(owner, project, request)
    assert not plan["errors"], plan["errors"]
    assert plan["nodes"][-1]["compute"]["vcpus"] == ranks
    run = flow.start(owner, project, {**request, "compilerSha256": plan["compilerSha256"]})
    flow.tick_owner(owner)
    jobs = app.services.list_owner_items(owner, "MD_SIMULATION")
    current = [job for job in jobs if job["projectId"] == project]
    assert len(current) == 1, run
    return current[0]["id"]


def reject_corruption(cluster, destination, receipt, payload):
    """Deliberately damage disposable copies of actual output, never project data."""
    folder = cluster.jobs[receipt["schedulerJobId"]][0]
    # A damaged SFTP download must not replace previously verified files.
    previous = destination / "existing"
    previous.mkdir()
    (previous / "marker").write_text("unchanged")
    manager = HpcRemoteJobManager(cluster, {"scheduler": cluster.scheduler})
    manager.md_input, manager.md_receipt = payload, receipt
    def corrupt(src, dst):
        cluster.sftp_download(src, dst)
        if src.endswith("/thermo.json"):
            with dst.open("r+b") as target:
                target.write(b"!")
    with patch.object(manager, "connection", wraps=cluster) as transport:
        transport.sftp_download.side_effect = corrupt
        failed = manager._collect_md({"terminal": True}, str(folder), previous)
        assert failed["transfer"] == "unverified" and failed["science"] == "pending"
        assert (previous / "marker").read_text() == "unchanged"
    # Verify scientific consistency even when an altered file has been rehashed.
    test = destination / "corruption"
    shutil.copytree(folder / "results", test)
    def must_fail(message):
        try:
            verify(test, payload, receipt)
        except ValueError as error:
            assert message in str(error), error
        else:
            raise AssertionError("Accepted invalid MD output")
    for name, reason in (("in.lammps", "executed LAMMPS input"), ("thermo.json", "solver log"),
                         ("time-history.json", "Time history"), ("cluster.json", "compute node")):
        path = test / name
        path.write_bytes((folder / "results" / name).read_bytes())
        if name == "in.lammps":
            path.write_text(path.read_text() + "\n# checksum test\n")
        else:
            altered = json.loads(path.read_text())
            if name == "cluster.json":
                altered["actual"]["ranks"] += 1
            if name == "thermo.json":
                altered[-1]["tempK"] += 1
            if name == "time-history.json":
                altered["units"] = "fs"
            path.write_text(json.dumps(altered))
        manifest = json.loads((folder / "results/result.json").read_text())
        for artifact in manifest["artifacts"]:
            if artifact["path"] == name:
                artifact.update(sha256=digest(path), sizeBytes=path.stat().st_size)
        (test / "result.json").write_text(json.dumps(manifest))
        must_fail(reason)
        shutil.copyfile(folder / "results" / name, path)


def exercise(root, prefix, scheduler, ranks):
    cluster = Cluster(root, prefix, scheduler)
    with ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler) as server:
        def start():
            app = DesktopApplication(root / "desktop", server.server_address[1], "http://127.0.0.1:3017")
            app.services.compute_enabled = True
            server.RequestHandlerClass = handler_for(app)
            return app
        app = start()
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            store = HpcProfileStore(app.services)
            profile = store.save({
                "name": "Cluster fixture", "scheduler": scheduler, "connection": {"host": "fixture.invalid", "username": "fixture", "authKind": "agent"},
                "storage": {"scratchRoot": str(root / "scratch")},
                "runtime": {"mpiLauncher": ["mpiexec", "-n", "{ranks}"], "pythonExecutable": str(prefix / "bin/python3")},
                "defaults": {"nodes": 1, "ranksPerNode": 1, "memoryMiBPerNode": 2048, "wallSeconds": 300},
            }, "cl-test")
            checksum = profile["profileSha256"]
            def dispatcher():
                client = worker.ApiClient(app.origin, app.services.worker_token)
                return client, HpcRemoteWorker(client, "fixture-worker", profile["id"], checksum,
                    workspace_builder=lambda job, target: worker.prepare_remote_workspace(client, job, target, root))
            with patch("backend.local_api.hpc_qualification._ssh_client", return_value=cluster), \
                 patch.object(HpcRemoteJobManager, "_scheduler_command", side_effect=cluster.scheduler_command):
                auth = {"action": "run-argon-10", "profileSha256": checksum, "previousId": ""}
                app.md_qualifications.request(profile["id"], auth)
                app.md_qualifications.advance(store._get(PREFIX + checksum))
                assert store._get(PREFIX + checksum)["state"] == "polling"
                cluster.execute(1)
                MdQualifications(app.services).advance(store._get(PREFIX + checksum))
                check = store._get(PREFIX + checksum)
                assert check["state"] == "ready", check.get("message")
                calc = submit(app, profile, ranks)
                dest = app.data_dir / "work" / "hpc" / ("cl-test-" + checksum[:12])
                client, remote = dispatcher()
                first = remote.run_once(calc, cluster, dest, poll_seconds=0, max_polls=1)
                assert first["state"] == "monitoring-deferred", (first["state"], first.get("reason"))
                app.close()
                app = start()
                owner = app.services.owner
                current = app.services.get_item(owner, "MD_SIMULATION", calc)
                assert current["status"] == "RUNNING"
                app.services.update_item(owner, "MD_SIMULATION", calc, {"leaseExpiresAtEpoch": 0})
                cluster.execute(ranks)
                client, remote = dispatcher()
                result = remote.run_once(calc, cluster, dest, poll_seconds=0, max_polls=1)
                assert result["state"] == "completed", (result["state"], result.get("reason"))
                job = result["job"]
                assert len(cluster.jobs) == 2
                reject_corruption(cluster, dest / calc, result["receipt"], job["input"])
                worker.remote_result(dest / calc, job, result)
                assert worker.upload_results(client, remote.worker_id, job, dest / calc) == "completed"
                final = app.services.get_item(owner, "MD_SIMULATION", calc)
                assert final["resultTrajectoryId"] and final["status"] == "COMPLETED"
                assert final["hpcVerification"] == "VERIFIED" and final["schedulerStatus"]["phase"] == "exited"
                assert "cluster" in final["statusMessage"]
                saved = (dest / calc / "results/hpc-execution.json").read_text()
                assert ".test" not in saved and str(root) not in saved
                assert result["evidence"]["actual"]["ranks"] == ranks
                # A lost local polling lease must not turn a pending cancellation
                # into success, finalize it prematurely or start another allocation.
                second = submit(app, profile, ranks)
                pending = remote.run_once(second, cluster, dest, poll_seconds=0, max_polls=1)
                assert pending["state"] == "monitoring-deferred", pending.get("reason")
                app.services.update_item(owner, "MD_SIMULATION", second, {"leaseExpiresAtEpoch": 0})
                cancelled = PhyniteApi(app.services).cancel_md_simulation(owner, second)
                assert cancelled["statusCode"] == 202
                app.close()
                app = start()
                client, remote = dispatcher()
                assert app.services.get_item(owner, "MD_SIMULATION", second)["status"] == "CANCEL_REQUESTED"
                stopped = remote.run_once(second, cluster, dest, poll_seconds=0, max_polls=2)
                assert stopped["state"] == "cancelled", (stopped["state"], stopped.get("reason"))
                assert len(cluster.jobs) == 3
                worker.remote_result(dest / second, stopped["job"], stopped)
                assert worker.upload_results(client, remote.worker_id, stopped["job"], dest / second) == "cancelled"
                ended = app.services.get_item(owner, "MD_SIMULATION", second)
                assert ended["status"] == "CANCELLED" and not ended.get("resultTrajectoryId")
                print(scheduler, ranks, "ranks. Verified local cluster fixture, receipt restart, trajectory, "
                      "scientific evidence, rejection of corrupt files and scheduler cancellation.")
        finally:
            server.shutdown()
            thread.join()
            app.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--prefix", required=True, type=Path, help="Path to the installed MD environment")
    args = parser.parse_args()
    if not (args.prefix / "bin/python3").is_file() or not __debug__:
        parser.error("Use the managed Python environment and keep assertions enabled")
    for variant, ranks in (("slurm", 1), ("pbs", 2)):
        with tempfile.TemporaryDirectory(prefix="phynite-md-") as tmp:
            with patch.dict(os.environ, {"PHYNITE_APP_MODE": "local", "HOME": tmp}):
                exercise(Path(tmp).resolve(), args.prefix.resolve(), variant, ranks)
