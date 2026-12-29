"""Exercise the native browser handoff and sync consent without contacting a service."""
from __future__ import annotations

import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
from pathlib import Path
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.parse import parse_qs

from backend.local_api.cloud_client import CloudError
from backend.local_api.connections import DesktopConnections
from backend.local_api.domain.phynite_core import ApiError


API = "https://api.example.test"
HOSTED = "https://test.auth.ap-southeast-1.amazoncognito.com"
ISSUER = "https://cognito-idp.ap-southeast-1.amazonaws.com/ap-southeast-1_Pool"
DEVICE = "/__local/cloud/google/"
REQUEST = "A" * 43
CODE = "BCDEFGHJ"
URL = "https://phynitelab.com/auth/device?request=" + REQUEST


def encode(data):
    return base64.urlsafe_b64encode(data).decode().rstrip("=")


def token(**claims):
    # These are simulated direct HTTPS responses. No token is sent outside the test.
    return ".".join([encode(b'{"alg":"RS256"}'), encode(json.dumps(claims).encode()), "fixture"])


class LocalGoogleTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        with patch("backend.local_api.vault._system_backend", return_value=None):
            self.app = DesktopConnections(self.root, Mock(), cloud_config={
                "apiOrigin": API, "region": "ap-southeast-1", "clientId": "legacy"})
        self.cloud = self.app.cloud
        self.cloud.opener = Mock()
        self.cloud.opener.open.side_effect = self.open
        self.urls = []
        self.relay = {"requestId": REQUEST, "deviceSecret": "B" * 43}
        self.start = {**self.relay, "clientId": "google", "userCode": CODE, "issuer": ISSUER,
                      "hostedUi": HOSTED, "expiresIn": 300, "verificationUrl": URL}
        self.poll = {"status": "approved", "code": "one-time-code"}
        self.user = {"id": "linked-owner", "subject": "google-sub", "email": "someone@example.test",
                     "name": "Researcher", "pilotAccess": True}
        self.overrides = {}
        self.quota = 5000
        self.setup_required = False
        self.revision = 1
        self.app.build = self.build

    def build(self, project):
        return {"schemaVersion": 1, "projectId": project, "document": {"value": self.revision},
                "artifacts": [], "deleted": False}, {}

    def open(self, request, timeout):
        url = request.full_url
        self.urls.append(url)
        if url == API + "/public/auth/device/start":
            self.auth = json.loads(request.data)
            self.assertEqual(set(self.auth), {"challenge", "nonce"})
            for value in self.auth.values():
                self.assertRegex(value, r"^[A-Za-z0-9_-]{43}$")
            reply = self.start
        elif url in {API + "/public/auth/device/poll", API + "/public/auth/device/cancel"}:
            self.assertEqual(json.loads(request.data), self.relay)
            reply = self.poll
        elif url == HOSTED + "/oauth2/token":
            self.assertEqual(request.get_header("Content-type"), "application/x-www-form-urlencoded")
            form = parse_qs(request.data.decode())
            self.assertEqual(form["client_id"], ["google"])
            if form["grant_type"] == ["authorization_code"]:
                self.assertEqual(form["code"], ["one-time-code"])
                self.assertEqual(form["redirect_uri"], ["https://phynitelab.com/api/auth/device/callback"])
                self.verifier = form["code_verifier"][0]
                self.assertEqual(encode(hashlib.sha256(self.verifier.encode()).digest()), self.auth["challenge"])
                reply = {"refresh_token": "private-refresh"}
            else:
                self.assertEqual(form["grant_type"], ["refresh_token"])
                self.assertEqual(form["refresh_token"], ["private-refresh"])
                reply = {}
            common = {"iss": ISSUER, "sub": "google-sub", "exp": int(time.time()) + 3600}
            self.access = token(**common, token_use="access", client_id="google")
            reply.update(access_token=self.access, id_token=token(**{**common, "token_use": "id",
                         "aud": "google", "nonce": self.auth["nonce"], **self.overrides}))
        elif url == HOSTED + "/oauth2/revoke":
            self.assertEqual(parse_qs(request.data.decode()), {"client_id": ["google"], "token": ["private-refresh"]})
            return io.BytesIO(b"")
        else:
            self.assertEqual(request.get_header("Authorization"), "Bearer " + self.access)
            self.assertEqual(request.method, "GET")
            if url == API + "/federated/v1/me":
                if self.setup_required:
                    raise HTTPError(url, 409, "Setup", {}, io.BytesIO(b'{"code":"ACCOUNT_SETUP_REQUIRED"}'))
                reply = {"user": self.user}
            elif url == API + "/federated/v1/account/usage":
                reply = {"usage": {"storage": {"cloudQuotaBytes": self.quota, "bytes": 1, "uploadReservedBytes": 2}}}
            elif url == API + "/federated/v1/sync/projects":
                reply = {"projects": []}
            else:
                self.fail("Unexpected request " + url)
        return io.BytesIO(json.dumps(reply).encode())

    def call(self, path, body=None, method="POST"):
        return json.loads(self.app.handle(method, path, body or {})["body"])

    def login(self):
        self.assertEqual(self.call(DEVICE + "start"), {"verificationUrl": URL, "userCode": CODE})
        return self.call(DEVICE + "status", {"userCode": CODE})["status"]

    def test_pkce_keeps_credentials_native_and_login_never_enables_sync(self):
        self.poll = {"status": "pending"}
        self.assertEqual(self.login(), "pending")
        self.assertIsNone(self.cloud.account)
        self.poll = {"status": "approved", "code": "one-time-code"}
        self.assertEqual(self.login(), "approved")
        self.assertEqual(self.urls.count(API + "/public/auth/device/start"), 1)
        self.assertEqual(self.cloud.account, "linked-owner")
        self.assertEqual(json.loads(self.app.state_path.read_text()), {"account": "linked-owner"})
        exposed = json.dumps(self.call("/__local/cloud", method="GET"))
        for secret in ["private-refresh", self.verifier, self.relay["deviceSecret"], self.access, self.auth["nonce"]]:
            self.assertNotIn(secret, exposed)
        self.app.tick()
        self.assertEqual(self.app.store.list("linked-owner"), [])
        self.assertFalse(any("/sync/" in url for url in self.urls))
        self.assertEqual(self.call("/__local/sync", method="GET")["projects"], [])
        self.assertTrue(self.call("/__local/cloud/logout")["remoteRevocationConfirmed"])
        self.assertEqual(self.urls[-1], HOSTED + "/oauth2/revoke")
        self.assertFalse(self.cloud.status()["connected"])

    def test_expiry_and_cancellation_discard_verifier(self):
        self.call(DEVICE + "start")
        self.assertEqual(self.call(DEVICE + "cancel", {"userCode": "old-code"})["status"], "expired")
        self.assertEqual(self.call(DEVICE + "cancel", {"userCode": CODE})["status"], "cancelled")
        self.assertIsNone(self.cloud.google.pending)
        self.call(DEVICE + "start")
        self.cloud.google.pending["deadline"] = 0
        self.assertEqual(self.call(DEVICE + "status", {"userCode": CODE})["status"], "expired")
        self.assertIsNone(self.cloud.account)
        self.assertFalse(any("/oauth2" in url for url in self.urls))

    def test_untrusted_handoff_and_mismatched_claims_fail_closed(self):
        for key, bad in [("hostedUi", HOSTED + ".invalid"), ("issuer", ISSUER.replace("ap-southeast-1", "us-east-1")),
                         ("verificationUrl", URL + "&redirect=other"), ("clientId", "invalid client")]:
            with self.subTest(key=key), patch.dict(self.start, {key: bad}), self.assertRaises(ApiError):
                self.call(DEVICE + "start")
        for key, bad in [("nonce", "wrong"), ("iss", HOSTED), ("exp", 1), ("aud", "legacy"), ("sub", "different")]:
            self.overrides = {key: bad}
            with self.subTest(key=key), self.assertRaises(ApiError):
                self.login()
        self.assertIsNone(self.cloud.account)
        self.assertFalse(self.app.state_path.exists())

    def test_setup_and_dashboard_only_accounts_do_not_access_sync(self):
        self.setup_required = True
        self.assertEqual(self.login(), "setup-required")
        self.assertIsNone(self.cloud.account)
        self.setup_required = False
        self.user["pilotAccess"] = False
        self.assertEqual(self.login(), "approved")
        self.app.store.enable("linked-owner", "old-project")
        self.app.tick()
        with self.assertRaises(ApiError):
            self.call("/__local/sync", method="GET")
        self.assertFalse(any("/sync/" in url for url in self.urls))

    def test_refresh_and_resume_revalidate_owner_before_sync(self):
        self.assertEqual(self.login(), "approved")
        name = "cloud:" + API + ":linked-owner"
        self.app.vault.memory[name]["expiresAt"] = 1
        self.call("/__local/sync", method="GET")
        self.assertEqual(self.urls.count(HOSTED + "/oauth2/token"), 2)
        self.assertEqual(self.app.vault.read(name)["refreshToken"], "private-refresh")
        self.app.vault.memory[name]["expiresAt"] = 1
        self.user["id"] = "other"
        with self.assertRaises(CloudError):
            self.cloud.resume("linked-owner")
        self.assertIsNone(self.cloud.account)
        self.assertEqual(self.urls.count(API + "/federated/v1/sync/projects"), 1)

    def test_consent_checks_all_projects_owner_quota_and_updated_inputs_atomically(self):
        self.assertEqual(self.login(), "approved")
        selected = {"accountId": "linked-owner", "projects": [{"projectId": "si"}, {"projectId": "ge"}]}
        review = self.call("/__local/sync/review", selected)
        self.assertEqual(review["cloudStorage"]["availableBytes"], self.quota - 3)
        self.assertGreater(review["totalBytes"], 0)
        confirmation = {"accountId": "linked-owner", "projects": [
            {"projectId": row["projectId"], "confirmSha256": row["snapshotSha256"]} for row in review["projects"]]}
        with self.assertRaises(ApiError):
            self.call("/__local/sync/confirm", {**confirmation, "accountId": "other"})
        self.quota = 1
        with self.assertRaises(ApiError):
            self.call("/__local/sync/confirm", confirmation)
        self.quota = 5000
        with patch.dict(confirmation["projects"][1], {"confirmSha256": "wrong"}), self.assertRaises(ApiError):
            self.call("/__local/sync/confirm", confirmation)
        self.assertEqual(self.app.store.list("linked-owner"), [])
        self.call("/__local/sync/confirm", confirmation)
        self.assertEqual([row["project"] for row in self.app.store.list("linked-owner")], ["ge", "si"])
        self.assertEqual(self.app.store.list("other"), [])
        self.assertIsNotNone(self.app.store.pending("linked-owner", "si"))
        self.call("/__local/sync/si/disable", {"accountId": "linked-owner"})
        self.call("/__local/cloud/logout")
        self.assertEqual(self.login(), "approved")
        with patch.object(self.app.sync, "flush") as flush:
            self.app.tick()
            flush.assert_called_once_with("linked-owner", "ge")

    def test_reenabled_clean_project_does_not_replace_cloud_head(self):
        self.assertEqual(self.login(), "approved")
        account = {"accountId": "linked-owner"}
        row = self.call("/__local/sync/si/preview", account)
        payload = {**account, "confirmSha256": row["snapshotSha256"]}
        with self.assertRaises(ApiError):
            self.call("/__local/sync/si/enable", {"confirmSha256": row["snapshotSha256"]})
        self.call("/__local/sync/si/enable", payload)
        queued = self.app.store.pending("linked-owner", "si")
        self.app.store.acknowledge("linked-owner", "si", queued["generation"], 1, row["snapshotSha256"])
        self.call("/__local/sync/si/disable", account)
        self.quota = 3  # Exactly zero free bytes.
        review = self.call("/__local/sync/review", {**account, "projects": [{"projectId": "si"}]})
        self.assertEqual(review["totalBytes"], 0)
        self.assertTrue(review["projects"][0]["unchanged"])
        self.assertEqual(self.call("/__local/sync/si/enable", payload)["state"], "synced")
        self.assertIsNone(self.app.store.pending("linked-owner", "si"))

    def test_offline_and_conflict_leave_the_consent_and_queue_intact(self):
        self.assertEqual(self.login(), "approved")
        selection = {"accountId": "linked-owner", "projects": [{"projectId": "si"}]}
        row = self.call("/__local/sync/review", selection)["projects"][0]
        selection["projects"][0]["confirmSha256"] = row["snapshotSha256"]
        self.call("/__local/sync/confirm", selection)
        for code, expected in [("CLOUD_UNAVAILABLE", "offline"), ("STORAGE_QUOTA", "quota"), ("SYNC_CONFLICT", "conflict")]:
            with patch.object(self.app.sync, "flush", side_effect=CloudError(409, code, "fixture")):
                self.app.tick()
            item = self.app.store.status("linked-owner", "si")
            self.assertTrue(item["enabled"])
            self.assertEqual(item["state"], expected)
        with patch.object(self.app.sync, "flush") as blocked:
            self.app.tick()
            blocked.assert_not_called()

    def test_cached_native_paid_account_with_no_pilot_keeps_legacy_api_access(self):
        account = "paid-owner"
        user = {"id": account, "pilotAccess": False, "paidComputeActivated": True}
        self.app.vault.write("cloud:" + API + ":" + account, {
            "user": user, "accessToken": "paid-session", "refreshToken": "paid-refresh",
            "expiresAt": time.time() + 3600,
        })
        self.app.resume_account = account
        self.app.store.enable(account, "si")
        self.cloud.opener.open.side_effect = [
            io.BytesIO(json.dumps({"user": user}).encode()), io.BytesIO(b'{"projects":[]}'),
        ]
        with patch.object(self.app.sync, "flush") as flush:
            self.app.tick()
            flush.assert_called_once_with(account, "si")
        self.assertEqual(self.call("/__local/sync", method="GET")["accountId"], account)
        requests = [call.args[0] for call in self.cloud.opener.open.call_args_list]
        self.assertEqual([request.full_url for request in requests], [API + "/v1/me", API + "/v1/sync/projects"])
        self.assertTrue(all(request.get_header("Authorization") == "Bearer paid-session" for request in requests))

    def with_chunks(self, count):
        def build(project):
            snapshot, sources = self.build(project)
            for index in range(count):
                data = bytes([index]) * 1024
                digest = hashlib.sha256(data).hexdigest()
                source = self.root / digest
                source.write_bytes(data)
                sources[digest] = source
                snapshot["artifacts"].append({"path": f"file/{index}", "sha256": digest,
                                              "sizeBytes": len(data), "contentType": "application/octet-stream"})
            return snapshot, sources
        self.app.build = build

    def test_shared_blob_is_counted_only_once_at_review_and_confirmation(self):
        self.assertEqual(self.login(), "approved")
        self.with_chunks(1)
        selection = {"accountId": "linked-owner", "projects": [{"projectId": "si"}, {"projectId": "ge"}]}
        result = self.call("/__local/sync/review", selection)
        self.assertEqual([item["transferBytes"] for item in result["projects"]], [1024, 0])
        self.assertEqual(result["totalBytes"], 1024 + sum(item["metadataBytes"] for item in result["projects"]))
        self.quota = result["totalBytes"] + 3
        for item, project in zip(selection["projects"], result["projects"]):
            item["confirmSha256"] = project["snapshotSha256"]
        confirmed = self.call("/__local/sync/confirm", selection)
        self.assertEqual(confirmed["totalBytes"], result["totalBytes"])
        for project in ("si", "ge"):
            self.assertIsNotNone(self.app.store.pending("linked-owner", project))

    def test_refresh_dashboard_access_requires_current_owner(self):
        self.user["pilotAccess"] = False
        self.assertEqual(self.login(), "approved")
        self.user["pilotAccess"] = True
        with self.assertRaises(ApiError):
            self.call(DEVICE + "access", {"accountId": "other"})
        self.assertFalse(self.cloud.status()["user"]["pilotAccess"])
        updated = self.call(DEVICE + "access", {"accountId": "linked-owner"})
        self.assertTrue(updated["user"]["pilotAccess"])
        self.assertFalse(any("/sync/" in url for url in self.urls))
        self.assertEqual(self.call("/__local/sync", method="GET")["projects"], [])

    def test_invalid_grant_pauses_until_reconnect_without_discarding_outbox(self):
        self.assertEqual(self.login(), "approved")
        self.app.store.enable("linked-owner", "si")
        self.app.vault.memory["cloud:" + API + ":linked-owner"]["expiresAt"] = 0
        self.cloud.opener.open.side_effect = HTTPError(HOSTED + "/oauth2/token", 400, "Invalid", {}, io.BytesIO(b'{"error":"invalid_grant"}'))
        self.app.tick()
        count = self.cloud.opener.open.call_count
        self.app.resume_attempt = 0
        self.app.tick()
        self.assertEqual(self.cloud.opener.open.call_count, count)
        self.assertTrue(self.app.cloud_status()["reconnectRequired"])
        self.assertFalse(self.app.cloud_status()["authenticated"])
        self.assertIsNone(self.app.resume_account)
        self.assertIsNotNone(self.app.store.pending("linked-owner", "si"))
        self.assertEqual(json.loads(self.app.state_path.read_text()), {"account": None, "reconnectRequired": True})
        self.cloud.opener.open.side_effect = self.open
        self.assertEqual(self.login(), "approved")
        self.assertFalse(self.app.cloud_status()["reconnectRequired"])
        with patch.object(self.app.sync, "flush") as flush:
            self.app.tick()
            flush.assert_called_once_with("linked-owner", "si")

    def test_waiting_disable_interrupts_before_second_chunk(self):
        self.check_stop("/__local/sync/ge/disable", 2)
        self.assertFalse(self.app.store.status("linked-owner", "ge")["enabled"])
        self.assertEqual(self.cloud.account, "linked-owner")

    def test_waiting_logout_interrupts_before_commit_and_next_project(self):
        self.check_stop("/__local/cloud/logout", 1)
        self.assertTrue(self.app.store.status("linked-owner", "ge")["enabled"])
        self.assertIsNotNone(self.app.store.pending("linked-owner", "ge"))
        self.assertIsNone(self.cloud.account)

    def check_stop(self, path, chunks):
        self.assertEqual(self.login(), "approved")
        self.with_chunks(chunks)
        for project in ("ge", "si"):
            self.app.store.enable("linked-owner", project)
        waiting, release = threading.Event(), threading.Event()

        def put_chunk(upload, data):
            waiting.set()
            self.assertTrue(release.wait(8))

        def prepare(account, method, route, body):
            self.assertEqual(route, "/v1/sync/projects/ge/prepare")
            return {"prepareId": "test", "uploads": body["snapshot"]["artifacts"]}

        with patch.object(self.cloud, "request", side_effect=prepare) as api, patch.object(self.cloud, "put_chunk", side_effect=put_chunk) as put:
            with ThreadPoolExecutor(max_workers=2) as pool:
                tick = pool.submit(self.app.tick)
                try:
                    self.assertTrue(waiting.wait(5))
                    with self.assertRaises(ApiError):
                        self.call(path, {"accountId": "other"})
                    self.assertFalse(self.app._stopping("linked-owner", "ge"))
                    stop = pool.submit(self.call, path, {"accountId": "linked-owner"})
                    self.assertTrue(any(self.app._stopping("linked-owner", "ge") or release.wait(.01) for _ in range(300)))
                finally:
                    release.set()
                tick.result(timeout=5)
                stop.result(timeout=5)
            self.assertEqual(put.call_count, 1)
            self.assertEqual(api.call_count, 1)
            self.assertFalse(self.app._stopping("linked-owner"))
