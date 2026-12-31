"""Run the reviewed MD sources on a scheduled allocation and attest to the environment.

This entry point is staged with the job. Never import a project module or read
SSH credentials. An MD qualification uses the same runner as a production job.
"""
from __future__ import annotations

import hashlib
import json
import os
import platform
import re
import shutil
import subprocess
import sys
from pathlib import Path


def sha(path: Path) -> str:
    with path.open("rb") as stream:
        digest = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
        return digest.hexdigest()


def allocated(scheduler: str) -> dict:
    if scheduler == "slurm":
        allocation = {"ranks": int(os.environ["SLURM_NTASKS"]), "nodes": int(os.environ["SLURM_JOB_NUM_NODES"])}
        for name, field in (("SLURM_CPUS_PER_TASK", "cpusPerTask"), ("SLURM_MEM_PER_NODE", "memoryMiBPerNode")):
            if name in os.environ:
                allocation[field] = int(os.environ[name])
        job = os.environ["SLURM_JOB_ID"]
    elif scheduler == "pbs":
        # Hostnames never enter evidence. Count slots in the private PBS node file.
        hosts = Path(os.environ["PBS_NODEFILE"]).read_text().split()
        allocation = {"ranks": len(hosts), "nodes": len(set(hosts))}
        job = os.environ["PBS_JOBID"]
    else:
        raise ValueError("Unsupported scheduler")
    if not re.fullmatch(r"\d+(?:\.[a-zA-Z0-9_.-]+)?", job):
        raise ValueError("Invalid scheduler allocation")
    allocation["jobNumber"] = job.split(".")[0]
    if allocation["ranks"] != int(os.environ["PHYNITE_VCPUS"]) or allocation["nodes"] != int(os.environ["PHYNITE_HPC_NODES"]):
        raise ValueError("Selected ranks or nodes differ from the actual allocation")
    return allocation


def run() -> None:
    root = Path.cwd()
    index = root / "staged.json"
    if sha(index) != os.environ["PHYNITE_INPUT_SHA256"]:
        raise ValueError("Staging inventory mismatch")
    for name, checksum in json.loads(index.read_text()).items():
        path = root / name
        if path.is_symlink() or not path.resolve().is_relative_to(root) or sha(path) != checksum:
            raise ValueError("Staged input checksum mismatch")
    data = json.loads((root / "input.json").read_text())
    if data["calculationId"] != os.environ["PHYNITE_CALCULATION_ID"] or data["kind"] != "md-simulation":
        raise ValueError("The staged simulation identity changed")
    if data["workflow"].get("manualBody") or data["workflow"].get("mode") not in {"simple", "guided"}:
        raise ValueError("Custom LAMMPS commands require the isolated local runtime")
    allocation = allocated(os.environ["PHYNITE_HPC_SCHEDULER"])
    binary = shutil.which("lmp") or shutil.which("lammps")
    launcher = shutil.which(json.loads(os.environ["PHYNITE_MPI_LAUNCHER"])[0])
    if not binary or not launcher:
        raise ValueError("LAMMPS or MPI is unavailable on the compute node")
    os.environ.setdefault("QT_QPA_PLATFORM", "offscreen")
    import numpy
    import ovito
    environment = {
        "architecture": platform.machine(), "python": platform.python_version(),
        "pythonSha256": sha(Path(sys.executable)), "lammpsSha256": sha(Path(binary)),
        "mpiSha256": sha(Path(launcher)), "ovito": ovito.version_string, "numpy": numpy.__version__,
        "modulesSha256": hashlib.sha256(os.environ.get("LOADEDMODULES", "").encode()).hexdigest(),
    }
    identity = hashlib.sha256(json.dumps(environment, sort_keys=True, separators=(",", ":")).encode()).hexdigest()
    qualification = os.environ["PHYNITE_MD_MODE"] == "qualification"
    if not qualification and data["mdEnvironmentSha256"] != identity:
        raise ValueError("The compute node environment changed. Qualify this profile again.")
    if qualification:
        help_text = subprocess.run([binary, "-h"], stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                   timeout=30, text=True, check=True).stdout
        if not 0 < len(help_text) < 1_048_576:
            raise ValueError("Invalid LAMMPS style inventory")
    # Only the checksum-verified source tree is added, never the working directory.
    sys.path.insert(0, str(root / "runners"))
    from backend.md_local import runner
    runner.run()
    results = root / "results"
    if qualification:
        (results / "lammps-help.txt").write_text(help_text)
    evidence = {
        "environment": environment, "environmentSha256": identity, "actual": allocation,
        "inputSha256": os.environ["PHYNITE_INPUT_SHA256"],
        "profileSha256": os.environ["PHYNITE_HPC_PROFILE_SHA256"],
    }
    (results / "cluster.json").write_text(json.dumps(evidence, sort_keys=True, allow_nan=False))


if __name__ == "__main__":
    run()
