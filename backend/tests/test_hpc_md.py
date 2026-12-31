"""Offline tests for the optional MD compute node check and receipt recovery."""
from __future__ import annotations

import copy
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from backend.compute.hpc_md import allocated
from backend.local_api.domain.phynite_core import ApiError
from backend.local_api.hpc_profiles import HpcProfileStore
from backend.local_api.hpc_qualification import MdQualifications, PREFIX, public, qualified
from backend.local_api.services import LocalServices
from backend.local_worker.hpc_remote import HpcError, HpcRemoteJobManager, HpcSshError, profile_sha256
from backend.local_worker.remote_md import digest, qualification_input, stage
from backend.tests.test_hpc_local_api import profile


class ComputeNodeCheck(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.services = LocalServices(self.root, "http://127.0.0.1:9131", "http://127.0.0.1:9132")
        self.checks = MdQualifications(self.services)
        self.store = HpcProfileStore(self.services)
        self.saved = self.store.save(profile(), "cl-test")
        self.sha = self.saved["profileSha256"]
        self.affinity = {"scheduler": "slurm", "profileSha256": self.sha}
        self.submit = {"action": "run-argon-10", "profileSha256": self.sha, "previousId": ""}
        self.ssh = self.enter_mock(patch("backend.local_api.hpc_qualification._ssh_client"))
        self.ssh.return_value.run_command.return_value = 0, "", ""
        self.command = self.enter_mock(patch.object(HpcRemoteJobManager, "_scheduler_command"))
        self.command.side_effect = self.reply

    def enter_mock(self, mock):
        thing = mock.start()
        self.addCleanup(mock.stop)
        return thing

    def reply(self, args):
        if args[0] == "sbatch":
            return 0, "482", ""
        if args[0] == "sacct":
            return 0, "482|PENDING|0:0|Resources", ""
        raise AssertionError(args[0])

    def row(self):
        return self.store._get(PREFIX + self.sha)

    def request(self, **changes):
        return self.checks.request("cl-test", {**self.submit, **changes})

    def receipt(self):
        name = self.row()["id"]
        return self.root / "work" / "qualification" / name / "receipts" / (name + ".json")

    def test_qualification_requires_current_profile_and_explicit_fixed_action(self):
        with self.assertRaises(ApiError):
            qualified(self.services, self.affinity)
        for values in ({"profileSha256": "a" * 64}, {"action": "probe"}, {"action": "cancel"},
                       {"workflow": {}}, {"previousId": "stale"}):
            with self.subTest(values=values), self.assertRaises(ApiError):
                self.request(**values)
        self.assertIsNone(self.row())
        self.ssh.assert_not_called()
        initial = self.request()
        self.assertEqual(initial["state"], "scheduled")
        self.assertEqual(self.request(previousId=initial["id"]), initial)
        for action in (lambda: self.request(), lambda: self.store.delete("cl-test"),
                       lambda: self.store.save(profile("changed"), "cl-test")):
            with self.assertRaises(ApiError):
                action()
        self.assertNotIn("profileSha256", initial)
        self.command.assert_not_called()

    def test_cancellation_after_staging_stops_before_scheduler(self):
        initial = self.request()
        def cancel(*args):
            if not self.row().get("cancelRequested"):
                self.request(action="cancel", previousId=initial["id"])
        self.ssh.return_value.sftp_upload.side_effect = cancel
        self.checks.advance(self.row())
        self.assertEqual(self.row()["state"], "cancelled")
        self.command.assert_not_called()
        self.assertFalse(self.receipt().exists())
        with self.assertRaises(ApiError):
            qualified(self.services, self.affinity)

    def test_disconnected_poll_and_restart_resume_only_existing_scheduler_id(self):
        self.request()
        self.command.side_effect = [(0, "482", ""), HpcSshError("private/path"), (0, "482|RUNNING|0:0", "")]
        self.checks.advance(self.row())
        self.assertTrue(self.receipt().exists())
        self.assertEqual(self.row()["state"], "polling")
        self.assertNotIn("private/path", json.dumps(public(self.row())))
        MdQualifications(self.services).advance(self.row())
        self.assertEqual(self.row()["schedulerState"], "RUNNING")
        self.assertEqual([c.args[0][0] for c in self.command.call_args_list], ["sbatch", "sacct", "sacct"])
        self.assertEqual(public(self.row())["jobNumber"], "482")
        with self.assertRaises(ApiError):
            qualified(self.services, self.affinity)

    def test_lost_scheduler_reply_never_means_cancelled_or_safe_retry(self):
        initial = self.request()
        def interrupt(args):
            self.request(action="cancel", previousId=initial["id"])
            raise InterruptedError("scheduler reply lost")
        self.command.side_effect = interrupt
        self.checks.advance(self.row())
        self.assertEqual(self.row()["state"], "reconcile")
        self.assertEqual(json.loads(self.receipt().read_text())["state"], "submission-uncertain")
        self.assertTrue(self.row()["cancelRequested"])
        with self.assertRaises(ApiError):
            self.request(previousId=initial["id"])
        self.command.assert_called_once()

    def test_missing_receipt_on_restart_is_uncertain(self):
        initial = self.request()
        self.checks._save(self.row(), state="submitting")
        MdQualifications(self.services).advance(self.row())
        self.assertEqual(self.row()["state"], "reconcile")
        with self.assertRaises(ApiError):
            self.request(previousId=initial["id"])
        self.command.assert_not_called()

    def test_read_receipt_never_submits_after_loss_or_restoration(self):
        initial = self.request()
        values = {"action": "read-receipt", "previousId": initial["id"]}
        with self.assertRaises(ApiError):
            self.request(**values)
        self.checks.advance(self.row())
        path = self.receipt()
        original = path.read_bytes()
        path.unlink()
        self.command.reset_mock()
        self.checks.advance(self.row())
        self.request(**values)
        self.checks.advance(self.row())
        self.assertEqual(self.row()["state"], "reconcile")
        self.command.assert_not_called()
        path.write_bytes(original)
        self.request(**values)
        self.checks.advance(self.row())
        self.assertEqual(self.row()["state"], "polling")
        self.command.assert_called_once()
        self.assertEqual(self.command.call_args.args[0][0], "sacct")

    def test_bad_receipt_or_modified_snapshot_stops_before_next_ssh_request(self):
        self.request()
        self.checks.advance(self.row())
        path = self.receipt()
        original = json.loads(path.read_text())
        row = self.row()
        self.command.reset_mock()
        for field, changed in (("inputSha256", "e" * 64), ("allocation", {}), ("scheduler", "pbs"),
                               ("profileSha256", "e" * 64), ("remoteWorkDir", "/other"), ("kind", "qe")):
            with self.subTest(field=field):
                path.write_text(json.dumps({**original, field: changed}))
                self.checks.advance(dict(row))
                self.assertEqual(self.row()["state"], "reconcile")
        path.write_text(json.dumps(original))
        snapshot = self.store.snapshot("cl-test", self.sha)
        self.services.table.put_item(Item={**snapshot, "name": "changed"})
        self.ssh.reset_mock()
        self.checks.advance(row)
        self.assertEqual(self.row()["state"], "reconcile")
        self.ssh.assert_not_called()
        self.command.assert_not_called()

    def test_scheduler_failure_never_qualifies_or_collects(self):
        initial = self.request()
        self.command.side_effect = [(0, "482", ""), (0, "482|COMPLETED|0:9", "")]
        self.checks.advance(self.row())
        self.assertEqual(self.row()["state"], "failed")
        self.assertEqual(self.row()["science"], "pending")
        self.ssh.return_value.sftp_download.assert_not_called()
        self.assertNotEqual(self.request(previousId=initial["id"])["id"], initial["id"])

    def test_refreshing_runner_invalidates_old_check(self):
        self.request()
        row = self.row()
        # All admission states here must reject, including a stale positive marker.
        row.update(state="ready", runnerSha256="0" * 64, environmentSha256="b" * 64,
                   science="verified", transfer="verified")
        self.services.table.put_item(Item=row)
        self.assertEqual(public(row)["state"], "outdated")
        with self.assertRaises(ApiError):
            qualified(self.services, self.affinity)


class StagingAndReceipts(unittest.TestCase):
    def test_stage_allowlist_and_scientific_identity(self):
        payload, files = qualification_input("check-1")
        staged = stage({**payload, "signedUrl": "private", "notes": "private"}, {**files, "personal.txt": "private"})
        self.assertNotIn("private", staged["input.json"])
        self.assertNotIn("personal.txt", staged)
        inventory = json.loads(staged.pop("staged.json"))
        self.assertEqual(inventory, {key: digest(value) for key, value in staged.items()})
        for change in ({"kind": "md-analysis"}, {"version": 1}, {"mdRunnerSha256": "f" * 64}):
            with self.assertRaises(ValueError):
                stage({**payload, **change}, files)
        for change in ({"manualBody": "commands"}, {"mode": "manual"}, {"steps": [{"directives": ["cmd"]}]}):
            with self.assertRaises(ValueError):
                stage({**payload, "workflow": {**payload["workflow"], **change}}, files)
        with self.assertRaises(ValueError):
            stage(payload, {**files, "source/argon.data": "changed"})
        with self.assertRaises(ValueError):
            stage({**payload, "localPotentialFiles": [{"path": "potential/x", "sha256": digest("original")}]},
                  {**files, "potential/x": "changed"})
        with self.assertRaises(ValueError):
            stage({**payload, "localSourcePath": "source/.."}, files)

    def test_detect_allocation_mismatch_without_recording_node_names(self):
        with tempfile.TemporaryDirectory() as directory:
            hosts = Path(directory) / "nodes"
            hosts.write_text("node-a\nnode-a\nnode-b\nnode-b\n")
            env = {"PHYNITE_VCPUS": "4", "PHYNITE_HPC_NODES": "2", "PBS_JOBID": "382.pbs.site",
                   "PBS_NODEFILE": str(hosts), "SLURM_NTASKS": "4", "SLURM_JOB_NUM_NODES": "2", "SLURM_JOB_ID": "382"}
            for scheduler in ("slurm", "pbs"):
                with self.subTest(scheduler=scheduler), patch.dict(os.environ, env, clear=True):
                    self.assertEqual(allocated(scheduler), {"ranks": 4, "nodes": 2, "jobNumber": "382"})
                    os.environ["PHYNITE_VCPUS"] = "2"
                    with self.assertRaises(ValueError):
                        allocated(scheduler)

    def test_cancellation_refuses_reused_number_and_sends_only_once(self):
        for scheduler, number in (("slurm", "90"), ("pbs", "90.private")):
            with self.subTest(scheduler=scheduler), tempfile.TemporaryDirectory() as directory:
                config = {**profile(), "scheduler": scheduler}
                manager = HpcRemoteJobManager(MagicMock(), config)
                manager.calculation_id = "md-argon"
                path = Path(directory) / "receipt.json"
                receipt = {"calculationId": "md-argon", "schedulerJobId": number, "profileSha256": profile_sha256(config),
                           "scheduler": scheduler, "state": "submitted"}
                path.write_text(json.dumps(receipt))
                def lookup(name):
                    value = (number + "|" + name if scheduler == "slurm" else
                             json.dumps({"Jobs": {number: {"Job_Name": name}}}))
                    return 0, value, ""
                with patch.object(manager, "_scheduler_command", side_effect=[
                        lookup("another-job"), lookup("phynite-md-argon"), (0, "", "")]) as cmd:
                    with self.assertRaises(HpcError):
                        manager.cancel_job({**receipt, "schedulerJobId": "91"}, path)
                    self.assertFalse(manager.cancel_job(receipt, path))
                    self.assertEqual(cmd.call_count, 1)
                    self.assertTrue(manager.cancel_job(receipt, path))
                    self.assertTrue(manager.cancel_job(copy.deepcopy(receipt), path))
                    self.assertEqual(cmd.call_count, 3)
                    self.assertEqual(cmd.call_args.args[0][-1], number)
                    self.assertEqual(cmd.call_args.args[0][0], "scancel" if scheduler == "slurm" else "qdel")


if __name__ == "__main__":
    unittest.main()
