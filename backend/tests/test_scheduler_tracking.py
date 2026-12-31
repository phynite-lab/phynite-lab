"""Local scheduler protocol, persistence and privacy. Never opens an SSH connection."""
from __future__ import annotations

import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import Mock

from backend.local_api.domain.account import AccountApi
from backend.local_api.domain.api import PhyniteApi
from backend.local_api.domain.phynite_core import ApiError, owner_partition
from backend.local_api.domain.research_ledger import research_context
from backend.local_api.research_monitor import _run
from backend.local_api.services import LocalServices
from backend.local_worker.hpc import HpcError
from backend.local_worker.hpc_remote import HpcRemoteJobManager
from backend.local_worker.scheduler_state import local_receipt, observation


class SchedulerTrackingTests(unittest.TestCase):
    def test_allocation_state_and_reasons(self):
        mgr = HpcRemoteJobManager(Mock(), {"scheduler": "slurm"})
        mgr._scheduler_command = Mock(side_effect=[
            (0, "42.batch|RUNNING|0:0\n42|PENDING|0:0|Resources", ""),
            (1, "", "db down"), (0, "PENDING|Dependency", ""),
            (0, "42|PENDING|0:0|secret-site-identifier", ""),
            (0, "42|COMPLETED|0:9|None", ""),
            (0, "42|COMPLETED|0:0\n42|FAILED|1:0", ""),
            (0, "42|C|0:0", ""),
        ])
        self.assertEqual(mgr.poll_job("42"), {"schedulerJobId":"42", "state":"PENDING", "reason":"Resources",
                                               "exitCode":"", "terminal":False})
        self.assertEqual(mgr.poll_job("42")["reason"], "Dependency")
        self.assertNotIn("secret", json.dumps(mgr.poll_job("42")))
        self.assertEqual(mgr.poll_job("42")["exitCode"], "0:9")
        with self.assertRaises(HpcError):
            mgr.poll_job("42")
        self.assertFalse(mgr.poll_job("42")["terminal"])

    def test_legacy_accounting_retries_without_reason_and_rejects_ambiguous_live_status(self):
        mgr = HpcRemoteJobManager(Mock(), {"scheduler": "slurm"})
        mgr._scheduler_command = Mock(side_effect=[
            (1, "", "Invalid field requested: 'Reason'"), (0, "42|COMPLETED|0:0", ""),
            (1, "", "database unavailable"), (0, "RUNNING|None\nPENDING|Priority", ""),
        ])
        self.assertTrue(mgr._successful_exit(mgr.poll_job("42")))
        self.assertEqual(mgr._scheduler_command.call_args.args[0][-1], "JobIDRaw,State,ExitCode")
        self.assertFalse(mgr._successful_exit({"terminal": True, "state": "F", "exitCode": "0"}))
        with self.assertRaises(HpcError):
            mgr.poll_job("42")

    def test_pbs_exiting_is_not_finished_and_comments_never_escape(self):
        mgr = HpcRemoteJobManager(Mock(), {"scheduler":"pbs"})
        mgr._scheduler_command = Mock(side_effect=[
            (0, json.dumps({"Jobs":{"12.site":{"job_state":state, "Exit_status":code, "comment":"internal"}}}), "")
            for state,code in (("Q",0),("H",0),("R",0),("E",0),("F",0),("F",None),("COMPLETED",0))
        ])
        for expected in ("waiting","held","running","finishing","exited","exited","unknown"):
            status = mgr.poll_job("12.site")
            reading = observation("pbs",status["state"],status["schedulerJobId"],status["exitCode"])
            self.assertEqual(reading["phase"],expected)
            self.assertEqual(status["terminal"],"exitCode" in reading)
            self.assertNotIn("internal",json.dumps(status))
            self.assertNotIn("site",json.dumps(reading))

    def test_real_worker_lease_retains_only_bounded_state_transitions(self):
        with tempfile.TemporaryDirectory() as directory:
            services = LocalServices(Path(directory),"http://127.0.0.1:8792","http://127.0.0.1:3000")
            api = PhyniteApi(services)
            owner = api.worker_owner = services.owner
            project = json.loads(api.create_project(owner, {"name":"Scheduler fixture"})["body"])["project"]["id"]
            job = {"PK":owner_partition(owner), "SK":"CALCULATION#id1", "GSI1PK":"PROJECT#" + project,
                   "GSI1SK":"CALCULATION#2026-12-01T00:00:00Z#id1", "ownerId":owner, "entityType":"CALCULATION",
                   "projectId":project, "id":"id1", "name":"Test", "status":"RUNNING",
                   "computeTarget":"personal", "computeBackend":"LOCAL_MAC", "createdAt":"2026-12-01T00:00:00Z",
                   "executionAffinity":{"scheduler":"slurm", "profileSha256":"d"*64}, "localWorkerId":"worker"}
            services.put_item(job)
            common = {"workerId":"worker", "ownerId":owner, "kind":"qe", "progress":15}
            pending = observation("slurm","PENDING","42",reason="Priority")
            def heartbeat(value):
                api.heartbeat_local_job("id1",{**common,"schedulerReading":value})
            heartbeat(pending)
            heartbeat(pending)
            first = services.get_item(owner,"CALCULATION","id1")["schedulerStatus"]
            self.assertEqual(len(first["history"]),1)
            self.assertEqual(first["reason"],"priority")
            for bad in ({**pending,"note":"secret"}, {**pending,"jobId":"43"}, {**pending,"phase":"running"},
                        {**pending,"reason":"secret"}, {**pending,"scheduler":"pbs"}, {**pending,"exitCode":"0"}):
                with self.assertRaises(ApiError):
                    heartbeat(bad)
            with self.assertRaises(ApiError):
                api.heartbeat_local_job("id1",{**common,"workerId":"wrong","schedulerReading":pending})
            for i in range(16):
                heartbeat(observation("slurm","RUNNING" if i % 2 else "SUSPENDED","42"))
            heartbeat(observation("slurm","COMPLETED","42","0"))
            api.heartbeat_local_job("id1",common)
            raw = services.get_item(owner,"CALCULATION","id1")
            self.assertEqual(len(raw["schedulerStatus"]["history"]),12)
            self.assertEqual(raw["status"],"RUNNING")  # No scientific result yet
            receipt = AccountApi(services).compute_usage(owner)["activeRuns"][0]
            ledger = research_context(services,owner,project)["runs"][0]
            self.assertEqual(ledger["schedulerStatus"],receipt["schedulerStatus"])
            self.assertEqual(receipt["schedulerStatus"]["phase"],"exited")
            self.assertEqual(local_receipt({**raw, "imported": True}), {})
            raw["schedulerStatus"]["history"][0]["at"] = "private"
            self.assertEqual(len(local_receipt(raw)["schedulerStatus"]["history"]), 11)
            raw["schedulerStatus"]["observedAt"] = "2026-02-31T06:11:42Z"
            self.assertEqual(local_receipt(raw), {"scheduler": "slurm"})
            self.assertNotIn("profileSha256",json.dumps([receipt,ledger]))
            self.assertNotIn("progress",ledger)
            shared = _run(raw,"CALCULATION",Path(directory),{},True)
            self.assertEqual(shared["target"],"slurm")
            self.assertFalse({"schedulerStatus","jobId","history","progress","logTail"}.intersection(shared))
