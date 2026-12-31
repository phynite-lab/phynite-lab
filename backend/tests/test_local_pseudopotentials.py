"""Native SSSP setup preserves the selected model and verifies every download."""
from __future__ import annotations

from contextlib import ExitStack
import hashlib
import io
import json
import os
from pathlib import Path
import tarfile
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import Mock, patch

from backend.local_api.desktop_server import DesktopApplication
from backend.local_api.domain.phynite_core import ApiError
from backend.local_api.runtime import runtime_platform
from backend.local_api.pseudopotentials import PseudopotentialManager, execution_pseudopotential_error
from backend.local_worker import install_pseudopotentials as installer


def qe_input(family='precision'):
    return f'ATOMIC_SPECIES\nSi 28.085 Si.pbe.sssp-{family}.upf\nATOMIC_POSITIONS crystal\nSi 0 0 0\nK_POINTS gamma\n'


class LocalPseudopotentialTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.metadata = self.root / 'metadata'; self.metadata.mkdir()
        self.content = b'UPF verification fixture, never presented as scientific output\n'
        self.license = b'Test license fixture\n'
        self.record = {'Si': {'filename': 'Si.fixture.UPF', 'md5': hashlib.md5(self.content).hexdigest()}}
        self.archive = self.make_archive([('Si.fixture.UPF', self.content)])
        for library in ('precision', 'efficiency'):
            (self.metadata / f'SSSP_1.3.0_PBE_{library}.json').write_text(json.dumps(self.record))
        stack = ExitStack(); self.addCleanup(stack.close)
        stack.enter_context(patch.object(installer, 'METADATA_ROOT', self.metadata))
        stack.enter_context(patch.object(installer, 'ARCHIVES', {name: (hashlib.md5(self.archive).hexdigest(), len(self.archive)) for name in ('precision', 'efficiency')}))
        stack.enter_context(patch.object(installer, 'ARCHIVE_SHA256', {name: hashlib.sha256(self.archive).hexdigest() for name in ('precision', 'efficiency')}))
        stack.enter_context(patch.object(installer, 'LICENSE_MD5', hashlib.md5(self.license).hexdigest()))
        stack.enter_context(patch.object(installer, 'LICENSE_SHA256', hashlib.sha256(self.license).hexdigest()))
        stack.enter_context(patch('backend.local_api.pseudopotentials.LICENSE_SHA256', hashlib.sha256(self.license).hexdigest()))
        self.opened = stack.enter_context(patch.object(installer, '_open', side_effect=lambda request: io.BytesIO(self.license if request.full_url.endswith('/LICENSE.txt/content') else self.archive)))

    def make_archive(self, entries):
        result = io.BytesIO()
        with tarfile.open(fileobj=result, mode='w:gz') as archive:
            for name, content in entries:
                entry = tarfile.TarInfo(name); entry.size = len(content)
                if name.startswith('bin/'):
                    entry.mode = 0o755
                archive.addfile(entry, io.BytesIO(content))
        return result.getvalue()

    def install(self, library='precision'):
        installer.install_library(self.root / 'pseudopotentials', library)

    def test_verified_install_status_and_selected_model_checks(self):
        manager = PseudopotentialManager(self.root)
        self.assertFalse(manager.status()['libraries']['precision']['installed'])
        self.opened.assert_not_called()
        execution = {'qeInput': qe_input(), 'pseudopotentials': {}}
        self.assertIn('Precision', execution_pseudopotential_error(self.root, execution))
        self.install()
        self.assertTrue(manager.status()['libraries']['precision']['installed'])
        self.assertFalse(manager.status()['libraries']['efficiency']['installed'])
        self.assertIsNone(execution_pseudopotential_error(self.root, execution))
        self.assertIn('Efficiency', execution_pseudopotential_error(self.root, {'qeInput': qe_input('efficiency')}))
        self.assertEqual(installer.install_library(self.root / 'pseudopotentials', 'precision', check=True), 1)
        (self.root / 'pseudopotentials/sssp-pbe-precision/Si.fixture.UPF').write_bytes(b'corrupt')
        self.assertFalse(manager.status()['libraries']['precision']['installed'])
        message = execution_pseudopotential_error(self.root, execution)
        self.assertIn('checksum', message)
        self.assertIn('/workspace?view=modules&module=qe#pseudopotentials', message)
        # Explicitly uploaded UPFs are validated by the owned upload protocol.
        self.assertIsNone(execution_pseudopotential_error(self.root, {**execution, 'pseudopotentials': {'Si.pbe.sssp-precision.upf': 'owned-upload'}}))

    def test_failed_download_or_activation_keeps_existing_library(self):
        self.install()
        target = self.root / 'pseudopotentials/sssp-pbe-precision/Si.fixture.UPF'
        target.write_bytes(b'retained preexisting file')
        for failure in ('checksum', 'interrupted', 'activation'):
            with self.subTest(failure=failure):
                if failure == 'checksum':
                    manager = patch.object(installer, 'ARCHIVE_SHA256', {'precision': '0' * 64})
                elif failure == 'interrupted':
                    manager = patch.object(installer, '_open', side_effect=TimeoutError('Download interrupted'))
                else:
                    manager = patch.object(installer, '_activate_directory', side_effect=OSError('Disk full during activation'))
                with manager, patch.object(installer.time, 'sleep'), self.assertRaises((RuntimeError, OSError)):
                    self.install()
                self.assertEqual(target.read_bytes(), b'retained preexisting file')
                self.assertFalse(list((self.root / 'pseudopotentials').glob('.sssp-install-*')))
        self.install()
        self.assertEqual(target.read_bytes(), self.content)

    def test_unsafe_and_duplicate_archive_members_cannot_activate(self):
        for entries in ([('../Si.fixture.UPF', self.content)], [('Si.fixture.UPF', self.content), ('nested/Si.fixture.UPF', self.content)]):
            with self.subTest(entries=[name for name, _ in entries]):
                archive = self.make_archive(entries)
                with patch.object(installer, 'download', side_effect=lambda name, destination, *args, **kwargs: destination.write_bytes(self.license if name == 'LICENSE.txt' else archive)), self.assertRaises(RuntimeError):
                    self.install()
                self.assertFalse((self.root / 'pseudopotentials/sssp-pbe-precision').exists())
        (self.root / 'pseudopotentials/sssp-pbe-precision').symlink_to(self.root / 'outside', target_is_directory=True)
        with self.assertRaisesRegex(RuntimeError, 'symbolic link'):
            self.install()

    def test_background_setup_reports_progress_failure_and_prevents_duplicates(self):
        manager = PseudopotentialManager(self.root)
        started, proceed = threading.Event(), threading.Event()
        def blocked_install(root, library, **kwargs):
            started.set(); proceed.wait(3)
            raise RuntimeError('Fixture network failure; previous library preserved')
        with patch('backend.local_api.pseudopotentials.install_library', side_effect=blocked_install):
            self.assertTrue(manager.begin('precision')); self.assertTrue(started.wait(2))
            self.assertFalse(manager.begin('efficiency'))
            self.assertEqual(manager.status()['progress']['library'], 'precision')
            proceed.set()
            for _ in range(100):
                if manager.status()['progress']['state'] == 'failed':
                    break
                time.sleep(.01)
        self.assertEqual(manager.status()['progress']['state'], 'failed')
        self.assertIn('network failure', manager.status()['progress']['error'])

    def tool_app(self):
        app = DesktopApplication(self.root / 'workspace', 49120, 'http://127.0.0.1:3000')
        self.addCleanup(app.close)
        self.headers = {'Authorization': 'Bearer ' + app.token}
        self.endpoint = '/__local/runtime/tools/install'
        # A tiny local archive exercises the real digest, activation and inventory path.
        self.solver = self.make_archive([('bin/pw.x', b'fixture'), ('NOTICE.txt', b'notice')])
        entry = {'version': 'fixture', 'sha256': hashlib.sha256(self.solver).hexdigest(),
                 'url': 'https://example.test/package', 'sizeBytes': len(self.solver), 'unpackedBytes': 13,
                 'executables': {'pw.x': 'bin/pw.x'}, 'notices': ['NOTICE.txt']}
        app.runtime.manifest_path = self.root / 'manifest.json'
        app.runtime.manifest_path.write_text(json.dumps({'schemaVersion': 1, 'components': {
            name: {runtime_platform(): entry} for name in ('dft', 'md')}}))
        app.runtime.downloader = Mock(side_effect=lambda _: io.BytesIO(self.solver))
        return app

    def start_tool(self, app, tool='qe'):
        response = app.dispatch('POST', self.endpoint, json.dumps({'tool': tool}).encode(), self.headers, {})
        self.assertEqual(response['statusCode'], 202)

    def wait_tool(self, app, expected='complete'):
        self.assertTrue(app.pseudopotentials.installation_lock.acquire(timeout=8))
        app.pseudopotentials.installation_lock.release()
        progress = app.runtime.status()['progress']
        self.assertEqual(progress['state'], expected, progress)
        return progress

    def test_tool_setup_tracks_all_bytes_across_reload_and_prevents_duplicate_jobs(self):
        app = self.tool_app()
        started, proceed = threading.Event(), threading.Event()
        def fetch(request):
            if 'efficiency.tar.gz' in request.full_url:
                started.set(); proceed.wait(8)
            return io.BytesIO(self.license if request.full_url.endswith('/LICENSE.txt/content') else self.archive)
        self.opened.side_effect = fetch
        self.start_tool(app)
        try:
            self.assertTrue(started.wait(5), app.runtime._progress)
            for _ in range(2):
                snapshot = json.loads(app.dispatch('GET', '/__local/runtime', b'', self.headers, {})['body'])
                progress = snapshot['runtime']['progress']
                self.assertEqual(progress['state'], 'downloading')
                self.assertEqual(progress['library'], 'efficiency')
                self.assertEqual(progress['downloadedBytes'], len(self.solver) + len(self.archive))
                self.assertEqual(progress['totalBytes'], len(self.solver) + 2 * len(self.archive))
                self.assertTrue(snapshot['pseudopotentials']['libraries']['precision']['installed'])
            for tool in ('qe', 'lammps'):
                with self.assertRaises(ApiError) as busy:
                    self.start_tool(app, tool)
                self.assertEqual(busy.exception.status, 409)
            self.assertFalse(app.pseudopotentials.begin('precision'))
        finally:
            proceed.set()
            progress = self.wait_tool(app)
        self.assertEqual(progress['downloadedBytes'], progress['totalBytes'])
        for library in ('precision', 'efficiency'):
            self.assertIsNone(execution_pseudopotential_error(app.data_dir, {'qeInput': qe_input(library)}))
        self.start_tool(app)
        self.assertEqual(self.wait_tool(app)['totalBytes'], 0)
        app.runtime.downloader.assert_called_once()
        self.assertEqual(self.opened.call_count, 4)

    def test_stop_download_requires_current_job_and_leaves_no_active_partial_solver(self):
        app = self.tool_app()
        path = '/__local/runtime/tools/cancel'
        progress = '/__local/runtime/tools/progress'
        for method, route in [('POST', path), ('GET', progress)]:
            with self.assertRaises(ApiError) as denied:
                app.dispatch(method, route, b'{}', {}, {})
            self.assertEqual(denied.exception.status, 401)
        def cancel(job):
            return app.dispatch('POST', path, json.dumps({'installationId': job}).encode(), self.headers, {})
        with self.assertRaises(ApiError) as invalid:
            cancel(None)
        self.assertEqual(invalid.exception.status, 400)
        previous = '0' * 32
        for attempt in range(2):
            started, proceed = threading.Event(), threading.Event()
            def fetch(_url):
                started.set()
                proceed.wait(5)
                return io.BytesIO(self.solver)
            app.runtime.downloader.side_effect = fetch
            self.start_tool(app, 'lammps')
            try:
                self.assertTrue(started.wait(4))
                with patch.object(app.runtime, 'status', side_effect=AssertionError('expensive probe')):
                    current = json.loads(app.dispatch('GET', progress, b'', self.headers, {})['body'])
                self.assertEqual(current['state'], 'downloading')
                with self.assertRaises(ApiError) as stale:
                    cancel(previous)
                self.assertEqual(stale.exception.status, 409)
                previous = current['installationId']
                if not attempt:
                    self.assertEqual(cancel(previous)['statusCode'], 202)
                    self.assertEqual(app.runtime.progress()['state'], 'cancelling')
            finally:
                proceed.set()
            self.wait_tool(app, 'complete' if attempt else 'cancelled')
            self.assertEqual('md' in app.runtime.status()['installed'], bool(attempt))
        with self.assertRaises(ApiError) as late:
            cancel(previous)
        self.assertEqual(late.exception.status, 409)

    def test_stop_during_sssp_keeps_verified_solver_and_first_library(self):
        app = self.tool_app()
        started, proceed = threading.Event(), threading.Event()
        def fetch(request):
            if 'efficiency.tar.gz' in request.full_url:
                started.set()
                proceed.wait(5)
            return io.BytesIO(self.license if request.full_url.endswith('/LICENSE.txt/content') else self.archive)
        self.opened.side_effect = fetch
        self.start_tool(app)
        try:
            self.assertTrue(started.wait(4))
            self.assertTrue(app.runtime.cancel_download(app.runtime.progress()['installationId']))
        finally:
            proceed.set()
        self.wait_tool(app, 'cancelled')
        status = app.pseudopotentials.status()
        self.assertEqual(status['progress']['state'], 'cancelled')
        self.assertTrue(status['libraries']['precision']['installed'])
        self.assertFalse(status['libraries']['efficiency']['installed'])
        self.start_tool(app)
        self.assertEqual(self.wait_tool(app)['totalBytes'], len(self.archive))
        app.runtime.downloader.assert_called_once()

    def test_retry_after_second_library_checksum_failure_skips_verified_dependencies(self):
        app = self.tool_app()
        with patch.dict(installer.ARCHIVE_SHA256, {'efficiency': '0' * 64}):
            self.start_tool(app)
            failed = self.wait_tool(app, 'failed')
        self.assertEqual(failed['library'], 'efficiency')
        self.assertIn('Checksum', failed['error'])
        self.assertTrue(app.pseudopotentials.status()['libraries']['precision']['installed'])
        self.opened.reset_mock()
        self.start_tool(app)
        self.assertEqual(self.wait_tool(app)['totalBytes'], len(self.archive))
        app.runtime.downloader.assert_called_once()
        self.assertEqual(self.opened.call_count, 2)
        self.assertIn('efficiency.tar.gz', self.opened.call_args_list[0].args[0].full_url)
        self.assertTrue(app.pseudopotentials.status()['libraries']['efficiency']['installed'])

    def test_tool_installer_rejects_unapproved_choices_and_shares_md(self):
        app = self.tool_app()
        for payload in ({'tool': 'btp', 'url': 'https://example.test'}, {'tool': 'dft'}, {'tool': []}, {'tool': 'qe', 'url': 'https://example.test'}, []):
            with self.assertRaises(ApiError) as bad:
                app.dispatch('POST', self.endpoint, json.dumps(payload).encode(), self.headers, {})
            self.assertEqual(bad.exception.status, 400)
        with self.assertRaises(ApiError) as denied:
            app.dispatch('POST', self.endpoint, b'{"tool":"qe"}', {}, {})
        self.assertEqual(denied.exception.status, 401)
        app.runtime.downloader.assert_not_called()
        self.start_tool(app, 'ovito')
        self.assertEqual(self.wait_tool(app)['component'], 'md')
        self.start_tool(app, 'lammps')
        self.assertEqual(self.wait_tool(app)['totalBytes'], 0)
        app.runtime.downloader.assert_called_once()
        self.opened.assert_not_called()

    def test_web_installer_accepts_only_named_library_and_requires_local_auth(self):
        app = DesktopApplication(self.root / 'workspace', 49120, 'http://127.0.0.1:3000')
        self.addCleanup(app.close)
        headers = {'Authorization': 'Bearer ' + app.token}
        with patch.object(app.pseudopotentials, 'begin', return_value=True) as begin:
            for payload in ({'library': 'unknown'}, {'library': 'precision', 'url': 'https://example.test'}, []):
                with self.assertRaises(ApiError):
                    app.dispatch('POST', '/__local/pseudopotentials/install', json.dumps(payload).encode(), headers, {})
            with self.assertRaises(ApiError) as denied:
                app.dispatch('POST', '/__local/pseudopotentials/install', b'{"library":"precision"}', {}, {})
            self.assertEqual(denied.exception.status, 401)
            result = app.dispatch('POST', '/__local/pseudopotentials/install', b'{"library":"precision"}', headers, {})
            self.assertEqual(result['statusCode'], 202); begin.assert_called_once_with('precision')
            begin.return_value = False
            with self.assertRaises(ApiError) as busy:
                app.dispatch('POST', '/__local/pseudopotentials/install', b'{"library":"efficiency"}', headers, {})
            self.assertEqual(busy.exception.code, 'PSEUDOPOTENTIAL_INSTALL_BUSY')

    def test_missing_bundled_metadata_does_not_hide_runtime_status(self):
        app = DesktopApplication(self.root / 'workspace', 49120, 'http://127.0.0.1:3000')
        self.addCleanup(app.close)
        with patch.object(installer, 'METADATA_ROOT', self.root / 'missing-bundle'):
            result = app.dispatch('GET', '/__local/runtime', b'', {'Authorization': 'Bearer ' + app.token}, {})
        self.assertEqual(result['statusCode'], 200)
        status = json.loads(result['body'])
        self.assertIn('runtime', status)
        self.assertIn('capabilities', status)
        self.assertFalse(status['pseudopotentials']['libraries']['precision']['installed'])
        self.assertIn('Reinstall Phynite Lab', status['pseudopotentials']['libraries']['precision']['error'])

    def test_direct_cli_from_unrelated_directory_keeps_offline_check_usable(self):
        script = Path(installer.__file__).resolve()
        environment = {key: value for key, value in os.environ.items() if key != 'PYTHONPATH'}
        result = subprocess.run([sys.executable, str(script), '--library', 'precision', '--pseudo-root', str(self.root / 'not-installed'), '--check'],
                                cwd=self.root, env=environment, text=True, capture_output=True, timeout=20)
        self.assertEqual(result.returncode, 1)
        self.assertIn('library is incomplete', result.stderr)
        self.assertNotIn('ModuleNotFoundError', result.stderr)

    def test_download_redirects_allow_only_official_https_storage(self):
        redirect = installer._OfficialRedirect()
        request = installer.urllib.request.Request(installer.SOURCE + '/LICENSE.txt/content')
        approved = 'https://rgw.cscs.ch/mc-archive/approved/content'
        self.assertEqual(redirect.redirect_request(request, None, 302, 'Found', {}, approved).full_url, approved)
        for url in ('https://example.test/file', 'http://rgw.cscs.ch/mc-archive/file', 'https://rgw.cscs.ch/elsewhere/file', 'https://user:secret@rgw.cscs.ch/mc-archive/file'):
            with self.subTest(url=url), self.assertRaises(RuntimeError):
                redirect.redirect_request(request, None, 302, 'Found', {}, url)

    class _FakeResponse(io.BytesIO):
        def __init__(self, payload: bytes, *, status: int = 200, headers: dict[str, str] | None = None):
            super().__init__(payload)
            self.status = status
            self.headers = headers or {}

    def test_download_resumes_after_truncated_reads_across_many_segments(self):
        archive = self.archive
        slice_size = max(1, len(archive) // 6)
        ranges_seen: list[str | None] = []
        progress_updates: list[int] = []

        def fake_open(request):
            if request.full_url.endswith('/LICENSE.txt/content'):
                return self._FakeResponse(self.license, headers={'Content-Length': str(len(self.license))})
            byte_range = request.headers.get('Range')
            ranges_seen.append(byte_range)
            start = 0 if not byte_range else int(byte_range.removeprefix('bytes=').removesuffix('-'))
            end = min(len(archive), start + slice_size)
            if start == 0:
                headers = {'Content-Length': str(len(archive)), 'ETag': '"v1"'}
                status = 200
            else:
                headers = {
                    'Content-Length': str(len(archive) - start),
                    'Content-Range': f'bytes {start}-{len(archive) - 1}/{len(archive)}',
                    'ETag': '"v1"',
                }
                status = 206
            return self._FakeResponse(archive[start:end], status=status, headers=headers)

        with patch.object(installer, '_open', side_effect=fake_open), patch.object(installer.time, 'sleep'):
            installer.install_library(
                self.root / 'pseudopotentials',
                'precision',
                progress=lambda update: progress_updates.append(update.get('downloadedBytes', 0)),
            )

        self.assertGreater(len(ranges_seen), 5)
        self.assertIsNone(ranges_seen[0])
        self.assertTrue(all(item and item.startswith('bytes=') for item in ranges_seen[1:]))
        self.assertEqual(progress_updates, sorted(progress_updates))
        self.assertEqual((self.root / 'pseudopotentials/sssp-pbe-precision/Si.fixture.UPF').read_bytes(), self.content)

    def test_download_restarts_cleanly_on_200_fallback_etag_change_and_416(self):
        archive = self.archive
        half = len(archive) // 2
        for scenario in ('no-range-200', 'etag-changed', 'range-416'):
            calls = {'count': 0}

            def fake_open(request, mode=scenario, state=calls):
                if request.full_url.endswith('/LICENSE.txt/content'):
                    return self._FakeResponse(self.license, headers={'Content-Length': str(len(self.license))})
                state['count'] += 1
                if state['count'] == 1:
                    return self._FakeResponse(archive[:half], status=200, headers={'Content-Length': str(len(archive)), 'ETag': '"v1"'})
                if mode == 'etag-changed' and state['count'] == 2:
                    return self._FakeResponse(archive[half:], status=206, headers={
                        'Content-Length': str(len(archive) - half),
                        'Content-Range': f'bytes {half}-{len(archive) - 1}/{len(archive)}',
                        'ETag': '"v2"',
                    })
                if mode == 'range-416' and state['count'] == 2:
                    raise installer.urllib.error.HTTPError(request.full_url, 416, 'Range Not Satisfiable', {}, None)
                return self._FakeResponse(archive, status=200, headers={'Content-Length': str(len(archive)), 'ETag': '"v2"'})

            with self.subTest(scenario=scenario), patch.object(installer, '_open', side_effect=fake_open), patch.object(installer.time, 'sleep'):
                dest = self.root / f'{scenario}.tar.gz'
                installer.download(
                    'SSSP_1.3.0_PBE_precision.tar.gz',
                    dest,
                    hashlib.md5(archive).hexdigest(),
                    len(archive),
                    sha256=hashlib.sha256(archive).hexdigest(),
                    size=len(archive),
                )
                self.assertEqual(dest.read_bytes(), archive)

    def test_download_fails_after_stalled_truncations_without_installing(self):
        calls = {'count': 0}

        def stalled_open(request):
            calls['count'] += 1
            return self._FakeResponse(b'', status=200, headers={'Content-Length': str(len(self.archive))})

        with patch.object(installer, '_open', side_effect=stalled_open), patch.object(installer.time, 'sleep'):
            with self.assertRaises(RuntimeError):
                self.install()
        self.assertEqual(calls['count'], 5)
        self.assertFalse((self.root / 'pseudopotentials/sssp-pbe-precision').exists())
        self.assertFalse(list((self.root / 'pseudopotentials').glob('.sssp-install-*')))


if __name__ == '__main__':
    unittest.main()
