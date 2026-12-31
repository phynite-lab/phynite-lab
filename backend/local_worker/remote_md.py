"""MD-specific staging and independent checks performed on the desktop."""
from __future__ import annotations

import hashlib
import itertools
import json
import math
import re
from pathlib import Path
from typing import Any

SOURCES = (
    "compute/compute_clock.py", "compute/hpc_md.py", "compute/hpc_manifest.py",
    "md_local/runner.py", "md_local/legacy_runner.py", "md_local/source_snapshot.py",
    "md_local/clock.py", "md_local/research_evidence.py",
)


def digest(source: Path | str | bytes) -> str:
    if isinstance(source, Path):
        with source.open("rb") as stream:
            result = hashlib.sha256()
            for block in iter(lambda: stream.read(1024 * 1024), b""):
                result.update(block)
            return result.hexdigest()
    return hashlib.sha256(source.encode() if isinstance(source, str) else source).hexdigest()


def canonical(value: Any) -> str:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False)


def sources() -> dict[str, Path | str]:
    root = Path(__file__).resolve().parents[1]
    return {**{"runners/backend/" + name: root / name for name in SOURCES},
            **{"runners/backend/" + prefix + "__init__.py": "" for prefix in ("", "compute/", "md_local/")}}


def runner_identity() -> str:
    return digest(canonical({name: digest(path) for name, path in sources().items()}))


def qualification_input(identifier: str) -> tuple[dict, dict]:
    # A fixed, very small integration check. No project objects or user models.
    atoms = list(itertools.product((7, 11), repeat=3))
    rows = [f"{i} 1 {x} {y} {z}" for i, (x, y, z) in enumerate(atoms, 1)]
    source = ("Phynite compute-node qualification\n\n8 atoms\n1 atom types\n\n"
              "0 20 xlo xhi\n0 20 ylo yhi\n0 20 zlo zhi\n\nMasses\n\n1 39.948 # Ar\n\n"
              "Atoms # atomic\n\n" + "\n".join(rows) + "\n")
    workflow = {"version": 2, "mode": "guided", "boundaryType": "p p p", "units": "metal",
                "potential": {"kind": "builtin", "id": "lj-generic", "sigmaAngstrom": 3.4,
                              "epsilonEv": 0.0103, "cutoffAngstrom": 8.5},
                "steps": [
                    {"id": "initialize", "name": "Initialize", "kind": "velocity", "enabled": True, "params": {"temperatureK": 70, "velocitySeed": 91823}},
                    {"id": "integrate", "name": "Integrate", "kind": "nve", "enabled": True, "params": {"totalSteps": 10, "timestepFs": 1}},
                ], "output": {"thermoFrequency": 1, "dumpFrequency": 5}}
    payload = {"version": 2, "kind": "md-simulation", "calculationId": identifier, "simulationId": identifier,
               "workflow": workflow, "localSourcePath": "source/argon.data", "localPotentialFiles": [],
               "source": {"filename": "argon.data", "sizeBytes": len(source), "sha256": digest(source)}}
    return payload, stage(payload, {payload["localSourcePath"]: source})


def stage(payload: dict, files: dict) -> dict:
    if payload.get("kind") != "md-simulation" or payload.get("version") != 2:
        raise ValueError("Remote MD requires a version 2 simulation")
    workflow = payload["workflow"]
    if workflow.get("manualBody") or workflow.get("mode") not in {"simple", "guided"} or any(
            s.get("directives") for s in workflow["steps"]):
        raise ValueError("Only generated, structured LAMMPS commands can run on a cluster")
    if "mdRunnerSha256" in payload and payload["mdRunnerSha256"] != runner_identity():
        raise ValueError("The MD runner changed. Qualify this profile again.")
    # Only the exact input, reviewed source and potential files may cross SSH.
    prepared = {key: payload[key] for key in ("version", "kind", "calculationId", "simulationId", "localSourcePath",
                "workflow", "localPotentialFiles", "potentialAsset", "mdEnvironmentSha256") if key in payload}
    staged = {"input.json": canonical(prepared), **sources()}
    inventory = [{**payload["source"], "path": payload["localSourcePath"]}, *payload["localPotentialFiles"]]
    if (not payload["localSourcePath"].startswith("source/")
            or any(not entry["path"].startswith("potential/") for entry in payload["localPotentialFiles"])):
        raise ValueError("Unexpected source or potential location")
    for item in inventory:
        name = item["path"]
        if not re.fullmatch(r"(?:potential|source)/[a-zA-Z0-9_.-]+", name) or name.split("/")[1] in (".", ".."):
            raise ValueError("Invalid MD input path")
        if name in staged or digest(files[name]) != item["sha256"]:
            raise ValueError("The source or potential changed before transfer")
        staged[name] = files[name]
    staged["staged.json"] = canonical({name: digest(value) for name, value in staged.items()})
    return staged


def verify(directory: Path, payload: dict, receipt: dict) -> dict:
    from backend.md_local import runner

    result = json.loads((directory / "result.json").read_text())
    if (result.get("kind") != "md-simulation" or result.get("version") != 2 or result.get("status") != "completed"
            or result.get("calculationId") != payload["calculationId"] or payload["calculationId"] != receipt["calculationId"]):
        raise ValueError("Simulation identity or outcome mismatch")
    info = json.loads((directory / "cluster.json").read_text())
    actual, environment = info["actual"], info["environment"]
    requested = receipt["allocation"]
    ranks = requested["nodes"] * requested["ranksPerNode"]
    if (info["profileSha256"] != receipt["profileSha256"] or info["inputSha256"] != receipt["inputSha256"]
            or actual["jobNumber"] != receipt["schedulerJobId"].split(".")[0]
            or actual["nodes"] != requested["nodes"] or actual["ranks"] != ranks
            or actual.get("cpusPerTask", 1) != 1
            or actual.get("memoryMiBPerNode", requested["memoryMiBPerNode"]) < requested["memoryMiBPerNode"]
            or info["environmentSha256"] != digest(canonical(environment))
            or payload.get("mdEnvironmentSha256", info["environmentSha256"]) != info["environmentSha256"]):
        raise ValueError("Unverified compute node, input, allocation or profile")
    if not all(re.fullmatch("[a-f0-9]{64}", environment[k]) for k in ("pythonSha256", "lammpsSha256", "mpiSha256", "modulesSha256")):
        raise ValueError("Incomplete compute node inventory")
    provenance = result["provenance"]
    if (provenance["syntheticData"] is not False or provenance["executionMode"] != "remote-hpc"
            or provenance["executionLaunch"]["mpiRanks"] != ranks
            or provenance["executionLaunch"]["hpcAllocation"]["maximumRanks"] != ranks
            or provenance["executionLaunch"]["childTimeoutSeconds"] != requested["wallSeconds"]
            or provenance["executionLaunch"]["hpcAllocation"]["scheduler"] != receipt["scheduler"]
            or provenance["source"]["sha256"] != payload["source"]["sha256"]
            or provenance["source"]["executionBoundary"] != payload["workflow"]["boundaryType"]
            or provenance["timeUnits"] != "ps" or provenance["positionUnits"] != "angstrom"
            or provenance["lammpsVersion"] == "unknown" or provenance["ovitoVersion"] != environment["ovito"]):
        raise ValueError("MD provenance differs from the approved calculation")
    paths = {}
    for artifact in result["artifacts"]:
        name = artifact["path"]
        path = directory / name
        if (not re.fullmatch(r"[A-Za-z0-9_./-]+", name) or name in paths or path.is_symlink()
                or not path.resolve().is_relative_to(directory.resolve()) or not path.is_file()
                or path.stat().st_size != artifact["sizeBytes"] or digest(path) != artifact["sha256"]):
            raise ValueError("An MD artifact did not match its scientific checksum")
        paths[name] = artifact["sha256"]
    if (not {"log.lammps", "in.lammps", "data.structure", "thermo.json", "time-history.json", "source-identity.json",
            "workflow-data.json", "trajectory.lammpstrj", "potential-provenance.json"} <= set(paths)
            or paths.get(provenance["source"]["path"]) != payload["source"]["sha256"]
            or paths["trajectory.lammpstrj"] != result["trajectoryArtifact"]["sha256"]):
        raise ValueError("Missing simulation artifacts or mismatched source")
    identity = json.loads((directory / "source-identity.json").read_text())
    mapping = identity["executedParticleTypes"]
    if (identity["sourceSha256"] != payload["source"]["sha256"]
            or [row["typeId"] for row in mapping] != list(range(1, len(mapping) + 1))
            or any(not math.isfinite(row["massAmu"]) or row["massAmu"] <= 0 for row in mapping)
            or identity["lammpsDataCellFormat"] not in {"orthogonal", "general-triclinic"}):
        raise ValueError("Invalid atom type, mass or source identity")
    script, expected_model = runner.generate_workflow_lammps_input(
        payload["workflow"], type_names=[row["element"] for row in mapping],
        potential_asset=payload.get("potentialAsset"), type_masses=[row["massAmu"] for row in mapping],
        source_orthogonal=identity["lammpsDataCellFormat"] == "orthogonal")
    if digest(script) != paths["in.lammps"] or provenance["potential"] != expected_model:
        raise ValueError("The executed LAMMPS input or model differs from the approved configuration")
    workflow = json.loads((directory / "workflow-data.json").read_text())
    stages = [(s["id"], s["kind"]) for s in payload["workflow"]["steps"] if s["enabled"]]
    if (result["workflow"] != workflow or workflow["mode"] != payload["workflow"]["mode"]
            or [(s["id"], s["kind"]) for s in workflow["stages"]] != stages
            or any(s["data"] not in paths for s in workflow["stages"])):
        raise ValueError("The returned workflow does not match the approved stages")
    model = provenance["potential"]
    selection = payload["workflow"]["potential"]
    if model != json.loads((directory / "potential-provenance.json").read_text()) or model["kind"] != selection["kind"]:
        raise ValueError("Unverified potential provenance")
    if model["kind"] == "project":
        asset = payload["potentialAsset"]
        if (model["assetId"] != selection["assetId"] or model["typeMapping"] != [t["element"] for t in mapping]
                or any(model.get(k) != asset.get(k) for k in ("family", "license", "citation", "elements", "libraryElementOrder"))
                or any(paths.get("potential/" + f["filename"]) != f["sha256"] for f in asset["files"])):
            raise ValueError("The project potential, license, element mapping or file identity changed")
    elif any(model.get(key) != value for key, value in selection.items()):
        raise ValueError("Lennard-Jones parameters differ from the submitted input")
    log = (directory / "log.lammps").read_text(errors="replace")
    grids = re.findall(r"(\d+) by (\d+) by (\d+) MPI processor grid", log)
    if not grids or any(math.prod(map(int, grid)) != ranks for grid in grids):
        raise ValueError("LAMMPS did not report the requested MPI processor grid")
    runner.validate_finite_thermo(log)
    history = runner.parse_clock(log)
    clock = json.loads((directory / "time-history.json").read_text())
    if not history or clock["operations"] != history or clock["units"] != "ps":
        raise ValueError("Time history does not match the retained solver log")
    samples = json.loads((directory / "thermo.json").read_text())
    parsed = runner.parse_thermo(log)
    for sample in parsed:
        sample["timePs"] = runner.physical_time(sample["timePs"], sample["step"], history)
    if parsed != samples:
        raise ValueError("Thermodynamic evidence differs from the retained solver log")
    if (not samples or len(samples) != result["summary"]["thermoSamples"] or result["summary"]["atoms"] < 1
            or any(not all(type(value) in (float, int) and math.isfinite(value) for value in row.values())
                   or row["timePs"] < 0 or row["tempK"] < 0 for row in samples)):
        raise ValueError("Missing or invalid thermodynamic evidence")
    if "mdEnvironmentSha256" not in payload:
        if (result["summary"]["atoms"] != 8 or not math.isclose(samples[-1]["timePs"], 0.01, abs_tol=1e-10)
                or len(samples) < 11 or not math.isclose(samples[0]["tempK"], 70, abs_tol=1e-5)):
            raise ValueError("The argon integration check did not finish its requested interval")
    return info
