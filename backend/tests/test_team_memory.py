"""Only bound Research projects can emit new team attempt summaries."""
from __future__ import annotations

import hashlib
import io
from datetime import datetime, timezone
import json
import unittest
from unittest.mock import Mock, patch

from backend.local_api.connections import DesktopConnections
from backend.local_api.cloud_client import CloudError
from backend.local_api.services import LocalServices
from backend.local_api.research_monitor import ResearchMonitor
from backend.local_api.domain.api import PhyniteApi
from backend.local_api.domain.phynite_core import ApiError
from backend.local_api.domain.project_workflow import ProjectWorkflowApi
from backend.local_api.team_memory import MemoryOutbox, valid_list, valid_record
from backend.local_api.team_observation import observation
from backend.tests import test_local_research_monitor as research

URL = "https://research.phynitelab.com/api/research/canvas"
ENDPOINT = "/__local/cloud/memory"
METRIC = {"name": "energy", "unit": "eV/atom", "value": -1.25, "tolerance": .001}


class MemoryTests(unittest.TestCase):
    def setUp(self):
        # Use the existing fake Google handoff and a private temporary SQLite db.
        self.fixture = research.ResearchTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.app, self.services = self.fixture.app, self.fixture.services
        self.owner, self.cloud = self.fixture.owner, self.fixture.cloud
        self.api = PhyniteApi(self.services)
        self.workflow = ProjectWorkflowApi(self.api)
        self.queue = MemoryOutbox(self.services, research.USER)
        self.relay, self.records = [], []
        self.cloud.opener.open.side_effect = self.open
        self.fixture.login()
        result = self.app.project_write(lambda: self.api.create_project(self.owner, {"name": "Private title"}),
                                        workspace=research.TEAM["id"])
        self.project = json.loads(result["body"])["project"]["id"]
        self.target = {k: v for k, v in self.app._canvas_workspaces()["projects"][0].items() if k != "id"}
        self.fixture.payload["projects"] = [self.project]

    def open(self, request, timeout):
        if request.full_url != URL:
            return self.fixture.open(request, timeout)
        self.assertLessEqual(timeout, 4)
        self.assertEqual(request.get_header("Authorization"), "Bearer " + self.fixture.fixture.access)
        body = json.loads(request.data)
        if body["action"] in ("create", "delete"):
            return io.BytesIO(b'{"ok":true}')
        self.relay.append(body)
        if body["action"] == "memoryList":
            return io.BytesIO(json.dumps({"version": 1, "records": self.records}).encode())
        if body["action"] == "memoryBatch":
            self.assertEqual(request.get_header("X-phynite-canvas"), "memory-batch-v1")
            self.records.extend(body["records"])
            return io.BytesIO(json.dumps({"version": 1, "receipts": [
                {"id": record["id"], "delivery": "delivered"} for record in body["records"]
            ]}).encode())
        self.assertEqual(body["action"], "memoryAdd")
        self.records.append(body["record"])
        return io.BytesIO(json.dumps({"version": 1, "id": body["record"]["id"]}).encode())

    def attempt(self, project=None, job="job", status="COMPLETED", prior="running", cancel=False, job_project=None,
                *, delayed=False, **source):
        project = project or self.project
        run = "run_" + job
        graph = {"nodes": [{"id": "n", "kind": "scf", "name": "PRIVATE", "configuration": {"input": "PRIVATE"}}], "edges": []}
        plan = {"nodes": [{"nodeId": "n", "action": "run", "fingerprint": "PRIVATE"}]}
        path, sha = self.workflow.write_json(self.owner, project, "runs", {"workflow": graph, "plan": plan})
        self.workflow.put_new(self.owner, "PROJECT_RUN", run, {"projectId": project, "status": "running",
            "objectKey": path, "sha256": sha, "revision": 0, "cancelRequests": ["n"] if cancel else []})
        self.workflow.put_new(self.owner, "CALCULATION", job, {"projectId": job_project or project, "status": status,
            "completedAt": datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z"),
            "failureReason": "out of memory PRIVATE /path", "ssh": "PRIVATE", "result": {"log": "PRIVATE"}, **source})
        self.workflow.put_new(self.owner, "WORKFLOW_ATTEMPT", run + "_n", {"projectId": project, "runId": run,
            "nodeId": "n", "status": prior, **({} if cancel else {"jobKind": "CALCULATION", "jobId": job})})
        if not delayed:
            self.workflow.advance(self.owner, project, run)
            self.workflow.advance(self.owner, project, run)

    def metric(self, **changes):
        return self.fixture.post(ENDPOINT + "/metric", {"project": self.project, "jobId": "job", "metric": METRIC, **changes})

    def retained_fixture(self, kind="scf", job="job", *, final_count=2, final_energy=True):
        """Tiny protocol fixture, never used as scientific reference data."""
        prefix = "fixture/" + job
        def put(path, raw):
            self.services.s3.put_object(Bucket=self.services.bucket, Key=prefix + "/" + path, Body=raw)

        inventory = []
        def artifact(path, role, content):
            raw = content.encode()
            digest = hashlib.sha256(raw).hexdigest()
            inventory.append({"path": path, "role": role, "sizeBytes": len(raw), "sha256": digest})
            put(path, raw)
            return digest

        provenance = {"syntheticData": False, "secret": "PRIVATE"}
        manifest = {"calculationId": job, "status": "completed", "provenance": provenance, "artifacts": inventory}
        if kind in ("scf", "relax", "vc-relax"):
            stage_id = "scf" if kind == "scf" else "relax"
            input_path = "inputs/" + kind.replace("-", "") + ".in"
            xml_path = f"evidence/{stage_id}.xml"
            inputs = artifact(input_path, "input", f"&CONTROL\ncalculation='{kind}'\n/\n&SYSTEM\nnat=2\n/\n")
            log = "PRIVATE\nnumber of atoms/cell = 2\n"
            if kind == "vc-relax":
                log += "! total energy = -0.5 Ry\nFinal scf calculation at the relaxed structure.\n"
                log += f"number of atoms/cell = {final_count}\n"
            if final_energy:
                log += "! total energy = -1.0 Ry\n"
            artifact(f"logs/{stage_id}.out", "log", log + " JOB DONE.\nNote: The following floating-point exceptions are signalling: IEEE_INVALID_FLAG\n")
            xml = artifact(xml_path, "evidence", "PRIVATE")
            provenance.update(modelIdentity=[{"sha256": "a" * 64}], solverExecutables=[{"name": "pw.x", "sha256": "b" * 64}],
                              executedStructure=[{"inputFile": input_path, "inputSha256": inputs, "atomicNumbers": [14, 14]}])
            stage = {"stage": stage_id, "calculationMode": kind, "totalEnergyRy": -1, "jobDone": True,
                     "electronicConvergence": "converged", "hybridConvergence": "not-applicable",
                     "scfAccuracy": {"status": "verified", "residualRy": 1e-9, "residualUpperRy": 1e-9, "thresholdRy": 1e-8,
                                     "source": "qe-stage-xml", "xmlSha256": xml, "xmlPath": xml_path}}
            manifest.update(calculationType="Total energy" if kind == "scf" else "Structural relaxation",
                            summary={"totalEnergyRy": -1, "converged": True, "jobDone": True, "stageConvergence": [stage]})
            if stage_id == "relax":
                manifest["summary"]["geometryConverged"] = True
                stage.update(ionicConvergence="converged", cellConvergence="converged" if kind == "vc-relax" else "not-applicable")
        else:
            artifact("data.structure", "input", "PRIVATE")
            artifact("in.lammps", "input", "PRIVATE")
            source = artifact("source.xyz", "data", "PRIVATE")
            model = {"kind": "builtin", "id": "fixture"}
            artifact("potential-provenance.json", "data", json.dumps(model))
            rows = [{"tempK": 0, "step": 0, "timePs": .0}, {"timePs": .5, "step": 2, "tempK": 300, "pressureBar": -1, "potentialEnergyEv": -.5, "other": "PRIVATE"}]
            artifact("thermo.json", "data", json.dumps(rows))
            provenance.update(timeUnits="ps", lammpsVersion="fixture", source={"path": "source.xyz", "sha256": source}, potential=model)
            manifest.update(kind="md-simulation", summary={"thermoSamples": len(rows)})
        put("result.json", json.dumps(manifest).encode())
        return prefix, manifest, put

    def measured_md(self):
        prefix, manifest, put = self.retained_fixture("md")
        def replace(path, raw):
            digest = hashlib.sha256(raw).hexdigest()
            next(r for r in manifest["artifacts"] if r["path"] == path).update(sha256=digest, sizeBytes=len(raw))
            put(path, raw)
        manifest["provenance"].update(ovitoVersion="fixture-1", positionUnits="angstrom")
        rows = [dict(timePs=0, step=0, tempK=100),
                dict(timePs=.25, step=1, tempK=200),
                dict(timePs=.5, step=2, tempK=300, pressureBar=-1, potentialEnergyEv=-.5)]
        manifest["summary"]["thermoSamples"] = len(rows)
        replace("thermo.json", json.dumps(rows).encode())
        put("result.json", json.dumps(manifest).encode())
        return {"id":"job", "outputPrefix":prefix}, manifest, put, replace

    def test_study_requires_identical_converted_md_structure_engine_and_units(self):
        source, manifest, put, replace = self.measured_md()
        def measure():
            put("result.json", json.dumps(manifest).encode())
            return observation(self.services, source, "md", study=dict(metric="tempK", axis="", x=None, windowPs=[0,.5]))
        fixed = measure()
        self.assertEqual(fixed["value"], 200)
        self.assertEqual(fixed["invariantSha256"], measure()["invariantSha256"])
        replace("data.structure", b"changed sites")
        self.assertNotEqual(measure()["invariantSha256"], fixed["invariantSha256"])
        replace("data.structure", b"PRIVATE")
        self.assertEqual(measure()["invariantSha256"], fixed["invariantSha256"])
        manifest["provenance"].update(ovitoVersion="fixture-2")
        self.assertNotEqual(measure()["invariantSha256"], fixed["invariantSha256"])
        manifest["provenance"].update(positionUnits="nm")
        self.assertIsNone(measure())
        manifest["provenance"].update(positionUnits="angstrom", ovitoVersion="unknown")
        self.assertIsNone(measure())

    def test_compare_rechecks_md_proof_and_keeps_local_digests_out_of_the_relay(self):
        source, manifest, put, _ = self.measured_md()
        proof = dict(inputSha256=hashlib.sha256(b"PRIVATE").hexdigest(),
                     manifestSha256=hashlib.sha256(json.dumps(manifest).encode()).hexdigest(), windowPs=[0,.5])
        metric = dict(name="tempK", unit="K", value=200, tolerance=.01)
        self.assertFalse(self.metric(metric=metric, proof=proof)["eligible"])
        item = self.direct("job", "MD_SIMULATION", outputPrefix=source["outputPrefix"])
        self.services.finish_local_calculation(item, "worker", "COMPLETED", None, self.stamp())
        self.app.tick()
        for fault in ({"windowPs":[.25,.5]}, {"windowPs":[.5,0]}, {"windowPs":[False,.5]}, {"windowPs":None},
                      {"inputSha256":"d"*64}, {"manifestSha256":"a"*64}, {"comment":"PRIVATE"}):
            with self.subTest(fault=fault), self.assertRaises(ApiError):
                self.metric(metric=metric, proof={**proof, **fault})
        with self.assertRaises(ApiError):
            self.metric(metric={**metric, "value":200.001}, proof=proof)
        self.assertIsNone(self.queue.pending())
        self.assertTrue(self.metric(metric=metric, proof=proof)["queued"])
        self.app.tick()
        self.assertEqual(self.records[-1]["metric"], metric)
        self.assertEqual(self.metric(metric=metric, proof=proof)["delivery"], "delivered")
        for private in ("PRIVATE", "windowPs", proof["inputSha256"], proof["manifestSha256"]):
            self.assertNotIn(private, json.dumps(self.relay))
        put("in.lammps", b"changed input")
        with self.assertRaises(ApiError):
            self.metric(metric={**metric, "tolerance":.2}, proof=proof)
        self.assertIsNone(self.queue.pending())

    def test_compare_warned_qe_result_retains_automatic_diagnostic_without_comparison(self):
        prefix, manifest, _ = self.retained_fixture()
        self.attempt(outputPrefix=prefix)
        self.app.tick()
        proof = dict(inputSha256=manifest["provenance"]["executedStructure"][0]["inputSha256"],
                     manifestSha256=hashlib.sha256(json.dumps(manifest).encode()).hexdigest(), windowPs=None)
        energy = self.records[0]["result"]["energyEvPerAtom"]
        with self.assertRaises(ApiError):
            self.metric(metric={**METRIC, "value":energy}, proof=proof)
        self.assertEqual(self.records[0]["diagnostic"], "solver-warning")
        self.assertIsNone(self.queue.pending())

    def test_compare_allows_an_exact_clean_scf_proof(self):
        prefix, manifest, put = self.retained_fixture()
        log = b"number of atoms/cell = 2\n! total energy = -1.0 Ry\n JOB DONE.\n"
        put("logs/scf.out", log)
        entry = next(r for r in manifest["artifacts"] if r["path"] == "logs/scf.out")
        entry.update(sizeBytes=len(log), sha256=hashlib.sha256(log).hexdigest())
        raw = json.dumps(manifest).encode()
        put("result.json", raw)
        self.attempt(outputPrefix=prefix)
        self.app.tick()
        proof = dict(inputSha256=manifest["provenance"]["executedStructure"][0]["inputSha256"],
                     manifestSha256=hashlib.sha256(raw).hexdigest(), windowPs=None)
        metric = {**METRIC, "value":self.records[0]["result"]["energyEvPerAtom"]}
        self.assertTrue(self.metric(metric=metric, proof=proof)["queued"])
        self.app.tick()
        self.assertEqual(self.records[-1]["metric"], metric)
        self.assertNotIn("proof", json.dumps(self.relay))
        self.assertNotIn(proof["manifestSha256"], json.dumps(self.relay))

    def direct(self, job, entity="CALCULATION", **changes):
        return self.workflow.put_new(self.owner, entity, job, {
            "projectId": self.project, "status": "RUNNING", "localWorkerId": "worker",
            "computeBackend": "LOCAL_MAC", "calculationType": "Total energy", "name": "PRIVATE",
            **changes,
        })

    @staticmethod
    def stamp():
        return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")

    def test_direct_worker_finishes_without_a_canvas_poll_and_reconciliation_is_idempotent(self):
        prefix, _, _ = self.retained_fixture()
        item = self.direct("job", outputPrefix=prefix)
        self.services.finish_local_calculation(item, "worker", "COMPLETED", None, self.stamp())
        self.app.tick()
        self.assertEqual(len(self.records), 1)
        self.assertEqual(self.records[0]["result"], {"energyEvPerAtom": -13.605693122990 / 2})
        self.assertFalse(self.fixture.reports)
        self.attempt()
        self.assertIsNone(self.queue.pending())
        self.assertTrue(self.metric()["queued"])
        self.app.tick()
        self.assertEqual(self.records[1]["sourceId"], self.records[0]["id"])
        self.assertNotIn("PRIVATE", json.dumps(self.relay))

    def test_direct_md_completion_and_queued_cancellation_are_atomic_and_scoped(self):
        prefix, _, _ = self.retained_fixture("md")
        item = self.direct("job", "MD_SIMULATION", outputPrefix=prefix)
        self.services.finish_local_calculation(item, "worker", "COMPLETED", None, self.stamp())
        self.app.tick()
        self.assertEqual(self.records[0]["kind"], "md")
        self.assertEqual(self.records[0]["result"]["tempK"], 300)
        other = self.direct("other", status="QUEUED", calculationType="Band structure")
        with self.assertRaises(RuntimeError), self.services.table.atomic():
            self.services.cancel_queued_local_calculation(other, self.stamp())
            self.assertIsNotNone(self.queue.pending())
            raise RuntimeError("rollback")
        self.assertIsNone(self.queue.pending())
        self.services.cancel_queued_local_calculation(other, self.stamp())
        self.app.tick()
        self.assertEqual(self.records[1]["kind"], "bands")
        self.assertEqual(self.records[1]["state"], "CANCELLED")
        self.assertFalse(self.metric(jobId="other")["eligible"])
        self.assertNotIn("PRIVATE", json.dumps(self.relay))

    def test_direct_terminal_updates_filter_source_ownership_and_do_not_backfill(self):
        for index, patch in enumerate(({"calculationType": "PRIVATE"}, {"imported": True}, {"resultRecovery": {}},
                                       {"projectId": "outside"}, {"interrupted": True}, {"ownerId": "another"})):
            item = self.direct(f"job_{index}", **patch)
            self.services.finish_local_calculation(item, "worker", "FAILED", "PRIVATE", self.stamp())
            self.assertIsNone(self.queue.pending())
        item = self.direct("job", "MD_SIMULATION")
        self.services.finish_local_calculation(item, "worker", "FAILED", "Lost atoms PRIVATE", self.stamp())
        self.app.tick()
        self.assertEqual(len(self.records), 1)
        self.assertEqual(self.records[0]["diagnostic"], "md-instability")
        self.assertNotIn("PRIVATE", json.dumps(self.relay))

    def test_team_completion_automatically_includes_only_retained_energy_and_legacy_reads_still_work(self):
        prefix, _, _ = self.retained_fixture()
        self.attempt(outputPrefix=prefix)
        self.app.tick()
        self.assertEqual(self.records[0]["diagnostic"], "solver-warning")
        self.assertEqual(self.records[0]["result"], {"energyEvPerAtom": -13.605693122990 / 2})
        self.assertNotIn("metric", self.records[0])
        self.assertNotIn("PRIVATE", json.dumps(self.relay))
        self.assertFalse(self.fixture.reports)
        self.assertEqual(self.fixture.post(ENDPOINT, self.target)["records"], self.records)
        self.assertTrue(self.metric()["queued"])

    def test_automatic_relaxation_energy_uses_the_last_scf_for_fixed_and_variable_cells(self):
        for mode in ("relax", "vc-relax"):
            with self.subTest(mode=mode):
                prefix, _, _ = self.retained_fixture(mode, mode)
                item = self.direct(mode, outputPrefix=prefix, calculationType="Structural relaxation")
                self.services.finish_local_calculation(item, "worker", "COMPLETED", None, self.stamp())
                self.app.tick()
                self.assertEqual(self.records[-1]["kind"], "relax")
                self.assertEqual(self.records[-1]["result"], {"energyEvPerAtom": -13.605693122990 / 2})
        self.assertEqual(len(self.records), 2)
        self.assertFalse(self.fixture.reports)
        self.assertNotIn("PRIVATE", json.dumps(self.relay))

    def test_variable_cell_rejects_conflicting_counts_modes_or_missing_final_scf(self):
        for fault in ("count", "mode", "final", "cell"):
            with self.subTest(fault=fault):
                prefix, manifest, put = self.retained_fixture("vc-relax", fault,
                    final_count=3 if fault == "count" else 2, final_energy=fault != "final")
                stage = manifest["summary"]["stageConvergence"][0]
                if fault == "mode":
                    stage.update(calculationMode="relax", cellConvergence="not-applicable")
                if fault == "final":
                    # The previous ionic step happens to match the claimed result.
                    stage["totalEnergyRy"] = manifest["summary"]["totalEnergyRy"] = -0.5
                if fault == "cell":
                    stage["cellConvergence"] = "unknown"
                put("result.json", json.dumps(manifest).encode())
                self.assertIsNone(observation(self.services, {"id": fault, "outputPrefix": prefix}, "relax"))

    def test_final_sample_omits_inputs_and_is_never_labelled_as_a_window_average(self):
        prefix, manifest, put = self.retained_fixture("md")
        job = {"id": "job", "outputPrefix": prefix}
        sample = {"timePs": .5, "tempK": 300, "pressureBar": -1, "potentialEnergyEv": -.5}
        self.assertEqual(observation(self.services, job, "md"), {"result": sample})
        record = {"version": 1, "id": "1" * 32, "kind": "md", "state": "COMPLETED",
                  "finishedAt": "2026-01-02T12:34:56Z", "result": sample}
        self.assertTrue(valid_record(record))
        for invalid in ({"metric": METRIC}, {"state": "FAILED"}, {"kind": "scf"}, {"diagnostic": "unverified"}):
            self.assertFalse(valid_record({**record, **invalid}))
        for invalid in ({"timePs": -1}, {"tempK": True}, {"tempK": -1}, {"pressureBar": float("inf")}, {"other": 1}):
            self.assertFalse(valid_record({**record, "result": {**sample, **invalid}}))
        manifest["provenance"]["timeUnits"] = "fs"
        put("result.json", json.dumps(manifest).encode())
        self.assertIsNone(observation(self.services, job, "md"))

    def test_inconsistent_or_unretained_artifacts_only_publish_status(self):
        for i, edit in enumerate(("source", "metadata", "count", "xml", "failed", "duplicated", "synthetic")):
            job = "calc_" + str(i)
            prefix, manifest, put = self.retained_fixture(job=job)
            if edit == "source":
                put("inputs/scf.in", b"changed")
            elif edit == "metadata":
                manifest["summary"]["totalEnergyRy"] = 2
            elif edit == "count":
                manifest["provenance"]["executedStructure"][0]["atomicNumbers"] = [14]
            elif edit == "xml":
                put("evidence/scf.xml", b"changed")
            elif edit == "failed":
                manifest["summary"]["converged"] = False
            elif edit == "duplicated":
                manifest["artifacts"].append(manifest["artifacts"][0])
            else:
                manifest["provenance"]["syntheticData"] = True
            put("result.json", json.dumps(manifest).encode())
            self.attempt(job=job, outputPrefix=prefix)
            self.app.tick()
            self.assertEqual(set(self.records[i]), {"version", "id", "kind", "state", "finishedAt"}, edit)

    def test_membership_rotation_during_automatic_delivery_drops_the_result(self):
        prefix, _, _ = self.retained_fixture()
        self.attempt(outputPrefix=prefix)
        self.fixture.spaces[0]["membership"] = "b" * 32
        self.app.tick()
        self.assertFalse(self.relay)
        self.assertIsNone(self.queue.pending())
        self.assertFalse(self.metric()["eligible"])

    def test_retry_with_changed_evidence_cannot_replace_the_original_result(self):
        prefix, _, put = self.retained_fixture()
        self.attempt(outputPrefix=prefix)
        entry = self.queue.pending()
        self.assertTrue(self.queue.prepare(entry))
        self.assertIn("result", entry["record"])
        put("logs/scf.out", b"changed")
        self.app.tick()
        self.assertFalse(self.relay)
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", self.target)["rejected"], 1)

    def test_bound_team_needs_no_monitoring_review_and_never_routes_to_another_team(self):
        self.assertEqual(self.app.monitor.status()["shares"], [])
        self.attempt(job="unselected")
        self.app.tick()
        self.assertEqual(len(self.relay), 1)
        self.assertEqual(self.fixture.reports, [])
        self.assertEqual(self.records[0]["state"], "COMPLETED")
        self.fixture.post(research.ROUTE + "review", self.fixture.payload)
        self.attempt(job="review-only")
        self.fixture.spaces.append({"id": "other", "name": "Other", "membership": "b" * 32})
        self.fixture.payload["workspace"] = "other"
        self.fixture.confirm()
        self.attempt(job="other-team")
        self.fixture.payload.update(workspace=research.TEAM["id"], projects=[self.fixture.project])
        self.fixture.confirm()
        self.attempt(job="other-project")
        for _ in range(3):
            self.app.tick()
        self.assertEqual(len(self.relay), 4)
        self.assertTrue(all(row["workspace"] == research.TEAM["id"] and
                            row["code"] == self.target["code"] for row in self.relay))
        self.assertIsNone(self.queue.pending())
        self.fixture.payload["projects"] = [self.project]
        self.fixture.confirm()
        self.app.tick()
        self.assertEqual(len(self.relay), 4)
        for job in ("unselected", "review-only", "other-team", "other-project"):
            self.assertTrue(self.metric(jobId=job)["eligible"])
        self.app.tick()
        self.assertEqual(len(self.records), 8)
        self.attempt()
        self.app.tick()
        self.assertEqual(len(self.records), 9)

    def test_enabling_live_progress_keeps_a_pending_team_delivery_and_explicit_stop_ends_it(self):
        self.attempt()
        entry = self.queue.pending()
        self.fixture.confirm()
        self.assertEqual(self.queue.pending(), entry)
        self.app.tick()
        self.assertEqual(len(self.records), 1)
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        self.app._canvas_workspaces()
        self.attempt(job="stopped")
        self.assertIsNone(self.queue.pending())
        self.assertFalse(self.metric()["eligible"])

    def test_delayed_reconciliation_checks_the_actual_job_completion_against_consent(self):
        self.attempt(job="before", delayed=True, completedAt="2000-01-01T00:00:00Z")
        self.fixture.confirm()
        self.workflow.advance(self.owner, self.project, "run_before")
        self.attempt(job="earlier-grant", delayed=True)
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        self.attempt(job="during-stop", delayed=True)
        self.fixture.confirm()
        for job in ("earlier-grant", "during-stop"):
            self.workflow.advance(self.owner, self.project, "run_" + job)
        self.assertIsNone(self.queue.pending())
        for job in ("before", "earlier-grant", "during-stop"):
            self.assertFalse(self.metric(jobId=job)["eligible"])
        self.attempt(job="allowed", delayed=True)
        actual = self.services.get_item(self.owner, "CALCULATION", "allowed")["completedAt"]
        self.fixture.confirm()  # Continuous selection preserves the original cutoff.
        self.workflow.advance(self.owner, self.project, "run_allowed")
        self.assertEqual(self.queue.pending()["record"]["finishedAt"], actual)
        self.assertTrue(self.metric(jobId="allowed")["eligible"])

    def test_legacy_grant_without_cutoff_cannot_authorize_old_receipts(self):
        self.fixture.confirm()
        self.attempt()
        self.assertTrue(self.metric()["queued"])
        previous = self.app.monitor
        share = previous.saved["shares"][self.target["workspace"]]
        grant = share["memoryGrants"][self.project]
        share["memoryGrants"][self.project] = grant["id"]
        self.services.table.put_item(Item=previous.saved)
        self.app.monitor = ResearchMonitor(self.services, previous.device)
        self.assertFalse(self.metric()["eligible"])
        self.app.tick()
        self.app.tick()
        self.assertIsNone(self.queue.pending())
        self.assertFalse(self.relay)
        self.attempt(job="later")
        self.app.tick()
        self.assertEqual(len(self.records), 1)

    def test_unverifiable_jobs_and_changed_completion_receipts_cannot_publish(self):
        self.fixture.confirm()
        cutoff = self.app.monitor.saved["shares"][self.target["workspace"]]["memoryGrants"][self.project]["since"]
        self.attempt(job="at-cutoff", completedAt=cutoff)
        self.attempt(job="ambiguous", completedAt=cutoff.split(".")[0] + "Z")
        self.attempt(job="no-job", cancel=True)
        self.attempt(job="missing", completedAt=None)
        self.attempt(job="legacy", imported=True)
        self.attempt(job="recovered", resultRecovery={"recoveredAt": "2026-01-01T00:00:00Z"})
        self.attempt(job="future", completedAt="9999-01-01T00:00:00Z")
        self.assertIsNone(self.queue.pending())
        self.attempt()
        self.assertTrue(self.metric()["queued"])
        self.services.update_item(self.owner, "CALCULATION", "job", {"completedAt": "2000-01-01T00:00:00Z"})
        self.assertFalse(self.metric()["eligible"])
        self.app.tick()
        self.app.tick()
        self.assertFalse(self.relay)
        self.assertIsNone(self.queue.pending())

    def test_stop_reselect_never_revives_old_deliveries_or_metric_receipts(self):
        self.fixture.confirm()
        self.attempt()
        self.assertTrue(self.metric()["queued"])
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        self.attempt(job="stopped")
        self.assertFalse(self.metric()["eligible"])
        self.fixture.confirm()
        for _ in range(3):
            self.app.tick()
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])
        self.assertFalse(self.metric()["eligible"])
        self.assertFalse(self.metric(jobId="stopped")["eligible"])
        self.attempt(job="later")
        self.app.tick()
        self.assertEqual(len(self.records), 1)

    def test_paused_or_revoked_monitoring_blocks_delivery_and_capture(self):
        self.fixture.confirm()
        self.attempt()
        self.app.monitor.pause()
        self.app.tick()
        self.attempt(job="paused")
        self.assertFalse(self.metric()["eligible"])
        self.fixture.confirm()
        self.attempt(job="reapproved")
        key = self.target["workspace"]
        self.app.monitor._deny(key, self.app.monitor.saved["shares"][key], revoked=True)
        self.attempt(job="revoked")
        self.app.tick()
        self.assertFalse(self.metric(jobId="reapproved")["eligible"])
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])

    def test_grant_is_rechecked_after_access_refresh_and_old_queue_entries_are_ineligible(self):
        self.fixture.confirm()
        self.attempt()
        old = self.queue.pending()
        old["binding"].pop("grant")
        self.services.table.put_item(Item=old)
        self.app.tick()
        self.assertIsNone(self.queue.pending())
        self.attempt(job="second")
        authorize = self.app._canvas_authorize

        def pause_during_refresh(binding):
            token = authorize(binding)
            self.app.monitor.pause()
            return token

        with patch.object(self.app, "_canvas_authorize", side_effect=pause_during_refresh) as refresh:
            self.app.tick()
            refresh.assert_called_once()
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])

    def test_no_backfill_no_personal_and_no_private_details(self):
        self.fixture.confirm()
        self.attempt(self.fixture.project, "personal")
        self.attempt(job="cross-project", job_project=self.fixture.project)
        self.attempt(job="old", prior="completed")
        self.attempt(job="reuse", prior="reused")
        self.app.tick()
        self.assertFalse(self.metric(jobId="old")["eligible"])
        self.assertFalse(self.metric(project=self.fixture.project, jobId="personal")["eligible"])
        self.assertEqual(self.relay, [])
        self.attempt(job="job", status="FAILED")
        self.attempt(job="cancel", status="CANCELLED")
        self.assertFalse(self.relay)
        for _ in range(3):
            self.app.tick()
        self.assertEqual([row["state"] for row in self.records], ["FAILED", "CANCELLED"])
        self.assertEqual(self.records[0]["diagnostic"], "memory")
        for item in self.relay:
            self.assertEqual(item, {**self.target, "action": "memoryAdd", "record": item["record"]})
            self.assertTrue(valid_record(item["record"]))
        for private in ("PRIVATE", "job", self.project, self.owner, research.USER, research.TEAM["membership"], "/path"):
            self.assertNotIn(private, json.dumps(self.relay))
        self.assertEqual(self.app.monitor.status()["shares"][0]["projects"], [self.project])
        self.assertFalse(self.metric()["eligible"])

    def test_failing_md_categories_never_expose_local_diagnostics(self):
        self.fixture.confirm()
        for job, reason, category in (("unstable", "Lost atoms in PRIVATE /path", "md-instability"),
                                      ("overlap", "Unphysical atom overlap PRIVATE", "atom-overlap")):
            self.attempt(job=job, status="FAILED", failureReason=reason)
            self.app.tick()
            self.assertEqual(self.records[-1]["diagnostic"], category)
            self.assertTrue(valid_record(self.records[-1]))
        self.assertNotIn("PRIVATE", json.dumps(self.relay))

    def test_one_compare_has_per_run_receipts_without_disclosing_native_ids(self):
        for job in ("one-private", "two-private"):
            prefix, _, _ = self.retained_fixture(job=job)
            self.attempt(job=job, outputPrefix=prefix)
            self.app.tick()
        metric = {**METRIC, "value": -13.605693122990 / 2}
        for job in ("one-private", "two-private"):
            self.assertTrue(self.metric(jobId=job, metric=metric)["queued"])
        batch = self.queue.comparisons(self.queue.pending())
        self.assertEqual(len(batch), 2)
        self.assertEqual([item["record"]["sourceId"] for item in batch], [row["id"] for row in self.records])
        ids = [item["record"]["id"] for item in batch]
        replies = [{"id": identifier, "delivery": "delivered"} for identifier in ids]
        for invalid in (None, [], replies[:1], replies[::-1], [replies[0]] * 2,
                        [replies[0], {**replies[1], "delivery": "unknown"}]):
            self.assertFalse(self.queue.settle_batch(batch, {"version": 1, "receipts": invalid}))
            self.assertEqual(self.queue.status(self.project, batch[0]["binding"])["queued"], 2)
        self.app.tick()
        self.assertEqual(len(self.relay), 3)
        self.assertEqual(self.relay[-1]["action"], "memoryBatch")
        self.assertNotIn("-private", json.dumps(self.relay[-1]))
        for job in ("one-private", "two-private"):
            self.assertEqual(self.metric(jobId=job, metric=metric)["delivery"], "delivered")
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", self.target)["delivered"], 4)
        self.assertIsNone(self.queue.pending())

    def test_partial_delivery_preserves_each_comparison_outcome(self):
        self.attempt()
        self.app.tick()
        for index in range(3):
            self.metric(metric={**METRIC, "tolerance": index+1})
        batch = self.queue.comparisons(self.queue.pending())
        self.assertEqual(len(batch), 3)
        outcomes = ["delivered", "full", "rejected"]
        self.assertTrue(self.queue.settle_batch(batch, {"version": 1, "receipts": [
            {"id": item["record"]["id"], "delivery": outcome} for item, outcome in zip(batch, outcomes)]}))
        self.assertIsNone(self.queue.pending())
        for index, outcome in enumerate(outcomes):
            self.assertEqual(self.metric(metric={**METRIC, "tolerance": index+1})["delivery"], outcome)
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", self.target),
                         {"active": True, "queued": 0, "delivered": 2, "rejected": 2, "capacityRejected": 1})

    def test_metric_requires_new_job_unit_and_tolerance_and_deduplicates(self):
        self.fixture.confirm()
        self.attempt()
        self.app.tick()
        self.assertEqual(self.records[0]["state"], "COMPLETED")
        self.assertNotIn("metric", self.records[0])
        for invalid in ({"value": True}, {"value": float("nan")}, {"unit": "eV"}, {"tolerance": 0},
                        {"tolerance": float("inf")}, {"label": "PRIVATE"}, {"name": "tempK", "unit": "K"}):
            with self.assertRaises(ApiError):
                self.metric(metric={**METRIC, **invalid})
        self.assertEqual(self.metric(), {"eligible": True, "queued": True, "delivery": "queued"})
        self.app.tick()
        self.assertEqual(self.metric(), {"eligible": True, "queued": False, "delivery": "delivered"})
        self.app.tick()
        self.assertEqual(len(self.records), 2)
        self.assertEqual(self.records[1]["metric"], METRIC)
        self.assertNotEqual(self.records[0]["id"], self.records[1]["id"])
        self.assertFalse(self.metric(project=self.fixture.project)["eligible"])

    def test_local_delivery_counts_require_the_active_grant_and_exact_receipt(self):
        def status():
            return self.fixture.post(ENDPOINT + "/status", self.target)

        self.assertEqual(status(), {"active": True, "queued": 0, "delivered": 0, "rejected": 0, "capacityRejected": 0})
        self.fixture.confirm()
        self.attempt()
        self.assertEqual(self.metric()["delivery"], "queued")
        self.assertEqual(self.metric(), {"eligible": True, "queued": False, "delivery": "queued"})
        self.assertEqual(status(), {"active": True, "queued": 2, "delivered": 0, "rejected": 0, "capacityRejected": 0})
        self.assertFalse(self.relay)
        self.app.tick()
        self.assertEqual(status()["delivered"], 1)
        self.assertEqual(self.metric()["delivery"], "queued")
        self.app.tick()
        self.assertEqual(self.metric()["delivery"], "delivered")
        self.assertEqual(status()["delivered"], 2)
        self.assertEqual(status()["queued"], 0)
        guest = {**self.target, "code": "ABCDEF123456"}
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", guest), {"active": False})
        with self.assertRaises(ApiError):
            self.fixture.post(ENDPOINT + "/status", {**guest, "project": self.project})
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        self.assertEqual(status(), {"active": False})
        self.fixture.confirm()
        self.assertEqual(status()["delivered"], 0)
        self.assertFalse(self.metric()["eligible"])

    def test_relay_capacity_and_other_rejections_are_distinct_and_never_retried(self):
        self.fixture.confirm()
        self.attempt()
        self.app.tick()
        for value, code, state in [(1, "MEMORY_FULL", "full"), (2, "CONFLICT", "rejected")]:
            metric = {**METRIC, "value": value}
            self.assertTrue(self.metric(metric=metric)["queued"])
            request = self.cloud._json
            def reject(url, *args, **kwargs):
                if url == URL:
                    raise CloudError(409, code, "PRIVATE remote error")
                return request(url, *args, **kwargs)
            with patch.object(self.cloud, "_json", side_effect=reject):
                self.app.tick()
            self.assertEqual(self.metric(metric=metric), {"eligible": True, "queued": False, "delivery": state})
            self.assertIsNone(self.queue.pending())
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", self.target),
                         {"active": True, "queued": 0, "delivered": 1, "rejected": 2, "capacityRejected": 1})
        self.assertEqual(len(self.records), 1)

    def test_legacy_receipts_never_imply_delivery_and_local_comparison_limit_is_explicit(self):
        self.fixture.confirm()
        self.attempt()
        self.app.tick()
        self.assertTrue(self.metric()["queued"])
        self.app.tick()
        key = self.queue._job(self.project, "job")
        receipt = self.services.table.get_item(Key=key)["Item"]
        del receipt["delivery"]
        receipt["sent"].extend(f"{i:064x}" for i in range(127))
        self.services.table.put_item(Item=receipt)
        self.assertEqual(self.metric()["delivery"], "unknown")
        self.assertEqual(self.metric(metric={**METRIC, "value": 9}),
                         {"eligible": True, "queued": False, "delivery": "full"})
        self.assertIsNone(self.queue.pending())

    def test_ambiguous_delivery_retries_same_id_after_reopen(self):
        self.fixture.confirm()
        self.attempt()
        first = self.queue.pending()["record"]
        def timeout(request, timeout):
            if request.full_url == URL:
                self.assertEqual(json.loads(request.data)["record"], first)
                raise TimeoutError()
            return self.open(request, timeout)
        with patch.object(self.cloud.opener, "open", side_effect=timeout) as opener:
            self.app.tick()
            self.assertEqual(sum(call.args[0].full_url == URL for call in opener.call_args_list), 1)
        self.assertEqual(self.queue.pending()["record"], first)
        self.app.close()
        root = self.fixture.root
        reopened = LocalServices(root, "http://127.0.0.1:8792", "http://127.0.0.1:3024")
        fresh = DesktopConnections(root, reopened, cloud_config=self.fixture.config)
        self.addCleanup(fresh.close)
        fresh.cloud.opener = Mock()
        fresh.cloud.opener.open.side_effect = self.open
        # Simulate a keychain-backed restore with the fixture credential.
        # A new login would pause the grant and invalidate this queued record.
        fresh.vault.memory = dict(self.app.vault.memory)
        fresh.tick()
        self.assertEqual(self.records, [first])
        self.assertIsNone(self.queue.pending())

    def test_bad_ack_cannot_drop_the_pending_item_and_delete_cleans_local_associations(self):
        self.fixture.confirm()
        self.attempt()
        first = self.queue.pending()
        def wrong_ack(request, timeout):
            if request.full_url == URL:
                return io.BytesIO(json.dumps({"version": 1, "id": "0" * 32}).encode())
            return self.open(request, timeout)
        with patch.object(self.cloud.opener, "open", side_effect=wrong_ack):
            self.app.tick()
        self.assertEqual(self.queue.pending(), {**first, "measure": False})
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", self.target),
                         {"active": True, "queued": 1, "delivered": 0, "rejected": 0, "capacityRejected": 0})
        self.assertTrue(self.metric()["queued"])
        with self.app.project_deletion(self.project) as confirm:
            confirm()
        self.assertIsNone(self.queue.pending())
        self.assertFalse(self.metric()["eligible"])

    def test_transition_rollback_does_not_leave_a_pending_message(self):
        self.fixture.confirm()
        with self.assertRaises(RuntimeError), self.services.table.atomic():
            self.attempt()
            self.assertIsNotNone(self.queue.pending())
            raise RuntimeError("cancel this transaction")
        self.assertIsNone(self.queue.pending())
        self.assertFalse(self.metric()["eligible"])

    def test_logout_wrong_account_and_membership_rotation_do_not_publish(self):
        self.fixture.confirm()
        self.attempt()
        self.assertIsNone(MemoryOutbox(self.services, "other").pending())
        self.assertEqual(self.queue.pending()["project"], self.project)
        with patch.object(self.app, "_research_owner", None):
            self.app.tick()
            self.attempt(job="signed_out")
            self.assertFalse(self.metric()["eligible"])
        self.fixture.spaces[0]["membership"] = "b" * 32
        self.app.tick()
        self.assertFalse(self.metric()["eligible"])
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])

    def test_trashed_and_malformed_deliveries_are_not_relayed(self):
        self.fixture.confirm()
        self.attempt()
        entry = self.queue.pending()
        entry["record"]["error"] = "PRIVATE"
        self.services.table.put_item(Item=entry)
        self.app.tick()
        self.attempt(job="other")
        self.services.update_item(self.owner, "PROJECT", self.project, {"trashed": True})
        self.app.tick()
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])

    def test_guest_and_owner_read_require_current_membership_and_validated_reply(self):
        self.fixture.confirm()
        self.attempt()
        self.app.tick()
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        guest = {**self.target, "code": "ABCDEF123456"}
        for target in (guest, self.target):
            self.assertEqual(self.fixture.post(ENDPOINT, target), {"version": 1, "records": self.records})
            self.assertEqual(self.relay[-1], {**target, "action": "memoryList"})
        for invalid in ({"workspace": "personal"}, {"workspace": "all"}, {"code": "000000000000"},
                        {"code": "abcdef123456"}, {"record": {}}, {"action": "memoryAdd"}):
            with self.assertRaises(ApiError):
                self.fixture.post(ENDPOINT, {**guest, **invalid})
        self.records[0]["private"] = "PRIVATE"
        with self.assertRaises(ApiError) as malformed:
            self.fixture.post(ENDPOINT, guest)
        self.assertEqual(malformed.exception.status, 502)
        self.assertNotIn("PRIVATE", str(malformed.exception))
        self.fixture.spaces[0]["id"] = "other"
        with self.assertRaises(ApiError) as denied:
            self.fixture.post(ENDPOINT, guest)
        self.assertEqual(denied.exception.status, 403)

    def test_records_are_a_closed_vocabulary(self):
        row = {"id": "a" * 32, "version": 1, "state": "COMPLETED", "kind": "md",
               "finishedAt": "2026-01-02T12:34:56.987654Z", "metric": {"name": "tempK", "unit": "K", "value": 1, "tolerance": .5}}
        self.assertTrue(valid_record(row))
        for invalid in ({"kind": "scf"}, {"state": "CANCELLED"}, {"version": True}, {"id": "xyz"},
                        {"diagnostic": "free text"}, {"diagnostic": None}, {"finishedAt": "2026-02-31T12:00:00Z"},
                        {"finishedAt": "2026-01-01T12:00:00+02:00"}, {"extra": "PRIVATE"}):
            self.assertFalse(valid_record({**row, **invalid}))
        self.assertFalse(valid_list({"version": 1, "records": [row, row]}))
        self.assertFalse(valid_list({"version": True, "records": [row]}))
        self.assertFalse(valid_list({"version": 1, "records": [row], "token": "PRIVATE"}))


    def test_study_events_are_automatic_minimal_and_immutable(self):
        from backend.local_api.evidence import EvidenceAccess
        from backend.local_api.studies import StudyDriver
        evidence = EvidenceAccess(self.services, self.app, "fixture")
        driver = StudyDriver(self.api, evidence)
        identity = list(evidence.identity(self.project))
        study = dict(identity=identity, project=self.project, id="d"*32, status="completed", events=[{}],
                     spec=dict(metric="tempK", maxJobs=3, question="PRIVATE", values=[10, 30, 40]),
                     attempts=[dict(state="verified", value=v, log="PRIVATE") for v in (1, 2, 3)],
                     reason="cases-complete", analysis=dict(mean=2., standardError=.1))
        for _ in range(2):
            driver.publish_progress(study, "cases-complete")
        entry = self.queue.pending()
        self.assertTrue(self.queue.current(entry))
        entry["record"]["progress"]["measurement"]["value"] = 5.
        self.assertFalse(self.queue.current(entry))
        self.app.tick()
        self.assertIsNone(self.queue.pending())
        record, = self.records
        self.assertEqual(record["progress"]["measurement"], dict(name="tempK", unit="K", value=2., standardError=.1))
        self.assertNotIn("PRIVATE", json.dumps(self.relay))
        self.assertFalse(valid_record({**record, "state": "RUNNING"}))
        self.assertFalse(valid_record({**record, "progress": {**record["progress"], "log":"PRIVATE"}}))
        study.update(reason="collected-with-warnings", events=[{},{}])
        study["attempts"][0]["warning"] = "solver-warning"
        driver.publish_progress(study, study["reason"])
        self.app.tick()
        self.assertNotIn("measurement", self.records[-1]["progress"])

    def test_old_service_defers_events_without_losing_ids_or_blocking_run_delivery(self):
        from backend.local_api.evidence import EvidenceAccess
        identity = list(EvidenceAccess(self.services, self.app, "fixture").identity(self.project))
        summary = dict(kind="claim", state="RECORDED", claim=dict(citation="doi:10.1234/test", level="abstract", text="Result"))
        self.assertTrue(self.app.research_event(identity, self.project, "claim:one", summary))
        original = self.queue.pending()["record"]
        request = self.cloud._json
        def legacy(url, method, payload, *args, **kwargs):
            if url == URL and ("page" in payload or payload.get("record", {}).get("version") == 2):
                raise CloudError(400, "UNSUPPORTED", "Old server")
            return request(url, method, payload, *args, **kwargs)
        with patch.object(self.cloud, "_json", side_effect=legacy):
            self.assertEqual(self.app._memory_list({**self.target,"page":dict(direction="older",cursor="")}),
                             {"version":1,"records":[]})
            self.app.tick()
            self.assertEqual(original, self.queue.pending()["record"])
            self.attempt()
            self.app.tick()
            self.assertEqual([r["version"] for r in self.records], [1])
            self.assertEqual(self.queue.pending()["record"], original)
        self.app._history_retry = 0
        self.app.tick()
        self.assertEqual(self.records[-1], original)
        self.assertIsNone(self.queue.pending())

    def test_claim_cursor_and_reauthorization(self):
        from backend.local_api.evidence import EvidenceAccess
        identity = list(EvidenceAccess(self.services, self.app, "fixture").identity(self.project))
        summary = dict(kind="claim", state="RECORDED", claim=dict(citation="doi:10.1234/test", level="abstract", text="Result"))
        enqueue = lambda ident, event: self.app.research_event(ident, self.project, "claim:opaque", event)
        self.assertFalse(enqueue([self.owner, "other", identity[-1]], summary))
        self.assertFalse(enqueue(identity, {**summary, "excerpt":"PRIVATE"}))
        self.assertFalse(enqueue(identity, {**summary, "claim":{**summary["claim"],"citation":"file:///private"}}))
        self.assertTrue(enqueue(identity, summary))
        record = self.queue.pending()["record"]
        page = dict(version=2, records=[record], pageInfo=dict(older=record["id"], newer="", total=400, bytes=120000))
        self.assertTrue(valid_list(page))
        self.assertFalse(valid_list(dict(version=1,records=[record])))
        self.assertFalse(valid_list({**page, "pageInfo":{**page["pageInfo"],"older":"PRIVATE"}}))
        target = {**self.target, "page":dict(direction="older",cursor="")}
        with patch.object(self.cloud, "_json", return_value=page):
            with patch.object(self.app, "_canvas_authorize", return_value="fake"):
                self.assertEqual(self.app._memory_list(target), page)
        for cursor in ("PRIVATE", None, [], "a"*33):
            with self.assertRaises(CloudError):
                self.app._memory_list({**self.target, "page":dict(direction="older",cursor=cursor)})
        self.fixture.spaces[0]["membership"] = "b" * 32
        self.app.tick()
        self.assertFalse(self.records)
        self.assertIsNone(self.queue.pending())


if __name__ == "__main__":
    unittest.main()
