"""Team attempt summaries. Keep private associations outside the project partition."""
from __future__ import annotations

import hashlib
import math
import re
import secrets
import time
import unicodedata
from datetime import datetime, timezone
from typing import Any

from .domain.failure_digest import classify_scientific_failure
from .domain.phynite_core import ApiError
from .domain.project_sync import canonical
from .domain.project_workflow import DFT_TYPES, JOB_KINDS
from .sqlite_store import unpack
from .team_observation import observation, valid_result

KINDS = ("scf", "relax", "bands", "dos", "phonon", "btp2", "md", "md-analysis")
DIAGNOSTICS = ("not-completed", "not-converged", "missing-evidence", "incompatible", "stale",
               "missing-model", "atom-overlap", "md-instability", "scheduler", "isolation", "memory", "walltime", "unverified", "solver-warning")
METRICS = {
    "scf": {"energy": "eV/atom"}, "relax": {"energy": "eV/atom"},
    "md": {"tempK": "K", "pressureBar": "bar", "potentialEnergyEv": "eV"},
}
BASE = {"version", "id", "kind", "state", "finishedAt"}


def job_kind(job: dict) -> str | None:
    """Only accept the workflow vocabulary, never the user's run name or label."""
    entity = job.get("entityType")
    if entity == "CALCULATION":
        return next((k for k in KINDS if k in DFT_TYPES and DFT_TYPES[k] == job.get("calculationType")), None)
    return next((k for k in KINDS if k in JOB_KINDS and JOB_KINDS[k] == entity), None)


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


EVENT_REASONS = ("approved", "measured", "paused", "resumed", "review-warnings", "user-stop", "access-revoked",
                 "case-failed", "duration-limit", "wall-limit", "review-required", "within-tolerance", "job-limit",
                 "cases-complete", "collected-with-warnings", "missing-evidence", "duplicate-seed", "unordered")
CITATION = r"(?:doi:10\.\d{4,9}/[A-Za-z0-9._:;()+/-]{1,220}|arXiv:(?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?/\d{7})(?:v\d{1,3})?)"


def valid_claim(claim: Any, *, local=False) -> bool:
    if not isinstance(claim, dict) or set(claim) != {"text", "citation", "level"}:
        return False
    text = claim["text"]
    return (isinstance(text, str) and bool(text.strip()) and len(text) <= 320
            and not any(unicodedata.category(c) in ("Cc", "Cf", "Cs") for c in text)
            and claim["level"] in ("metadata", "abstract", "full-text")
            and ((local and claim["citation"] == "") or (_matches(CITATION, claim["citation"]) and len(claim["citation"]) <= 240)))


def _finite(value: Any) -> bool:
    return type(value) in (float, int) and abs(value) <= 1.7976931348623157e308 and math.isfinite(value)


def valid_event(record: dict) -> bool:
    if not _matches("[a-f0-9]{32}", record.get("id")) or not _utc(record.get("finishedAt")):
        return False
    if record.get("kind") == "claim":
        return (set(record) == BASE | {"claim"} and record["state"] == "RECORDED" and valid_claim(record["claim"]))
    if (record.get("kind") != "study" or set(record) != BASE | {"progress"}
            or record["state"] not in ("RUNNING", "PAUSED", "STOPPING", "COMPLETED", "STOPPED")):
        return False
    p = record["progress"]
    keys = {"studyId", "measured", "limit", "reason"}
    if (not isinstance(p, dict) or not keys <= set(p) <= keys | {"measurement"}
            or not _matches("[a-f0-9]{32}", p["studyId"]) or p["reason"] not in EVENT_REASONS
            or type(p["limit"]) is not int or not 1 <= p["limit"] <= 32
            or type(p["measured"]) is not int or not 0 <= p["measured"] <= p["limit"]):
        return False
    if "measurement" not in p:
        return True
    m = p["measurement"]
    fields = {"name", "unit", "value"}
    if (record["state"] != "COMPLETED" or not p["measured"] or p["reason"] == "collected-with-warnings"
            or not isinstance(m, dict) or not fields <= set(m) <= fields | {"standardError"}
            or not isinstance(m["name"], str) or not isinstance(m["unit"], str) or not _finite(m["value"])
            or (METRICS["scf"] | METRICS["md"]).get(m["name"]) != m["unit"]
            or (m["name"] == "tempK" and m["value"] < 0)):
        return False
    return ("standardError" not in m or (p["measured"] >= 3 and m["name"] != "energy"
            and _finite(m["standardError"]) and m["standardError"] >= 0))


def valid_page(page: Any) -> bool:
    return (isinstance(page, dict) and set(page) == {"direction", "cursor"} and page["direction"] in ("older", "newer")
            and ((page["direction"] == "older" and page["cursor"] == "") or _matches("[a-f0-9]{32}", page["cursor"])))


def valid_record(value: Any) -> bool:
    if isinstance(value, dict) and type(value.get("version")) is int and value["version"] == 2:
        return valid_event(value)
    if (not isinstance(value, dict) or not BASE <= set(value) <= BASE | {"diagnostic", "metric", "result", "sourceId"}
            or type(value["version"]) is not int or value["version"] != 1
            or not _matches("[a-f0-9]{32}", value["id"]) or value["kind"] not in KINDS
            or value["state"] not in ("COMPLETED", "FAILED", "CANCELLED")
            or _utc(value["finishedAt"]) is None
            or ("diagnostic" in value and value["diagnostic"] not in DIAGNOSTICS)):
        return False
    if "sourceId" in value and ("metric" not in value or "diagnostic" in value
                                or not _matches("[a-f0-9]{32}", value["sourceId"]) or value["id"] == value["sourceId"]):
        return False
    if "result" in value:
        return (value["state"] == "COMPLETED" and "metric" not in value
                and ("diagnostic" not in value or (value["kind"] in ("scf", "relax") and value["diagnostic"] == "solver-warning"))
                and valid_result(value["kind"], value["result"]))
    if value.get("diagnostic") == "solver-warning":
        return False
    return "metric" not in value or (value["state"] == "COMPLETED" and valid_metric(value["kind"], value["metric"]))


def valid_list(value: Any) -> bool:
    if not isinstance(value, dict) or type(value.get("version")) is not int:
        return False
    rows = value.get("records")
    if (not isinstance(rows, list) or len(rows) > 128 or not all(valid_record(item) for item in rows)
            or len({item["id"] for item in rows}) != len(rows)):
        return False
    if value["version"] == 1:
        return set(value) == {"version", "records"} and all(item["version"] == 1 for item in rows)
    page = value.get("pageInfo")
    return (value["version"] == 2 and set(value) == {"version", "records", "pageInfo"} and len(rows) <= 64
            and isinstance(page, dict) and set(page) == {"older", "newer", "total", "bytes"}
            and type(page["total"]) is int and len(rows) <= page["total"] < 2**53
            and type(page["bytes"]) is int and 0 <= page["bytes"] < 2**53
            and page["older"] in ("", rows[-1]["id"] if rows else "")
            and page["newer"] in ("", rows[0]["id"] if rows else ""))


def _diagnostic(reason: Any) -> str:
    text = reason[:4000] if isinstance(reason, str) else ""
    category = classify_scientific_failure(text)
    if category == "ATOM_OVERLAP":
        return "atom-overlap"
    if category == "MD_INSTABILITY":
        return "md-instability"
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
        # Leave the chronological key and opaque ID intact. Only new event
        # types need a discriminator during a rolling Worker upgrade.
        marker = "v2#" if record["version"] == 2 else ""
        self.table.put_item(Item={"PK": self.pk, "SK": f"{time.time_ns():020d}#{marker}{record['id']}",
                                  "project": project, "binding": binding, "record": record, "job": job,
                                  "measure": record["state"] == "COMPLETED" and record["kind"] in METRICS
                                             and "metric" not in record})

    @staticmethod
    def _kind(kind: str) -> str:
        return JOB_KINDS.get(kind, "CALCULATION")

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

    def event(self, binding: dict, project: str, source: str, summary: dict) -> bool:
        """Write a closed event and a receipt in the same transaction as its local source."""
        grant = binding.get("grant")
        if not valid_memory_grant(grant):
            return False
        now = datetime.now(timezone.utc)
        if now <= _utc(grant["since"]):
            return False
        key = {"PK": self.pk + "#EVENT#" + project, "SK": source}
        record = {**summary, "version": 2, "finishedAt": now.isoformat().replace("+00:00", "Z"),
                  "id": secrets.token_hex(16)}
        if not valid_record(record):
            return False
        with self.table.atomic():
            if self.table.get_item(Key=key):
                return False
            self.table.put_item(Item={**key, "digest": hashlib.sha256(canonical([binding, record])).hexdigest()})
            self._queue(project, binding, record, job=source)
            return True

    def current(self, entry: dict) -> bool:
        record = entry["record"]
        if record.get("version") == 2:
            key = {"PK": self.pk + "#EVENT#" + entry["project"], "SK": entry.get("job")}
            grant = entry["binding"].get("grant")
            return (isinstance(key["SK"], str) and valid_memory_grant(grant)
                    and _utc(grant["since"]) < _utc(record["finishedAt"]) <= datetime.now(timezone.utc)
                    and self.table.get_item(Key=key).get("Item", {}).get("digest")
                    == hashlib.sha256(canonical([entry["binding"], record])).hexdigest())
        return self._completion(entry["binding"], entry["project"], entry.get("job"),
                                record["kind"], record["state"]) == record["finishedAt"]

    def prepare(self, entry: dict) -> bool:
        """Read evidence outside the workflow transaction. Freeze the first
        payload before sending so retries cannot change the meaning of an id.
        Older status-only queue entries must never gain measurements."""
        record = entry["record"]
        if not entry.get("measure") and "result" not in record:
            return True
        job = self.services.get_item(self.services.owner, self._kind(record["kind"]), entry["job"])
        values = observation(self.services, job, record["kind"])
        if "result" in record:
            return bool(values and record["result"] == values["result"] and record.get("diagnostic") == values.get("diagnostic"))
        with self.table.atomic():
            key = {"PK": self.pk, "SK": entry["SK"]}
            if self.table.get_item(Key=key).get("Item") != entry:
                return False
            entry["measure"] = False
            if values:
                record.update(values)
            self.table.put_item(Item=entry)
        return True

    def capture(self, binding: dict, kind: str, project: str, entity: str | None,
                job: str | None, state: str, error: Any) -> bool:
        # A worker can finish before the workflow next polls, or run without
        # a workflow. Both paths share one receipt in the same SQLite transaction.
        if not job or entity != self._kind(kind):
            return False
        completed = self._completion(binding, project, job, kind, state)
        if not completed:
            return False
        key = self._job(project, job)
        if self.table.get_item(Key=key):
            return False
        record = {"version": 1, "id": secrets.token_hex(16), "kind": kind,
                  "state": state, "finishedAt": completed}
        if record["state"] == "FAILED":
            record["diagnostic"] = _diagnostic(error)
        if not valid_record(record):
            return False
        self._queue(project, binding, record, job=job)
        receipt = {**key, "sourceId": record["id"]}
        if state == "COMPLETED" and kind in METRICS:
            receipt.update(binding=binding, kind=kind, finishedAt=completed, sent=[])
        self.table.put_item(Item=receipt)
        return True

    def _check_proof(self, project, job, binding, metric, proof) -> bool:
        # Recompute outside the write transaction. The two digests and sampling
        # interval are local verification inputs and never leave this computer.
        receipt = self.table.get_item(Key=self._job(project, job)).get("Item")
        if not receipt or receipt.get("binding") != binding:
            return False
        kind = receipt["kind"]
        window = proof.get("windowPs")
        if (kind not in ("scf", "md") or not valid_metric(kind, metric)
                or set(proof) != {"inputSha256", "manifestSha256", "windowPs"}
                or not all(_matches("[a-f0-9]{64}", proof[k]) for k in ("inputSha256", "manifestSha256"))
                or (kind == "scf" and window is not None)
                or (kind == "md" and not (isinstance(window, list) and len(window) == 2
                                            and all(map(_finite, window)) and 0 <= window[0] < window[1]))):
            raise ApiError(400, "Check the comparison evidence.", "MEMORY_INVALID")
        source = self.services.get_item(self.services.owner, self._kind(kind), job)
        sample = source and source.get("projectId") == project and observation(self.services, source, kind,
            study={"metric": metric["name"], "axis": "", "x": None, "windowPs": window})
        if (not sample or sample.get("warning") or sample.get("warnings") or sample["value"] != metric["value"]
                or any(proof[key] != sample[key] for key in ("inputSha256", "manifestSha256"))):
            raise ApiError(409, "Recheck the retained measurement in Compare.", "MEMORY_STALE")
        return True

    def metric(self, project: str, job: str, binding: dict, metric: Any, *, proof=None) -> dict:
        # Only a newly captured completion can grant metric eligibility. There is
        # no browser-supplied timestamp, state, node kind, workspace or relay ID.
        skip = {"eligible": False, "queued": False}
        # 0.1.39 sends only the original metric.
        if proof is not None and not self._check_proof(project, job, binding, metric, proof):
            return skip
        with self.table.atomic():
            receipt = self.table.get_item(Key=self._job(project, job)).get("Item")
            if not receipt or receipt.get("binding") != binding:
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
            # Never correlate by solver name or time. Legacy receipts without
            # an opaque completion id remain independent measurements.
            if "sourceId" in receipt:
                record["sourceId"] = receipt["sourceId"]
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

    def pending(self, *, legacy_only=False) -> dict | None:
        # An older Worker cannot accept new event types. Keep run receipts
        # moving while an upgrade is pending, without losing the original IDs.
        query = "SELECT sk FROM records WHERE pk=?"
        if legacy_only:
            query += " AND sk NOT GLOB '*#v2#*'"
        with self.table.atomic() as db:
            row = db.execute(query + " ORDER BY sk LIMIT 1", (self.pk,)).fetchone()
            return self.table.get_item(Key={"PK": self.pk, "SK": row[0]})["Item"] if row else None

    def comparisons(self, entry: dict) -> list[dict]:
        """Coalesce adjacent, authorized measurements from just this project."""
        batch = [entry]
        if "sourceId" not in entry["record"]:
            return batch
        with self.table.atomic() as db:
            rows = db.execute("SELECT value FROM records WHERE pk=? AND sk>? ORDER BY sk LIMIT 31",
                              (self.pk, entry["SK"]))
            for row in rows:
                item = unpack(row[0])
                record = item.get("record")
                if (item.get("project") != entry["project"] or item.get("binding") != entry["binding"]
                        or not valid_record(record) or "sourceId" not in record or not self.current(item)):
                    break
                batch.append(item)
        return batch

    def settle_batch(self, entries: list[dict], response: dict) -> bool:
        # Validate every id in order before dropping a single local row.
        if (not isinstance(response, dict) or set(response) != {"version", "receipts"}
                or type(response["version"]) is not int or response["version"] != 1
                or not isinstance(response["receipts"], list) or len(response["receipts"]) != len(entries)):
            return False
        pairs = list(zip(entries, response["receipts"]))
        for item, receipt in pairs:
            if (not isinstance(receipt, dict) or set(receipt) != {"id", "delivery"}
                    or receipt["id"] != item["record"]["id"]
                    or receipt["delivery"] not in ("delivered", "full", "rejected")):
                return False
        with self.table.atomic():
            for item, receipt in pairs:
                self.settle(item, receipt["delivery"])
        return True

    def discard(self, entry: dict) -> None:
        self.table.delete_item(Key={"PK": self.pk, "SK": entry["SK"]})

    def forget(self, project: str) -> None:
        with self.table.atomic() as db:
            db.execute("DELETE FROM records WHERE pk IN (?,?)", (self.pk + "#JOB#" + project, self.pk + "#EVENT#" + project))
            self.table.delete_item(Key={"PK": self.pk + "#DELIVERY", "SK": project})
            keys = db.execute("SELECT sk FROM records WHERE pk=?", (self.pk,)).fetchall()
            for (key,) in keys:
                entry = self.table.get_item(Key={"PK": self.pk, "SK": key})["Item"]
                if entry.get("project") == project:
                    self.discard(entry)
