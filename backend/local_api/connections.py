"""Desktop control-plane facade for opt-in cloud, sync and user AI gateways."""
from __future__ import annotations

import hashlib
import json
import os
import re
import secrets
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Callable

from .cloud_client import CloudClient, CloudError
from .cloud_compute import CloudCompute
from .gateway import GatewayRegistry
from .snapshots import build_project_snapshot
from .research_monitor import ResearchMonitor, profile_id
from .sync import SyncEngine, SyncStore
from .vault import CredentialVault
from .team_memory import KINDS, MemoryOutbox, job_kind, valid_binding, valid_list, valid_page, valid_record

from backend.local_api.domain.phynite_core import ApiError, public_item, response
from backend.local_api.domain.project_sync import canonical


_CANVAS_DIRECTORY = "000000000000"
_CANVAS_URL = "https://research.phynitelab.com/api/research/canvas"


def _canvas_team(value: Any) -> bool:
    return (isinstance(value, str) and value not in {"personal", "all"} and 3 <= len(value) <= 48
            and bool(re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", value)))


def _dashboard_only(status: dict[str, Any]) -> bool:
    # A cached native account can have paid compute without a pilot grant.
    # Only the federated identity endpoint uses this flag as an access gate.
    return status.get("provider") == "google" and (status.get("user") or {}).get("pilotAccess") is not True


class DesktopConnections:
    def __init__(self, data_dir: Path, services: Any, *, cloud_config: dict[str, str] | None = None):
        self.root = Path(data_dir).resolve()
        self.services = services
        self.vault = CredentialVault(self.root)
        self.gateway = GatewayRegistry(self.root, self.vault)
        self.store = SyncStore(self.root)
        config = cloud_config or {"apiOrigin": os.environ.get("PHYNITE_CLOUD_API_URL", ""), "region": os.environ.get("PHYNITE_CLOUD_AWS_REGION", ""), "clientId": os.environ.get("PHYNITE_CLOUD_COGNITO_CLIENT_ID", "")}
        self.cloud = CloudClient(self.vault, config["apiOrigin"], region=config["region"], client_id=config["clientId"], on_expired=self._expired) if all(config.get(key) for key in ("apiOrigin", "region", "clientId")) else None
        device = profile_id(self.root)
        self.monitor = ResearchMonitor(services, device) if device else None
        if self.cloud:
            self.cloud.google.research = bool(self.monitor)
        self.sync = SyncEngine(self.store, self.cloud, stopping=self._stopping) if self.cloud else None
        self.compute = CloudCompute(self.root, self.cloud) if self.cloud else None
        self.closed = threading.Event()
        self._delivery_ready = threading.Event()
        self.thread: threading.Thread | None = None
        self.lock = threading.RLock()
        self.stop_lock = threading.Lock()
        self.stops: dict[object, tuple[str, str | None]] = {}
        self.reconnect_required = False
        # Never auto-resume a pre-Research connection or consume its outbox.
        # The old state file, keychain entry and snapshots remain untouched.
        self.state_path = self.root / ("research-connection.json" if self.monitor else "cloud-connection-v2.json")
        # Set only after a successful owner-bound device handoff or restore.
        # In particular CloudClient.resume sets account *before* verification.
        self._research_owner: str | None = None
        self._restoring = False
        self._memory_retry = 0.0
        self._history_retry = 0.0
        if self.monitor:
            services.on_attempt_finished = self._attempt_finished
            services.on_job_finished = self._job_finished
        self.resume_account: str | None = None
        self.resume_attempt = 0.0
        if self.state_path.exists():
            value = json.loads(self.state_path.read_text())
            self.reconnect_required = value.get("reconnectRequired") is True
            if not self.reconnect_required and isinstance(value.get("account"), str) and re.fullmatch(r"[A-Za-z0-9_-]{1,128}", value["account"]):
                self.resume_account = value["account"]

    def _expired(self) -> None:
        self._research_owner = None
        if self.monitor:
            self.monitor.pause()
        self._save_account(None, reconnect=True)

    def _save_account(self, account: str | None, *, reconnect: bool = False) -> None:
        temporary = self.state_path.with_suffix(".tmp")
        with temporary.open("w") as handle:
            json.dump({"account": account, **({"reconnectRequired": True} if reconnect else {})}, handle)
            handle.flush()
            os.fsync(handle.fileno())
        temporary.chmod(0o600)
        os.replace(temporary, self.state_path)
        self.resume_account = account
        self.reconnect_required = reconnect

    def _connected(self) -> tuple[CloudClient, str]:
        if not self.cloud:
            raise CloudError(503, "CLOUD_NOT_CONFIGURED", "This build needs its Phynite Cloud service configuration before connecting.")
        status = self.cloud.status()
        if not self.cloud.account or not status["connected"]:
            raise CloudError(401, "CLOUD_LOGIN_REQUIRED", "Sign in to Phynite Cloud to use this connection. Local work remains available.")
        if self.monitor or _dashboard_only(status):
            raise CloudError(403, "CLOUD_ACCESS_REQUIRED", "Cloud sync and compute are not available for this account.")
        return self.cloud, self.cloud.account

    def _research_user(self) -> dict[str, Any] | None:
        cloud, monitor, owner = self.cloud, self.monitor, self._research_owner
        if not cloud or not monitor or not owner:
            return None

        def current() -> bool:
            return (owner == self._research_owner == cloud.account == monitor.saved.get("account")
                    and not self._stopping(owner))

        if not current():
            return None
        # Monitor reports can hold the connection lock across slow network
        # calls. Valid local sessions only need a read of the bound credential.
        user = cloud.current_research_user(owner)
        if not user:
            # Refresh under the same lock as logout and resume, only when
            # needed. A failed refresh never falls back to an expired token.
            with self.lock:
                if not current():
                    return None
                try:
                    user = cloud.status()["user"]
                except CloudError as exc:
                    self._research_owner = cloud.account = None
                    if exc.status == 401 and not self.reconnect_required:
                        self._expired()
                    return None
        if not current():
            return None
        return {**user, "spaces": [{"id": space["id"], "name": space["name"]} for space in user["spaces"]]}

    def cloud_status(self) -> dict[str, Any]:
        state = {"connected": False, "accountId": None, "credentialStorage": "os-keychain" if self.vault.persistent else "session-only"}
        if self.cloud and not self.monitor:
            state = self.cloud.status()
        elif self.monitor:
            user = self._research_user()
            if user:
                state.update(connected=True, provider="google", accountId=user["id"], user=user)
        return {**state, "research": self.monitor is not None, "restoring": self._restoring, "reconnectRequired": self.reconnect_required, "configured": self.cloud is not None, "authenticated": state["connected"], "account": state.get("user", {}).get("email") if state.get("user") else state.get("accountId"), "persistent": self.vault.persistent}

    def require_research_login(self) -> None:
        if self.monitor and not self._research_user():
            raise ApiError(401, "Connect this computer to Phynite Lab to open this workspace.", "RESEARCH_LOGIN_REQUIRED")

    def account_photo(self) -> dict[str, str]:
        # A photo never initiates a login or refresh. Don't hold the monitoring
        # and logout lock while waiting for the identity service or the image.
        cloud, monitor, account = self.cloud, self.monitor, self._research_owner
        denied = ApiError(401, "Connect this computer to Research first.", "RESEARCH_LOGIN_REQUIRED")
        if not cloud or not monitor or not account or not cloud.google.research:
            raise denied

        def active() -> bool:
            return (account == self._research_owner == monitor.saved.get("account") == cloud.account
                    and session["expiresAt"] > time.time() + 30 and not self._stopping(account))

        try:
            session = cloud._cached_session(account)
            if not active():
                raise denied
            photo = cloud.google.account_photo(session, cloud.opener, active)
            current = cloud._cached_session(account)
        except CloudError:
            raise denied from None
        if (not active() or session["accessToken"] != current["accessToken"]
                or session["user"]["subject"] != current["user"]["subject"]):
            raise denied
        return {"userId": account, "photo": photo}

    def _canvas_key(self, account: str) -> dict[str, str]:
        # Outside the owner partition scanned by exports, sync and monitoring.
        return {"PK": "LOCAL#CANVAS#" + self.services.owner, "SK": account}

    def _canvas_project(self, project_id: str) -> bool:
        owner = self.services.owner
        item = self.services.get_item(owner, "PROJECT", project_id)
        return bool(item and item.get("ownerId") == owner and item.get("id") == project_id
                    and not any(item.get(key) for key in ("trashed", "deleting", "executionOnly"))
                    and item.get("status") != "DELETING")

    def _canvas_workspaces(self) -> dict[str, list[dict[str, str]]]:
        cloud, account = self.cloud, self._research_owner
        if not cloud or not account or not self._research_user():
            raise CloudError(403, "RESEARCH_REQUIRED", "Connect this computer to Research first.")
        user = cloud.current_research_user(account)
        if not user or self._stopping(account):
            raise CloudError(403, "CANVAS_DENIED", "The Research session ended.")
        memberships = {space["id"]: space["membership"] for space in user["spaces"] if _canvas_team(space["id"])}
        table = self.services.table
        with table.atomic():
            rows = table.get_item(Key=self._canvas_key(account)).get("Item", {}).get("projects", {})
            if self.monitor:
                self.monitor.team_projects(rows)
            return {"projects": [
                {"id": project, "workspace": row["workspace"], "code": row["code"]}
                for project, row in rows.items()
                if memberships.get(row["workspace"]) == row["membership"] and self._canvas_project(project)
            ]}

    def _canvas_record(self) -> dict[str, Any] | None:
        if not self.monitor:
            return None
        # Re-check after acquiring the same lock as logout. An expired session
        # must not turn a team rename or deletion into an unguarded local one.
        self.require_research_login()
        key = self._canvas_key(self._research_owner)
        return self.services.table.get_item(Key=key).get("Item", {**key, "projects": {}})

    def _canvas_authorize(self, row: dict[str, str]) -> str:
        """Refresh membership before entering the SQLite write transaction."""
        cloud, account = self.cloud, self._research_owner
        if not cloud or not account:
            raise ApiError(403, "Connect this computer to Research first.", "RESEARCH_REQUIRED")
        try:
            cloud.refresh_access(account)
            session = cloud._session(account)
        except CloudError as exc:
            raise ApiError(exc.status, "Could not verify your team access.", "CANVAS_DENIED") from None
        membership = next((space["membership"] for space in session["user"]["spaces"]
                           if space["id"] == row["workspace"]), None)
        if not membership or row.get("membership", membership) != membership or not self._research_user():
            raise ApiError(403, "This team workspace is unavailable.", "CANVAS_DENIED")
        row["membership"] = membership
        return session["accessToken"]

    def _canvas_publish(self, row: dict[str, str], token: str, action: str, name: str | None = None) -> None:
        payload = {"workspace": row["workspace"], "code": row["code"], "action": action}
        if name is not None:
            payload["name"] = name
        # An ambiguous timeout may follow a successful remote create. Retry
        # exactly once with the same code and keep the total wait bounded.
        for attempt in range(2):
            if not self._research_owner or self._stopping(self._research_owner):
                raise ApiError(403, "The Research session ended.", "CANVAS_DENIED")
            try:
                result = self.cloud._json(_CANVAS_URL, "POST", payload,
                                          {"Authorization": "Bearer " + token}, timeout=3 if action == "create" else 4)
            except CloudError as exc:
                if action == "create" and not attempt and exc.status in (502, 503, 504):
                    continue
                status = exc.status if exc.status in (403, 404, 409, 429) else 502
                raise ApiError(status, "Could not confirm the team project change.", "CANVAS_UNAVAILABLE") from None
            if result.get("ok") is not True:
                raise ApiError(502, "Could not confirm the team project change.", "CANVAS_UNAVAILABLE")
            return

    def _canvas_creation(self, record: dict[str, Any], workspace: str, create_id: str | None,
                         draft: dict[str, Any]) -> tuple[dict[str, str], dict[str, Any]]:
        """Reserve a relay code independently from the local project transaction.

        Keep at most 128 recent receipts for a day, scoped to this local account.
        They contain no draft content. A retry can finish an interrupted create
        or recover the result of a committed one, even after an app restart.
        """
        if create_id is not None and (not isinstance(create_id, str) or not re.fullmatch(
                r"[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}", create_id)):
            raise ApiError(400, "Invalid team project request.", "CANVAS_INVALID")
        now = int(time.time())
        recent = {key: item for key, item in record.get("recent", {}).items() if item["at"] > now - 86400}
        record["recent"] = recent
        fingerprint = hashlib.sha256(canonical([workspace, draft])).hexdigest()
        if create_id in recent:
            receipt = recent[create_id]
            if receipt["fingerprint"] != fingerprint:
                raise ApiError(409, "The project details changed. Start a new request.", "CANVAS_CONFLICT")
            return receipt["row"], receipt
        used = {item["code"] for item in record["projects"].values()} | {_CANVAS_DIRECTORY}
        used.update(item["row"]["code"] for item in recent.values())
        code = secrets.token_hex(6).upper()
        while code in used:
            code = secrets.token_hex(6).upper()
        row = {"workspace": workspace, "code": code}
        receipt = {"at": now, "row": row, "fingerprint": fingerprint}
        if create_id:
            if len(recent) >= 128:
                del recent[min(recent, key=lambda key: recent[key]["at"])]
            recent[create_id] = receipt
        return row, receipt

    def project_write(self, operation: Callable[[], dict[str, Any]], *, workspace: str | None = None,
                      project_id: str | None = None, create_id: str | None = None,
                      draft: dict[str, Any] | None = None) -> dict[str, Any]:
        """Only creation can bind a project. Never publish its description, tags or local ID."""
        with self.lock:
            record = self._canvas_record()
            if project_id is None:
                if not _canvas_team(workspace):
                    raise ApiError(400, "Choose a team workspace.", "CANVAS_INVALID")
                if not record:
                    raise ApiError(403, "Connect this computer to Research first.", "RESEARCH_REQUIRED")
                row, receipt = self._canvas_creation(record, workspace, create_id, draft or {})
            else:
                row = record and record["projects"].get(project_id)
                if not row:
                    return operation()
                if not self._canvas_project(project_id):
                    raise ApiError(404, "Choose an active local project.", "PROJECT_NOT_FOUND")
            token = self._canvas_authorize(row)
            if project_id is None and create_id:
                if "id" in receipt:
                    saved = receipt["id"]
                    if record["projects"].get(saved) != row or not self._canvas_project(saved):
                        raise ApiError(409, "The team project is no longer available.", "CANVAS_CONFLICT")
                    item = self.services.get_item(self.services.owner, "PROJECT", saved)
                    return response(200, {"project": public_item(item)})
                self.services.table.put_item(Item=record)
            with self.services.table.atomic():
                result = operation()
                project = json.loads(result["body"])["project"]
                if project_id is None:
                    record["projects"][project["id"]] = row
                    receipt["id"] = project["id"]
                    self.services.table.put_item(Item=record)
                self._canvas_publish(row, token, "create" if project_id is None else "rename", project["name"])
            if self.monitor and project_id is None:
                self.monitor.team_projects(record["projects"])
            return result

    def _memory_binding(self, account: str, project: str) -> dict | None:
        """Read only the locally bound principal and team assignment.

        Used from the workflow transaction. Never take the connection lock or
        refresh credentials here, since logout acquires that lock before SQLite.
        """
        cloud = self.cloud
        if (not self.monitor or not account or not cloud or self._stopping(account)
                or account != self._research_owner or account != cloud.account
                or account != self.monitor.saved.get("account")):
            return None
        record = self.services.table.get_item(Key=self._canvas_key(account)).get("Item")
        row = record and record["projects"].get(project)
        if not valid_binding(row) or not self._canvas_project(project):
            return None
        grant = self.monitor.team_grant(row, project)
        if not grant:
            return None
        # A cached membership can enqueue offline. Every send still requires a
        # fresh membership check, including after logout and application restart.
        try:
            spaces = cloud._cached_session(account)["user"]["spaces"]
        except CloudError:
            return None
        if any(space["id"] == row["workspace"] and space.get("membership") == row["membership"] for space in spaces):
            return {**row, "grant": grant}
        return None

    def _attempt_finished(self, owner: str, kind: str, attempt: dict) -> None:
        account = self._research_owner
        if (not account or owner != self.services.owner or attempt.get("ownerId") != owner
                or attempt.get("entityType") != "WORKFLOW_ATTEMPT" or kind not in KINDS):
            return
        self._capture_terminal(account, kind, attempt["projectId"], attempt.get("jobKind"), attempt.get("jobId"),
                               attempt["status"].upper(), attempt.get("error"))

    def _job_finished(self, job: dict) -> None:
        account = self._research_owner
        if not account or job.get("ownerId") != self.services.owner or job.get("computeBackend") != "LOCAL_MAC":
            return
        kind = job_kind(job)
        if kind and job.get("projectId"):
            self._capture_terminal(account, kind, job["projectId"], job["entityType"], job["id"],
                                   job["status"], job.get("failureReason"))

    def _capture_terminal(self, account, kind, project, entity, job, state, error) -> None:
        binding = self._memory_binding(account, project)
        if binding and MemoryOutbox(self.services, account).capture(binding, kind, project, entity, job, state, error):
            self._delivery_ready.set()

    def research_event(self, identity: list, project: str, source: str, summary: dict) -> bool:
        # Only local services call this from their existing write transaction.
        # Never accept an arbitrary event, project assignment or membership from a client.
        account = self._research_owner
        if not account or identity[:2] != [self.services.owner, account]:
            return False
        binding = self._memory_binding(account, project)
        current = binding and self.services.get_item(self.services.owner, "PROJECT", project)
        if not current or identity != [self.services.owner, account, current.get("createdAt")]:
            return False
        if MemoryOutbox(self.services, account).event(binding, project, source, summary):
            self._delivery_ready.set()
            return True
        return False

    def _memory_metric(self, payload: dict) -> dict:
        if (not isinstance(payload, dict) or set(payload) - {"proof"} != {"project", "jobId", "metric"}
                or ("proof" in payload and not isinstance(payload["proof"], dict))
                or not all(isinstance(payload[k], str) and re.fullmatch(r"[A-Za-z0-9_-]{1,96}", payload[k])
                           for k in ("project", "jobId"))):
            raise CloudError(400, "MEMORY_INVALID", "Check the project and comparison.")
        account = self._research_owner
        binding = account and self._memory_binding(account, payload["project"])
        if not binding:
            return {"eligible": False, "queued": False}
        result = MemoryOutbox(self.services, account).metric(payload["project"], payload["jobId"], binding,
                                                            payload["metric"], proof=payload.get("proof"))
        if result["queued"]:
            self._delivery_ready.set()
        return result

    @staticmethod
    def _memory_target(payload: dict) -> None:
        if (not isinstance(payload, dict) or set(payload) != {"workspace", "code"}
                or not _canvas_team(payload["workspace"]) or not isinstance(payload["code"], str)
                or not re.fullmatch("[A-F0-9]{12}", payload["code"]) or payload["code"] == _CANVAS_DIRECTORY):
            raise CloudError(400, "MEMORY_INVALID", "Choose a team project.")

    def _memory_status(self, payload: dict) -> dict:
        self._memory_target(payload)
        account = self._research_owner
        if not account or not self.monitor or not self.cloud or not self.cloud.current_research_user(account):
            raise CloudError(403, "RESEARCH_REQUIRED", "Connect this computer to Research first.")
        # Do not share local outbox state with a guest or a previous monitoring grant.
        rows = self.services.table.get_item(Key=self._canvas_key(account)).get("Item", {}).get("projects", {})
        for project, row in rows.items():
            if row.get("workspace") == payload["workspace"] and row.get("code") == payload["code"]:
                binding = self._memory_binding(account, project)
                if binding:
                    return {"active": True, **MemoryOutbox(self.services, account).status(project, binding)}
        return {"active": False}

    def _memory_list(self, payload: dict) -> dict:
        if isinstance(payload, dict) and "page" in payload:
            if not valid_page(payload["page"]):
                raise CloudError(400, "MEMORY_INVALID", "Check the history cursor.")
            self._memory_target({k: v for k, v in payload.items() if k != "page"})
        else:
            self._memory_target(payload)
        # Current team members can read, including guests who do not own the
        # local project. The relay enforces project membership and visibility.
        account = self._research_owner
        if not account or not self.monitor or not self._research_user():
            raise CloudError(403, "RESEARCH_REQUIRED", "Connect this computer to Research first.")
        token = self._canvas_authorize(dict(payload))
        try:
            reply = self.cloud._json(_CANVAS_URL, "POST", {**payload, "action": "memoryList"},
                                     {"Authorization": "Bearer " + token, "X-Phynite-Canvas": "memory-v1"}, timeout=4)
        except CloudError as exc:
            # Pre-pagination Workers reject the new field. Fall back only for
            # the latest page, never for a denied or revoked request.
            if exc.status == 400 and payload.get("page") == {"direction": "older", "cursor": ""}:
                return self._memory_list({k: v for k, v in payload.items() if k != "page"})
            status = exc.status if exc.status in (401, 403, 404, 429) else 502
            raise CloudError(status, "MEMORY_UNAVAILABLE", "Could not load team memory.") from None
        if self._stopping(account) or self._research_owner != account or not self._research_user():
            raise CloudError(403, "CANVAS_DENIED", "The Research session ended.")
        if not valid_list(reply) or (reply["version"] == 2 and "page" not in payload):
            raise CloudError(502, "MEMORY_UNAVAILABLE", "Could not verify team memory.")
        return reply

    def _flush_memory(self, account: str) -> None:
        if time.monotonic() < self._memory_retry:
            return
        queue = MemoryOutbox(self.services, account)
        entry = queue.pending(legacy_only=time.monotonic() < self._history_retry)
        if not entry:
            return
        project, binding, record = entry.get("project"), entry.get("binding"), entry.get("record")
        if (not isinstance(project, str) or not isinstance(binding, dict) or not valid_record(record)
                or self._memory_binding(account, project) != binding or not queue.current(entry)):
            queue.discard(entry)
            return
        if not queue.prepare(entry):
            queue.settle(entry, "rejected")
            return
        batch = [entry]
        try:
            token = self._canvas_authorize(binding)
            if self._stopping(account) or self._research_owner != account:
                return
            if self._memory_binding(account, project) != binding or not queue.current(entry):
                queue.discard(entry)
                return
            batch = queue.comparisons(entry)
            payload = {"workspace": binding["workspace"], "code": binding["code"]}
            headers = {"Authorization": "Bearer " + token}
            if len(batch) > 1:
                payload.update(action="memoryBatch", records=[item["record"] for item in batch])
                headers["X-Phynite-Canvas"] = "memory-batch-v1"
            else:
                payload.update(action="memoryAdd", record=record)
            reply = self.cloud._json(_CANVAS_URL, "POST", payload, headers, timeout=4)
            if len(batch) > 1:
                if queue.settle_batch(batch, reply):
                    return
            elif (set(reply) == {"version", "id"} and type(reply["version"]) is int
                    and reply["version"] == 1 and reply["id"] == record["id"]):
                queue.settle(entry, "delivered")
                return
        except (ApiError, CloudError) as exc:
            if self._stopping(account) or self._research_owner != account:
                return
            if exc.status == 400 and record["version"] == 2:
                # Legacy Workers reject unrecognized schemas with 400. Keep
                # the event queued. Each retry must revalidate team membership.
                self._history_retry = time.monotonic() + 300
                return
            if exc.status in (400, 403, 404, 409, 413, 422, 507):
                full = exc.code == "MEMORY_FULL" or exc.status == 507
                for item in batch:
                    queue.settle(item, "full" if full else "rejected")
                return
        # Retry ambiguous delivery with the same opaque id, without hammering
        # the relay or delaying every local monitoring heartbeat.
        self._memory_retry = time.monotonic() + 30

    def _canvas_grant(self, payload: dict[str, Any]) -> dict[str, str]:
        """Exchange a bound Research session for a single use by the local BFF."""
        cloud, account = self.cloud, self._research_owner
        if not cloud or not self.monitor or not account or not self._research_user():
            raise CloudError(403, "RESEARCH_REQUIRED", "Connect this computer to Research first.")
        if (not isinstance(payload, dict) or set(payload) != {"workspace", "code", "host"}
                or not _canvas_team(payload["workspace"])
                or not isinstance(payload["code"], str) or not re.fullmatch(r"[A-F0-9]{12}", payload["code"])
                or type(payload["host"]) is not bool or payload["host"] and payload["code"] == _CANVAS_DIRECTORY):
            raise CloudError(400, "CANVAS_INVALID", "Check the team workspace and project.")
        cloud.refresh_access(account)
        session = cloud._session(account)
        if not self._research_user() or not any(space["id"] == payload["workspace"] for space in session["user"]["spaces"]):
            raise CloudError(403, "CANVAS_DENIED", "This team workspace is unavailable.")
        if payload["host"] and not any(project["workspace"] == payload["workspace"] and project["code"] == payload["code"]
                                       for project in self._canvas_workspaces()["projects"]):
            raise CloudError(403, "CANVAS_DENIED", "This project is not assigned to this team.")
        # Use a fixed endpoint and no redirects. Never relay arbitrary upstream
        # error messages, headers, credentials or response fields to the BFF.
        try:
            grant = cloud._json(_CANVAS_URL, "POST", payload,
                                {"Authorization": "Bearer " + session["accessToken"], "X-Phynite-Canvas": "memory-v1"})
        except CloudError as exc:
            status = exc.status if exc.status in (401, 403, 404, 409, 429) else 502
            raise CloudError(status, "CANVAS_DENIED", "Could not join the live canvas.") from None
        ticket = grant.get("ticket")
        if not isinstance(ticket, str) or not re.fullmatch(r"[0-9a-f]{32}", ticket):
            raise CloudError(502, "CANVAS_UNAVAILABLE", "Could not join the live canvas.")
        if not self._research_user():
            raise CloudError(403, "CANVAS_DENIED", "The Research session ended.")
        return {"ticket": ticket}

    def gateway_status(self) -> dict[str, Any]:
        state = self.gateway.status()
        capabilities = state["capabilities"]["models"]
        return {**state, "models": [{"id": identifier, **capabilities.get(identifier, {"available": False})} for identifier in state["models"]]}

    def build(self, project_id: str, *, deleted: bool = False) -> tuple[dict[str, Any], dict[str, Path]]:
        # SQLite's reentrant transaction serializes project metadata changes,
        # object publication and job submission while the snapshot is collected.
        with self.services.table.atomic():
            return build_project_snapshot(self.services, self.services.owner, project_id, self.root / "sync" / "staging", deleted=deleted)

    def _apply(self, snapshot: dict[str, Any], sources: dict[str, Path]) -> dict[str, Any]:
        from .archives import restore_snapshot
        if not snapshot.get("deleted"):
            return restore_snapshot(self.services, snapshot, sources, as_copy=False)
        cloud, account = self._connected()
        mapping = self.store.status(account, snapshot["projectId"])
        head = cloud.request(account, "GET", f"/v1/sync/projects/{mapping['remote']}/head")
        deadline = head.get("trashUntilEpoch")
        if type(deadline) is not int or deadline <= time.time():
            raise CloudError(410, "SYNC_TRASH_EXPIRED", "This project's 15-day Trash window expired. Restore a retained local export as a new project.")
        with self.services.table.atomic():
            result = restore_snapshot(self.services, {**snapshot, "deleted": False}, sources, as_copy=False)
            self.services.update_item(self.services.owner, "PROJECT", snapshot["projectId"], {"trashed": True, "trashUntilEpoch": deadline})
        return {**result, "trashed": True, "trashUntilEpoch": deadline}

    def before_project_delete(self, project_id: str) -> list[dict[str, Any]]:
        """Stage recoverable tombstones without networking, even while signed out.

        Prefer project_deletion() to keep the checkpoint and local deletion
        serialized and to restore the previous outbox when deletion fails.
        """
        checkpoint = self.store.deletion_checkpoint(project_id)
        try:
            if checkpoint:
                snapshot, sources = self.build(project_id, deleted=True)
                for entry in checkpoint:
                    self.store.enqueue(entry["mapping"]["account"], project_id, snapshot, sources)
        except BaseException:
            self.store.restore_checkpoint(checkpoint)
            raise
        return checkpoint

    @contextmanager
    def project_deletion(self, project_id: str):
        with self.lock:
            record = self._canvas_record()
            row = record and record["projects"].get(project_id)
            token = self._canvas_authorize(row) if row else None
            checkpoint = self.before_project_delete(project_id)

            def confirm_delete() -> None:
                # Invoked inside the domain transaction, after admission
                # checks and before deleting any local objects or metadata.
                if row:
                    self._canvas_publish(row, token, "delete")
                    del record["projects"][project_id]
                    MemoryOutbox(self.services, self._research_owner).forget(project_id)
                    self.services.table.put_item(Item=record)

            try:
                yield confirm_delete
            except BaseException:
                self.store.restore_checkpoint(checkpoint)
                raise

    def _local_snapshot(self, project_id: str) -> tuple[dict[str, Any] | None, dict[str, Path]]:
        try:
            snapshot, sources = self.build(project_id)
            if any(record.get("entityType") == "PROJECT" and record.get("trashed") for record in snapshot["document"].get("records", [])):
                return None, {}
            return snapshot, sources
        except CloudError as exc:
            if exc.code != "LOCAL_PROJECT_NOT_FOUND":
                raise
            return None, {}

    def _reject_changed_local(self, account: str, project_id: str, snapshot: dict[str, Any] | None, sources: dict[str, Path]) -> None:
        if snapshot is not None:
            self.store.enqueue(account, project_id, snapshot, sources)
        self.store.mark(account, project_id, "conflict", "Local changes need an explicit choice before downloading the cloud project.")
        raise CloudError(409, "SYNC_CONFLICT", "This project has local changes. Choose local, cloud or save a copy before replacing either version.")

    def _apply_clean(self, account: str, project_id: str, expected_digest: str | None, snapshot: dict[str, Any], sources: dict[str, Path]) -> dict[str, Any]:
        # A user may edit while verified chunks are downloading. Recheck under
        # the same metadata transaction used by the atomic domain importer.
        with self.services.table.atomic():
            current, local_sources = self._local_snapshot(project_id)
            digest = hashlib.sha256(canonical(current)).hexdigest() if current is not None else None
            if digest != expected_digest:
                self._reject_changed_local(account, project_id, current, local_sources)
            return self._apply(snapshot, sources)

    def _copy(self, project_id: str) -> str:
        from .archives import restore_snapshot
        snapshot, sources = self.build(project_id)
        result = restore_snapshot(self.services, snapshot, sources, as_copy=True)
        project = result.get("project") or {}
        identifier = result.get("projectId") or project.get("id")
        if not identifier:
            raise CloudError(500, "LOCAL_COPY_FAILED", "The project copy could not be verified. Resolve the conflict again after checking local storage.")
        return identifier

    def start(self) -> None:
        if self.thread is None:
            # Only a matching saved profile can have a pending keychain
            # restore. New installs can start device verification immediately.
            self._restoring = bool(self.monitor and self.cloud and self.vault.persistent and self.resume_account
                                   and self.monitor.saved.get("account") == self.resume_account)
            self.thread = threading.Thread(target=self._run, name="phynite-cloud-sync", daemon=True)
            self.thread.start()

    def _run(self) -> None:
        interval = 2 if self.monitor else 5
        delay = 0 if self._restoring else interval
        while not self.closed.is_set():
            # Group comparison rows from one UI action. A completion should
            # not wait for the next periodic monitoring heartbeat.
            if self._delivery_ready.wait(delay) and self.closed.wait(0.18):
                break
            self._delivery_ready.clear()
            if self.closed.is_set():
                break
            delay = interval
            try:
                self.tick()
            except Exception:
                # Individual project states carry safe actionable errors. Do not
                # print endpoints, tokens, input payloads or private file paths.
                continue
            finally:
                self._restoring = False

    def tick(self) -> None:
        with self.lock:
            if not self.cloud or not self.sync:
                return
            if not self.cloud.account and self.resume_account and not self.cloud.google.current() and time.time() - self.resume_attempt >= 60:
                self.resume_attempt = time.time()
                if self.monitor and self.monitor.saved.get("account") != self.resume_account:
                    self._expired()
                    return
                self._restoring = self.monitor is not None and self.vault.persistent
                try:
                    self.cloud.resume(self.resume_account)
                    if self.monitor:
                        self._research_owner = self.cloud.account
                finally:
                    self._restoring = False
            if self.monitor:
                if self.cloud.account and self.cloud.account == self._research_owner and not self._stopping(self.cloud.account):
                    self.monitor.tick(self.cloud, self.cloud.account)
                    if self._research_owner and self.cloud.account == self._research_owner and not self._stopping(self._research_owner):
                        self._flush_memory(self._research_owner)
                return
            if not self.cloud.account or _dashboard_only(self.cloud.status()):
                return
            account = self.cloud.account
            for mapping in self.store.list(account):
                if self.cloud.account != account or self._stopping(account):
                    return
                if not mapping["enabled"] or mapping["state"] == "conflict":
                    continue
                project_id = mapping["project"]
                try:
                    pending = self.store.pending(account, project_id)
                    if pending and pending["snapshot"].get("deleted"):
                        # A staged deletion is sent only after local deletion
                        # committed; a crash before that cannot delete cloud data.
                        if self.services.get_item(self.services.owner, "PROJECT", project_id) is None:
                            self.sync.flush(account, project_id)
                        continue
                    if mapping["state"] == "trashed":
                        head = self.cloud.request(account, "GET", f"/v1/sync/projects/{mapping['remote']}/head")
                        if head["revision"] != mapping["revision"] and not head.get("deleted"):
                            self.sync.pull(account, project_id, lambda value, paths: self._apply_clean(account, project_id, None, value, paths))
                        continue
                    snapshot, sources = self.build(project_id)
                    digest = hashlib.sha256(canonical(snapshot)).hexdigest()
                    if digest != mapping.get("sha256"):
                        pending = self.store.pending(account, project_id)
                        if pending is None or hashlib.sha256(canonical(pending["snapshot"])).hexdigest() != digest:
                            self.store.enqueue(account, project_id, snapshot, sources)
                        self.sync.flush(account, project_id)
                    else:
                        head = self.cloud.request(account, "GET", f"/v1/sync/projects/{mapping['remote']}/head")
                        if head["revision"] != mapping["revision"]:
                            self.sync.pull(account, project_id, lambda value, paths: self._apply_clean(account, project_id, digest, value, paths))
                        elif mapping["state"] != "synced" and not self.store.pending(account, project_id):
                            self.store.mark(account, project_id, "synced")
                except CloudError as exc:
                    state = {"SYNC_CONFLICT": "conflict", "SYNC_PROJECT_BUSY": "pending", "SYNC_PAUSED": "pending",
                             "CLOUD_UNAVAILABLE": "offline", "CLOUD_UPLOAD_FAILED": "offline",
                             "CLOUD_DOWNLOAD_FAILED": "offline"}.get(exc.code, "quota" if "QUOTA" in exc.code else "error")
                    self.store.mark(account, project_id, "pending" if self.reconnect_required else state, str(exc))

    @staticmethod
    def _capacity(cloud: CloudClient, account: str) -> dict[str, Any]:
        storage = cloud.request(account, "GET", "/v1/account/usage")["usage"]["storage"]
        limit = storage.get("cloudQuotaBytes", storage.get("researchQuotaBytes"))
        capacity = {**storage, "limitBytes": limit}
        if type(limit) is int:
            capacity["availableBytes"] = max(0, limit - int(storage.get("bytes", 0)) - int(storage.get("uploadReservedBytes", 0)))
        return capacity

    @staticmethod
    def _preview(project_id: str, snapshot: dict[str, Any], mapping: dict[str, Any], chunks: dict[str, int]) -> dict[str, Any]:
        artifacts = snapshot["artifacts"]
        raw = canonical(snapshot)
        digest = hashlib.sha256(raw).hexdigest()
        unchanged = mapping.get("sha256") == digest
        transfer = 0
        # An acknowledged snapshot resumes with a head check. For changed
        # projects count each distinct chunk once across this owner's selection.
        # The server may already hold additional chunks, so this is an upper bound.
        if not unchanged:
            for item in artifacts:
                sha, size = item["sha256"], item["sizeBytes"]
                if sha not in chunks:
                    chunks[sha] = size
                    transfer += size
                elif chunks[sha] != size:
                    raise CloudError(409, "SYNC_LOCAL_INTEGRITY", "A shared transfer chunk has inconsistent sizes.")
        return {"projectId": project_id, "snapshotSha256": digest, "artifactCount": len(artifacts),
                "transferBytes": transfer, "metadataBytes": 0 if unchanged else len(raw), "unchanged": unchanged,
                "missingAssets": snapshot["document"].get("missingAssets", []),
                "scope": "Project configuration, inputs, conversations and completed results. A complete local copy is retained."}

    def _review(self, cloud: CloudClient, account: str, selection: Any, *, confirm: bool) -> dict[str, Any]:
        if not isinstance(selection, list) or not selection:
            raise CloudError(400, "SYNC_SELECTION_REQUIRED", "Select at least one project to review.")
        previews, staged = {}, {}
        chunks: dict[str, int] = {}
        for item in selection:
            project = item.get("projectId") if isinstance(item, dict) else None
            if not isinstance(project, str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", project) or project in previews:
                raise CloudError(400, "SYNC_SELECTION_INVALID", "Choose each project only once.")
            mapping = self.store.status(account, project)
            if mapping["enabled"]:
                raise CloudError(409, "SYNC_MAPPING_CHANGED", "Sync settings changed. Review the selected projects again.")
            snapshot, sources = self.build(project)
            previews[project] = self._preview(project, snapshot, mapping, chunks)
            if confirm:
                if item.get("confirmSha256") != previews[project]["snapshotSha256"]:
                    raise CloudError(409, "SYNC_CONFIRMATION_REQUIRED", "A project changed. Review the selection again before uploading.")
                staged[project] = self.store.stage_snapshot(project, snapshot, sources)
        capacity = self._capacity(cloud, account)
        total = sum(row["transferBytes"] + row["metadataBytes"] for row in previews.values())
        if confirm:
            if capacity.get("availableBytes") is not None and total > capacity["availableBytes"]:
                raise CloudError(409, "SYNC_QUOTA", "The selection exceeds the available storage. Select fewer projects.")
            self.store.enable_reviewed(account, staged)
        return {"accountId": account, "projects": list(previews.values()), "totalBytes": total, "cloudStorage": capacity}

    def close(self) -> None:
        self.closed.set()
        self._delivery_ready.set()
        if self.thread:
            self.thread.join(timeout=2)

    def _stopping(self, account: str, project: str | None = None) -> bool:
        # The transfer itself holds self.lock. This independent, short-lived
        # lock lets a waiting stop request interrupt it at a safe boundary.
        with self.stop_lock:
            return self.closed.is_set() or any(
                owner == account and (project is None or target is None or target == project)
                for owner, target in self.stops.values()
            )

    @contextmanager
    def _serialized(self, method: str, path: str, payload: dict[str, Any]):
        disable = re.fullmatch(r"/__local/sync/([A-Za-z0-9_-]{1,100})/disable", path)
        if method != "POST" or not self.cloud or (not disable and path != "/__local/cloud/logout"):
            with self.lock:
                yield
            return
        account = self.cloud.account
        # Legacy sign-out sends an empty body. Bind it to the account that
        # was connected at entry and recheck after waiting for the lock.
        if payload.get("accountId", account) != account:
            raise CloudError(409, "CLOUD_ACCOUNT_CHANGED", "The connected account changed. Refresh settings.")
        ticket = object()
        if account and (not disable or payload.get("accountId") == account):
            with self.stop_lock:
                self.stops[ticket] = (account, disable.group(1) if disable else None)
        try:
            with self.lock:
                if self.cloud.account != account:
                    raise CloudError(409, "CLOUD_ACCOUNT_CHANGED", "The connected account changed. Refresh settings.")
                yield
        finally:
            with self.stop_lock:
                self.stops.pop(ticket, None)

    def handle(self, method: str, path: str, payload: dict[str, Any], query: dict[str, str] | None = None, *, internal: bool = False) -> dict[str, Any]:
        try:
            # Read only the current, owner-bound cache on the live heartbeat.
            # A slow monitoring request must not block this local check.
            if path == "/__local/canvas-workspaces" and method == "GET" and payload == {} and not query:
                return response(200, self._canvas_workspaces())
            with self._serialized(method, path, payload):
                return response(200, self._handle(method, path, payload, query or {}, internal))
        except CloudError as exc:
            raise ApiError(exc.status, str(exc), exc.code) from None

    def _handle(self, method: str, path: str, payload: dict[str, Any], query: dict[str, str], internal: bool) -> dict[str, Any]:
        if path == "/__local/canvas-grant" and method == "POST" and internal and not query:
            return self._canvas_grant(payload)
        if path == "/__local/cloud" and method == "GET":
            return self.cloud_status()
        if path == "/__local/cloud/memory" and method == "POST" and not query:
            return self._memory_list(payload)
        if path == "/__local/cloud/memory/status" and method == "POST" and not query:
            return self._memory_status(payload)
        if path == "/__local/cloud/memory/metric" and method == "POST" and not query:
            return self._memory_metric(payload)
        if path.startswith("/__local/cloud/monitor"):
            if not self.monitor or not self.cloud or not self.cloud.account:
                raise CloudError(403, "RESEARCH_REQUIRED", "Connect your Research workspace first.")
            if method == "GET" and path == "/__local/cloud/monitor":
                return self.monitor.status()
            if method == "POST" and path in {"/__local/cloud/monitor/" + action for action in ("review", "confirm", "stop")}:
                return self.monitor.action(self.cloud, self.cloud.account, path.split("/")[-1], payload)
            raise CloudError(404, "NOT_FOUND", "Unknown monitoring action.")
        if method == "POST" and path == "/__local/cloud/google/access":
            if not self.cloud or not self.cloud.account or payload.get("accountId") != self.cloud.account:
                raise CloudError(409, "CLOUD_ACCOUNT_CHANGED", "The connected account changed. Refresh settings.")
            self.cloud.refresh_access(self.cloud.account)
            return self.cloud_status()
        if method == "POST" and path in {"/__local/cloud/google/start", "/__local/cloud/google/status", "/__local/cloud/google/cancel"}:
            if not self.cloud:
                raise CloudError(503, "CLOUD_NOT_CONFIGURED", "Phynite Cloud connection is not configured in this build.")
            if self.cloud.account:
                raise CloudError(409, "CLOUD_CONNECTED", "Sign out before connecting a different account.")
            if path.endswith("/start"):
                return self.cloud.google.start()
            status = self.cloud.finish_google(payload.get("userCode"), cancel=path.endswith("/cancel"))
            if status == "approved":
                if self.monitor:
                    try:
                        self.monitor.bind(self.cloud.account)
                        # A fresh device approval, including a session-only
                        # restart, always requires a new monitoring review.
                        self.monitor.pause()
                    except Exception:
                        self.cloud.logout()
                        raise
                self._save_account(self.cloud.account)
                if self.monitor:
                    self._research_owner = self.cloud.account
            return {"status": status}
        if path == "/__local/cloud/login" and method == "POST":
            if self.monitor:
                raise CloudError(403, "RESEARCH_ONLY", "Approve this computer in your browser to open Research.")
            if not self.cloud:
                raise CloudError(503, "CLOUD_NOT_CONFIGURED", "Phynite Cloud connection is not configured in this build.")
            self.cloud.login(payload.get("identifier"), payload.get("password"))
            self._save_account(self.cloud.account)
            return self.cloud_status()
        if path == "/__local/cloud/logout" and method == "POST":
            self._research_owner = None
            if self.monitor:
                self.monitor.pause()
            self.resume_account = None
            self._save_account(None)
            result = self.cloud.logout() if self.cloud else {"connected": False}
            return {**self.cloud_status(), **result}
        if path == "/__local/gateway/environment" and method == "GET":
            if not internal:
                raise CloudError(404, "NOT_FOUND", "This operation is only available to the local application server.")
            return self.gateway.environment()
        if path == "/__local/gateway":
            if method == "GET":
                return self.gateway_status()
            if method == "PUT":
                self.gateway.configure(payload.get("baseUrl"), payload.get("token"))
                return self.gateway_status()
            if method == "DELETE":
                self.gateway.disconnect()
                return self.gateway_status()
        if path == "/__local/gateway/discover" and method == "POST":
            self.gateway.discover()
            return self.gateway_status()
        if path == "/__local/gateway/probe" and method == "POST":
            self.gateway.probe(payload.get("modelId"))
            return self.gateway_status()
        if path == "/__local/sync" and method == "GET":
            cloud, account = self._connected()
            inventory = {"accountId": account, "projects": self.store.list(account)}
            try:
                return {**inventory, "cloudProjects": cloud.request(account, "GET", "/v1/sync/projects")["projects"]}
            except CloudError as exc:
                if self.reconnect_required or exc.code == "CLOUD_ACCESS_REQUIRED":
                    raise
                return {**inventory, "cloudProjects": [], "error": str(exc)}
        if method == "POST" and path in {"/__local/sync/review", "/__local/sync/confirm"}:
            cloud, account = self._connected()
            if payload.get("accountId") != account:
                raise CloudError(409, "CLOUD_ACCOUNT_CHANGED", "The connected account changed. Review these projects again.")
            return self._review(cloud, account, payload.get("projects"), confirm=path.endswith("/confirm"))
        match = re.fullmatch(r"/__local/sync/([A-Za-z0-9_-]{1,100})(?:/(preview|enable|disable|download|flush|resolve|restore))?", path)
        if match:
            cloud, account = self._connected()
            project_id, action = match.groups()
            if method == "POST" and ("accountId" in payload or cloud.status().get("provider") == "google") and payload.get("accountId") != account:
                raise CloudError(409, "CLOUD_ACCOUNT_CHANGED", "The connected account changed. Review this project again.")
            if method == "GET" and not action:
                return self.store.status(account, project_id)
            if action == "preview" and method == "POST":
                snapshot, _ = self.build(project_id)
                preview = self._preview(project_id, snapshot, self.store.status(account, project_id), {})
                return {**preview, "cloudStorage": self._capacity(cloud, account)}
            if action == "enable" and method == "POST":
                if cloud.status().get("provider") == "google":
                    self._review(cloud, account, [{"projectId": project_id, "confirmSha256": payload.get("confirmSha256")}], confirm=True)
                    return self.store.status(account, project_id)
                snapshot, sources = self.build(project_id)
                if payload.get("confirmSha256") != hashlib.sha256(canonical(snapshot)).hexdigest():
                    raise CloudError(409, "SYNC_CONFIRMATION_REQUIRED", "Preview and confirm this project's upload scope before enabling Cloud Sync.")
                self.store.enable_reviewed(account, {project_id: self.store.stage_snapshot(project_id, snapshot, sources)})
                return self.store.status(account, project_id)
            if action == "disable" and method == "POST":
                self.store.disable(account, project_id)
                return self.store.status(account, project_id)
            if action == "download" and method == "POST":
                mapping = self.store.status(account, project_id)
                self.store.enable(account, project_id)
                current, sources = self._local_snapshot(project_id)
                digest = hashlib.sha256(canonical(current)).hexdigest() if current is not None else None
                if digest != mapping.get("sha256"):
                    self._reject_changed_local(account, project_id, current, sources)
                return self.sync.pull(account, project_id, lambda value, paths: self._apply_clean(account, project_id, digest, value, paths))
            if action == "flush" and method == "POST":
                pending = self.store.pending(account, project_id)
                if pending and pending["snapshot"].get("deleted") and self.services.get_item(self.services.owner, "PROJECT", project_id):
                    raise CloudError(409, "SYNC_DELETE_NOT_COMMITTED", "The local project deletion has not committed. Retry deletion before publishing its tombstone.")
                return self.sync.flush(account, project_id)
            if action == "resolve" and method == "POST":
                return self.sync.resolve(account, project_id, payload.get("choice"), apply_snapshot=self._apply, copy_local=lambda: self._copy(project_id))
            if action == "restore" and method == "POST":
                mapping = self.store.status(account, project_id)
                head = cloud.request(account, "GET", f"/v1/sync/projects/{mapping.get('remote', project_id)}/head")
                if not head.get("deleted") or int(head.get("trashUntilEpoch", 0)) <= time.time():
                    raise CloudError(410, "SYNC_TRASH_EXPIRED", "Choose a project still inside its 15-day Trash window.")
                current, sources = self._local_snapshot(project_id)
                if current is not None:
                    self.store.enable(account, project_id)
                    self._reject_changed_local(account, project_id, current, sources)
                self.store.enable(account, project_id)
                self.sync.pull(account, project_id, lambda value, paths: self._apply_clean(account, project_id, None, value, paths))
                with self.services.table.atomic():
                    self.services.update_item(self.services.owner, "PROJECT", project_id, {"trashed": False, "trashUntilEpoch": 0})
                    snapshot, sources = self.build(project_id)
                    self.store.enqueue(account, project_id, snapshot, sources)
                return self.sync.flush(account, project_id)
        if path.startswith("/__local/cloud/compute"):
            cloud, account = self._connected()
            if path == "/__local/cloud/compute" and method == "GET":
                return {"executions": self.compute.list(self.services)}
            if path == "/__local/cloud/compute/catalog" and method == "GET":
                result = cloud.request(account, "GET", "/v1/compute/catalog")
                try:
                    pilot = cloud.request(account, "GET", "/v1/account")["account"].get("pilotCompute")
                except CloudError:
                    pilot = {"available": False, "status": "unavailable"}
                return {**result, "pilot": pilot}
            if path == "/__local/cloud/compute/preview" and method == "POST":
                return self.compute.preview_calculation(self.services, payload.get("calculationId"), {key: payload[key] for key in ("cloudMode", "computeProfileId") if key in payload})
            match = re.fullmatch(r"/__local/cloud/compute/([a-f0-9]{32})(?:/(prepare|submit|cancel|download))?", path)
            if match:
                identifier, action = match.groups()
                if not action and method == "GET":
                    return self.compute.status(identifier)
                if action == "prepare" and method == "POST":
                    return self.compute.prepare(identifier, payload.get("confirmSha256"))
                if action == "submit" and method == "POST":
                    return self.compute.submit(identifier, payload.get("confirmSha256"), payload.get("confirmQuoteId"))
                if action == "cancel" and method == "POST":
                    return self.compute.cancel(identifier)
                if action == "download" and method == "POST":
                    return self.compute.import_results(self.services, identifier)
        raise CloudError(404, "NOT_FOUND", "This local connection operation was not found.")
