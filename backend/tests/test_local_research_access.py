"""Research locks browser operations, including streams, without stopping a worker."""
from __future__ import annotations

import io
import json
import os
import tempfile
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import Mock, patch
from urllib.parse import urlsplit

from backend.local_api.desktop_server import DesktopApplication, handler_for
from backend.local_api.domain.phynite_core import ApiError, owner_partition
from backend.tests import test_local_google as google


ACCOUNT = "r_" + "1" * 32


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
        if request.full_url == google.API + "/federated/v1/research/me":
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
            ("GET", "/v1/me"), ("GET", "/v1/projects"), ("POST", "/v1/projects"),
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
        project = self.call("POST", "/v1/projects", {"name": "Private project title"})["project"]
        change = {"workspace": "lab-1", "id": project["id"]}
        data["code"] = self.call("POST", "/__local/canvas-workspaces", change)["projects"][0]["code"]
        sent = []

        def relay(request, timeout):
            if request.full_url == "https://research.phynitelab.com/api/research/canvas":
                self.assertEqual(request.get_header("Authorization"), "Bearer " + self.fixture.access)
                self.assertEqual(request.method, "POST")
                sent.append(json.loads(request.data))
                return io.BytesIO(json.dumps({"ticket": "d" * 32, "private": self.fixture.access}).encode())
            return self.open(request, timeout)

        self.conn.cloud.opener.open.side_effect = relay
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

    def test_canvas_assignments_are_local_stable_and_bound_to_active_membership(self):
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
        project = self.call("POST", "/v1/projects", {"name": "Local experiment"})["project"]["id"]
        change = {"id": project, "workspace": "lab-1"}
        for item, status in [({"id": "missing"}, 404), ({"workspace": "lab-3"}, 403), ({"code": "x"}, 400),
                             ({"workspace": "all"}, 400), ({"id": []}, 400), ({"workspace": "trailing-"}, 400)]:
            with self.assertRaises(ApiError) as invalid:
                self.call("POST", endpoint, {**change, **item})
            self.assertEqual(invalid.exception.status, status)
        with patch("backend.local_api.connections.secrets.token_hex", side_effect=["0" * 12, "e" * 12]):
            one = self.call("POST", endpoint, change)
        self.assertEqual(one, {"projects": [{**change, "code": "E" * 12}]})
        self.assertEqual(self.call("POST", endpoint, change), one)
        self.assertEqual(self.call("GET", endpoint), one)
        self.assertEqual(self.conn.monitor.status()["shares"], [])
        snapshot, _ = build_project_snapshot(self.app.services, self.app.services.owner, project,
                                             self.root / "snapshot", local_archive=True)
        for private in ("lab-1", "E" * 12, "1" * 32):
            self.assertNotIn(private, str(snapshot))
        two = self.call("POST", endpoint, {**change, "workspace": "lab-2"})["projects"][0]
        self.assertEqual(two["workspace"], "lab-2")
        self.assertRegex(two["code"], "^[A-F0-9]{12}$")
        self.assertNotEqual(two["code"], one["projects"][0]["code"])
        self.me["spaces"][-1]["membership"] = "3" * 32
        self.call("POST", "/__local/cloud/google/access", {"accountId": ACCOUNT})
        self.assertEqual(self.call("GET", endpoint), empty)
        with self.assertRaises(ApiError) as revoked:
            self.call("POST", "/__local/canvas-grant", {"host": True, "code": two["code"], "workspace": "lab-2"})
        self.assertEqual(revoked.exception.status, 403)
        self.assertNotEqual(self.call("POST", endpoint, {**change, "workspace": "lab-2"})["projects"][0], two)
        self.assertEqual(self.call("POST", endpoint, {**change, "workspace": "personal"}), empty)
        self.assertEqual(self.call("GET", endpoint), empty)

    def test_canvas_assignment_stops_on_trash_deletion_and_logout(self):
        endpoint = "/__local/canvas-workspaces"
        self.me["spaces"].append({"id": "lab-1", "name": "Laboratory", "membership": "c" * 32})
        self.login()
        project = self.call("POST", "/v1/projects", {"name": "Local experiment"})["project"]["id"]
        change = {"id": project, "workspace": "lab-1"}
        assigned = self.call("POST", endpoint, change)
        self.call("POST", "/__local/cloud/logout")
        with self.assertRaises(ApiError):
            self.call("GET", endpoint)
        self.login()
        self.assertEqual(self.call("GET", endpoint), assigned)
        services = self.app.services
        services.update_item(services.owner, "PROJECT", project, {"trashed": True})
        self.assertEqual(self.call("GET", endpoint), {"projects": []})
        with self.assertRaises(ApiError):
            self.call("POST", endpoint, change)
        with self.assertRaises(ApiError):
            self.call("POST", "/__local/canvas-grant", {
                "workspace": "lab-1", "code": assigned["projects"][0]["code"], "host": True})
        services.update_item(services.owner, "PROJECT", project, {"trashed": False})
        self.call("DELETE", "/v1/projects/" + project)
        self.assertEqual(self.call("GET", endpoint), {"projects": []})
