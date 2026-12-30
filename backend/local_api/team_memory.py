"""Team attempt summaries. Keep private associations outside the project partition."""
from __future__ import annotations

import hashlib
import math
import re
import secrets
import time
from datetime import datetime
from typing import Any

from .domain.failure_digest import classify_scientific_failure
from .domain.phynite_core import ApiError
from .domain.project_sync import canonical

KINDS = ("scf", "relax", "bands", "dos", "phonon", "btp2", "md", "md-analysis")
DIAGNOSTICS = ("not-completed", "not-converged", "missing-evidence", "incompatible", "stale",
               "missing-model", "scheduler", "isolation", "memory", "walltime", "unverified")
METRICS = {
    "scf": {"energy": "eV/atom"}, "relax": {"energy": "eV/atom"},
    "md": {"tempK": "K", "pressureBar": "bar", "potentialEnergyEv": "eV"},
}
BASE = {"version", "id", "kind", "state", "finishedAt"}


def _matches(pattern: str, value: Any) -> bool:
    return isinstance(value, str) and re.fullmatch(pattern, value, re.ASCII) is not None


def valid_binding(row: Any) -> bool:
    return (isinstance(row, dict) and set(row) == {"workspace", "code", "membership"}
            and _matches("[a-f0-9]{32}", row["membership"])
            and _matches("[A-F0-9]{12}", row["code"]) and row["code"] != "000000000000"
            and _matches("[a-z0-9]+(?:-[a-z0-9]+)*", row["workspace"])
            and row["workspace"] not in ("personal", "all") and 3 <= len(row["workspace"]) <= 48)


def valid_metric(kind: str, metric: Any) -> bool:
    if (not isinstance(metric, dict) or set(metric) != {"name", "unit", "value", "tolerance"}
            or not isinstance(metric["name"], str) or not isinstance(metric["unit"], str)
            or METRICS.get(kind, {}).get(metric["name"]) != metric["unit"]):
        return False
    try:
        return (all(type(metric[k]) in (int, float) and math.isfinite(metric[k]) for k in ("value", "tolerance"))
                and metric["tolerance"] > 0)
    except OverflowError:
        return False


def valid_record(value: Any) -> bool:
    if (not isinstance(value, dict) or not BASE <= set(value) <= BASE | {"diagnostic", "metric"}
            or type(value["version"]) is not int or value["version"] != 1
            or not _matches("[a-f0-9]{32}", value["id"]) or value["kind"] not in KINDS
            or value["state"] not in ("COMPLETED", "FAILED", "CANCELLED")
            or not _matches(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z", value["finishedAt"])
            or ("diagnostic" in value and value["diagnostic"] not in DIAGNOSTICS)):
        return False
    try:
        datetime.fromisoformat(value["finishedAt"][:-1] + "+00:00")
    except ValueError:
        return False
    return "metric" not in value or (value["state"] == "COMPLETED" and valid_metric(value["kind"], value["metric"]))


def valid_list(value: Any) -> bool:
    if (not isinstance(value, dict) or set(value) != {"version", "records"}
            or type(value["version"]) is not int or value["version"] != 1):
        return False
    rows = value["records"]
    return (isinstance(rows, list) and len(rows) <= 128 and all(valid_record(item) for item in rows)
            and len({item["id"] for item in rows}) == len(rows))


def _diagnostic(reason: Any) -> str:
    text = reason[:4000] if isinstance(reason, str) else ""
    category = classify_scientific_failure(text)
    if category == "OUT_OF_MEMORY":
        return "memory"
    if category == "SCF_CONVERGENCE" or re.search(r"not converged|convergence not achieved", text, re.I):
        return "not-converged"
    if category == "MISSING_PSEUDOPOTENTIAL" or re.search(r"missing potential|model file", text, re.I):
        return "missing-model"
    if re.search(r"wall.?time|time limit|timed? out", text, re.I):
        return "walltime"
    if re.search(r"isolation|sandbox", text, re.I):
        return "isolation"
    if re.search(r"\b(slurm|pbs|sbatch|qsub|scheduler)\b", text, re.I):
        return "scheduler"
    return "not-completed"


class MemoryOutbox:
    """A transactional delivery queue and per-job receipts, scoped to this account."""

    def __init__(self, services: Any, account: str):
        self.services, self.table = services, services.table
        self.pk = "LOCAL#MEMORY#" + services.owner + "#" + account

    def _job(self, project: str, job: str) -> dict:
        return {"PK": self.pk + "#JOB#" + project, "SK": job}

    def _queue(self, project: str, binding: dict, record: dict) -> None:
        self.table.put_item(Item={"PK": self.pk, "SK": f"{time.time_ns():020d}#{record['id']}",
                                  "project": project, "binding": binding, "record": record})

    def capture(self, binding: dict, kind: str, attempt: dict) -> None:
        # Called in the same SQLite transaction as the new terminal transition.
        # Never enumerate attempts, completed jobs or imported history here.
        project, job = attempt["projectId"], attempt.get("jobId")
        if job:
            job_kind = {"md": "MD_SIMULATION", "md-analysis": "MD_ANALYSIS"}.get(kind, "CALCULATION")
            if attempt.get("jobKind") != job_kind or not _matches("[A-Za-z0-9_-]{1,96}", job):
                return
            owner = self.services.owner
            source = self.services.get_item(owner, job_kind, job)
            if (not source or source.get("ownerId") != owner or source.get("projectId") != project
                    or source.get("id") != job):
                return
        record = {"version": 1, "id": secrets.token_hex(16), "kind": kind,
                  "state": attempt["status"].upper(), "finishedAt": attempt["updatedAt"]}
        if record["state"] == "FAILED":
            record["diagnostic"] = _diagnostic(attempt.get("error"))
        if not valid_record(record):
            return
        self._queue(project, binding, record)
        if record["state"] == "COMPLETED" and kind in METRICS and job:
            key = self._job(project, job)
            if not self.table.get_item(Key=key):
                self.table.put_item(Item={**key, "binding": binding, "kind": kind, "finishedAt": record["finishedAt"], "sent": []})

    def metric(self, project: str, job: str, binding: dict, metric: Any) -> dict:
        # Only a newly captured completion can grant metric eligibility. There is
        # no browser-supplied timestamp, state, node kind, workspace or relay ID.
        skip = {"eligible": False, "queued": False}
        with self.table.atomic():
            receipt = self.table.get_item(Key=self._job(project, job)).get("Item")
            if not receipt or receipt["binding"] != binding:
                return skip
            kind = receipt["kind"]
            if not valid_metric(kind, metric):
                raise ApiError(400, "Check the metric, units and tolerance.", "MEMORY_INVALID")
            owner = self.services.owner
            execution = self.services.get_item(owner, "MD_SIMULATION" if kind == "md" else "CALCULATION", job)
            if (not execution or execution.get("ownerId") != owner or execution.get("projectId") != project
                    or execution.get("status") != "COMPLETED" or execution.get("id") != job):
                return skip
            digest = hashlib.sha256(canonical(metric)).hexdigest()
            if digest in receipt["sent"]:
                return {"eligible": True, "queued": False}
            if len(receipt["sent"]) >= 128:
                raise ApiError(409, "The comparison limit was reached.", "MEMORY_FULL")
            record = {"version": 1, "id": secrets.token_hex(16), "kind": kind, "state": "COMPLETED",
                      "finishedAt": receipt["finishedAt"], "metric": metric}
            if not valid_record(record):
                return skip
            self._queue(project, binding, record)
            receipt["sent"].append(digest)
            self.table.put_item(Item=receipt)
            return {"eligible": True, "queued": True}

    def pending(self) -> dict | None:
        # Indexed lookup instead of scanning the project store on each idle tick.
        with self.table.atomic() as db:
            row = db.execute("SELECT sk FROM records WHERE pk=? ORDER BY sk LIMIT 1", (self.pk,)).fetchone()
            return self.table.get_item(Key={"PK": self.pk, "SK": row[0]})["Item"] if row else None

    def discard(self, entry: dict) -> None:
        self.table.delete_item(Key={"PK": self.pk, "SK": entry["SK"]})

    def forget(self, project: str) -> None:
        with self.table.atomic() as db:
            db.execute("DELETE FROM records WHERE pk=?", (self.pk + "#JOB#" + project,))
            keys = db.execute("SELECT sk FROM records WHERE pk=?", (self.pk,)).fetchall()
            for (key,) in keys:
                entry = self.table.get_item(Key={"PK": self.pk, "SK": key})["Item"]
                if entry.get("project") == project:
                    self.discard(entry)
