"""Reduce retained solver evidence to fixed numeric fields on this device."""
from __future__ import annotations

import hashlib
import json
import math
import re

from .domain.dft_validation import dft_result_error, qe_string_value
from .domain.phynite_core import ApiError
from .domain.result_artifacts import read_result_manifest
from .sqlite_store import StorageError

RY_EV = 13.605693122990  # CODATA 2022, also used by Scientific Compare.
MD_KEYS = ("timePs", "tempK", "pressureBar", "potentialEnergyEv")
QE_STAGES = {"scf": ("scf", "Total energy"), "relax": ("relax", "Structural relaxation")}


def _finite(value) -> bool:
    try:
        return type(value) in (int, float) and math.isfinite(value)
    except OverflowError:
        return False


def valid_result(kind, values) -> bool:
    if not isinstance(values, dict) or not all(_finite(n) for n in values.values()):
        return False
    if kind == "md":
        return set(values) == set(MD_KEYS) and values["timePs"] >= 0 and values["tempK"] >= 0
    return kind in QE_STAGES and set(values) == {"energyEvPerAtom"}


def _qe(manifest, provenance, kind, read, flags):
    stage, calculation = QE_STAGES[kind]
    if manifest.get("calculationType") != calculation or dft_result_error(manifest, calculation):
        return
    summary = manifest["summary"]
    evidence, = summary["stageConvergence"]
    models = provenance["modelIdentity"]
    pw, = [item for item in provenance["solverExecutables"] if item["name"] == "pw.x"]
    if not models or not all(re.fullmatch("[a-f0-9]{64}", item["sha256"]) for item in [pw, *models]):
        return
    paths = ("inputs/relax.in", "inputs/vcrelax.in") if stage == "relax" else ("inputs/scf.in",)
    executed, = [item for item in provenance["executedStructure"] if item["inputFile"] in paths]
    source = read(executed["inputFile"], "input", executed["inputSha256"]).decode()
    mode = evidence["calculationMode"]
    if qe_string_value(source, "CONTROL", "calculation", "scf") != mode:
        return
    output = read(f"logs/{stage}.out", "log").decode(errors="replace")
    if (not re.search(r"^\s*JOB DONE\.", output, re.M)
            or re.search(r"convergence NOT achieved|Error in routine|^\s*!\s+total energy\s*=\s*(?:[*]+|[+-]?(?:inf|nan))",
                         output, re.M | re.I)):
        return
    if re.search(r"floating-point exceptions|IEEE_(?:INVALID_FLAG|DIVIDE_BY_ZERO|OVERFLOW_FLAG|UNDERFLOW_FLAG)"
                 r"|WARNING:\s*integrated charge|\bc_bands:.*eigenvalues not converged", output, re.I):
        flags["diagnostic"] = "solver-warning"
    if evidence.get("execution") == "inherited":
        return
    accuracy = evidence.get("scfAccuracy", {})
    if accuracy.get("source") == "qe-stage-xml":
        xml = f"evidence/{stage}.xml"
        if accuracy.get("xmlPath") != xml:
            return
        read(xml, "evidence", accuracy["xmlSha256"])

    # The solver's own atom count also covers ibrav inputs for which the
    # structure reader retained only the exact input, without inferred sites.
    system, = re.findall(r"^[ \t]*&system\b([^/]*)/", re.sub(r"!.*", "", source), re.I | re.M)
    nat, = re.findall(r"\bnat\s*=\s*([0-9]+)(?=[\s,]|$)", system, re.I)
    count = int(nat)
    # QE prints the system again for the final SCF of a variable-cell run.
    # Never use the preceding ionic step if that final calculation is incomplete.
    sections = re.split(r"^[ \t]*Final scf calculation at the relaxed structure\.[ \t]*\r?$",
                        output, flags=re.I | re.M)
    if len(sections) > (2 if mode == "vc-relax" else 1):
        return
    for section in sections:
        atoms, = re.findall(r"number of atoms/cell\s*=\s*([0-9]+)", section)
        if not count or int(atoms) != count:
            return
    if "atomicNumbers" in executed:
        sites = executed["atomicNumbers"]
        if len(sites) != count or not all(type(n) is int and 1 <= n <= 118 for n in sites):
            return
    elif executed.get("status") != "retained-input-only":
        return

    energies = re.findall(r"^[ \t]*!\s+total energy\s*=\s*([+.\deEdD-]+)\s+Ry\b", sections[-1], re.M)
    energy = summary["totalEnergyRy"]
    if (not energies or not _finite(energy) or evidence["totalEnergyRy"] != energy
            or float(re.sub("[dD]", "e", energies[-1])) != energy):
        return
    return {"energyEvPerAtom": energy * RY_EV / count}


def _md(manifest, provenance, read):
    if manifest.get("kind") != "md-simulation" or provenance.get("timeUnits") != "ps":
        return
    for path in ("data.structure", "in.lammps"):
        read(path, "input")
    source = provenance["source"]
    if not re.fullmatch(r"source\.[a-zA-Z0-9_-]+", source["path"]):
        return
    read(source["path"], "data", source["sha256"])
    version = provenance.get("lammpsVersion")
    if not isinstance(version, str) or version.strip().lower() in ("", "unknown"):
        return
    model = provenance["potential"]
    if model.get("kind") == "builtin":
        if not isinstance(model.get("id"), str) or not model["id"].strip():
            return
    elif not model.get("files") or not all(re.fullmatch("[a-f0-9]{64}", item["sha256"]) for item in model["files"]):
        return
    if json.loads(read("potential-provenance.json", "data")) != model:
        return
    rows = json.loads(read("thermo.json", "data"))
    if (not isinstance(rows, list) or not 0 < len(rows) <= 100000
            or type(manifest["summary"]["thermoSamples"]) is not int or len(rows) != manifest["summary"]["thermoSamples"]
            or any(not _finite(row["timePs"]) or not _finite(row["step"])
                   or (i and row["timePs"] < rows[i-1]["timePs"]) for i, row in enumerate(rows))):
        return
    # A final sample is not an average or an assertion of equilibration.
    return {key: rows[-1][key] for key in MD_KEYS}


def observation(services, job: dict, kind: str, *, study=None) -> dict | None:
    """Do no network I/O. A missing or inconsistent artifact leaves a status only."""
    if not job or not job.get("outputPrefix") or kind not in (*QE_STAGES, "md"):
        return
    try:
        manifest, manifest_sha = read_result_manifest(services, job)
        provenance = manifest["provenance"]
        if manifest.get("status") != "completed" or provenance.get("syntheticData") is not False:
            return

        unspecified = object()
        # Reuse the exact bytes we checked, even if a retained file changes
        # during measurement. Do not cache the structure or trajectory.
        evidence = {}

        def read(path, role, expected=unspecified):
            item, = [row for row in manifest["artifacts"] if row["path"] == path]
            size = item["sizeBytes"]
            if item["role"] != role or type(size) is not int or not 0 < size <= 20 * 1024 * 1024:
                raise ValueError("Invalid artifact")
            key = f"{job['outputPrefix']}/{path}"
            with services.s3.get_object(Bucket=services.bucket, Key=key)["Body"] as body:
                raw = body.read(size + 1)
            digest = hashlib.sha256(raw).hexdigest()
            if len(raw) != size or item["sha256"] != digest or (expected is not unspecified and expected != digest):
                raise ValueError("Mismatched artifact")
            if study is not None:
                if path == "data.structure":
                    evidence[path] = digest
                elif path in ("thermo.json", "in.lammps", "inputs/scf.in", "logs/scf.out"):
                    evidence[path] = raw
            return raw

        flags = {}
        values = _md(manifest, provenance, read) if kind == "md" else _qe(manifest, provenance, kind, read, flags)
        if not valid_result(kind, values):
            return None
        if study is None:
            return {"result": values, **flags}
        from .domain.workflow_compiler import invoke
        if manifest.get("calculationId") != job["id"]:
            return None
        script = evidence["in.lammps" if kind == "md" else "inputs/scf.in"]
        sha = hashlib.sha256(script).hexdigest()
        details = {}
        if kind == "md":
            rows = json.loads(evidence["thermo.json"])
            ovito = provenance.get("ovitoVersion")
            if (not isinstance(ovito, str) or ovito.strip().lower() in ("", "unknown")
                    or provenance.get("positionUnits") != "angstrom"
                    or any(not _finite(value) for row in rows for value in row.values())):
                return None
            sample = invoke("mdMeasurement", [study["metric"], rows, *study["windowPs"], provenance,
                                              script.decode(), sha, study["axis"], study["x"]])
            # Source identity alone cannot establish that a converter produced
            # the same sites, cell and coordinates. Match Scientific Compare.
            sample["invariant"] = json.dumps([evidence["data.structure"], ovito, provenance["positionUnits"],
                                               sample["invariant"]], separators=(",", ":"), ensure_ascii=False)
        else:
            sample = invoke("energyMeasurement", [manifest["summary"], provenance, script.decode(), sha,
                                                study["axis"], study["x"], study.get("referenceCell")])
            details["warnings"] = invoke("checkScfOutput", [evidence["logs/scf.out"].decode(errors="replace"),
                                                          manifest["summary"]["totalEnergyRy"], sample["atoms"]])
        if not _finite(sample["value"]):
            return None
        return {**details, "value": sample["value"], "inputSha256": sha, "manifestSha256": manifest_sha,
                "invariantSha256": hashlib.sha256(sample["invariant"].encode()).hexdigest(),
                "warning": flags.get("diagnostic"), **{k: sample[k] for k in ("seed","count","atoms") if k in sample}}
    except (ApiError, StorageError, OSError, KeyError, AttributeError, ValueError, TypeError, OverflowError, RecursionError):
        return None
