import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from backend.local_api import skill_library
from backend.local_api.desktop_server import DesktopApplication
from backend.local_api.domain.phynite_core import ApiError
from backend.local_api.snapshots import build_project_snapshot


ROUTE = '/__local/external-skills/library'


class SkillLibraryTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name).resolve()
        self.home = self.root / 'home'
        self.home.mkdir(mode=0o700)
        home = patch.object(Path, 'home', return_value=self.home)
        home.start()
        self.addCleanup(home.stop)
        self.app = self.app_for('workspace')
        self.form = dict(name='Review ΔE', description='Check "ΔE": per cell # species',
                         instructions='  Input ΔE in eV.\r\nKeep original units.  \n')
        self.bundled = dict(id='convergence', version=1)

    def app_for(self, name):
        app = DesktopApplication(self.root / name, 49230, 'http://127.0.0.1:3911')
        self.addCleanup(app.close)
        return app

    def request(self, app=None, **data):
        app = app or self.app
        result = app.dispatch('POST' if data else 'GET', ROUTE, json.dumps(data).encode(),
                              {'Authorization': 'Bearer ' + app.token}, {})
        self.assertEqual(result['headers']['Cache-Control'], 'no-store')
        skills = json.loads(result['body'])['skills']
        for item in skills:
            self.assertEqual(set(item), {'id', 'name', 'description', 'instructions', 'scope', 'version', 'agents'})
            self.assertEqual(set(item['agents']), {'codex', 'claude', 'antigravity'})
        return {item['id']: item for item in skills}

    def create(self):
        skills = self.request(action='create', **self.form)
        item = next(skill for skill in skills.values() if skill['scope'] == 'personal')
        return dict(id=item['id'], version=item['version'])

    def test_authenticated_owner_only_and_no_project_export(self):
        for method in ('GET', 'POST'):
            with self.assertRaises(ApiError) as denied:
                self.app.dispatch(method, ROUTE, b'{}', {}, {})
            self.assertEqual(denied.exception.status, 401)
        self.assertEqual(set(self.request()), {
            'convergence', 'structures', 'phonons', 'equilibration', 'reproducibility', 'literature'})
        ref = self.create()
        self.assertNotIn(ref['id'], self.request(self.app_for('other')))
        self.assertEqual(self.request()[ref['id']]['instructions'], self.form['instructions'])
        result = self.app.dispatch('POST', '/v1/projects', b'{"name":"Test"}',
                                   {'Authorization': 'Bearer ' + self.app.token}, {})
        project_id = json.loads(result['body'])['project']['id']
        snapshot = build_project_snapshot(self.app.services, self.app.services.owner, project_id, self.root / 'export')
        self.assertNotIn(ref['id'], str(snapshot))
        self.assertEqual(list(self.home.iterdir()), [])

    def test_reject_bad_inputs_and_credentials_before_persistence(self):
        for invalid in ({'name': ' '}, {'name': 'a' * 81}, {'name': '\udfff'}, {'description': 'a' * 301},
                        {'description': 'x\nextra: data'}, {'instructions': ''}, {'instructions': '\x00text'},
                        {'instructions': 'a' * 16001}, {'instructions': 'api_key = private-value'},
                        {'name': 'Bearer private-value'}, {'path': '../unsafe'}, {'scope': 'core'}):
            with self.subTest(field=next(iter(invalid))), self.assertRaises(ApiError) as err:
                self.request(action='create', **{**self.form, **invalid})
            self.assertEqual(err.exception.status, 400)
            self.assertNotIn('private-value', str(err.exception))
        for invalid in ({'agent': 'codex'}, {'agents': ['codex']}, {'agent': '../unsafe'}, {'version': True},
                        {'agent': 'codex', 'folder': 'other'}, {'agent': []}):
            with self.assertRaises(ApiError):
                self.request(action='enable', **{**self.bundled, **invalid})
        self.assertEqual(len(self.request()), 6)
        self.assertEqual(list(self.home.iterdir()), [])

    def test_read_only_core_and_stale_versions(self):
        for action, form in [('delete', {}), ('update', self.form)]:
            with self.assertRaises(ApiError) as denied:
                self.request(action=action, **self.bundled, **form)
            self.assertEqual(denied.exception.status, 403)
        ref = self.create()
        skill = self.request(action='update', **ref, **self.form)[ref['id']]
        self.assertEqual(skill['version'], 2)
        for action, fields in [('delete', {}), ('update', self.form), ('enable', {}), ('disable', {})]:
            with self.assertRaises(ApiError) as stale:
                self.request(action=action, **ref, **fields)
            self.assertEqual(stale.exception.status, 409)
        self.assertIn(ref['id'], self.request())
        self.assertEqual(list(self.home.iterdir()), [])

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_single_switch_for_every_agent_and_preserve_disabled_revisions(self):
        ref = self.create()
        key = ref['id']
        self.assertEqual(set(self.request(action='disable', **ref)[key]['agents'].values()), {'not_installed'})
        self.assertEqual(list(self.home.iterdir()), [])
        for _ in range(2):
            skill = self.request(action='enable', **ref)[key]
            self.assertEqual(set(skill['agents'].values()), {'installed'})
        folder = self.home / '.claude/skills' / ('phynite-' + key + '-v1')
        active = folder / 'SKILL.md'
        content = active.read_bytes()
        for location in ('.agents/skills', '.gemini/config/skills'):
            self.assertEqual((self.home / location / folder.name / 'SKILL.md').read_bytes(), content)
        self.assertEqual(active.stat().st_mode & 0o777, 0o600)
        self.assertTrue(content.endswith(self.form['instructions'].encode()))
        self.assertEqual(content.splitlines()[1].decode(), 'name: ' + folder.name)
        self.assertEqual(json.loads(content.splitlines()[2].decode().removeprefix('description: ')),
                         self.form['description'])
        for action, fields in [('delete', {}), ('update', self.form)]:
            with self.assertRaises(ApiError) as conflict:
                self.request(action=action, **ref, **fields)
            self.assertEqual(conflict.exception.code, 'SKILL_ACTIVE')
        for action, status in [('disable', 'disabled'), ('enable', 'installed'), ('disable', 'disabled')]:
            changed = self.request(action=action, **ref)
            self.assertEqual(set(changed[key]['agents'].values()), {status})
        updated = self.request(action='update', **ref, **{**self.form, 'instructions': 'New instructions.'})[key]
        self.assertEqual(set(updated['agents'].values()), {'not_installed'})
        self.assertNotIn(key, self.request(action='delete', id=key, version=2))
        self.assertFalse(active.exists())
        self.assertEqual((folder / '.phynite-disabled').read_bytes(), content)

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_external_changes_are_neither_disclosed_nor_overwritten(self):
        self.request(action='enable', **self.bundled)
        guide = self.home / '.agents/skills/phynite-convergence/SKILL.md'
        guide.write_text('user-owned instructions')
        self.assertNotIn('user-owned instructions', str(self.request()))
        for _ in range(2):
            states = self.request(action='disable', **self.bundled)['convergence']['agents']
            self.assertEqual(states, {'codex': 'occupied', 'claude': 'disabled', 'antigravity': 'disabled'})
        with self.assertRaises(ApiError) as conflict:
            self.request(action='enable', **self.bundled)
        self.assertEqual(conflict.exception.code, 'SKILL_FOLDER')
        self.assertEqual(guide.read_text(), 'user-owned instructions')

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_conflict_in_final_folder_prevents_any_installation(self):
        target = self.root / 'other-files'
        target.mkdir()
        (self.home / '.gemini').symlink_to(target)
        with self.assertRaises(ApiError) as conflict:
            self.request(action='enable', **self.bundled)
        self.assertEqual(conflict.exception.code, 'SKILL_FOLDER')
        self.assertEqual(list(target.iterdir()), [])
        self.assertEqual(list(self.home.iterdir()), [self.home / '.gemini'])

    @unittest.skipUnless(os.name == 'posix', 'Directory descriptors required')
    def test_partial_installation_and_rollback_preserve_prior_state(self):
        ref = self.create()
        key = ref['id']
        self.request(action='enable', **ref)
        folder = 'phynite-' + key + '-v1'
        claude = self.home / '.claude/skills' / folder
        (claude / 'SKILL.md').rename(claude / '.phynite-disabled')
        final = self.home / '.gemini/config/skills' / folder
        final.rename(self.root / 'moved')
        before = {'codex': 'installed', 'claude': 'disabled', 'antigravity': 'not_installed'}
        self.assertEqual(self.request()[key]['agents'], before)
        with self.assertRaises(ApiError) as conflict:
            self.request(action='update', **ref, **self.form)
        self.assertEqual(conflict.exception.code, 'SKILL_ACTIVE')

        real = skill_library._status

        def fail_last(path, action, **kwargs):
            if path[0] == '.gemini' and action:
                return 'unsupported'
            return real(path, action, **kwargs)

        with patch.object(skill_library, '_status', side_effect=fail_last), self.assertRaises(ApiError):
            self.request(action='enable', **self.bundled)
        self.assertEqual(self.request()['convergence']['agents'],
                         {'codex': 'disabled', 'claude': 'disabled', 'antigravity': 'not_installed'})
        for action in ('enable', 'disable'):
            with patch.object(skill_library, '_status', side_effect=fail_last), self.assertRaises(ApiError) as err:
                self.request(action=action, **ref)
            self.assertEqual(err.exception.code, 'SKILL_FOLDER')
            self.assertEqual(self.request()[key]['agents'], before)
            before = self.request(action='enable', **ref)[key]['agents']
            self.assertEqual(set(before.values()), {'installed'})
