"""Only bound Research projects can emit new team attempt summaries."""
from __future__ import annotations

import io
from datetime import datetime, timezone
import json
import unittest
from unittest.mock import Mock, patch

from backend.local_api.connections import DesktopConnections
from backend.local_api.cloud_client import CloudError
from backend.local_api.services import LocalServices
from backend.local_api.research_monitor import ResearchMonitor
from backend.local_api.domain.api import PhyniteApi
from backend.local_api.domain.phynite_core import ApiError
from backend.local_api.domain.project_workflow import ProjectWorkflowApi
from backend.local_api.team_memory import MemoryOutbox, valid_list, valid_record
from backend.tests import test_local_research_monitor as research

URL = "https://research.phynitelab.com/api/research/canvas"
ENDPOINT = "/__local/cloud/memory"
METRIC = {"name": "energy", "unit": "eV/atom", "value": -1.25, "tolerance": .001}


class MemoryTests(unittest.TestCase):
    def setUp(self):
        # Use the existing fake Google handoff and a private temporary SQLite db.
        self.fixture = research.ResearchTests()
        self.fixture.setUp()
        self.addCleanup(self.fixture.doCleanups)
        self.app, self.services = self.fixture.app, self.fixture.services
        self.owner, self.cloud = self.fixture.owner, self.fixture.cloud
        self.api = PhyniteApi(self.services)
        self.workflow = ProjectWorkflowApi(self.api)
        self.queue = MemoryOutbox(self.services, research.USER)
        self.relay, self.records = [], []
        self.cloud.opener.open.side_effect = self.open
        self.fixture.login()
        result = self.app.project_write(lambda: self.api.create_project(self.owner, {"name": "Private title"}),
                                        workspace=research.TEAM["id"])
        self.project = json.loads(result["body"])["project"]["id"]
        self.target = {k: v for k, v in self.app._canvas_workspaces()["projects"][0].items() if k != "id"}
        self.fixture.payload["projects"] = [self.project]

    def open(self, request, timeout):
        if request.full_url != URL:
            return self.fixture.open(request, timeout)
        self.assertLessEqual(timeout, 4)
        self.assertEqual(request.get_header("Authorization"), "Bearer " + self.fixture.fixture.access)
        body = json.loads(request.data)
        if body["action"] in ("create", "delete"):
            return io.BytesIO(b'{"ok":true}')
        self.relay.append(body)
        if body["action"] == "memoryList":
            return io.BytesIO(json.dumps({"version": 1, "records": self.records}).encode())
        self.assertEqual(body["action"], "memoryAdd")
        self.records.append(body["record"])
        return io.BytesIO(json.dumps({"version": 1, "id": body["record"]["id"]}).encode())

    def attempt(self, project=None, job="job", status="COMPLETED", prior="running", cancel=False, job_project=None,
                *, delayed=False, **source):
        project = project or self.project
        run = "run_" + job
        graph = {"nodes": [{"id": "n", "kind": "scf", "name": "PRIVATE", "configuration": {"input": "PRIVATE"}}], "edges": []}
        plan = {"nodes": [{"nodeId": "n", "action": "run", "fingerprint": "PRIVATE"}]}
        path, sha = self.workflow.write_json(self.owner, project, "runs", {"workflow": graph, "plan": plan})
        self.workflow.put_new(self.owner, "PROJECT_RUN", run, {"projectId": project, "status": "running",
            "objectKey": path, "sha256": sha, "revision": 0, "cancelRequests": ["n"] if cancel else []})
        self.workflow.put_new(self.owner, "CALCULATION", job, {"projectId": job_project or project, "status": status,
            "completedAt": datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z"),
            "failureReason": "out of memory PRIVATE /path", "ssh": "PRIVATE", "result": {"log": "PRIVATE"}, **source})
        self.workflow.put_new(self.owner, "WORKFLOW_ATTEMPT", run + "_n", {"projectId": project, "runId": run,
            "nodeId": "n", "status": prior, **({} if cancel else {"jobKind": "CALCULATION", "jobId": job})})
        if not delayed:
            self.workflow.advance(self.owner, project, run)
            self.workflow.advance(self.owner, project, run)

    def metric(self, **changes):
        return self.fixture.post(ENDPOINT + "/metric", {"project": self.project, "jobId": "job", "metric": METRIC, **changes})

    def test_monitoring_requires_confirmation_in_the_same_team_and_project(self):
        self.attempt(job="unselected")
        self.fixture.post(research.ROUTE + "review", self.fixture.payload)
        self.attempt(job="review-only")
        self.fixture.spaces.append({"id": "other", "name": "Other", "membership": "b" * 32})
        self.fixture.payload["workspace"] = "other"
        self.fixture.confirm()
        self.attempt(job="other-team")
        self.fixture.payload.update(workspace=research.TEAM["id"], projects=[self.fixture.project])
        self.fixture.confirm()
        self.attempt(job="other-project")
        self.assertIsNone(self.queue.pending())
        self.fixture.payload["projects"] = [self.project]
        self.fixture.confirm()
        self.app.tick()
        self.assertEqual(self.relay, [])
        for job in ("unselected", "review-only", "other-team", "other-project"):
            self.assertFalse(self.metric(jobId=job)["eligible"])
        self.attempt()
        self.app.tick()
        self.assertEqual(len(self.records), 1)

    def test_delayed_reconciliation_checks_the_actual_job_completion_against_consent(self):
        self.attempt(job="before", delayed=True)
        self.fixture.confirm()
        self.workflow.advance(self.owner, self.project, "run_before")
        self.attempt(job="earlier-grant", delayed=True)
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        self.attempt(job="during-stop", delayed=True)
        self.fixture.confirm()
        for job in ("earlier-grant", "during-stop"):
            self.workflow.advance(self.owner, self.project, "run_" + job)
        self.assertIsNone(self.queue.pending())
        for job in ("before", "earlier-grant", "during-stop"):
            self.assertFalse(self.metric(jobId=job)["eligible"])
        self.attempt(job="allowed", delayed=True)
        actual = self.services.get_item(self.owner, "CALCULATION", "allowed")["completedAt"]
        self.fixture.confirm()  # Continuous selection preserves the original cutoff.
        self.workflow.advance(self.owner, self.project, "run_allowed")
        self.assertEqual(self.queue.pending()["record"]["finishedAt"], actual)
        self.assertTrue(self.metric(jobId="allowed")["eligible"])

    def test_legacy_grant_without_cutoff_cannot_authorize_old_receipts(self):
        self.fixture.confirm()
        self.attempt()
        self.assertTrue(self.metric()["queued"])
        previous = self.app.monitor
        share = previous.saved["shares"][self.target["workspace"]]
        grant = share["memoryGrants"][self.project]
        share["memoryGrants"][self.project] = grant["id"]
        self.services.table.put_item(Item=previous.saved)
        self.app.monitor = ResearchMonitor(self.services, previous.device)
        self.assertFalse(self.metric()["eligible"])
        self.app.tick()
        self.app.tick()
        self.assertIsNone(self.queue.pending())
        self.assertFalse(self.relay)
        self.attempt(job="later")
        self.app.tick()
        self.assertEqual(len(self.records), 1)

    def test_unverifiable_jobs_and_changed_completion_receipts_cannot_publish(self):
        self.fixture.confirm()
        cutoff = self.app.monitor.saved["shares"][self.target["workspace"]]["memoryGrants"][self.project]["since"]
        self.attempt(job="at-cutoff", completedAt=cutoff)
        self.attempt(job="ambiguous", completedAt=cutoff.split(".")[0] + "Z")
        self.attempt(job="no-job", cancel=True)
        self.attempt(job="missing", completedAt=None)
        self.attempt(job="legacy", imported=True)
        self.attempt(job="recovered", resultRecovery={"recoveredAt": "2026-01-01T00:00:00Z"})
        self.attempt(job="future", completedAt="9999-01-01T00:00:00Z")
        self.assertIsNone(self.queue.pending())
        self.attempt()
        self.assertTrue(self.metric()["queued"])
        self.services.update_item(self.owner, "CALCULATION", "job", {"completedAt": "2000-01-01T00:00:00Z"})
        self.assertFalse(self.metric()["eligible"])
        self.app.tick()
        self.app.tick()
        self.assertFalse(self.relay)
        self.assertIsNone(self.queue.pending())

    def test_stop_reselect_never_revives_old_deliveries_or_metric_receipts(self):
        self.fixture.confirm()
        self.attempt()
        self.assertTrue(self.metric()["queued"])
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        self.attempt(job="stopped")
        self.assertFalse(self.metric()["eligible"])
        self.fixture.confirm()
        for _ in range(3):
            self.app.tick()
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])
        self.assertFalse(self.metric()["eligible"])
        self.assertFalse(self.metric(jobId="stopped")["eligible"])
        self.attempt(job="later")
        self.app.tick()
        self.assertEqual(len(self.records), 1)

    def test_paused_or_revoked_monitoring_blocks_delivery_and_capture(self):
        self.fixture.confirm()
        self.attempt()
        self.app.monitor.pause()
        self.app.tick()
        self.attempt(job="paused")
        self.assertFalse(self.metric()["eligible"])
        self.fixture.confirm()
        self.attempt(job="reapproved")
        key = self.target["workspace"]
        self.app.monitor._deny(key, self.app.monitor.saved["shares"][key], revoked=True)
        self.attempt(job="revoked")
        self.app.tick()
        self.assertFalse(self.metric(jobId="reapproved")["eligible"])
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])

    def test_grant_is_rechecked_after_access_refresh_and_old_queue_entries_are_ineligible(self):
        self.fixture.confirm()
        self.attempt()
        old = self.queue.pending()
        old["binding"].pop("grant")
        self.services.table.put_item(Item=old)
        self.app.tick()
        self.assertIsNone(self.queue.pending())
        self.attempt(job="second")
        authorize = self.app._canvas_authorize

        def pause_during_refresh(binding):
            token = authorize(binding)
            self.app.monitor.pause()
            return token

        with patch.object(self.app, "_canvas_authorize", side_effect=pause_during_refresh) as refresh:
            self.app.tick()
            refresh.assert_called_once()
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])

    def test_no_backfill_no_personal_and_no_private_details(self):
        self.fixture.confirm()
        self.attempt(self.fixture.project, "personal")
        self.attempt(job="cross-project", job_project=self.fixture.project)
        self.attempt(job="old", prior="completed")
        self.attempt(job="reuse", prior="reused")
        self.app.tick()
        self.assertFalse(self.metric(jobId="old")["eligible"])
        self.assertFalse(self.metric(project=self.fixture.project, jobId="personal")["eligible"])
        self.assertEqual(self.relay, [])
        self.attempt(job="job", status="FAILED")
        self.attempt(job="cancel", status="CANCELLED")
        self.assertFalse(self.relay)
        for _ in range(3):
            self.app.tick()
        self.assertEqual([row["state"] for row in self.records], ["FAILED", "CANCELLED"])
        self.assertEqual(self.records[0]["diagnostic"], "memory")
        for item in self.relay:
            self.assertEqual(item, {**self.target, "action": "memoryAdd", "record": item["record"]})
            self.assertTrue(valid_record(item["record"]))
        for private in ("PRIVATE", "job", self.project, self.owner, research.USER, research.TEAM["membership"], "/path"):
            self.assertNotIn(private, json.dumps(self.relay))
        self.assertEqual(self.app.monitor.status()["shares"][0]["projects"], [self.project])
        self.assertFalse(self.metric()["eligible"])

    def test_metric_requires_new_job_unit_and_tolerance_and_deduplicates(self):
        self.fixture.confirm()
        self.attempt()
        self.app.tick()
        self.assertEqual(self.records[0]["state"], "COMPLETED")
        self.assertNotIn("metric", self.records[0])
        for invalid in ({"value": True}, {"value": float("nan")}, {"unit": "eV"}, {"tolerance": 0},
                        {"tolerance": float("inf")}, {"label": "PRIVATE"}, {"name": "tempK", "unit": "K"}):
            with self.assertRaises(ApiError):
                self.metric(metric={**METRIC, **invalid})
        self.assertEqual(self.metric(), {"eligible": True, "queued": True, "delivery": "queued"})
        self.app.tick()
        self.assertEqual(self.metric(), {"eligible": True, "queued": False, "delivery": "delivered"})
        self.app.tick()
        self.assertEqual(len(self.records), 2)
        self.assertEqual(self.records[1]["metric"], METRIC)
        self.assertNotEqual(self.records[0]["id"], self.records[1]["id"])
        self.assertFalse(self.metric(project=self.fixture.project)["eligible"])

    def test_local_delivery_counts_require_the_active_grant_and_exact_receipt(self):
        def status():
            return self.fixture.post(ENDPOINT + "/status", self.target)

        self.assertEqual(status(), {"active": False})
        self.fixture.confirm()
        self.attempt()
        self.assertEqual(self.metric()["delivery"], "queued")
        self.assertEqual(self.metric(), {"eligible": True, "queued": False, "delivery": "queued"})
        self.assertEqual(status(), {"active": True, "queued": 2, "delivered": 0, "rejected": 0, "capacityRejected": 0})
        self.assertFalse(self.relay)
        self.app.tick()
        self.assertEqual(status()["delivered"], 1)
        self.assertEqual(self.metric()["delivery"], "queued")
        self.app.tick()
        self.assertEqual(self.metric()["delivery"], "delivered")
        self.assertEqual(status()["delivered"], 2)
        self.assertEqual(status()["queued"], 0)
        guest = {**self.target, "code": "ABCDEF123456"}
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", guest), {"active": False})
        with self.assertRaises(ApiError):
            self.fixture.post(ENDPOINT + "/status", {**guest, "project": self.project})
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        self.assertEqual(status(), {"active": False})
        self.fixture.confirm()
        self.assertEqual(status()["delivered"], 0)
        self.assertFalse(self.metric()["eligible"])

    def test_relay_capacity_and_other_rejections_are_distinct_and_never_retried(self):
        self.fixture.confirm()
        self.attempt()
        self.app.tick()
        for value, code, state in [(1, "MEMORY_FULL", "full"), (2, "CONFLICT", "rejected")]:
            metric = {**METRIC, "value": value}
            self.assertTrue(self.metric(metric=metric)["queued"])
            request = self.cloud._json
            def reject(url, *args, **kwargs):
                if url == URL:
                    raise CloudError(409, code, "PRIVATE remote error")
                return request(url, *args, **kwargs)
            with patch.object(self.cloud, "_json", side_effect=reject):
                self.app.tick()
            self.assertEqual(self.metric(metric=metric), {"eligible": True, "queued": False, "delivery": state})
            self.assertIsNone(self.queue.pending())
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", self.target),
                         {"active": True, "queued": 0, "delivered": 1, "rejected": 2, "capacityRejected": 1})
        self.assertEqual(len(self.records), 1)

    def test_legacy_receipts_never_imply_delivery_and_local_comparison_limit_is_explicit(self):
        self.fixture.confirm()
        self.attempt()
        self.app.tick()
        self.assertTrue(self.metric()["queued"])
        self.app.tick()
        key = self.queue._job(self.project, "job")
        receipt = self.services.table.get_item(Key=key)["Item"]
        del receipt["delivery"]
        receipt["sent"].extend(f"{i:064x}" for i in range(127))
        self.services.table.put_item(Item=receipt)
        self.assertEqual(self.metric()["delivery"], "unknown")
        self.assertEqual(self.metric(metric={**METRIC, "value": 9}),
                         {"eligible": True, "queued": False, "delivery": "full"})
        self.assertIsNone(self.queue.pending())

    def test_ambiguous_delivery_retries_same_id_after_reopen(self):
        self.fixture.confirm()
        self.attempt()
        first = self.queue.pending()["record"]
        def timeout(request, timeout):
            if request.full_url == URL:
                self.assertEqual(json.loads(request.data)["record"], first)
                raise TimeoutError()
            return self.open(request, timeout)
        with patch.object(self.cloud.opener, "open", side_effect=timeout) as opener:
            self.app.tick()
            self.assertEqual(sum(call.args[0].full_url == URL for call in opener.call_args_list), 1)
        self.assertEqual(self.queue.pending()["record"], first)
        self.app.close()
        root = self.fixture.root
        reopened = LocalServices(root, "http://127.0.0.1:8792", "http://127.0.0.1:3024")
        fresh = DesktopConnections(root, reopened, cloud_config=self.fixture.config)
        self.addCleanup(fresh.close)
        fresh.cloud.opener = Mock()
        fresh.cloud.opener.open.side_effect = self.open
        # Simulate a keychain-backed restore with the fixture credential.
        # A new login would pause the grant and invalidate this queued record.
        fresh.vault.memory = dict(self.app.vault.memory)
        fresh.tick()
        self.assertEqual(self.records, [first])
        self.assertIsNone(self.queue.pending())

    def test_bad_ack_cannot_drop_the_pending_item_and_delete_cleans_local_associations(self):
        self.fixture.confirm()
        self.attempt()
        first = self.queue.pending()
        def wrong_ack(request, timeout):
            if request.full_url == URL:
                return io.BytesIO(json.dumps({"version": 1, "id": "0" * 32}).encode())
            return self.open(request, timeout)
        with patch.object(self.cloud.opener, "open", side_effect=wrong_ack):
            self.app.tick()
        self.assertEqual(self.queue.pending(), first)
        self.assertEqual(self.fixture.post(ENDPOINT + "/status", self.target),
                         {"active": True, "queued": 1, "delivered": 0, "rejected": 0, "capacityRejected": 0})
        self.assertTrue(self.metric()["queued"])
        with self.app.project_deletion(self.project) as confirm:
            confirm()
        self.assertIsNone(self.queue.pending())
        self.assertFalse(self.metric()["eligible"])

    def test_transition_rollback_does_not_leave_a_pending_message(self):
        self.fixture.confirm()
        with self.assertRaises(RuntimeError), self.services.table.atomic():
            self.attempt()
            self.assertIsNotNone(self.queue.pending())
            raise RuntimeError("cancel this transaction")
        self.assertIsNone(self.queue.pending())
        self.assertFalse(self.metric()["eligible"])

    def test_logout_wrong_account_and_membership_rotation_do_not_publish(self):
        self.fixture.confirm()
        self.attempt()
        self.assertIsNone(MemoryOutbox(self.services, "other").pending())
        self.assertEqual(self.queue.pending()["project"], self.project)
        with patch.object(self.app, "_research_owner", None):
            self.app.tick()
            self.attempt(job="signed_out")
            self.assertFalse(self.metric()["eligible"])
        self.fixture.spaces[0]["membership"] = "b" * 32
        self.app.tick()
        self.assertFalse(self.metric()["eligible"])
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])

    def test_trashed_and_malformed_deliveries_are_not_relayed(self):
        self.fixture.confirm()
        self.attempt()
        entry = self.queue.pending()
        entry["record"]["error"] = "PRIVATE"
        self.services.table.put_item(Item=entry)
        self.app.tick()
        self.attempt(job="other")
        self.services.update_item(self.owner, "PROJECT", self.project, {"trashed": True})
        self.app.tick()
        self.assertIsNone(self.queue.pending())
        self.assertEqual(self.relay, [])

    def test_guest_and_owner_read_require_current_membership_and_validated_reply(self):
        self.fixture.confirm()
        self.attempt()
        self.app.tick()
        self.fixture.post(research.ROUTE + "stop", self.fixture.payload)
        guest = {**self.target, "code": "ABCDEF123456"}
        for target in (guest, self.target):
            self.assertEqual(self.fixture.post(ENDPOINT, target), {"version": 1, "records": self.records})
            self.assertEqual(self.relay[-1], {**target, "action": "memoryList"})
        for invalid in ({"workspace": "personal"}, {"workspace": "all"}, {"code": "000000000000"},
                        {"code": "abcdef123456"}, {"record": {}}, {"action": "memoryAdd"}):
            with self.assertRaises(ApiError):
                self.fixture.post(ENDPOINT, {**guest, **invalid})
        self.records[0]["private"] = "PRIVATE"
        with self.assertRaises(ApiError) as malformed:
            self.fixture.post(ENDPOINT, guest)
        self.assertEqual(malformed.exception.status, 502)
        self.assertNotIn("PRIVATE", str(malformed.exception))
        self.fixture.spaces[0]["id"] = "other"
        with self.assertRaises(ApiError) as denied:
            self.fixture.post(ENDPOINT, guest)
        self.assertEqual(denied.exception.status, 403)

    def test_records_are_a_closed_vocabulary(self):
        row = {"id": "a" * 32, "version": 1, "state": "COMPLETED", "kind": "md",
               "finishedAt": "2026-01-02T12:34:56.987654Z", "metric": {"name": "tempK", "unit": "K", "value": 1, "tolerance": .5}}
        self.assertTrue(valid_record(row))
        for invalid in ({"kind": "scf"}, {"state": "CANCELLED"}, {"version": True}, {"id": "xyz"},
                        {"diagnostic": "free text"}, {"diagnostic": None}, {"finishedAt": "2026-02-31T12:00:00Z"},
                        {"finishedAt": "2026-01-01T12:00:00+02:00"}, {"extra": "PRIVATE"}):
            self.assertFalse(valid_record({**row, **invalid}))
        self.assertFalse(valid_list({"version": 1, "records": [row, row]}))
        self.assertFalse(valid_list({"version": True, "records": [row]}))
        self.assertFalse(valid_list({"version": 1, "records": [row], "token": "PRIVATE"}))


if __name__ == "__main__":
    unittest.main()
