"""Team attempt summaries. Keep private associations outside the project partition."""
from __future__ import annotations

import hashlib
import math
import re
import secrets
import time
from datetime import datetime, timezone
from typing import Any

from .domain.failure_digest import classify_scientific_failure
from .domain.phynite_core import ApiError
from .domain.project_sync import canonical
from .sqlite_store import unpack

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


def _utc(value: Any) -> datetime | None:
    if not _matches(r"\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z", value):
        return None
    try:
        return datetime.fromisoformat(value[:-1] + "+00:00")
    except ValueError:
        return None


def valid_memory_grant(grant: Any) -> bool:
    return (isinstance(grant, dict) and set(grant) == {"id", "since"}
            and _matches("[a-f0-9]{32}", grant["id"]) and _utc(grant["since"]) is not None)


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
            or _utc(value["finishedAt"]) is None
            or ("diagnostic" in value and value["diagnostic"] not in DIAGNOSTICS)):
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

    def _queue(self, project: str, binding: dict, record: dict, *, job: str) -> None:
        self.table.put_item(Item={"PK": self.pk, "SK": f"{time.time_ns():020d}#{record['id']}",
                                  "project": project, "binding": binding, "record": record, "job": job})

    @staticmethod
    def _kind(kind: str) -> str:
        return {"md": "MD_SIMULATION", "md-analysis": "MD_ANALYSIS"}.get(kind, "CALCULATION")

    def _completion(self, binding: dict, project: str, job: str, kind: str, state: str) -> str | None:
        # Polling can reconcile a terminal job long after it ended. Only the
        # owner's saved job completion can establish when consent applied.
        grant = binding.get("grant")
        if not valid_memory_grant(grant) or not _matches("[A-Za-z0-9_-]{1,96}", job) or kind not in KINDS:
            return None
        owner, job_kind = self.services.owner, self._kind(kind)
        source = self.services.get_item(owner, job_kind, job)
        if (not source or source.get("ownerId") != owner or source.get("projectId") != project
                or source.get("entityType") != job_kind or source.get("id") != job or source.get("status") != state
                or source.get("imported") or source.get("interrupted") or "resultRecovery" in source):
            return None
        completed = _utc(source.get("completedAt"))
        # Same-second timestamps that cannot prove completion after confirmation
        # must fail closed. Do not substitute updatedAt or the attempt timestamp.
        if not completed or not _utc(grant["since"]) < completed <= datetime.now(timezone.utc):
            return None
        return source["completedAt"]

    def current(self, entry: dict) -> bool:
        record = entry["record"]
        return self._completion(entry["binding"], entry["project"], entry.get("job"),
                                record["kind"], record["state"]) == record["finishedAt"]

    def capture(self, binding: dict, kind: str, attempt: dict) -> None:
        # Called in the same SQLite transaction as the new terminal transition.
        # Never enumerate attempts, completed jobs or imported history here.
        project, job = attempt["projectId"], attempt.get("jobId")
        if attempt.get("jobKind") != self._kind(kind):
            return
        state = attempt["status"].upper()
        completed = self._completion(binding, project, job, kind, state)
        if not completed:
            return
        record = {"version": 1, "id": secrets.token_hex(16), "kind": kind,
                  "state": state, "finishedAt": completed}
        if record["state"] == "FAILED":
            record["diagnostic"] = _diagnostic(attempt.get("error"))
        if not valid_record(record):
            return
        self._queue(project, binding, record, job=job)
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
            if self._completion(binding, project, job, kind, "COMPLETED") != receipt["finishedAt"]:
                return skip
            digest = hashlib.sha256(canonical(metric)).hexdigest()
            if digest in receipt["sent"]:
                # Legacy deduplication receipts prove only that a request was made.
                delivery = receipt.get("delivery", {}).get(digest, "unknown")
                return {"eligible": True, "queued": False, "delivery": delivery}
            if len(receipt["sent"]) >= 128:
                return {"eligible": True, "queued": False, "delivery": "full"}
            record = {"version": 1, "id": secrets.token_hex(16), "kind": kind, "state": "COMPLETED",
                      "finishedAt": receipt["finishedAt"], "metric": metric}
            if not valid_record(record):
                return skip
            self._queue(project, binding, record, job=job)
            receipt["sent"].append(digest)
            receipt.setdefault("delivery", {})[digest] = "queued"
            self.table.put_item(Item=receipt)
            return {"eligible": True, "queued": True, "delivery": "queued"}

    def _totals(self, project: str, binding: dict) -> dict:
        key = {"PK": self.pk + "#DELIVERY", "SK": project}
        row = self.table.get_item(Key=key).get("Item")
        if row and row.get("binding") == binding:
            return row
        return {**key, "binding": binding, "delivered": 0, "rejected": 0, "capacityRejected": 0}

    def status(self, project: str, binding: dict) -> dict:
        # Query only the active account's outbox, including pre-upgrade entries.
        with self.table.atomic() as db:
            totals = self._totals(project, binding)
            pending = (unpack(row[0]) for row in db.execute("SELECT value FROM records WHERE pk=?", (self.pk,)))
            queued = sum(1 for row in pending if row.get("project") == project and row.get("binding") == binding)
            return {"queued": queued, **{key: int(totals[key]) for key in ("delivered", "rejected", "capacityRejected")}}

    def settle(self, entry: dict, outcome: str) -> None:
        """Retain only counters and measurement receipts, never remote error text."""
        project, binding = entry["project"], entry["binding"]
        with self.table.atomic():
            removed = self.table.delete_item(Key={"PK": self.pk, "SK": entry["SK"]}, ReturnValues="ALL_OLD")
            if not removed.get("Attributes"):
                return
            totals = self._totals(project, binding)
            totals["delivered" if outcome == "delivered" else "rejected"] += 1
            if outcome == "full":
                totals["capacityRejected"] += 1
            self.table.put_item(Item=totals)
            if entry.get("job") and "metric" in entry["record"]:
                receipt = self.table.get_item(Key=self._job(project, entry["job"])).get("Item")
                digest = hashlib.sha256(canonical(entry["record"]["metric"])).hexdigest()
                if receipt and receipt["binding"] == binding and digest in receipt["sent"]:
                    receipt.setdefault("delivery", {})[digest] = outcome
                    self.table.put_item(Item=receipt)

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
            self.table.delete_item(Key={"PK": self.pk + "#DELIVERY", "SK": project})
            keys = db.execute("SELECT sk FROM records WHERE pk=?", (self.pk,)).fetchall()
            for (key,) in keys:
                entry = self.table.get_item(Key={"PK": self.pk, "SK": key})["Item"]
                if entry.get("project") == project:
                    self.discard(entry)
