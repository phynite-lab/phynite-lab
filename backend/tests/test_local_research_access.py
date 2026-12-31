"""Research locks browser operations, including streams, without stopping a worker."""
from __future__ import annotations

import base64
import io
import json
import os
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.error import HTTPError
from urllib.parse import urlsplit

from backend.local_api.desktop_server import DesktopApplication, handler_for
from backend.local_api.domain.phynite_core import ApiError, owner_partition
from backend.tests import test_local_google as google


ACCOUNT = "r_" + "1" * 32
PHOTO = "/__local/cloud/photo"
PICTURE = "https://lh3.googleusercontent.com/a-/example=s96-c"
PNG = b"\x89PNG\r\n\x1a\nfixture"


def image_response(mime="image/png", data=PNG, status=200):
    image = io.BytesIO(data)
    image.headers, image.status = {"Content-Type": mime}, status
    return image


class ResearchAccessTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root / "research-profile-v1.json").write_text(json.dumps({"version": 1, "deviceId": "f" * 32}))
        server = ThreadingHTTPServer(("127.0.0.1", 0), handler_for)
        self.addCleanup(server.server_close)
        self.port = server.server_address[1]
        with patch("backend.local_api.vault._system_backend", return_value=None), patch.dict(os.environ, {
            "PHYNITE_CLOUD_API_URL": google.API, "PHYNITE_CLOUD_AWS_REGION": "ap-southeast-1",
            "PHYNITE_CLOUD_COGNITO_CLIENT_ID": "legacy",
        }):
            self.app = DesktopApplication(self.root, self.port, "http://127.0.0.1:3024")
        self.addCleanup(self.app.close)
        server.RequestHandlerClass = handler_for(self.app)
        thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": .01}, daemon=True)
        thread.start()
        self.addCleanup(thread.join)
        self.addCleanup(server.shutdown)
        self.headers = {"Authorization": "Bearer " + self.app.token}
        self.conn = self.app.connections
        self.fixture = google.LocalGoogleTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.me = {"user": {**self.fixture.user, "id": ACCOUNT}, "onboarded": True,
                   "spaces": [{"id": "personal", "name": "Personal", "membership": "a" * 32}]}
        self.conn.cloud.opener = Mock()
        self.conn.cloud.opener.open.side_effect = self.open

    def open(self, request, timeout):
        if request.full_url in (google.API + "/federated/v1/research/me",
                                google.API + "/federated/v1/research/me?include=accountPhoto"):
            self.assertEqual(request.get_header("Authorization"), "Bearer " + self.fixture.access)
            return io.BytesIO(json.dumps(self.me).encode())
        return self.fixture.open(request, timeout)

    def call(self, method, path, data=None, headers=None):
        response = self.app.dispatch(method, path, json.dumps(data or {}).encode(),
                                     self.headers if headers is None else headers, {})
        self.assertLess(response["statusCode"], 300)
        return json.loads(response["body"])

    def transfer(self, method, url, body=None):
        target = urlsplit(url)
        connection = HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            connection.request(method, target.path + "?" + target.query, body=body, headers=self.headers)
            response = connection.getresponse()
            response.read()
            return response.status
        finally:
            connection.close()

    def login(self):
        self.call("POST", google.DEVICE + "start")
        return self.call("POST", google.DEVICE + "status", {"userCode": google.CODE})["status"]

    def locked(self):
        session = self.call("GET", "/__local/session")
        self.assertTrue(session["cloud"]["research"])
        self.assertFalse(session["cloud"]["authenticated"])
        self.assertIsNone(session["cloud"]["accountId"])
        self.assertEqual(session["user"]["name"], "Local Researcher")
        for method, path in [
            ("GET", PHOTO), ("GET", "/v1/me"), ("GET", "/v1/projects"), ("POST", "/v1/projects"),
            ("GET", "/__local/hpc/clusters"), ("GET", "/__local/labbook"),
            ("GET", "/__local/jobs/example/recovery"), ("POST", "/__local/jobs/example/recover"),
            ("GET", "/__local/runtime"), ("POST", "/__local/external-skills"),
            ("GET", "/__local/external-skills/library"), ("POST", "/__local/external-skills/library"),
            ("POST", "/__local/cloud/login"), ("GET", "/__local/cloud/monitor"),
            ("POST", "/__local/projects/imports/" + "a"*32 + "/complete"),
            ("PUT", "/__local/projects/imports/" + "a"*32 + "/parts/1"),
        ]:
            with self.subTest(path=path), self.assertRaises(ApiError) as blocked:
                self.call(method, path)
            self.assertEqual((blocked.exception.status, blocked.exception.code), (401, "RESEARCH_LOGIN_REQUIRED"))
        self.assertEqual(self.transfer("GET", "/__local/projects/exports/" + "0"*32), 401)

    def test_display_name_edits_leave_google_identity_unchanged(self):
        self.me["user"]["name"] = "Nara Aditya"
        self.login()
        identity = self.call("GET", "/__local/session")["cloud"]["user"]
        custom = {"displayName": "Dr. Nara", "displayNameSource": "custom"}
        self.call("PUT", "/v1/profile", custom)
        self.call("PATCH", "/v1/profile", {"institution": "Materials Lab"})
        saved = self.call("GET", "/v1/account")["profile"]
        self.assertEqual({k: saved[k] for k in custom}, custom)
        self.assertEqual(self.call("GET", "/__local/session")["cloud"]["user"], identity)

        self.call("PATCH", "/v1/profile", {**custom, "displayName": "N. Aditya"})
        renamed = self.call("GET", "/v1/profile")["profile"]
        self.assertEqual((renamed["displayName"], renamed["displayNameSource"]), ("N. Aditya", "custom"))
        self.assertEqual(renamed["institution"], "Materials Lab")
        self.assertEqual(self.call("GET", "/__local/session")["cloud"]["user"], identity)
        for method in ("PATCH", "PUT"):
            self.call("PATCH", "/v1/profile", custom)
            legacy = self.call(method, "/v1/profile", {"displayName": "Legacy name"})["profile"]
            self.assertEqual(legacy["displayName"], "Legacy name")
            self.assertNotEqual(legacy.get("displayNameSource"), "custom")

    def test_display_name_source_requires_a_valid_name_and_source_together(self):
        self.login()
        original = self.call("PUT", "/v1/profile", {"displayName": "Legacy name"})["profile"]
        invalid = [{"displayNameSource": "custom"}, {"displayName": "   ", "displayNameSource": "google"}]
        invalid.extend({"displayName": "New name", "displayNameSource": value}
                       for value in ("unknown", None, False, [], {}))
        for method in ("PUT", "PATCH"):
            for payload in invalid:
                with self.subTest(method=method, payload=payload), self.assertRaises(ApiError) as failure:
                    self.call(method, "/v1/profile", payload)
                self.assertEqual(failure.exception.status, 400)
        self.assertEqual(self.call("GET", "/v1/account")["profile"], original)

    def test_personal_photo_is_an_optional_read_only_for_the_verified_owner(self):
        self.fixture.overrides["picture"] = PICTURE
        self.login()
        photo = "data:image/png;base64," + base64.b64encode(PNG).decode()
        self.me["accountPhoto"] = photo
        for path in ("/__local/session", "/__local/cloud"):
            status = json.dumps(self.call("GET", path))
            self.assertNotIn(PICTURE, status)
            self.assertNotIn(photo, status)
        opener = self.conn.cloud.opener.open
        opener.reset_mock()
        result = self.app.dispatch("GET", PHOTO, b"", self.headers, {})
        self.assertEqual(result["headers"]["Cache-Control"], "no-store")
        self.assertEqual(json.loads(result["body"]), {"userId": ACCOUNT, "photo": photo})
        self.assertEqual(opener.call_count, 1)
        self.assertEqual(opener.call_args.args[0].full_url, google.API + "/federated/v1/research/me?include=accountPhoto")
        self.assertNotIn(photo, json.dumps(self.conn.vault.memory))
        for invalid in ({"id": "r_" + "2" * 32}, {"subject": "another-subject"}):
            with patch.dict(self.me["user"], invalid):
                self.assertEqual(self.call("GET", PHOTO), {"userId": ACCOUNT, "photo": ""})
        with self.assertRaises(ApiError):
            self.call("GET", PHOTO, headers={})
        with self.assertRaises(ApiError):
            self.call("GET", PHOTO, {"url": PICTURE})
        with self.assertRaises(ApiError):
            self.app.dispatch("GET", PHOTO, b"", self.headers, {"url": PICTURE})
        self.assertEqual(opener.call_count, 3)

    def test_account_photo_validates_custom_png_and_google_response_and_never_sends_credentials_to_google(self):
        self.fixture.overrides["picture"] = PICTURE
        self.login()

        def read(mime, data, status=200):
            def open_photo(request, timeout):
                self.assertEqual(timeout, 3)
                if request.full_url != PICTURE:
                    return self.open(request, timeout)
                self.assertFalse(request.header_items())
                self.assertIsNone(request.data)
                return image_response(mime, data, status)

            self.conn.cloud.opener.open.side_effect = open_photo
            return self.call("GET", PHOTO)["photo"]

        for mime, data in (("image/png", PNG), ("image/jpeg", b"\xff\xd8\xffabc"), ("image/webp", b"RIFF1234WEBP")):
            self.assertEqual(read(mime + "; charset=binary", data), "data:" + mime + ";base64," + base64.b64encode(data).decode())
        for mime, data in (("image/svg+xml", b"<svg/>"), ("image/jpeg", PNG), ("image/webp", b"RIFF"),
                           ("image/png", PNG + b"x" * (128 * 1024))):
            self.assertEqual(read(mime, data), "")
        self.assertEqual(read("image/png", PNG, 302), "")
        for value in (PICTURE, "data:image/png;base64,%%%", "data:image/png;base64,PHN2Zy8+",
                      "data:image/png;base64," + base64.b64encode(PNG + b"x" * 225000).decode()):
            self.me["accountPhoto"] = value
            self.assertTrue(read("image/jpeg", b"\xff\xd8\xffabc").startswith("data:image/jpeg;"))

    def test_account_photo_supports_prior_credentials_and_rejects_untrusted_claims(self):
        self.fixture.overrides["picture"] = "https://example.invalid/avatar"
        self.login()
        credential = self.conn.vault.memory[f"cloud:{google.API}:{ACCOUNT}"]
        self.assertNotIn("example.invalid", json.dumps(credential))
        self.assertEqual(self.call("GET", PHOTO)["photo"], "")
        credential.pop("picture")
        info = {"sub": self.me["user"]["subject"], "picture": PICTURE}

        def legacy(request, timeout):
            if request.full_url == google.HOSTED + "/oauth2/userInfo":
                self.assertEqual(request.get_header("Authorization"), "Bearer " + self.fixture.access)
                return io.BytesIO(json.dumps(info).encode())
            if request.full_url == PICTURE:
                self.assertFalse(request.header_items())
                return image_response()
            return self.open(request, timeout)

        self.conn.cloud.opener.open.side_effect = legacy
        self.assertTrue(self.call("GET", PHOTO)["photo"].startswith("data:image/png;"))
        self.assertNotIn("picture", credential)
        for invalid in ({"sub": "unrelated"}, {"picture": PICTURE + "?id=1"}, {"picture": PICTURE + "/extra"},
                        {"picture": PICTURE.replace("com/", "com.invalid/")}, {"picture": 42}):
            with patch.dict(info, invalid):
                self.assertEqual(self.call("GET", PHOTO)["photo"], "")

    def test_photo_errors_do_not_mutate_login_or_refresh_expired_sessions(self):
        self.fixture.overrides["picture"] = PICTURE
        self.login()
        opener = self.conn.cloud.opener.open
        opener.reset_mock()
        for failure in (TimeoutError(), HTTPError(PICTURE, 401, "private", {}, io.BytesIO(b"private"))):
            opener.side_effect = failure
            self.assertEqual(self.call("GET", PHOTO), {"userId": ACCOUNT, "photo": ""})
            self.assertTrue(self.call("GET", "/__local/session")["cloud"]["authenticated"])
        self.conn.vault.memory[f"cloud:{google.API}:{ACCOUNT}"]["expiresAt"] = 1
        with self.assertRaises(ApiError) as denied:
            self.call("GET", PHOTO)
        self.assertEqual(denied.exception.status, 401)
        self.assertEqual(opener.call_count, 2)

    def test_account_photo_rechecks_credential_when_data_arrives(self):
        self.login()
        self.me["accountPhoto"] = "data:image/png;base64," + base64.b64encode(PNG).decode()

        def replaced(request, timeout):
            self.conn.vault.memory[f"cloud:{google.API}:{ACCOUNT}"]["accessToken"] = "new-session"
            return self.open(request, timeout)

        self.conn.cloud.opener.open.side_effect = replaced
        with self.assertRaises(ApiError) as denied:
            self.call("GET", PHOTO)
        self.assertEqual(denied.exception.status, 401)

    def test_logout_interrupts_inflight_photo_without_waiting_on_network(self):
        self.fixture.overrides["picture"] = PICTURE
        self.login()
        waiting, release = threading.Event(), threading.Event()

        def slow(request, timeout):
            if request.full_url == PICTURE:
                waiting.set()
                self.assertTrue(release.wait(5))
                return image_response()
            return self.open(request, timeout)

        self.conn.cloud.opener.open.side_effect = slow
        with ThreadPoolExecutor(max_workers=2) as pool:
            pending = pool.submit(self.call, "GET", PHOTO)
            try:
                self.assertTrue(waiting.wait(3))
                logout = pool.submit(self.call, "POST", "/__local/cloud/logout", {"accountId": ACCOUNT})
                self.assertFalse(logout.result(timeout=2)["connected"])
            finally:
                release.set()
            with self.assertRaises(ApiError) as denied:
                pending.result(timeout=3)
            self.assertEqual(denied.exception.status, 401)

    def test_device_auth_only_unlocks_bound_research_owner_and_logout_keeps_projects(self):
        self.locked()
        self.assertTrue(self.call("POST", "/__local/ai-executor/register", {"executorId": "test-executor"})["ready"])
        self.assertTrue(self.call("POST", "/__local/ai-executor/status")["ready"])
        self.call("POST", google.DEVICE + "start")
        self.assertEqual(self.call("POST", google.DEVICE + "cancel", {"userCode": google.CODE})["status"], "cancelled")
        self.me["onboarded"] = False
        self.assertEqual(self.login(), "setup-required")
        self.locked()
        self.me["onboarded"] = True
        self.assertEqual(self.login(), "approved")
        session = self.call("GET", "/__local/session")
        self.assertTrue(session["cloud"]["authenticated"])
        self.assertEqual(session["cloud"]["accountId"], ACCOUNT)
        self.assertNotIn("private-refresh", json.dumps(session))
        self.assertNotIn(self.fixture.access, json.dumps(session))
        project = self.call("POST", "/v1/projects", {"name": "Local only"})["project"]["id"]
        self.conn.tick()  # the fixture rejects any unreviewed report or sync request
        self.assertEqual(self.conn.monitor.status()["shares"], [])
        self.call("POST", "/__local/cloud/logout", {"accountId": ACCOUNT})
        self.locked()
        self.me["user"]["id"] = "r_" + "2"*32
        with self.assertRaises(ApiError) as wrong_owner:
            self.login()
        self.assertEqual(wrong_owner.exception.code, "RESEARCH_OWNER_CHANGED")
        self.locked()
        self.me["user"]["id"] = ACCOUNT
        self.login()
        self.assertEqual(self.call("GET", "/v1/projects")["projects"][0]["id"], project)

    def test_refresh_verifies_identity_and_denies_invalid_user(self):
        self.login()
        key = f"cloud:{google.API}:{ACCOUNT}"
        self.conn.vault.write(key, {**self.conn.vault.read(key), "expiresAt": 0})
        self.call("GET", "/v1/projects")
        self.assertEqual(self.fixture.urls.count(google.HOSTED + "/oauth2/token"), 2)
        self.me["user"]["id"] = "r_" + "2"*32
        self.conn.vault.write(key, {**self.conn.vault.read(key), "expiresAt": 0})
        self.locked()
        self.assertTrue(self.conn.reconnect_required)
        self.assertIsNone(self.conn.resume_account)

    def test_restoring_or_mismatched_account_is_never_a_login(self):
        self.login()
        self.conn._research_owner = None
        self.locked()
        self.conn.cloud.account = None
        self.conn.tick()
        self.assertTrue(self.call("GET", "/__local/session")["cloud"]["authenticated"])
        self.conn.monitor.save(account="r_" + "2"*32)
        self.locked()

    def test_startup_restore_stays_locked_until_identity_is_verified(self):
        self.assertFalse(self.call("GET", "/__local/session")["cloud"]["restoring"])
        self.login()
        self.conn._research_owner = self.conn.cloud.account = None
        # Exercise a persistent restore without using the system keychain.
        stored = {}
        self.conn.vault.backend = Mock()
        self.conn.vault.backend.set_password.side_effect = lambda service, name, data: stored.update({name: data})
        self.conn.vault.backend.get_password.side_effect = lambda service, name: stored.get(name)
        entered, resume, finished = threading.Event(), threading.Event(), threading.Event()
        original = self.conn.cloud.resume

        def blocked(account):
            entered.set()
            self.assertTrue(resume.wait(5))
            return original(account)

        def tick():
            try:
                self.conn.tick()
            finally:
                finished.set()

        with patch.object(self.conn.cloud, "resume", side_effect=blocked):
            thread = threading.Thread(target=tick, daemon=True)
            thread.start()
            try:
                self.assertTrue(entered.wait(3))
                cloud = self.call("GET", "/__local/session")["cloud"]
                self.assertTrue(cloud["restoring"])
                self.assertFalse(cloud["authenticated"])
                with self.assertRaises(ApiError) as denied:
                    self.call("GET", "/v1/projects")
                self.assertEqual(denied.exception.status, 401)
            finally:
                resume.set()
                thread.join(5)
            self.assertTrue(finished.is_set())
        cloud = self.call("GET", "/__local/session")["cloud"]
        self.assertFalse(cloud["restoring"])
        self.assertTrue(cloud["authenticated"])

    def test_user_tickets_lock_while_authenticated_solver_can_still_upload(self):
        self.login()
        services = self.app.services
        owner = services.owner
        params = {"Bucket": services.bucket, "Key": "users/test/source"}
        services.s3.put_object(**params, Body=b"fixture")
        source = services.s3.ticket("get_object", params)
        self.assertEqual(self.transfer("GET", source), 200)
        services.put_item({"PK": owner_partition(owner), "SK": "CALCULATION#test", "id": "test",
                           "entityType": "CALCULATION", "status": "RUNNING", "computeBackend": "LOCAL_MAC",
                           "computeTarget": "personal", "ownerId": owner, "localWorkerId": "solver",
                           "outputPrefix": "users/test/output"})
        self.call("POST", "/__local/cloud/logout")
        self.assertEqual(self.transfer("GET", source), 401)
        worker = {"X-Phynite-Worker-Token": services.worker_token}
        upload = self.call("POST", "/worker/v1/jobs/test/uploads", {
            "ownerId": owner, "workerId": "solver", "files": [{"path": "fixture.txt", "sizeBytes": 4}]}, worker)
        self.assertEqual(self.transfer("PUT", upload["uploads"][0]["url"], b"test"), 200)
        self.assertEqual(self.transfer("GET", services.s3.ticket("get_object", params)), 401)

    def canvas_relay(self):
        sent = []

        def relay(request, timeout):
            if request.full_url == "https://research.phynitelab.com/api/research/canvas":
                self.assertEqual(request.get_header("Authorization"), "Bearer " + self.fixture.access)
                self.assertEqual(request.method, "POST")
                message = json.loads(request.data)
                sent.append(message)
                if "action" in message:
                    self.assertLessEqual(timeout, 4)
                    return io.BytesIO(json.dumps(self.canvas_ack).encode())
                self.assertEqual(request.get_header("X-phynite-canvas"), "memory-v1")
                return io.BytesIO(json.dumps({"ticket": "d" * 32, "private": self.fixture.access}).encode())
            return self.open(request, timeout)

        self.canvas_ack = {"ok": True}
        self.conn.cloud.opener.open.side_effect = relay
        return sent

    def test_canvas_grants_are_for_a_bound_owner_and_current_team_only(self):
        endpoint = "/__local/canvas-grant"
        data = {"code": "0123456789AB", "workspace": "lab-1", "host": True}
        for headers in ({}, self.headers):
            with self.assertRaises(ApiError) as locked:
                self.call("POST", endpoint, data, headers)
            self.assertEqual(locked.exception.status, 401)
        self.login()
        with self.assertRaises(ApiError) as denied:
            self.call("POST", endpoint, data)
        self.assertEqual(denied.exception.status, 403)
        self.me["spaces"].append({"id": "lab-1", "name": "Laboratory", "membership": "c" * 32})
        for change in ({"workspace": "personal"}, {"workspace": "all"}, {"workspace": "no--team"},
                       {"host": 1}, {"code": "xyz"},
                       {"code": "a" * 12}, {"url": "https://example.test"}, {"project": "private"}):
            with self.assertRaises(ApiError) as invalid:
                self.call("POST", endpoint, {**data, **change})
            self.assertEqual(invalid.exception.status, 400)
        with self.assertRaises(ApiError) as denied:
            self.conn.handle("POST", endpoint, data)
        self.assertEqual(denied.exception.status, 404)

        with self.assertRaises(ApiError) as unassigned:
            self.call("POST", endpoint, data)
        self.assertEqual(unassigned.exception.status, 403)
        directory = {**data, "host": False, "code": "000000000000"}
        with self.assertRaises(ApiError) as reserved:
            self.call("POST", endpoint, {**directory, "host": True})
        self.assertEqual(reserved.exception.status, 400)
        sent = self.canvas_relay()
        self.call("POST", "/v1/projects", {"name": "Team title", "canvasWorkspace": "lab-1"})
        data["code"] = self.call("GET", "/__local/canvas-workspaces")["projects"][0]["code"]
        self.assertEqual(sent.pop(), {"workspace": "lab-1", "code": data["code"], "action": "create", "name": "Team title"})
        self.assertEqual(self.call("POST", endpoint, directory), {"ticket": "d" * 32})
        self.assertEqual(self.call("POST", endpoint, data), {"ticket": "d" * 32})
        self.assertEqual(self.call("POST", endpoint, {**data, "host": False}), {"ticket": "d" * 32})
        self.assertEqual(self.conn.monitor.status()["shares"], [])
        self.me["spaces"].pop()
        with self.assertRaises(ApiError) as revoked:
            self.call("POST", endpoint, data)
        self.assertEqual(revoked.exception.status, 403)
        self.assertEqual(sent, [directory, data, {**data, "host": False}])
        self.call("POST", "/__local/cloud/logout")
        with self.assertRaises(ApiError) as locked:
            self.call("POST", endpoint, data)
        self.assertEqual(locked.exception.status, 401)

    def test_canvas_binding_only_at_creation_and_bound_to_membership(self):
        from backend.local_api.snapshots import build_project_snapshot

        endpoint = "/__local/canvas-workspaces"
        empty = {"projects": []}
        with self.assertRaises(ApiError):
            self.call("GET", endpoint)
        self.me["spaces"].extend([
            {"id": "lab-1", "name": "One", "membership": "1" * 32},
            {"id": "lab-2", "name": "Two", "membership": "2" * 32},
        ])
        self.login()
        self.assertEqual(self.call("GET", endpoint), empty)
        sent = self.canvas_relay()
        personal = self.call("POST", "/v1/projects", {"name": "Local experiment"})["project"]["id"]
        with self.assertRaises(ApiError):
            self.call("POST", endpoint, {"id": personal, "workspace": "lab-1"})
        for workspace, status in [("lab-3", 403), ("all", 400), ("personal", 400), ([], 400),
                                  (None, 400), ("trailing-", 400)]:
            with self.assertRaises(ApiError) as invalid:
                self.call("POST", "/v1/projects", {"name": "New", "canvasWorkspace": workspace})
            self.assertEqual(invalid.exception.status, status)
        self.assertEqual(sent, [])
        with patch("backend.local_api.connections.secrets") as random:
            random.token_hex.side_effect = ["0" * 12, "e" * 12]
            project = self.call("POST", "/v1/projects", {"name": "  Si  @  100 K ", "description": "private",
                                                        "canvasWorkspace": "lab-1"})["project"]
        self.assertNotIn("canvasWorkspace", project)
        team = {"workspace": "lab-1", "code": "E" * 12}
        assigned = {"projects": [{**team, "id": project["id"]}]}
        self.assertEqual(sent, [{**team, "action": "create", "name": "Si @ 100 K"}])
        self.assertEqual(self.call("GET", endpoint), assigned)
        self.assertEqual(self.conn.monitor.status()["shares"], [])
        snapshot, _ = build_project_snapshot(self.app.services, self.app.services.owner, project["id"],
                                             self.root / "snapshot", local_archive=True)
        for private in ("canvasWorkspace", "lab-1", "E" * 12, "1" * 32):
            self.assertNotIn(private, str(snapshot))
        path = "/v1/projects/" + project["id"]
        for destination in ("personal", "lab-2"):
            with self.assertRaises(ApiError):
                self.call("POST", endpoint, {"id": project["id"], "workspace": destination})
            with self.assertRaises(ApiError):
                self.call("PATCH", path, {"canvasWorkspace": destination})
        self.call("PATCH", path, {"name": "硅 @ 4 K", "description": "another private description"})
        self.assertEqual(sent[-1], {**team, "action": "rename", "name": "硅 @ 4 K"})
        self.call("PATCH", path, {"description": "still private"})
        self.assertEqual(self.call("GET", endpoint), assigned)
        self.me["spaces"][-2]["membership"] = "3" * 32
        for method, data in [("PATCH", {"name": "Cannot send"}), ("DELETE", {})]:
            with self.assertRaises(ApiError) as revoked:
                self.call(method, path, data)
            self.assertEqual(revoked.exception.status, 403)
        self.assertEqual(self.call("GET", path)["project"]["name"], "硅 @ 4 K")
        self.assertEqual(self.call("GET", endpoint), empty)
        with self.assertRaises(ApiError) as revoked:
            self.call("POST", "/__local/canvas-grant", {"host": True, **team})
        self.assertEqual(revoked.exception.status, 403)
        self.assertEqual(len(sent), 2)

    def test_canvas_binding_stops_on_trash_deletion_and_logout(self):
        endpoint = "/__local/canvas-workspaces"
        self.me["spaces"].append({"id": "lab-1", "name": "Laboratory", "membership": "c" * 32})
        self.login()
        sent = self.canvas_relay()
        project = self.call("POST", "/v1/projects", {"name": "Team experiment", "canvasWorkspace": "lab-1"})["project"]["id"]
        assigned = self.call("GET", endpoint)
        self.call("POST", "/__local/cloud/logout")
        with self.assertRaises(ApiError):
            self.call("GET", endpoint)
        self.login()
        self.assertEqual(self.call("GET", endpoint), assigned)
        services = self.app.services
        services.update_item(services.owner, "PROJECT", project, {"trashed": True})
        self.assertEqual(self.call("GET", endpoint), {"projects": []})
        with self.assertRaises(ApiError):
            self.call("POST", "/__local/canvas-grant", {
                "workspace": "lab-1", "code": assigned["projects"][0]["code"], "host": True})
        services.update_item(services.owner, "PROJECT", project, {"trashed": False})
        self.call("DELETE", "/v1/projects/" + project)
        self.assertEqual(self.call("GET", endpoint), {"projects": []})
        self.assertEqual(sent[-1], {"action": "delete", "workspace": "lab-1", "code": assigned["projects"][0]["code"]})

    def test_canvas_change_requires_ack_and_leaves_personal_projects_offline(self):
        self.me["spaces"].append({"id": "lab-1", "name": "Lab", "membership": "1" * 32})
        self.login()
        sent = self.canvas_relay()
        team = {"name": "Visible title", "canvasWorkspace": "lab-1"}
        self.canvas_ack = {"ok": 1}
        with self.assertRaises(ApiError) as denied:
            self.call("POST", "/v1/projects", team)
        self.assertEqual(denied.exception.status, 502)
        self.assertEqual(self.call("GET", "/v1/projects")["projects"], [])
        self.assertEqual(self.call("GET", "/__local/canvas-workspaces"), {"projects": []})
        self.canvas_ack = {"ok": True}
        project = self.call("POST", "/v1/projects", team)["project"]["id"]
        path = "/v1/projects/" + project
        assigned = self.call("GET", "/__local/canvas-workspaces")
        with self.assertRaises(ApiError):
            self.call("PATCH", path, {"name": "New", "description": "x" * 1001})
        self.assertEqual(len(sent), 2)
        self.canvas_ack = {"ok": False}
        for method, data in [("PATCH", {"name": "New"}), ("DELETE", {})]:
            with self.assertRaises(ApiError) as rejected:
                self.call(method, path, data)
            self.assertEqual(rejected.exception.status, 502)
            self.assertEqual(self.call("GET", path)["project"]["name"], "Visible title")
            self.assertEqual(self.call("GET", "/__local/canvas-workspaces"), assigned)
        self.conn.cloud.opener.open.side_effect = OSError("offline")
        with self.assertRaises(ApiError):
            self.call("DELETE", path)
        self.assertEqual(self.call("GET", path)["project"]["name"], "Visible title")
        self.assertEqual(self.call("GET", "/__local/canvas-workspaces"), assigned)
        personal = self.call("POST", "/v1/projects", {"name": "Private"})["project"]["id"]
        self.call("PATCH", "/v1/projects/" + personal, {"name": "Updated"})
        self.call("DELETE", "/v1/projects/" + personal)
        self.assertEqual(self.call("GET", "/__local/canvas-workspaces"), assigned)

    def test_canvas_active_job_prevents_remote_and_local_deletion(self):
        self.me["spaces"].append({"id": "lab-1", "name": "Lab", "membership": "1" * 32})
        self.login()
        sent = self.canvas_relay()
        project = self.call("POST", "/v1/projects", {"name": "Busy", "canvasWorkspace": "lab-1"})["project"]["id"]
        services = self.app.services
        services.put_item({"PK": owner_partition(services.owner), "SK": "CALCULATION#test", "id": "test",
                           "entityType": "CALCULATION", "status": "RUNNING", "projectId": project,
                           "ownerId": services.owner, "GSI1PK": "PROJECT#" + project, "GSI1SK": "CALCULATION#test"})
        with self.assertRaises(ApiError) as busy:
            self.call("DELETE", "/v1/projects/" + project)
        self.assertEqual(busy.exception.code, "PROJECT_COMPUTE_ACTIVE")
        self.assertEqual([row["action"] for row in sent], ["create"])
        self.assertEqual(self.call("GET", "/v1/projects/" + project)["project"]["name"], "Busy")

    def test_canvas_create_retry_is_idempotent_after_lost_relay_and_local_responses(self):
        self.me["spaces"].append({"id": "lab-1", "name": "Lab", "membership": "1" * 32})
        self.login()
        draft = {"name": "Beam", "description": "local notes", "canvasWorkspace": "lab-1",
                 "canvasCreateId": "01234567-0123-4012-8012-0123456789ab"}
        sent = self.canvas_relay()
        relay = self.conn.cloud.opener.open.side_effect

        def dropped(request, timeout):
            result = relay(request, timeout)
            if request.full_url.endswith("/api/research/canvas") and len(sent) <= 3:
                raise TimeoutError("acknowledgement lost")
            return result

        self.conn.cloud.opener.open.side_effect = dropped
        with self.assertRaises(ApiError) as denied:
            self.call("POST", "/v1/projects", draft)
        self.assertEqual(denied.exception.status, 502)
        self.assertEqual(len(sent), 2)
        self.assertEqual(self.call("GET", "/v1/projects")["projects"], [])
        self.assertEqual(self.call("GET", "/__local/canvas-workspaces"), {"projects": []})
        for field, changed in [("description", "new private notes"), ("name", "New"), ("canvasWorkspace", "lab-2")]:
            with self.assertRaises(ApiError) as changed_draft:
                self.call("POST", "/v1/projects", {**draft, field: changed})
            self.assertEqual(changed_draft.exception.status, 409)
        result = self.call("POST", "/v1/projects", draft)
        self.assertEqual(self.call("POST", "/v1/projects", draft), result)
        self.assertEqual(len(self.call("GET", "/v1/projects")["projects"]), 1)
        self.assertEqual(len(self.call("GET", "/__local/canvas-workspaces")["projects"]), 1)
        self.assertEqual(len(sent), 4)
        self.assertEqual(sent, [sent[0]] * 4)
        self.assertEqual(set(sent[0]), {"action", "name", "code", "workspace"})
        self.assertNotIn(draft["canvasCreateId"], str(result))
        self.assertNotIn(draft["description"], str(self.conn._canvas_record()))
        self.call("DELETE", "/v1/projects/" + result["project"]["id"])
        with self.assertRaises(ApiError) as deleted:
            self.call("POST", "/v1/projects", draft)
        self.assertEqual(deleted.exception.status, 409)
        self.assertEqual(len(sent), 5)

    def test_canvas_create_receipts_are_opaque_and_membership_scoped(self):
        self.me["spaces"].append({"id": "lab-1", "name": "Lab", "membership": "1" * 32})
        self.login()
        sent = self.canvas_relay()
        draft = {"name": "Beam", "canvasWorkspace": "lab-1"}
        for invalid in (123, "", [], "not-an-id", "abcdefab-0123-3012-8012-0123456789ab"):
            with self.assertRaises(ApiError) as denied:
                self.call("POST", "/v1/projects", {**draft, "canvasCreateId": invalid})
            self.assertEqual(denied.exception.status, 400)
        first = {**draft, "canvasCreateId": "01234567-0123-4012-8012-0123456789ab"}
        second = {**draft, "canvasCreateId": "01234567-0123-4012-8012-0123456789ac"}
        self.assertNotEqual(self.call("POST", "/v1/projects", first)["project"]["id"],
                            self.call("POST", "/v1/projects", second)["project"]["id"])
        self.assertNotEqual(sent[0]["code"], sent[1]["code"])
        self.me["spaces"][-1]["membership"] = "3" * 32
        with self.assertRaises(ApiError) as stale:
            self.call("POST", "/v1/projects", first)
        self.assertEqual(stale.exception.status, 403)
        self.assertEqual(len(sent), 2)
