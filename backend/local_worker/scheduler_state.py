"""Local scheduler observations. No SSH hosts, queue names, comments or commands."""
from __future__ import annotations

from datetime import datetime
import re
from typing import Any

# A scheduler exit is distinct from successful harvest and physical validation.
PHASES = {
    "slurm": {
        "waiting": {"PENDING", "REQUEUED", "REQUEUE_FED", "RESV_DEL_HOLD"},
        "held": {"REQUEUE_HOLD", "SUSPENDED", "STOPPED"},
        "starting": {"CONFIGURING", "RESIZING"},
        "running": {"RUNNING"},
        "finishing": {"COMPLETING", "STAGE_OUT", "SIGNALING"},
        "exited": {"COMPLETED", "FAILED", "TIMEOUT", "CANCELLED", "NODE_FAIL", "PREEMPTED",
                   "OUT_OF_MEMORY", "BOOT_FAIL", "DEADLINE", "REVOKED", "SPECIAL_EXIT"},
    },
    "pbs": {
        "waiting": {"Q", "W", "T"}, "held": {"H", "S", "U"}, "starting": {"B"},
        "running": {"R"}, "finishing": {"E"}, "exited": {"C", "F", "X"},
    },
}
REASONS = {
    "Resources": "resources", "ReqNodeNotAvail": "resources", "NodesRequiredForJob": "resources",
    "Priority": "priority", "Dependency": "dependency", "DependencyNeverSatisfied": "dependency",
    "JobHeldUser": "hold", "JobHeldAdmin": "hold", "Reservation": "reservation",
    "PartitionTimeLimit": "time-limit", "PartitionNodeLimit": "node-limit",
    "PartitionDown": "partition-down", "BeginTime": "begin-time",
    "InvalidAccount": "account", "AssociationJobLimit": "policy", "QOSMaxJobsPerUserLimit": "policy",
    "QOSMaxCpuPerUserLimit": "policy", "AssocMaxJobsLimit": "policy",
}


def observation(scheduler: str, state: str, identifier: str, exit_code: str = "", reason: str = "") -> dict[str, str]:
    """Normalize only enumerated observations. A missing reading stays unknown."""
    phase = next((key for key, values in PHASES[scheduler].items() if state in values), "unknown")
    result = {"scheduler": scheduler, "jobId": identifier.split(".", 1)[0],
              "state": state if phase != "unknown" else "UNKNOWN", "phase": phase}
    if phase == "exited" and re.fullmatch(r"-?[0-9]{1,9}(?::[0-9]{1,4})?", exit_code):
        result["exitCode"] = exit_code
    if phase in {"waiting", "held"} and scheduler == "slurm" and reason in REASONS:
        result["reason"] = REASONS[reason]
    return result


def target(job: dict[str, Any]) -> str | None:
    affinity = job.get("executionAffinity")
    if (job.get("entityType") not in {"CALCULATION", "MD_SIMULATION"} or job.get("computeTarget") != "personal"
            or job.get("computeBackend") != "LOCAL_MAC" or job.get("imported")
            or "sourceCloudExecution" in job or not isinstance(affinity, dict)):
        return None
    if set(affinity) != {"profileSha256", "scheduler"} or not re.fullmatch("[0-9a-f]{64}", str(affinity["profileSha256"])):
        return None
    return affinity["scheduler"] if affinity["scheduler"] in ("slurm", "pbs") else None


def checked(job: dict[str, Any], value: Any) -> bool:
    scheduler = target(job)
    if not scheduler or not isinstance(value, dict) or not all(isinstance(field, str) for field in value.values()):
        return False
    job_id = value.get("jobId", "")
    if not re.fullmatch("[0-9]{1,32}", job_id):
        return False
    previous = job.get("schedulerStatus")
    if previous and (not isinstance(previous, dict) or previous.get("jobId") != job_id):
        return False
    reason = next((raw for raw, code in REASONS.items() if code == value.get("reason")), "")
    return value == observation(scheduler, value.get("state", ""), job_id, value.get("exitCode", ""), reason)


def recorded(job: dict[str, Any], value: dict[str, str], now: str) -> dict[str, Any]:
    if not checked(job, value):
        raise ValueError("Invalid scheduler observation.")
    last = job.get("schedulerStatus") or {}
    history = last.get("history", [])
    if not isinstance(history, list):
        raise ValueError("Invalid scheduler history.")
    mark = {key: value[key] for key in ("phase", "state", "reason", "exitCode") if key in value}
    if not history or any(last.get(key) != value.get(key) for key in ("state", "reason", "exitCode")):
        history = [*history[-11:], {**mark, "at": now}]
    return {**value, "observedAt": now, "history": history}


def _utc_stamp(value: Any) -> bool:
    if not isinstance(value, str) or not re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]{1,6})?Z", value):
        return False
    try:
        datetime.fromisoformat(value[:-1])
        return True
    except ValueError:
        return False


def local_receipt(job: dict[str, Any]) -> dict[str, Any]:
    """Keep profiles and the full PBS server suffix out of run and usage summaries."""
    scheduler = target(job)
    if not scheduler:
        return {}
    status = job.get("schedulerStatus")
    if not isinstance(status, dict):
        return {"scheduler": scheduler}
    data = {key: status[key] for key in ("jobId", "scheduler", "phase", "state", "reason", "exitCode") if key in status}
    if not checked(job, data) or not _utc_stamp(status.get("observedAt")):
        return {"scheduler": scheduler}
    history = []
    items = status.get("history")
    for row in (items[-12:] if isinstance(items, list) else []):
        if not isinstance(row, dict) or not _utc_stamp(row.get("at")):
            continue
        entry = {key: row[key] for key in ("phase", "state", "reason", "exitCode") if key in row}
        if checked(job, {**entry, "scheduler": scheduler, "jobId": data["jobId"]}):
            history.append({**entry, "at": row.get("at")})
    verification = job.get("hpcVerification")
    return {"scheduler": scheduler, "schedulerStatus": {**data, "observedAt": status.get("observedAt"), "history": history},
            **({"verification": verification} if verification in ("COLLECTING", "VERIFIED", "TRANSFER_REVIEW", "SCIENCE_REVIEW") else {})}
