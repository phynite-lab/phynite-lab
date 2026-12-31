"""Transport install gates, dependency selection, cancellation and recovery."""
from __future__ import annotations

import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
from types import ModuleType
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.local_api import transport_runtime as transport
from backend.local_api.runtime import RuntimeManager, RuntimeInstallError, runtime_platform, transport_available

CATALOG = Path(__file__).resolve().parents[1] / "local_api/runtime-manifest.json"


class TransportRuntimeTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.temp = Path(directory.name)
        self.manager = RuntimeManager(self.temp, CATALOG)
        self.manager.sandbox.probe = Mock(return_value={"available": True})
        self.libs = Mock()
        self.libs.status.return_value = {"libraries": {name: {"installed": True} for name in ("precision", "efficiency")}}

    def wait(self, expected):
        self.assertTrue(self.manager._mutex.acquire(timeout=8))
        self.manager._mutex.release()
        progress = self.manager.progress()
        self.assertEqual(progress["tool"], "btp")
        self.assertEqual(progress["state"], expected, progress)
        return progress

    def test_trace_comparison_covers_the_full_grid_and_every_coefficient(self):
        with patch.object(sys, "path", sys.path.copy()):
            regression = runpy.run_path(str(CATALOG.parents[2] / "scripts/qualify-transport.py"))
        check = regression["check_trace"]
        raw = gzip.decompress(regression["REFERENCE"].read_bytes())
        trace = self.temp / "test.trace"
        trace.write_bytes(raw)
        exact = check(trace)
        self.assertEqual((exact["rows"], exact["values"], exact["changedRows"]), (964, 9640, 0))
        # Exercise the last value beyond the three historical spot checks.
        lines = raw.decode("ascii").splitlines()
        row = lines[-1].split()

        def write_last_row():
            trace.write_text("\n".join([*lines[:-1], " ".join(row)]))

        row[-1] = str(float(row[-1]) * 1.00001)
        write_last_row()
        changed = check(trace)
        self.assertEqual(changed["changedRows"], 1)
        self.assertEqual(changed["changedColumns"]["chi[m**3/mol]"]["row"], 963)
        row[-1] = "0"
        write_last_row()
        with self.assertRaisesRegex(ValueError, "row 963"):
            check(trace)
        row = lines[-1].split()
        row[0] = str(float(row[0]) * 1.00001)
        write_last_row()
        with self.assertRaisesRegex(ValueError, "grid changed"):
            check(trace)

    def test_fft_adapter_shares_double_buffers_in_memory_and_propagates_worker_failure(self):
        try:
            import numpy
        except ImportError:
            self.skipTest('requires the numerical test environment')
        from backend.compute.btp2_soc import install_sandbox_fft_adapter
        package = ModuleType("BoltzTraP2")
        package.fite = ModuleType("BoltzTraP2.fite")
        with patch.dict(sys.modules, {"BoltzTraP2": package, "BoltzTraP2.fite": package.fite}):
            install_sandbox_fft_adapter()
        adapter = package.fite.mp
        with patch("tempfile.mkstemp", side_effect=AssertionError("FFT buffers must be in memory")):
            vector = adapter.sharedctypes.RawArray("d", 6)
            view = numpy.frombuffer(vector).reshape((-1, 3))
            view[1, 0] = -0.125
            self.assertEqual(vector[3], -0.125)
            result = adapter.Queue()

            def fail(*args):
                raise ValueError("worker failed")

            worker = adapter.Process(target=fail, args=(None, vector, None, adapter.Queue(), result))
            worker.start()
            worker.join(timeout=5)
            self.assertFalse(worker.is_alive())
            self.assertFalse(result.empty())
            with self.assertRaisesRegex(ValueError, "worker failed"):
                result.get()

    def test_all_targets_are_bound_to_exact_reviewed_dft_and_list_dependencies(self):
        manifest = json.loads(CATALOG.with_name("transport-manifest.json").read_text())
        dft = self.manager._manifest()["components"]["dft"]
        self.assertEqual(set(manifest["targets"]), set(dft))
        for target, lock in manifest["targets"].items():
            with self.subTest(target=target):
                self.assertEqual(lock["dftSha256"], transport._lock_sha(dft[target]))
                self.assertEqual({w["name"] for w in lock["wheels"]}, {"ase", "netCDF4", "Cython", "certifi", "cftime"})
                for wheel in lock["wheels"] + lock["buildWheels"]:
                    self.assertTrue(wheel["license"])
                    self.assertRegex(wheel["sha256"], "^[0-9a-f]{64}$")
                    self.assertTrue(wheel["url"].startswith("https://files.pythonhosted.org/packages/"))
                # A clean source checkout cannot advertise an absent native binary.
                with self.assertRaises(RuntimeInstallError):
                    transport.package(self.temp, target, lock)

    def test_companion_is_selective_and_rejects_changed_base(self):
        dft = self.manager._manifest()["components"]["dft"]["darwin-arm64"]
        with patch.object(transport, "runtime_platform", return_value="darwin-arm64"), \
                patch.object(transport.platform, "mac_ver", return_value=("15.1", None, None)), \
                patch.object(transport, "package", return_value=self.temp):
            self.assertTrue(transport.requirements(self.manager, dft, {}, False)["compatible"])
            system = transport.requirements(self.manager, dft, {}, True)
            self.assertIn("System QE", system["reason"])
            previous = transport.requirements(self.manager, dft, {"dft": {"sha256": "old"}}, True)
            self.assertFalse(previous["compatible"])
            self.assertIn("preserved", previous["reason"])
            altered = transport.requirements(self.manager, {**dft, "version": "changed"}, {}, False)
            self.assertFalse(altered["compatible"])

    def test_fresh_tool_job_fetches_qe_and_only_missing_libraries_before_companion(self):
        self.libs.status.return_value["libraries"]["precision"] = {"installed": False, "downloadBytes": 13}
        events = []
        self.libs.install_reserved.side_effect = lambda name, report: (
            events.append(name), report({"state": "downloading", "downloadedBytes": 13}))
        def qe(component):
            events.append(component)
            self.manager._start_download(20)
            self.manager._advance_download(20, state="verifying")
        def companion(manager, entry, path):
            events.append("btp")
            manager._advance_download(9)
            return {}
        with patch.object(self.manager, "_install", side_effect=qe), \
                patch.object(transport, "plan", return_value=({"wheels": [{"sizeBytes": 9}]}, self.temp)), \
                patch.object(transport, "install", side_effect=companion), \
                patch("backend.local_api.runtime.shutil.which", return_value=None):
            self.assertTrue(self.manager.begin_tool("btp", self.libs, []))
            result = self.wait("complete")
        self.assertEqual(events, ["dft", "precision", "btp"])
        self.assertEqual((result["downloadedBytes"], result["totalBytes"]), (42, 42))

    def test_cancel_checksum_error_and_retry_preserve_qe_and_prior_companion(self):
        manager = self.manager
        body = b"reviewed package"
        bundle = self.temp / "boltztrap2.whl"
        bundle.write_bytes(body)
        package = {"filename": bundle.name, "sizeBytes": len(body), "sha256": transport._sha(bundle), "version": "fixture"}
        dependency = {**package, "filename": "fixture.whl", "url": "https://example.invalid/fixture.whl"}
        entry = {"wheels": [dependency], "qualifiedWheel": package, "dftSha256": "bound"}
        active = {"dft": {"sha256": "bound", "directory": "dft"}, "transport": {"directory": "old"}}
        inventory = manager.root / "active.json"
        inventory.write_text(json.dumps(active))
        base = manager.root / "dft/python"
        base.parent.mkdir()
        base.write_bytes(b"fixture")
        base.chmod(0o700)
        manager.environment = Mock(return_value={"PATH": "", "PHYNITE_RUNTIME_PYTHON_DFT": str(base)})
        manager._install = Mock(side_effect=AssertionError("must preserve active QE"))
        manager.sandbox.command = Mock(side_effect=lambda _, argv: argv)
        began, resume = threading.Event(), threading.Event()
        def download(_url):
            began.set()
            resume.wait(6)
            return io.BytesIO(body)
        with patch.object(transport, "plan", return_value=(entry, bundle)), \
                patch.object(transport, "_validate_wheel_archive"), \
                patch.object(transport, "_install_wheels", return_value=[]), \
                patch.object(transport.subprocess, "run", return_value=subprocess.CompletedProcess([], 0)):
            manager.downloader = download
            manager.begin_tool("btp", self.libs, ["qe"])
            try:
                self.assertTrue(began.wait(4))
                self.assertFalse(manager.cancel_download("stale"))
                self.assertTrue(manager.cancel_download(manager.progress()["installationId"]))
            finally:
                resume.set()
            self.wait("cancelled")
            self.assertEqual(json.loads(inventory.read_text()), active)
            manager.downloader = lambda url: io.BytesIO(b"X" * len(body))
            manager.begin_tool("btp", self.libs, ["qe"])
            self.assertIn("SHA-256", self.wait("failed")["error"])
            self.assertEqual(json.loads(inventory.read_text()), active)
            self.assertEqual(list(manager.root.glob("transport-*")), [])
            manager.downloader = download
            manager.begin_tool("btp", self.libs, ["qe"])
            self.wait("complete")
        updated = manager._active()
        self.assertEqual(updated["dft"], active["dft"])
        self.assertNotEqual(updated["transport"], active["transport"])
        self.libs.install_reserved.assert_not_called()
        self.assertEqual(updated["transport"]["platform"], runtime_platform())
        python = manager.root / updated["transport"]["directory"] / "env/bin/python"
        python.parent.mkdir(parents=True)
        python.symlink_to(base)
        self.assertEqual(transport.interpreter(manager.root, updated, str(base)), str(python))
        updated["dft"]["sha256"] = "different"
        self.assertIsNone(transport.interpreter(manager.root, updated, str(base)))

    def test_passive_inventory_shares_one_pending_transport_probe_and_fences_environment_changes(self):
        started, release = threading.Event(), threading.Event()

        def probe(env, sandbox):
            self.assertIs(sandbox, self.manager.sandbox)
            started.set()
            self.assertTrue(release.wait(5))
            return env["PATH"] == "first"

        with patch("backend.local_api.runtime.transport_available", side_effect=probe) as check:
            try:
                for path in ("first", "first", "second"):
                    self.assertEqual(self.manager._transport_status({"PATH": path}), {"transportChecking": True})
                self.assertTrue(started.is_set())
                check.assert_called_once()
            finally:
                release.set()
            self.manager._transport_probe[1].result(timeout=5)
            # The original result cannot mark a different installation ready.
            self.assertEqual(self.manager._transport_status({"PATH": "second"}), {"transportAvailable": False})
            self.assertEqual(check.call_count, 2)
            # A timeout or a failed import must not permanently suppress a retry.
            check.side_effect = lambda *_: True
            self.assertEqual(self.manager._transport_status({"PATH": "second"}), {"transportAvailable": True})

    def test_managed_probe_uses_isolation_and_retries_after_cold_start_timeout(self):
        env = {"PATH": os.defpath, "PHYNITE_RUNTIME_PYTHON_TRANSPORT": "companion"}
        sandbox = self.manager.sandbox
        sandbox.command = Mock(side_effect=lambda folder, argv: ["isolate", *argv])
        with patch("backend.local_api.runtime.subprocess.run", side_effect=[
            subprocess.TimeoutExpired("isolate", 45), subprocess.CompletedProcess([], 0)
        ]) as check:
            self.assertFalse(transport_available(env, sandbox))
            self.assertTrue(transport_available(env, sandbox))
            self.assertTrue(transport_available(env, sandbox))
            self.assertEqual(check.call_count, 2)
            self.assertEqual(check.call_args.args[0][:2], ["isolate", "companion"])
            self.assertEqual(check.call_args.kwargs["env"]["HOME"], str(check.call_args.kwargs["cwd"]))
            self.assertFalse(check.call_args.kwargs["cwd"].exists())

    def test_companion_checked_before_base_interpreter_and_stop_when_probe_fails(self):
        env = {"PATH": os.defpath, "PHYNITE_RUNTIME_PYTHON_DFT": "other", "PHYNITE_RUNTIME_PYTHON_TRANSPORT": "companion"}
        with patch("backend.local_api.runtime._check_transport", return_value=True) as check:
            self.assertTrue(transport_available(env))
            self.assertEqual(check.call_args.args[0], "companion")
        self.manager.sandbox.probe.return_value = {"available": False}
        self.manager.downloader = Mock()
        with patch("backend.local_api.runtime.shutil.which", return_value=None):
            self.manager.begin_tool("btp", self.libs, [])
            self.assertIn("isolation", self.wait("failed")["error"])
        self.manager.downloader.assert_not_called()
