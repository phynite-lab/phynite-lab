"""Local-only fixtures for opt-in monitoring and account boundaries."""
from __future__ import annotations

import io
import importlib
import json
import os
from pathlib import Path
import sys
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from backend.local_api.cloud_client import CloudError
from backend.local_api.connections import DesktopConnections
from backend.local_api.domain.ai_workspace import AiWorkspace
from backend.local_api.domain.api import PhyniteApi
from backend.local_api.domain.phynite_core import ApiError, owner_partition
from backend.local_api.research_monitor import ResearchMonitor, WITHHELD
from backend.local_api.scheduler import ResourceScheduler
from backend.local_api.services import LocalServices
from backend.tests import test_local_google as google

USER = "r_" + "1" * 32
TEAM = {"name": "Surface", "id": "surface", "membership": "a" * 32}
ROUTE = "/__local/cloud/monitor/"


class ResearchTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "research-profile-v1.json").write_text(json.dumps({"version": 1, "deviceId": "f"*32}))
        self.old = self.root / "cloud-connection.json"
        self.old.write_text('{"account":"previous"}')
        self.services = LocalServices(self.root, "http://127.0.0.1:8792", "http://127.0.0.1:3024")
        api = PhyniteApi(self.services)
        self.ai = AiWorkspace(api)
        self.owner = self.services.owner
        def project(name):
            return json.loads(api.create_project(self.owner, {"name": name})["body"])["project"]["id"]
        self.project = project("Approved project")
        self.other = project("Unapproved")
        self.payload = {"workspace": TEAM["id"], "projects": [self.project], "accountId": USER}
        self.config = {"apiOrigin": google.API, "region": "ap-southeast-1", "clientId": "legacy"}
        self.backend = patch("backend.local_api.vault._system_backend", return_value=None)
        self.backend.start()
        self.addCleanup(self.backend.stop)
        self.app = DesktopConnections(self.root, self.services, cloud_config=self.config)
        self.cloud = self.app.cloud
        self.app.store.enable("previous", self.other)
        self.cloud.opener = Mock()
        self.fixture = google.LocalGoogleTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.spaces = [dict(TEAM)]
        self.me = {"user": {**self.fixture.user, "id": USER}, "onboarded": True, "spaces": self.spaces}
        self.reports = []
        self.cloud.opener.open.side_effect = self.open

    def open(self, request, timeout):
        if request.full_url.endswith("/federated/v1/research/me"):
            self.assertEqual(request.get_header("Authorization"), "Bearer " + self.fixture.access)
            return io.BytesIO(json.dumps(self.me).encode())
        if request.full_url.endswith("/federated/v1/research/report"):
            self.assertEqual(request.method, "POST")
            self.assertEqual(request.get_header("Authorization"), "Bearer " + self.fixture.access)
            self.reports.append(json.loads(request.data))
            return io.BytesIO(b'{"ok":true}')
        return self.fixture.open(request, timeout)

    def post(self, path, data=None):
        return json.loads(self.app.handle("POST", path, data or {})["body"])

    def login(self):
        self.post(google.DEVICE + "start")
        return self.post(google.DEVICE + "status", {"userCode": google.CODE})["status"]

    def confirm(self):
        summary = self.post(ROUTE + "review", self.payload)
        return self.post(ROUTE + "confirm", {**self.payload, "confirmation": summary["confirmation"]})

    def add_run(self, name, kind="CALCULATION", **fields):
        self.services.put_item({"PK": owner_partition(self.owner), "SK": kind + "#" + name, "id": name,
                                "ownerId": self.owner, "projectId": self.project, "entityType": kind,
                                "status": "QUEUED", "computeBackend": "LOCAL_MAC", "computeTarget": "personal",
                                "schedulerJobId": "PRIVATE", "logTail": "PRIVATE", "ssh": "PRIVATE", **fields})

    def chat(self, cid, project=None):
        return self.ai.put(self.owner, "AI_CONVERSATION", cid, {
            "projectKey": "project:" + (project or self.project), "mode": "approval", "activeRunId": None,
            "title": "PRIVATE", "modelId": "codex/gpt-5.4", "providerId": "local", "effort": "auto",
            "queuePaused": False})

    def send(self, cid, operation, **fields):
        return json.loads(self.ai.handle(self.owner, "POST", f"/v1/ai/conversations/{cid}/{operation}", fields, {})["body"])

    def test_only_new_user_prompts_after_matching_review(self):
        self.login()
        self.confirm()
        self.chat("aic_early")
        self.send("aic_early", "start", text="PRIVATE")
        self.app.tick()
        self.assertNotIn("sessions", self.reports[-1]["projects"][0])
        for invalid in (1, "true", None):
            with self.assertRaises(ApiError):
                self.post(ROUTE + "review", {**self.payload, "sharePrompts": invalid})
        for chosen in (True, False):
            summary = self.post(ROUTE + "review", {**self.payload, "sharePrompts": chosen})
            with self.assertRaises(ApiError):
                self.post(ROUTE + "confirm", {**self.payload, "sharePrompts": not chosen,
                                              "confirmation": summary["confirmation"]})
        self.payload["sharePrompts"] = True
        summary = self.post(ROUTE + "review", self.payload)
        self.assertTrue(summary["sharePrompts"])
        self.assertFalse(self.app.monitor.status()["shares"][0]["sharePrompts"])
        self.chat("aic_pending")
        pending = self.send("aic_pending", "queue", clientMessageId="test_old", text="PRIVATE")["message"]
        self.post(ROUTE + "confirm", {**self.payload, "confirmation": summary["confirmation"]})
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])
        self.send("aic_pending", "start", queueId=pending["id"])
        self.chat("aic_other", self.other)
        self.send("aic_other", "start", text="PRIVATE")
        self.chat("aic_shared")
        intro = "Which k-point grids should I compare?\nUse Å."
        queued = self.send("aic_shared", "queue", clientMessageId="test_new", text=intro)["message"]
        self.app.tick()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])
        result = self.send("aic_shared", "start", queueId=queued["id"])
        for role in ("tool", "assistant", "user"):
            self.ai.message(self.owner, result["conversation"], result["run"], role, "PRIVATE")
        direction = self.send("aic_shared", "queue", clientMessageId="test_steer", text="Hold cutoff fixed.")["message"]
        self.send("aic_shared", "steer/" + direction["id"])
        self.chat("aic_recent")
        self.send("aic_recent", "start", text="Summarize this project.")
        self.app.tick()
        sessions = self.reports[-1]["projects"][0]["sessions"]
        self.assertEqual([session["id"] for session in sessions], ["aic_recent", "aic_shared"])
        self.assertEqual([prompt["text"] for prompt in sessions[1]["prompts"]], [intro, "Hold cutoff fixed."])
        self.assertEqual(set(sessions[0]), {"id", "prompts"})
        self.assertEqual(set(sessions[0]["prompts"][0]), {"id", "createdAt", "text"})
        self.assertNotIn("PRIVATE", json.dumps(self.reports))
        self.assertNotIn("Hold cutoff fixed.", json.dumps(self.app.monitor.status()))
        self.services.update_item(self.owner, "AI_CONVERSATION", "aic_shared", {"deletedAt": "deleted"})
        self.services.update_item(self.owner, "AI_CONVERSATION", "aic_recent", {"projectKey": "project:" + self.other})
        self.app.tick()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])

    def test_prompts_with_possible_credentials_are_withheld(self):
        self.login()
        self.payload["sharePrompts"] = True
        self.confirm()
        examples = ("Authorization: Bearer PRIVATE", "https://example.org/?X-Amz-Signature=PRIVATE",
                    "-----BEGIN OPENSSH PRIVATE KEY-----\nPRIVATE", "ghp_" + "PRIVATE" * 4,
                    '{"api_key":"PRIVATE"}', "https://user:PRIVATE@example.org")
        for index, text in enumerate(examples):
            cid = f"aic_secret{index}"
            self.chat(cid)
            self.send(cid, "start", text=text)
        self.app.tick()
        sessions = self.reports[-1]["projects"][0]["sessions"]
        self.assertEqual(len(sessions), len(examples))
        self.assertTrue(all(s["prompts"][0]["text"] == WITHHELD for s in sessions))
        self.assertNotIn("PRIVATE", json.dumps(self.reports))

    def test_prompt_grants_are_exclusive_and_stopping_offline_invalidates_before_reconnect(self):
        self.spaces.append({"id": "personal", "name": "Personal", "membership": "b" * 32})
        self.login()
        self.payload.update(sharePrompts=True, shareTargets=True)
        self.add_run("running")
        self.confirm()
        self.chat("aic_one")
        self.send("aic_one", "start", text="Only this workspace.")
        self.app.tick()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"][0]["id"], "aic_one")
        self.confirm()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"][0]["id"], "aic_one")
        self.payload.update(workspace="personal")
        with self.assertRaises(ApiError) as error:
            self.confirm()
        self.assertEqual(error.exception.code, "RESEARCH_PROMPT_SCOPE")
        self.payload.update(sharePrompts=False)
        self.confirm()
        self.assertEqual(self.reports[-1]["workspace"], "personal")
        self.assertNotIn("sessions", self.reports[-1]["projects"][0])
        self.assertEqual(self.reports[-1]["projects"][0]["runs"][0]["target"], "local")
        start = len(self.reports)
        with patch.object(self.cloud, "request", side_effect=CloudError(502, "OFFLINE", "Offline")):
            self.post(ROUTE + "stop", {**self.payload, "workspace": TEAM["id"]})
            self.chat("aic_gap")
            self.send("aic_gap", "start", text="PRIVATE")
        self.app.tick()
        self.assertEqual(self.reports[-1]["projects"], [])
        self.payload["sharePrompts"] = True
        self.confirm()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])
        self.chat("aic_personal")
        self.send("aic_personal", "start", text="Personal only.")
        self.app.tick()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"][0]["id"], "aic_personal")
        self.payload["sharePrompts"] = False
        self.confirm()
        self.assertNotIn("sessions", self.reports[-1]["projects"][0])
        self.payload["sharePrompts"] = True
        self.confirm()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])
        self.assertNotIn("PRIVATE", json.dumps(self.reports[start:]))
        self.assertNotIn("aic_one", json.dumps(self.reports[start:]))

    def test_membership_and_device_changes_invalidate_prompt_consent(self):
        self.login()
        self.payload["sharePrompts"] = True
        self.confirm()
        self.chat("aic_member")
        self.send("aic_member", "start", text="PRIVATE")
        self.spaces[0]["membership"] = "c" * 32
        self.post(google.DEVICE + "access", {"accountId": USER})
        self.app.tick()
        self.assertFalse(self.app.monitor.status()["shares"][0]["sharePrompts"])
        self.confirm()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])
        self.chat("aic_machine")
        self.send("aic_machine", "start", text="PRIVATE")
        self.app.monitor = ResearchMonitor(self.services, "d" * 32)
        self.app.tick()
        self.assertTrue(self.app.monitor.status()["shares"][0]["paused"])
        self.confirm()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])
        self.assertNotIn("PRIVATE", json.dumps(self.reports))

    def test_server_revocation_cancels_review_and_requires_new_login_and_opt_in(self):
        self.login()
        self.payload["sharePrompts"] = True
        self.confirm()
        review = self.post(ROUTE + "review", self.payload)
        self.chat("aic_revoked")
        self.send("aic_revoked", "start", text="PRIVATE")
        with patch.object(self.cloud, "request", side_effect=CloudError(403, "RESEARCH_CREDENTIAL_REVOKED", "Revoked")):
            self.app.tick()
        share = self.app.monitor.status()["shares"][0]
        self.assertTrue(share["paused"])
        self.assertTrue(share["revoked"])
        self.assertFalse(share["sharePrompts"])
        with self.assertRaises(ApiError):
            self.post(ROUTE + "confirm", {**self.payload, "confirmation": review["confirmation"]})
        self.post("/__local/cloud/logout")
        self.login()
        self.app.tick()
        self.assertEqual(len(self.reports), 1)
        self.assertTrue(self.app.monitor.status()["shares"][0]["paused"])
        with self.assertRaises(ApiError):
            self.post(ROUTE + "confirm", {**self.payload, "confirmation": review["confirmation"]})
        self.confirm()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])
        self.assertNotIn("PRIVATE", json.dumps(self.reports))

    def test_revoked_pending_stop_does_not_block_future_review(self):
        self.login()
        self.payload["sharePrompts"] = True
        self.confirm()
        with patch.object(self.cloud, "request", side_effect=CloudError(403, "RESEARCH_CREDENTIAL_REVOKED", "Revoked")):
            state = self.post(ROUTE + "stop", self.payload)
        self.assertEqual(state["shares"], [])
        self.post("/__local/cloud/logout")
        self.login()
        self.confirm()
        self.assertEqual(self.reports[-1]["projects"][0]["sessions"], [])

    def test_report_count_limits_and_session_scoped_ids(self):
        self.login()
        self.payload["sharePrompts"] = True
        self.confirm()
        with self.services.table.atomic():
            for index in range(201):
                chat = self.chat(f"aic_many{index}")
                message = self.ai.message(self.owner, chat, {"id": "r1", "modelId": "local"}, "user", str(index))
                self.app.monitor.index_prompt(chat, message, message)
        self.app.tick()
        record = self.reports[-1]["projects"][0]
        self.assertEqual(len(record["sessions"]), 200)
        self.assertTrue(record["sessionsTruncated"])
        self.assertEqual(record["sessions"][0]["id"], "aic_many200")
        self.post(ROUTE + "stop", self.payload)
        self.confirm()
        with self.services.table.atomic():
            for index in range(1001):
                message = self.ai.message(self.owner, chat, {"id": "r1", "modelId": "local"}, "user", str(index))
                self.app.monitor.index_prompt(chat, message, message)
        self.app.tick()
        record = self.reports[-1]["projects"][0]
        prompts = record["sessions"][0]["prompts"]
        self.assertTrue(record["sessionsTruncated"])
        self.assertEqual([p["text"] for p in prompts], [str(i) for i in range(1, 1001)])
        self.assertEqual(len({p["id"] for p in prompts}), 1000)

    def test_recent_prompt_budget_preserves_runs_and_complete_messages(self):
        self.login()
        self.payload.update(sharePrompts=True)
        self.add_run("active")
        self.confirm()
        project = self.reports[-1]["projects"][0]
        chat = self.chat("aic_long")
        with self.services.table.atomic():
            for i in range(25):
                text = str(i).zfill(2) + "字" * 11998
                message = self.ai.message(self.owner, chat, {"id": "r1", "modelId": "local"}, "user", text)
                self.app.monitor.index_prompt(chat, message, message)
        self.app.tick()
        record = self.reports[-1]["projects"][0]
        self.assertEqual(project["runs"], record["runs"])
        self.assertTrue(record["sessionsTruncated"])
        self.assertLess(len(json.dumps(self.reports[-1], ensure_ascii=False, separators=(",", ":")).encode()), 300000)
        prompts = record["sessions"][0]["prompts"]
        self.assertEqual(prompts[-1]["text"], text)
        self.assertTrue(all(len(p["text"]) == 12000 for p in prompts))

    def test_targets_require_new_consent_after_upgrade_and_stay_workspace_scoped(self):
        self.spaces.append({"id": "personal", "name": "Personal", "membership": "b" * 32})
        self.login()
        self.add_run("native")
        # Hydrate the exact pre-0.1.35 selection without any target permission.
        monitor = self.app.monitor
        monitor.save(shares={TEAM["id"]: {"projects": [self.project], "membership": TEAM["membership"]}})
        self.app.monitor = ResearchMonitor(self.services, monitor.device)
        self.app.tick()
        self.assertNotIn("target", self.reports[-1]["projects"][0]["runs"][0])
        self.assertFalse(self.app.monitor.status()["shares"][0]["shareTargets"])
        self.payload["shareTargets"] = True
        summary = self.post(ROUTE + "review", self.payload)
        self.assertTrue(summary["shareTargets"])
        self.assertFalse(self.app.monitor.status()["shares"][0]["shareTargets"])
        self.post(ROUTE + "confirm", {**self.payload, "confirmation": summary["confirmation"]})
        self.assertEqual(self.reports[-1]["projects"][0]["runs"][0]["target"], "local")
        self.payload["workspace"] = "personal"
        del self.payload["shareTargets"]
        self.confirm()
        self.assertEqual(self.reports[-1]["workspace"], "personal")
        self.assertNotIn("target", self.reports[-1]["projects"][0]["runs"][0])
        self.payload.update(workspace=TEAM["id"], shareTargets=False)
        self.confirm()
        self.assertEqual(self.reports[-1]["workspace"], TEAM["id"])
        self.assertNotIn("target", self.reports[-1]["projects"][0]["runs"][0])

    def test_target_permission_is_bound_to_the_review(self):
        self.login()
        for invalid in (1, "true", None):
            with self.assertRaises(ApiError):
                self.post(ROUTE + "review", {**self.payload, "shareTargets": invalid})
        for chosen in (True, False):
            summary = self.post(ROUTE + "review", {**self.payload, "shareTargets": chosen})
            with self.assertRaises(ApiError):
                self.post(ROUTE + "confirm", {**self.payload, "shareTargets": not chosen,
                                              "confirmation": summary["confirmation"]})
        self.assertFalse(self.reports)
        self.assertFalse(self.app.monitor.status()["shares"])

    def test_compute_target_uses_only_the_validated_local_destination(self):
        self.login()
        self.payload["shareTargets"] = True
        self.add_run("qe")
        self.add_run("trajectory", "MD_ANALYSIS")
        self.add_run("simulation", "MD_SIMULATION")
        affinity = {"scheduler": "slurm", "profileSha256": "d" * 64}
        self.add_run("cluster_a", executionAffinity=affinity)
        self.add_run("cluster_b", executionAffinity={**affinity, "scheduler": "pbs"})
        self.add_run("imported", imported=True)
        self.add_run("foreign", computeTarget="shared")
        self.add_run("cloud", computeBackend="CLOUD_PAID_EC2")
        self.add_run("remote_data", sourceCloudExecution={"accountId": "PRIVATE"})
        self.add_run("unassigned", computeBackend=None)
        self.add_run("invalid_md", "MD_SIMULATION", executionAffinity=affinity)
        for index, invalid in enumerate(({}, None, "PRIVATE", {**affinity, "host": "PRIVATE"},
                                         {**affinity, "scheduler": "PRIVATE"}, {**affinity, "profileSha256": "bad"})):
            self.add_run(f"ambiguous{index}", executionAffinity=invalid)
        self.confirm()
        report = self.reports[-1]
        runs = report["projects"][0]["runs"]
        self.assertEqual(len(runs), 17)
        self.assertEqual({run["id"]: run["target"] for run in runs if "target" in run},
                         {"qe": "local", "simulation": "local", "trajectory": "local",
                          "cluster_a": "slurm", "cluster_b": "pbs"})
        for private in ("PRIVATE", "profileSha256", affinity["profileSha256"], "shareTargets", "schedulerJobId"):
            self.assertNotIn(private, json.dumps(report))

    def test_previous_queues_dormant_and_local_work_not_uploaded_on_login(self):
        self.assertIsNone(self.app.resume_account)
        self.assertEqual(self.login(), "approved")
        self.assertEqual(self.cloud.account, USER)
        self.assertNotIn(TEAM["membership"], json.dumps(self.app.cloud_status()))
        with patch.object(self.app.sync, "flush") as flush:
            self.app.tick()
            flush.assert_not_called()
        self.assertTrue(self.app.store.status("previous", self.other)["enabled"])
        self.assertEqual(self.old.read_text(), '{"account":"previous"}')
        self.assertFalse(self.reports)
        with self.assertRaises(ApiError):
            self.post("/__local/sync/review", self.payload)
        with self.assertRaises(ApiError):
            self.post("/__local/cloud/login", {"identifier": "legacy", "password": "fixture"})
        with self.assertRaises(CloudError):
            self.cloud.request(USER, "GET", "/v1/account")
        self.assertNotIn(google.API + "/federated/v1/me", self.fixture.urls)

    def test_no_reporting_before_setup_and_no_identity_switch(self):
        self.me["onboarded"] = False
        self.assertEqual(self.login(), "setup-required")
        self.assertFalse(self.cloud.account)
        self.me["onboarded"] = True
        self.assertEqual(self.login(), "approved")
        self.post("/__local/cloud/logout")
        self.me["user"]["id"] = "r_" + "2" * 32
        with self.assertRaises(ApiError):
            self.login()
        self.assertIsNone(self.cloud.account)

    def test_review_does_not_replay_or_cross_memberships(self):
        self.login()
        for changes in ({"accountId": "another"}, {"projects": ["unknown"]}, {"workspace": "elsewhere"}):
            with self.assertRaises(ApiError):
                self.post(ROUTE + "review", {**self.payload, **changes})
        summary = self.post(ROUTE + "review", self.payload)
        self.spaces[0]["membership"] = "c"*32
        with self.assertRaises(ApiError):
            self.post(ROUTE + "confirm", {**self.payload, "confirmation": summary["confirmation"]})
        self.assertFalse(self.reports)
        summary = self.post(ROUTE + "review", self.payload)
        consent = {**self.payload, "confirmation": summary["confirmation"]}
        self.post(ROUTE + "confirm", consent)
        with self.assertRaises(ApiError):
            self.post(ROUTE + "confirm", consent)
        self.assertEqual(self.reports[-1]["membership"], "c"*32)

    def test_share_safe_fields_heartbeat_and_stop_offline(self):
        self.login()
        for index, (kind, status) in enumerate([("MD_SIMULATION", "RUNNING"), ("MD_ANALYSIS", "QUEUED"),
                                                 ("CALCULATION", "COMPLETED"), ("CALCULATION", "DRAFT")]):
            run_id = "run_" + str(index)
            self.services.put_item({"PK": owner_partition(self.owner), "SK": kind + "#" + run_id, "id": run_id,
                                    "ownerId": self.owner, "projectId": self.project, "entityType": kind,
                                    "status": status, "createdAt": "2026-11-04T08:00:00Z",
                                    "startedAt": "2026-11-04T08:02:00Z", "updatedAt": "2026-11-04T08:02:17Z",
                                    "statusMessage": "PRIVATE", "inputKey": "PRIVATE", "results": "PRIVATE",
                                    "logTail": "PRIVATE", "failureReason": "PRIVATE"})
        self.confirm()
        report = self.reports[-1]
        self.assertNotIn("PRIVATE", json.dumps(report))
        self.assertNotIn("Unapproved", json.dumps(report))
        self.assertEqual([project["id"] for project in report["projects"]], [self.project])
        runs = report["projects"][0]["runs"]
        self.assertEqual(len(runs), 3)
        self.assertNotIn("progress", runs[0])
        self.assertEqual(runs[0]["elapsedSeconds"], 17)
        self.app.tick()
        self.assertEqual(len(self.reports), 1)
        self.services.update_item(self.owner, "MD_SIMULATION", "run_0", {"progress": 24})
        self.app.tick()
        self.assertEqual(len(self.reports), 1)
        self.services.update_item(self.owner, "MD_SIMULATION", "run_0", {"updatedAt": "2026-11-04T08:02:20Z"})
        self.app.tick()
        self.assertEqual(self.reports[-1]["projects"][0]["runs"][0]["elapsedSeconds"], 20)
        self.assertGreater(self.reports[-1]["sequence"], report["sequence"])
        with patch("backend.local_api.research_monitor.time.monotonic", return_value=10**12):
            self.app.tick()
        self.assertEqual(len(self.reports), 3)
        with patch.object(self.cloud, "request", side_effect=CloudError(502, "OFFLINE", "Offline")):
            stopped = self.post(ROUTE + "stop", self.payload)
        self.assertEqual(stopped["shares"][0]["projects"], [])
        self.app.tick()
        self.assertEqual(self.reports[-1]["projects"], [])
        self.assertFalse(self.app.monitor.status()["shares"])

    def test_no_phase_estimate_or_synthetic_terminal_percentage(self):
        self.login()
        phases = [("QUEUED", 0), ("RUNNING", 12), ("RUNNING", 35), ("RUNNING", 95),
                  ("CANCELLED", 100), ("FAILED", 100), ("COMPLETED", 100)]
        for index, (status, progress) in enumerate(phases):
            name = f"qe_{index}"
            self.services.put_item({"PK": owner_partition(self.owner), "SK": "CALCULATION#" + name,
                                    "id": name, "entityType": "CALCULATION", "ownerId": self.owner,
                                    "projectId": self.project, "status": status, "computeBackend": "LOCAL_MAC",
                                    "progress": progress, "logTail": "Solver step 5/10"})
        self.app.monitor.running_processes = lambda: {"qe_2": time.time()}
        self.confirm()
        runs = self.reports[-1]["projects"][0]["runs"]
        self.assertEqual(len(runs), len(phases))
        self.assertTrue(all("progress" not in run for run in runs))

    def test_elapsed_and_measured_analysis_progress_require_a_live_runner(self):
        self.login()
        self.services.put_item({"PK": owner_partition(self.owner), "SK": "MD_ANALYSIS#frames", "id": "frames",
                                "ownerId": self.owner, "projectId": self.project, "entityType": "MD_ANALYSIS",
                                "status": "RUNNING", "computeBackend": "LOCAL_MAC", "progress": 35,
                                "startedAt": "2026-11-04T08:00:00Z", "updatedAt": "2026-11-04T08:00:01Z"})
        work = self.root / "work" / "worker-1" / "frames"
        work.mkdir(parents=True)
        # Exercise the runner callback without importing OVITO or generating results.
        with patch.dict(sys.modules, {"backend.md_local.analysis_engine": Mock()}):
            runner = importlib.import_module("backend.md_local.analysis_runner")
            with patch.object(runner, "WORK", work):
                runner.frame_counter()(3, 8, 14)
        counter = work / ".analysis-frames"
        created = counter.stat().st_mtime - 1
        self.app.monitor.running_processes = lambda: {"frames": created}
        def latest():
            return self.reports[-1]["projects"][0]["runs"][0]
        with patch("backend.local_api.research_monitor.utc_now", return_value="2026-11-04T08:00:30Z"):
            self.confirm()
            self.assertEqual(latest()["progress"], 37.5)
            self.assertEqual(latest()["elapsedSeconds"], 30)
            self.assertNotIn("3/8", json.dumps(self.reports))
            for data in ("4/0", "2/1", "PRIVATE", "0/0"):
                counter.write_text(data)
                self.app.tick()
                self.assertNotIn("progress", latest())
            counter.write_text("1/5")
            os.utime(counter, (created - 5, created - 5))
            self.app.tick()
            self.assertNotIn("progress", latest())
            counter.write_text("4/5")
            self.app.monitor.running_processes = dict
            self.app.tick()
            self.assertNotIn("progress", latest())
            self.assertEqual(latest()["elapsedSeconds"], 1)

    def test_scheduler_rejects_stale_pid_for_elapsed_time(self):
        with ResourceScheduler(self.root) as scheduler:
            scheduler.reserve("fixture")
            self.assertEqual(scheduler.running_processes(), {})
            import psutil
            process = psutil.Process()
            with scheduler._db() as db:
                db.execute("UPDATE jobs SET pid=?,created=?", (os.getpid(), process.create_time() - 60))
            self.assertEqual(scheduler.running_processes(), {})
            with scheduler._db() as db:
                db.execute("UPDATE jobs SET created=?", (process.create_time(),))
            self.assertEqual(scheduler.running_processes(), {"fixture": process.create_time()})
            scheduler.release("fixture", "completed")
            self.assertEqual(scheduler.running_processes(), {})

    def test_session_only_restart_needs_fresh_consent(self):
        self.login()
        self.confirm()
        previous = self.app
        self.app = DesktopConnections(self.root, self.services, cloud_config=self.config)
        self.cloud = self.app.cloud
        self.cloud.opener = Mock()
        self.cloud.opener.open.side_effect = self.open
        self.login()
        self.app.tick()
        self.assertTrue(self.app.monitor.status()["shares"][0]["paused"])
        self.assertEqual(len(self.reports), 1)
        self.confirm()
        self.assertEqual(len(self.reports), 2)
        self.assertEqual(self.reports[0]["deviceId"], self.reports[1]["deviceId"])
        self.assertGreater(self.reports[1]["sequence"], self.reports[0]["sequence"])
        previous.close()

    def test_logout_and_lost_membership_pause_reports(self):
        self.login()
        self.confirm()
        self.post("/__local/cloud/logout")
        self.login()
        self.app.tick()
        self.assertTrue(self.app.monitor.status()["shares"][0]["paused"])
        self.confirm()
        self.spaces[0]["membership"] = "b" * 32
        self.post(google.DEVICE + "access", {"accountId": USER})
        self.app.tick()
        self.assertTrue(self.app.monitor.status()["shares"][0]["paused"])
        self.assertEqual(len(self.reports), 2)
