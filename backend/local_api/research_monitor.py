"""Selected, read-only run metadata for a dedicated Research workspace."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime
import json
import os
from pathlib import Path
import re
import secrets
import stat
import time
from typing import Any, Callable

from .cloud_client import CloudClient, CloudError
from .domain.api import normalize_execution_affinity
from .domain.phynite_core import ApiError, owner_partition, utc_now
from .sqlite_store import unpack


KINDS = {"CALCULATION": "DFT", "MD_SIMULATION": "MD simulation", "MD_ANALYSIS": "MD analysis"}
ACTIVE = {"PREPARING", "QUEUED", "RUNNING", "CANCEL_REQUESTED"}
TERMINAL = {"COMPLETED", "CANCELLED", "FAILED"}
SETTINGS = {"PK": "LOCAL", "SK": "RESEARCH_MONITOR#v1"}


def profile_id(root: Path) -> str | None:
    marker = root / "research-profile-v1.json"
    if not marker.exists():
        return None
    value = json.loads(marker.read_text())
    if value.get("version") != 1 or not re.fullmatch("[a-f0-9]{32}", str(value.get("deviceId", ""))):
        raise ValueError("Invalid Research workspace identifier. Local data was retained.")
    return value["deviceId"]


def _timestamp(value: Any) -> str | None:
    try:
        if isinstance(value, str) and len(value) <= 40 and datetime.fromisoformat(value.replace("Z", "+00:00")).tzinfo:
            return value
    except ValueError:
        pass
    return None


def _frame_progress(root: Path, job_id: str, created: float) -> float | None:
    """Read only the current trajectory runner's small, atomic frame counter."""
    from .result_recovery import workspace

    if not re.fullmatch(r"[A-Za-z0-9_-]{1,96}", job_id):
        return None
    try:
        path = workspace(root, job_id) / ".analysis-frames"
        fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_mtime < created or info.st_size > 24:
                return None
            counts = re.fullmatch(rb"([0-9]{1,10})/([0-9]{1,10})", os.read(fd, 25))
        finally:
            os.close(fd)
    except (ApiError, OSError):
        return None
    if counts:
        completed, total = map(int, counts.groups())
        if 0 < completed <= total:
            return 100 * completed / total
    return None


def _compute_target(item: dict, kind: str) -> str | None:
    # The local dispatcher uses LOCAL_MAC for native jobs and for jobs
    # forwarded over SSH. Only the frozen affinity distinguishes them.
    if (item.get("entityType") != kind or item.get("computeTarget") != "personal"
            or item.get("computeBackend") != "LOCAL_MAC" or item.get("imported")
            or "sourceCloudExecution" in item):
        return None
    if "executionAffinity" not in item:
        return "local"
    if kind != "CALCULATION":
        return None
    try:
        affinity = normalize_execution_affinity(item["executionAffinity"])
    except ApiError:
        return None
    return affinity["scheduler"] if affinity else None


def _run(item: dict, kind: str, root: Path, processes: dict[str, float], share_targets: bool) -> dict | None:
    status = item.get("status")
    if status not in ACTIVE | TERMINAL:
        return None
    # No payload, paths, status text, exception details, or solver log fields.
    result = {"id": item["id"], "kind": KINDS[kind], "status": status}
    if share_targets and (target := _compute_target(item, kind)):
        result["target"] = target
    for field in ("startedAt", "createdAt", "updatedAt", "completedAt"):
        if stamp := _timestamp(item.get(field)):
            result["finishedAt" if field == "completedAt" else field] = stamp
    start, end = result.get("startedAt"), result.get("finishedAt") or result.get("updatedAt")
    # Generic progress is a UI phase estimate, including 12 at claim and
    # 100 on failure/cancellation. Never transmit it as a solver measurement.
    created = processes.get(item["id"])
    if (status == "RUNNING" and created is not None and item.get("computeBackend") == "LOCAL_MAC"
            and not item.get("executionAffinity") and not result.get("finishedAt")):
        end = utc_now()
        if kind == "MD_ANALYSIS":
            progress = _frame_progress(root, item["id"], created)
            if progress is not None:
                result["progress"] = progress
    if start and end:
        seconds = (datetime.fromisoformat(end.replace("Z", "+00:00")) -
                   datetime.fromisoformat(start.replace("Z", "+00:00"))).total_seconds()
        if seconds >= 0:
            result["elapsedSeconds"] = int(seconds)
    return result


def _size(value: Any) -> int:
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode())


def selected_projects(services: Any, selected: list[str], processes: dict[str, float] | None = None,
                      *, share_targets: bool = False) -> list[dict]:
    """Use a single read transaction. Do not scan unrelated notes and structures."""
    if not selected:
        return []
    projects: dict[str, dict] = {}
    candidates = []
    owner = services.owner
    partition = owner_partition(owner)
    with closing(services.table.connect()) as db:
        db.execute("BEGIN")
        for project in selected:
            row = db.execute("SELECT value FROM records WHERE pk=? AND sk=?", (partition, "PROJECT#" + project)).fetchone()
            if not row:
                continue
            item = unpack(row[0])
            if item.get("ownerId") != owner or item.get("trashed") or item.get("id") != project:
                continue
            projects[project] = {"id": project, "name": item["name"], "updatedAt": _timestamp(item.get("updatedAt")), "runs": []}
        for kind in KINDS:
            rows = db.execute("SELECT value FROM records WHERE pk=? AND sk>=? AND sk<?",
                              (partition, kind + "#", kind + "$"))
            for row in rows:
                item = unpack(row[0])
                if item.get("ownerId") != owner or item.get("projectId") not in projects:
                    continue
                run = _run(item, kind, services.data_dir, processes or {}, share_targets)
                if run:
                    candidates.append((item["projectId"], run))
    # Prioritize active runs and recent history under the hosted snapshot limits.
    result = list(projects.values())
    budget = 298_000 - _size(result)
    candidates.sort(key=lambda pair: (pair[1]["status"] in ACTIVE, pair[1].get("updatedAt", "")), reverse=True)
    for project, run in candidates[:1000]:
        budget -= _size(run) + 1
        if budget < 0:
            break
        projects[project]["runs"].append(run)
    return result


class ResearchMonitor:
    """Called under DesktopConnections.lock, separate from snapshot sync."""

    def __init__(self, services: Any, device: str):
        self.services, self.device = services, device
        self.saved = services.table.get_item(Key=SETTINGS).get("Item") or {**SETTINGS, "shares": {}, "sequence": 0}
        self.review: dict | None = None
        self.sent: dict[str, tuple[float, list]] = {}
        self.errors: dict[str, str] = {}
        self.running_processes: Callable[[], dict[str, float]] = dict

    def save(self, **fields: Any) -> None:
        updated = {**self.saved, **fields}
        self.services.table.put_item(Item=updated)
        self.saved = updated

    def bind(self, account: str) -> None:
        if self.saved.get("account", account) != account:
            raise CloudError(409, "RESEARCH_OWNER_CHANGED", "Use the original Google account or start Research with a new --data-dir.")
        if not self.saved.get("account"):
            self.save(account=account)

    def pause(self) -> None:
        self.review = None
        self.save(shares={key: {**share, "paused": True} if share["projects"] else share
                          for key, share in self.saved["shares"].items()})

    def status(self) -> dict:
        return {"machineName": "Computer " + self.device[:6], "shares": [
            {"workspace": key, "projects": share["projects"], "error": self.errors.get(key),
             "shareTargets": share.get("shareTargets") is True,
             "lastSentAt": share.get("lastSentAt"), "paused": bool(share.get("paused"))}
            for key, share in self.saved["shares"].items()
        ]}

    def action(self, cloud: CloudClient, account: str, action: str, payload: dict) -> dict:
        self.bind(account)
        key = payload.get("workspace")
        if not isinstance(key, str) or account != payload.get("accountId"):
            raise CloudError(409, "RESEARCH_CHANGED", "Check the account and workspace before continuing.")
        shares = dict(self.saved["shares"])
        if action == "stop":
            self.review = None
            if key in shares:
                # Persist the empty replacement before any network request. No
                # later tick may send the previous selection, even when offline.
                shares[key] = {**shares[key], "projects": [], "paused": False, "shareTargets": False}
                self.save(shares=shares)
                self.tick(cloud, account)
            return self.status()
        if action not in {"review", "confirm"}:
            raise CloudError(404, "NOT_FOUND", "Unknown monitoring action.")
        share_targets = payload.get("shareTargets", False)
        if type(share_targets) is not bool:
            raise CloudError(400, "RESEARCH_SELECTION", "Choose whether to share compute targets.")
        cloud.refresh_access(account)
        spaces = cloud.status()["user"]["spaces"]
        space = next((space for space in spaces if space["id"] == key), None)
        if not space:
            raise CloudError(403, "RESEARCH_DENIED", "You no longer have access to this workspace.")
        ids = payload.get("projects")
        if (not isinstance(ids, list) or not 1 <= len(ids) <= 200 or
                not all(isinstance(i, str) and re.fullmatch(r"[A-Za-z0-9_-]{1,96}", i) for i in ids)
                or len(set(ids)) != len(ids)):
            raise CloudError(400, "RESEARCH_SELECTION", "Select between 1 and 200 projects.")
        projects = selected_projects(self.services, ids)
        if len(projects) != len(ids):
            raise CloudError(409, "RESEARCH_CHANGED", "Project selection changed. Review it again.")
        summary = {"accountId": account, "workspace": key, "workspaceName": space["name"],
                   "shareTargets": share_targets,
                   "projects": [{"id": item["id"], "name": item["name"]} for item in projects]}
        selection = {**summary, "membership": space["membership"]}
        if action == "review":
            code = secrets.token_urlsafe(24)
            self.review = {"selection": selection, "code": code, "deadline": time.monotonic() + 300}
            return {**summary, "confirmation": code}
        review, self.review = self.review, None
        if (not review or review["selection"] != selection or review["deadline"] <= time.monotonic()
                or payload.get("confirmation") != review["code"]):
            raise CloudError(409, "RESEARCH_CHANGED", "The selection or membership changed. Review monitoring again.")
        shares[key] = {"projects": ids, "membership": space["membership"], "shareTargets": share_targets}
        self.save(shares=shares)
        self.sent.pop(key, None)
        self.tick(cloud, account)
        return self.status()

    def tick(self, cloud: CloudClient, account: str) -> None:
        self.bind(account)
        memberships = {row["id"]: row["membership"] for row in cloud.status()["user"]["spaces"]}
        processes = None
        for key, share in list(self.saved["shares"].items()):
            if cloud.account != account:
                return
            if share.get("paused"):
                continue
            if memberships.get(key) != share["membership"]:
                self.save(shares={**self.saved["shares"], key: {**share, "paused": True}})
                continue
            if share["projects"] and processes is None:
                processes = self.running_processes()
            # Monitoring approved before 0.1.35 has no target permission.
            projects = selected_projects(self.services, share["projects"], processes,
                                         share_targets=share.get("shareTargets") is True)
            previous, latest = self.sent.get(key, (0, None))
            if projects == latest and time.monotonic() - previous < 30:
                continue
            sequence = max(self.saved["sequence"] + 1, time.time_ns() // 1_000_000)
            self.save(sequence=sequence)
            report = {"workspace": key, "membership": share["membership"], "deviceId": self.device,
                      "machineName": self.status()["machineName"], "sequence": sequence, "projects": projects}
            try:
                if cloud.request(account, "POST", "/v1/research/report", report).get("ok") is not True:
                    raise CloudError(502, "REPORT_FAILED", "Research did not acknowledge this report.")
            except CloudError as exc:
                if exc.status == 403:
                    self.save(shares={**self.saved["shares"], key: {**share, "paused": True}})
                else:
                    self.errors[key] = "offline"
                continue
            self.errors.pop(key, None)
            self.sent[key] = (time.monotonic(), projects)
            shares = dict(self.saved["shares"])
            if projects:
                shares[key] = {**share, "projects": [p["id"] for p in projects], "lastSentAt": utc_now()}
            else:
                shares.pop(key)
            self.save(shares=shares)
