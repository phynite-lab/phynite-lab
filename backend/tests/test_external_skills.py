import hashlib
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.local_api import external_skills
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
        self.disabled = self.skill.with_name('.phynite-disabled')

    def statuses(self, *agents):
        data = handle('POST', {'agents': list(agents)}) if agents else handle('GET', {})
        return {row['id']: row['status'] for row in data['agents']}

    def toggle(self, action):
        data = handle('POST', {'agents': ['codex'], 'action': action})
        return {row['id']: row['status'] for row in data['agents']}['codex']

    def test_reject_ambiguous_or_custom_targets_before_any_writes(self):
        for invalid in (None, {}, [], {'path': 'other'}, {'agents': []}, {'agents': 'codex'},
                        {'agents': ['codex', '../other']}, {'agents': ['codex', None]},
                        {'agents': ['codex', 'codex']}, {'agents': ['codex', {}]},
                        {'agents': ['codex'], 'action': 'remove'}, {'agents': ['codex'], 'action': {}},
                        {'agents': ['codex', 'claude'], 'action': 'disable'},
                        {'agents': ['codex'], 'action': 'enable', 'path': 'other'},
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

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_preview_and_toggling_are_scoped_and_reversible(self):
        preview = handle('GET', {})['guide']
        for action in ('disable', 'enable'):
            self.assertEqual(self.toggle(action), 'not_installed')
        self.assertEqual(list(self.home.iterdir()), [])
        self.assertEqual(handle('POST', {'agents': ['codex', 'claude']})['guide'], preview)
        first = self.skill.stat()
        self.assertEqual(self.skill.read_text(), preview)
        for _ in range(2):
            self.assertEqual(self.toggle('disable'), 'disabled')
        self.assertFalse(self.skill.exists())
        self.assertEqual(self.disabled.stat().st_ino, first.st_ino)
        self.assertEqual(self.disabled.read_text(), preview)
        self.assertEqual(self.statuses('codex'), {
            'codex': 'disabled', 'claude': 'installed', 'antigravity': 'not_installed'})
        for _ in range(2):
            self.assertEqual(self.toggle('enable'), 'installed')
        self.assertFalse(self.disabled.exists())
        self.assertEqual(self.skill.stat().st_ino, first.st_ino)
        self.assertEqual(self.skill.stat().st_mtime_ns, first.st_mtime_ns)
        self.assertEqual(self.skill.read_text(), preview)

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_modified_or_linked_files_cannot_be_toggled(self):
        self.statuses('codex')
        original = self.skill.read_bytes()
        self.skill.write_bytes(b'!' + original[1:])
        self.assertEqual(self.toggle('disable'), 'occupied')
        self.assertEqual(self.skill.read_bytes(), b'!' + original[1:])
        self.skill.write_bytes(original)
        self.skill.chmod(0o666)
        self.assertEqual(self.toggle('disable'), 'occupied')
        self.skill.chmod(0o600)
        link = self.root / 'other'
        os.link(self.skill, link)
        self.assertEqual(self.toggle('disable'), 'occupied')
        self.assertFalse(self.disabled.exists())
        self.skill.unlink()
        self.disabled.symlink_to(link)
        self.assertEqual(self.toggle('enable'), 'occupied')
        self.assertTrue(self.disabled.is_symlink())
        self.assertFalse(self.skill.exists())
        self.assertEqual(link.read_bytes(), original)

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_toggling_never_replaces_a_concurrent_file(self):
        self.statuses('codex')
        original = self.skill.read_bytes()
        move = external_skills._move_exclusive

        def concurrent_write(*args):
            self.disabled.write_text('other guide')
            move(*args)

        with patch.object(external_skills, '_move_exclusive', side_effect=concurrent_write):
            self.assertEqual(self.toggle('disable'), 'unsupported')
        self.assertEqual(self.toggle('disable'), 'occupied')
        self.assertEqual(self.toggle('enable'), 'occupied')
        self.assertEqual(self.disabled.read_text(), 'other guide')
        self.assertEqual(self.skill.read_bytes(), original)

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_previous_base_guide_remains_usable_without_rewriting(self):
        preview = handle('GET', {})['guide']
        self.assertIn('Check Tools', preview)
        self.assertIn('studies_assess', preview)
        previous_tools = preview.split('\n## Review a materials study', 1)[0].encode()
        self.assertIn(previous_tools, external_skills._BASE_GUIDES)
        previous = previous_tools.replace(b'Check Tools', b'Check Modules', 1)
        self.assertEqual(hashlib.sha256(previous).hexdigest(),
                         'fb47216589d096835e1b71238788c3bcc59b87cd2194c9125059398d584cf8ba')
        self.skill.parent.mkdir(parents=True)
        self.skill.write_bytes(previous)
        self.assertEqual(self.statuses('codex')['codex'], 'installed')
        self.assertEqual(self.toggle('disable'), 'disabled')
        self.assertEqual(self.toggle('enable'), 'installed')
        self.assertEqual(self.skill.read_bytes(), previous)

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
