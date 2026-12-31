"""Reviewed run metadata and optional new prompts for a dedicated Research workspace."""
from __future__ import annotations

from contextlib import closing
from datetime import datetime, timezone
import hashlib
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
from .team_memory import valid_memory_grant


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


# Treat a possible secret as a reason to withhold the whole prompt. The chat
# store already masks some secret patterns before the message is recorded.
_PRIVATE = re.compile(
    r"\[redacted\]|\[private artifact\]|-----BEGIN [^-]*PRIVATE KEY-----|"
    r"\bbearer\s+[\w.+/=\-]{4,}|\bbasic\s+[\w+/=]{24,}|(?:token|password|passwd|secret|api[ _-]?key|"
    r"credential|authorization|cookie|access[ _-]?key)[\"']?\s*[:=]|"
    r"\b(?:sk-|gh[pousr]_|github_pat_|glpat-|npm_|hf_|ya29\.|phyp\.|xox[baprs]-|AKIA|ASIA|AIza)[\w.\-]{12,}|"
    r"\beyJ[\w-]+\.[\w-]+\.[\w-]+|(?:\b[a-z][\w+.\-]{0,20}://[^/\s]+@|https?://\S*(?:x-amz-|x-goog-|sig(?:nature)?=))",
    re.I,
)
WITHHELD = "[Prompt withheld due to a possible credential]"


def _references(share: dict) -> set[str]:
    return {"LOCAL_PROMPTS#" + grant["id"] for grant in share.get("promptGrants", {}).values()}


def _sessions(db: Any, owner: str, projects: dict[str, dict], grants: dict[str, dict]) -> None:
    """Only dereference prompts indexed at submission under a current grant."""
    allowed = {"LOCAL_PROMPTS#" + grant["id"]: projects[project]
               for project, grant in grants.items() if project in projects}
    if not allowed:
        return
    # Run history is allocated first. Reserve space for the truncation flags,
    # including when the latest prompt cannot fit. Do not split a user message.
    remaining = 299_000 - _size(list(projects.values()))
    for project in allowed.values():
        if remaining >= 40:
            project["sessions"] = []
            remaining -= 40
    partition = owner_partition(owner)
    sessions: dict[str, dict] = {}
    count = 0
    keys = ", ".join("?" for _ in allowed)
    rows = db.execute(f"SELECT pk, sk, value FROM records WHERE pk IN ({keys}) ORDER BY sk DESC", tuple(allowed))
    for pk, sk, stored in rows:
        project = allowed[pk]
        if "sessions" not in project or project.get("sessionsTruncated"):
            continue
        order, cid, mid = sk.split("#")
        session = sessions.get(cid)
        if count >= 1000 or (not session and len(sessions) >= 200) or remaining <= 0:
            project["sessionsTruncated"] = True
            continue
        entry = unpack(stored)
        external = entry.get("external")
        if not session and not external:
            row = db.execute("SELECT value FROM records WHERE pk=? AND sk=?", (partition, "AI_CONVERSATION#" + cid)).fetchone()
            chat = unpack(row[0]) if row else {}
            if (chat.get("ownerId") != owner or chat.get("id") != cid or chat.get("deletedAt")
                    or chat.get("entityType") != "AI_CONVERSATION"
                    or chat.get("projectKey") not in ("project:" + project["id"], "md:" + project["id"])):
                continue
        if external:
            if external.get("projectId") != project["id"] or not cid.startswith("ext_"):
                continue
            message = external
        else:
            row = db.execute("SELECT value FROM records WHERE pk=? AND sk=?", (partition, "AI_MESSAGE#" + cid + "#" + mid)).fetchone()
            message = unpack(row[0]) if row else {}
        text = message.get("text")
        stamp = _timestamp(message.get("createdAt"))
        if (message.get("ownerId") != owner or message.get("id") != mid or message.get("order") != order
                or message.get("conversationId") != cid or message.get("entityType") != "AI_MESSAGE"
                or message.get("role") != "user" or not stamp or not isinstance(text, str)
                or hashlib.sha256(text.encode()).hexdigest() != entry["digest"]):
            continue
        # Local queue IDs can repeat in another session. Reports require unique IDs.
        prompt_id = "aim_" + hashlib.sha256(sk.encode()).hexdigest()[:32]
        prompt = {"id": prompt_id, "createdAt": stamp, "text": WITHHELD if _PRIVATE.search(text) else text}
        item = session or {"id": cid, "prompts": []}
        size = _size(prompt) + 1 + (0 if session else _size(item) + 1)
        if size > remaining:
            project["sessionsTruncated"] = True
            continue
        if not session:
            project["sessions"].append(item)
            sessions[cid] = item
        item["prompts"].append(prompt)
        count += 1
        remaining -= size
    for session in sessions.values():
        session["prompts"].reverse()


def selected_projects(services: Any, selected: list[str], processes: dict[str, float] | None = None,
                      *, share_targets: bool = False, prompt_grants: dict[str, dict] | None = None) -> list[dict]:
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
        if prompt_grants:
            _sessions(db, owner, projects, prompt_grants)
    return result


class ResearchMonitor:
    """Called under DesktopConnections.lock, separate from snapshot sync."""

    def __init__(self, services: Any, device: str):
        self.services, self.device = services, device
        self.saved = services.table.get_item(Key=SETTINGS).get("Item") or {**SETTINGS, "shares": {}, "sequence": 0}
        self.review: dict | None = None
        self.sent: dict[str, tuple[float, bytes]] = {}
        self.awaiting_prompts: set[str] = set()
        self.errors: dict[str, str] = {}
        self.running_processes: Callable[[], dict[str, float]] = dict
        services.research_monitor = self
        shares = self.saved["shares"]
        if any(share.get("promptGrants") and share.get("device") != device for share in shares.values()):
            self.pause()
        elif any(not isinstance(share.get("memoryGrants"), dict)
                 or any(not valid_memory_grant(grant) for grant in share["memoryGrants"].values())
                 for share in shares.values()):
            # Existing monitored projects can emit future events. Never import
            # history or authorize any pre-consent rows already in the outbox.
            self.save(shares=shares)

    @staticmethod
    def _new_grant() -> dict:
        return {"id": secrets.token_hex(16),
                "since": datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")}

    def team_projects(self, projects: dict[str, dict]) -> None:
        """Authorize future summaries of bound team projects, without enrolling
        computers, prompts or personal projects in live monitoring."""
        defaults = self.saved.get("teamDefaults", {})
        next_defaults = {}
        for project, row in projects.items():
            if project in defaults:
                next_defaults[project] = defaults[project]
            elif project in self.saved["shares"].get(row["workspace"], {}).get("projects", []):
                # Existing monitoring decisions (including paused ones) win.
                next_defaults[project] = None
            else:
                next_defaults[project] = {**row, "device": self.device, "grant": self._new_grant()}
        if next_defaults != defaults:
            self.save(teamDefaults=next_defaults)

    def team_grant(self, row: dict, project: str) -> dict | None:
        grant = self.memory_grant(row["workspace"], row["membership"], project)
        if grant:
            return grant
        default = self.saved.get("teamDefaults", {}).get(project)
        if (default and default.get("device") == self.device and valid_memory_grant(default.get("grant"))
                and all(default.get(key) == value for key, value in row.items())):
            return default["grant"]
        return None

    def memory_grant(self, workspace: str, membership: str, project: str) -> dict | None:
        share = self.saved["shares"].get(workspace, {})
        if (share.get("device") != self.device or share.get("membership") != membership
                or share.get("paused") or share.get("revoked") or project not in share.get("projects", [])):
            return None
        grants = share.get("memoryGrants")
        grant = grants.get(project) if isinstance(grants, dict) else None
        return grant if valid_memory_grant(grant) else None

    def prompt_grant(self, user: dict, project: str) -> str | None:
        """Only an uninterrupted reviewed grant in the current membership can receive prompts."""
        if user.get("id") != self.saved.get("account"):
            return None
        for space in user.get("spaces", []):
            share = self.saved["shares"].get(space["id"], {})
            if (share.get("device") == self.device and share.get("membership") == space.get("membership")
                    and not share.get("paused") and not share.get("revoked") and project in share.get("projects", [])):
                grant = share.get("promptGrants", {}).get(project)
                if grant:
                    return grant["id"]
        return None

    def record_prompt(self, grant: str, project: str, agent: str, session: str, event: str, text: str) -> dict:
        """Keep only submitted text under the revocable local monitoring partition."""
        def opaque(*parts: str) -> str:
            return hashlib.sha256(json.dumps([grant, agent, *parts]).encode()).hexdigest()[:32]

        cid, mid = "ext_" + opaque(session), opaque(session, event)
        suffix = "#" + cid + "#" + mid
        pk = "LOCAL_PROMPTS#" + grant
        withheld = bool(_PRIVATE.search(text))
        body = WITHHELD if withheld else text
        digest = hashlib.sha256(body.encode()).hexdigest()
        receipt = {"queued": True, "withheld": withheld, "duplicate": False}
        with self.services.table.atomic() as db:
            existing = db.execute("SELECT value FROM records WHERE pk=? AND substr(sk,-?)=?",
                                  (pk, len(suffix), suffix)).fetchone()
            if existing:
                if unpack(existing[0])["digest"] != digest:
                    raise ApiError(409, "Prompt event already recorded.", "PROMPT_CONFLICT")
                return {**receipt, "duplicate": True}
            order = str(time.time_ns())
            self.services.table.put_item(Item={
                "PK": pk, "SK": order + suffix, "digest": digest,
                "external": {"id": mid, "order": order, "conversationId": cid, "ownerId": self.services.owner,
                             "entityType": "AI_MESSAGE", "role": "user", "text": body, "projectId": project,
                             "createdAt": utc_now()},
            })
            # Keep one extra event so the report can surface its truncation indicator.
            db.execute("DELETE FROM records WHERE pk=? AND sk IN (SELECT sk FROM records "
                       "WHERE pk=? AND sk GLOB '*#ext_*#*' ORDER BY sk DESC LIMIT -1 OFFSET 1001)", (pk, pk))
        self.awaiting_prompts.add(grant)
        return receipt

    def index_prompt(self, conversation: dict, message: dict, source: dict) -> None:
        """Keep an unexported reference, never an extra copy of the prompt.

        Only direct user submissions and newly delivered user queue entries
        reach this hook. Imported history and generic runtime messages do not.
        """
        key = conversation.get("projectKey")
        if (not isinstance(key, str) or not key.startswith(("project:", "md:"))
                or conversation.get("ownerId") != self.services.owner or message.get("role") != "user"
                or message.get("ownerId") != self.services.owner or not source.get("text", "").strip()
                or not re.fullmatch(r"[0-9]{19}", source["order"]) or len(message["text"]) > 12000
                or not re.fullmatch(r"[A-Za-z0-9_-]{1,96}", conversation["id"])):
            return
        project = key.split(":", 1)[1]
        with self.services.table.atomic():
            for share in self.saved["shares"].values():
                grant = share.get("promptGrants", {}).get(project)
                if (not grant or share.get("paused") or share.get("device") != self.device
                        or int(source["order"]) <= grant["since"]):
                    continue
                self.services.table.put_item(Item={
                    "PK": "LOCAL_PROMPTS#" + grant["id"],
                    "SK": "#".join([message["order"], conversation["id"], message["id"]]),
                    "digest": hashlib.sha256(message["text"].encode()).hexdigest(),
                })
                break

    def save(self, **fields: Any) -> None:
        updated = {**self.saved, **fields}
        with self.services.table.atomic() as db:
            if "shares" in fields:
                # A private per-project grant survives only uninterrupted
                # monitoring. Stopping and reselecting before the next network
                # tick must not revive an old queue item or comparison receipt.
                shares = {}
                defaults = dict(updated.get("teamDefaults", {}))
                for key, share in updated["shares"].items():
                    grants = {}
                    if share.get("device") == self.device and not share.get("paused") and not share.get("revoked"):
                        for project in share["projects"]:
                            # Enabling live progress must not lose a queued
                            # team result. An explicit stop must not revive it.
                            default = defaults.get(project) or {}
                            grant = self.memory_grant(key, share["membership"], project)
                            if default.get("workspace") == key:
                                if (default.get("device") == self.device and default.get("membership") == share["membership"]
                                        and valid_memory_grant(default.get("grant"))):
                                    grant = default["grant"]
                                defaults[project] = None
                            grants[project] = grant or self._new_grant()
                    shares[key] = {**share, "memoryGrants": grants}
                updated["shares"] = shares
                updated["teamDefaults"] = defaults
                for key, share in self.saved["shares"].items():
                    expired = _references(share) - _references(updated["shares"].get(key, {}))
                    db.executemany("DELETE FROM records WHERE pk=?", [(pk,) for pk in expired])
            self.services.table.put_item(Item=updated)
            self.saved = updated
            if "shares" in fields:
                self.awaiting_prompts.intersection_update(
                    grant["id"] for share in updated["shares"].values()
                    for grant in share.get("promptGrants", {}).values())

    def bind(self, account: str) -> None:
        if self.saved.get("account", account) != account:
            raise CloudError(409, "RESEARCH_OWNER_CHANGED", "Use the original Phynite Lab account or start Research with a new --data-dir.")
        if not self.saved.get("account"):
            self.save(account=account)

    def pause(self) -> None:
        self.review = None
        defaults = {pid: {**row, "grant": self._new_grant()} if row else None
                    for pid, row in self.saved.get("teamDefaults", {}).items()}
        self.save(teamDefaults=defaults, shares={key: {**share, "paused": True, "promptGrants": {}, "revoked": False}
                          if share["projects"] else share for key, share in self.saved["shares"].items()})

    def _deny(self, key: str, share: dict, *, revoked: bool = False) -> None:
        # A pending review is also invalid after the report loses access.
        self.review = None
        self.errors.pop(key, None)
        shares = dict(self.saved["shares"])
        if revoked and not share["projects"]:
            # This device has already been removed remotely. Do not leave an
            # empty, permanently blocked pending stop after a new sign-in.
            shares.pop(key)
        else:
            shares[key] = {**share, "paused": True, "promptGrants": {}, "revoked": revoked}
        self.save(shares=shares)

    def status(self) -> dict:
        return {"machineName": "Computer " + self.device[:6], "shares": [
            {"workspace": key, "projects": share["projects"], "error": self.errors.get(key),
             "shareTargets": share.get("shareTargets") is True, "sharePrompts": bool(share.get("promptGrants")),
             # Expose only counts acknowledged by Research. The browser never
             # receives local grant identifiers, message text or event IDs.
             "promptReports": {
                 pid: {**grant.get("receipt", {}),
                       "waiting": key not in self.sent or grant["id"] in self.awaiting_prompts}
                 for pid, grant in share.get("promptGrants", {}).items()
             },
             "revoked": share.get("revoked") is True,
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
                shares[key] = {**shares[key], "projects": [], "paused": False, "shareTargets": False, "promptGrants": {}}
                self.save(shares=shares)
                self.tick(cloud, account)
            return self.status()
        if action not in {"review", "confirm"}:
            raise CloudError(404, "NOT_FOUND", "Unknown monitoring action.")
        if shares.get(key, {}).get("revoked"):
            raise CloudError(403, "RESEARCH_CREDENTIAL_REVOKED", "Sign out and sign in again before reviewing this workspace.")
        share_targets = payload.get("shareTargets", False)
        if type(share_targets) is not bool:
            raise CloudError(400, "RESEARCH_SELECTION", "Choose whether to share compute targets.")
        share_prompts = payload.get("sharePrompts", False)
        if type(share_prompts) is not bool:
            raise CloudError(400, "RESEARCH_SELECTION", "Choose whether to share new prompts.")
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
        if share_prompts and any(set(ids).intersection(other.get("promptGrants", {}))
                                 for name, other in shares.items() if name != key):
            raise CloudError(409, "RESEARCH_PROMPT_SCOPE",
                             "Disable prompt sharing for these projects in the other workspace first.")
        projects = selected_projects(self.services, ids)
        if len(projects) != len(ids):
            raise CloudError(409, "RESEARCH_CHANGED", "Project selection changed. Review it again.")
        summary = {"accountId": account, "workspace": key, "workspaceName": space["name"],
                   "shareTargets": share_targets, "sharePrompts": share_prompts,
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
        previous = shares.get(key, {})
        grants = {}
        if share_prompts:
            continuing = (previous.get("membership") == space["membership"]
                          and previous.get("device") == self.device and not previous.get("paused"))
            for project in ids:
                current = previous.get("promptGrants", {}).get(project) if continuing else None
                grants[project] = current or {"id": secrets.token_hex(16), "since": time.time_ns()}
        shares[key] = {"projects": ids, "membership": space["membership"], "shareTargets": share_targets,
                       "device": self.device, "promptGrants": grants}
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
                self._deny(key, share)
                continue
            if share["projects"] and processes is None:
                processes = self.running_processes()
            # Monitoring approved before 0.1.35 has no target permission.
            projects = selected_projects(self.services, share["projects"], processes,
                                         share_targets=share.get("shareTargets") is True,
                                         prompt_grants=share.get("promptGrants"))
            previous, latest = self.sent.get(key, (0, None))
            fingerprint = hashlib.sha256(json.dumps(projects, ensure_ascii=False).encode()).digest()
            if fingerprint == latest and time.monotonic() - previous < 30:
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
                    self._deny(key, share, revoked=exc.code == "RESEARCH_CREDENTIAL_REVOKED")
                else:
                    self.errors[key] = "offline"
                continue
            self.errors.pop(key, None)
            self.sent[key] = (time.monotonic(), fingerprint)
            shares = dict(self.saved["shares"])
            if projects:
                ids = [p["id"] for p in projects]
                grants = {}
                for project in projects:
                    pid = project["id"]
                    grant = share.get("promptGrants", {}).get(pid)
                    if grant:
                        sessions = project.get("sessions", [])
                        messages = [row for session in sessions for row in session["prompts"]]
                        grants[pid] = {**grant, "receipt": {
                            "sessions": len(sessions), "prompts": len(messages),
                            "withheld": sum(row["text"] == WITHHELD for row in messages),
                            "truncated": "sessions" not in project or bool(project.get("sessionsTruncated")),
                        }}
                        self.awaiting_prompts.discard(grant["id"])
                shares[key] = {**share, "projects": ids, "promptGrants": grants, "lastSentAt": utc_now()}
            else:
                shares.pop(key)
            self.save(shares=shares)
