import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.local_api.desktop_server import DesktopApplication
from backend.local_api.domain.phynite_core import ApiError
from backend.local_api.external_skills import handle


class ExternalSkillTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.home = self.root / 'home'
        self.home.mkdir(mode=0o700)
        home = patch.object(Path, 'home', return_value=self.home)
        home.start()
        self.addCleanup(home.stop)
        self.skill = self.home / '.agents/skills/phynite-lab/SKILL.md'

    def statuses(self, *agents):
        data = handle('POST', {'agents': list(agents)}) if agents else handle('GET', {})
        return {row['id']: row['status'] for row in data['agents']}

    def test_reject_ambiguous_or_custom_targets_before_any_writes(self):
        for invalid in (None, {}, [], {'path': 'other'}, {'agents': []}, {'agents': 'codex'},
                        {'agents': ['codex', '../other']}, {'agents': ['codex', None]},
                        {'agents': ['codex', 'codex']}, {'agents': ['codex', {}]},
                        {'agents': ['claude'], 'content': 'user text'}):
            with self.subTest(invalid=invalid), self.assertRaises(ApiError):
                handle('POST', invalid)
        with self.assertRaises(ApiError):
            handle('GET', {'agents': ['codex']})
        self.assertEqual(list(self.home.iterdir()), [])

    def test_unsupported_platform_fails_closed(self):
        with patch.object(os, 'supports_dir_fd', set()):
            self.assertEqual(set(self.statuses('codex', 'claude', 'antigravity').values()), {'unsupported'})
        self.assertEqual(list(self.home.iterdir()), [])

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_read_only_check_and_opt_in_by_agent(self):
        self.assertEqual(set(self.statuses().values()), {'not_installed'})
        self.assertEqual(list(self.home.iterdir()), [])
        self.assertEqual(self.statuses('codex'), {
            'codex': 'installed', 'claude': 'not_installed', 'antigravity': 'not_installed'})
        self.assertEqual(list(self.home.iterdir()), [self.home / '.agents'])
        self.assertEqual(list(self.skill.parent.iterdir()), [self.skill])
        first = self.skill.stat()
        self.assertEqual(first.st_mode & 0o777, 0o600)
        self.assertEqual(set(self.statuses('codex', 'claude', 'antigravity').values()), {'installed'})
        self.assertEqual(first.st_ino, self.skill.stat().st_ino)
        self.assertEqual(first.st_mtime_ns, self.skill.stat().st_mtime_ns)
        for prefix in ('.claude/skills', '.gemini/config/skills'):
            self.assertEqual((self.home / prefix / 'phynite-lab/SKILL.md').read_bytes(), self.skill.read_bytes())
        self.assertNotIn(str(self.home), json.dumps(handle('GET', {})))

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_existing_skill_and_partial_directories_are_retained(self):
        self.skill.parent.mkdir(parents=True)
        self.assertEqual(self.statuses('codex')['codex'], 'occupied')
        self.assertFalse(self.skill.exists())
        self.skill.write_text('user content')
        self.assertEqual(self.statuses('codex')['codex'], 'occupied')
        self.assertEqual(self.skill.read_text(), 'user content')
        self.assertNotIn('user content', json.dumps(handle('GET', {})))

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_symlinks_and_unsafe_directories_are_never_followed(self):
        target = self.root / 'separate'
        target.mkdir(mode=0o700)
        for component in [self.home / '.agents', self.home / '.agents/skills', self.skill.parent, self.skill]:
            with self.subTest(path=component.name):
                component.parent.mkdir(parents=True, exist_ok=True)
                component.symlink_to(target)
                self.assertIn(self.statuses('codex')['codex'], ('unsupported', 'occupied'))
                self.assertTrue(component.is_symlink())
                self.assertEqual(list(target.iterdir()), [])
                component.unlink()
        self.home.chmod(0o777)
        self.assertEqual(self.statuses('codex')['codex'], 'unsupported')

    def test_local_session_required(self):
        app = DesktopApplication(self.root / 'workspace', 49230, 'http://127.0.0.1:3911')
        self.addCleanup(app.close)
        route = '/__local/external-skills'
        for method in ('GET', 'POST'):
            with self.assertRaises(ApiError) as error:
                app.dispatch(method, route, b'{"agents":["codex"]}', {}, {})
            self.assertEqual(error.exception.status, 401)
        response = app.dispatch('GET', route, b'', {'Authorization': 'Bearer ' + app.token}, {})
        self.assertEqual(len(json.loads(response['body'])['agents']), 3)
        self.assertFalse(self.skill.exists())
