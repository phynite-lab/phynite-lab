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
from typing import Any

from .cloud_client import CloudClient, CloudError
from .cloud_compute import CloudCompute
from .gateway import GatewayRegistry
from .snapshots import build_project_snapshot
from .research_monitor import ResearchMonitor, profile_id
from .sync import SyncEngine, SyncStore
from .vault import CredentialVault

from backend.local_api.domain.phynite_core import ApiError, response
from backend.local_api.domain.project_sync import canonical


_CANVAS_DIRECTORY = "000000000000"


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

    def _canvas_key(self, account: str) -> dict[str, str]:
        # Outside the owner partition scanned by exports, sync and monitoring.
        return {"PK": "LOCAL#CANVAS#" + self.services.owner, "SK": account}

    def _canvas_project(self, project_id: str) -> bool:
        owner = self.services.owner
        item = self.services.get_item(owner, "PROJECT", project_id)
        return bool(item and item.get("ownerId") == owner and item.get("id") == project_id
                    and not any(item.get(key) for key in ("trashed", "deleting", "executionOnly"))
                    and item.get("status") != "DELETING")

    def _canvas_workspaces(self, change: dict[str, Any] | None = None) -> dict[str, list[dict[str, str]]]:
        cloud, account = self.cloud, self._research_owner
        if not cloud or not account or not self._research_user():
            raise CloudError(403, "RESEARCH_REQUIRED", "Connect this computer to Research first.")
        if change is not None:
            if (not isinstance(change, dict) or set(change) != {"id", "workspace"}
                    or not isinstance(change["id"], str) or not re.fullmatch(r"[A-Za-z0-9_-]{1,100}", change["id"])
                    or change["workspace"] != "personal" and not _canvas_team(change["workspace"])):
                raise CloudError(400, "CANVAS_INVALID", "Choose a project and a workspace.")
            # Moving back to Personal only removes local permission. Do not
            # make it depend on reaching the hosted service.
            if change["workspace"] != "personal":
                cloud.refresh_access(account)
        user = cloud.current_research_user(account)
        if not user or self._stopping(account):
            raise CloudError(403, "CANVAS_DENIED", "The Research session ended.")
        memberships = {space["id"]: space["membership"] for space in user["spaces"] if _canvas_team(space["id"])}
        table = self.services.table
        key = self._canvas_key(account)
        with table.atomic():
            rows = table.get_item(Key=key).get("Item", {}).get("projects", {})
            if change is not None:
                project, workspace = change["id"], change["workspace"]
                if not self._canvas_project(project):
                    raise CloudError(404, "PROJECT_NOT_FOUND", "Choose an active local project.")
                if workspace == "personal":
                    rows.pop(project, None)
                elif workspace not in memberships:
                    raise CloudError(403, "CANVAS_DENIED", "This team workspace is unavailable.")
                else:
                    previous = rows.get(project, {})
                    if previous.get("workspace") != workspace or previous.get("membership") != memberships[workspace]:
                        used = {item["code"] for item in rows.values()} | {_CANVAS_DIRECTORY}
                        code = secrets.token_hex(6).upper()
                        while code in used:
                            code = secrets.token_hex(6).upper()
                        rows[project] = {"code": code, "workspace": workspace, "membership": memberships[workspace]}
                table.put_item(Item={**key, "projects": rows})
            return {"projects": [
                {"id": project, "workspace": row["workspace"], "code": row["code"]}
                for project, row in rows.items()
                if memberships.get(row["workspace"]) == row["membership"] and self._canvas_project(project)
            ]}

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
            grant = cloud._json("https://research.phynitelab.com/api/research/canvas", "POST", payload,
                                {"Authorization": "Bearer " + session["accessToken"]})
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
            checkpoint = self.before_project_delete(project_id)
            try:
                yield
            except BaseException:
                self.store.restore_checkpoint(checkpoint)
                raise
            if self._research_owner and not self.services.get_item(self.services.owner, "PROJECT", project_id):
                key = self._canvas_key(self._research_owner)
                with self.services.table.atomic():
                    record = self.services.table.get_item(Key=key).get("Item")
                    if record and record["projects"].pop(project_id, None):
                        self.services.table.put_item(Item=record)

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
        while not self.closed.wait(delay):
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
        if path == "/__local/canvas-workspaces" and method == "POST" and not query and isinstance(payload, dict):
            return self._canvas_workspaces(payload)
        if path == "/__local/canvas-grant" and method == "POST" and internal and not query:
            return self._canvas_grant(payload)
        if path == "/__local/cloud" and method == "GET":
            return self.cloud_status()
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
