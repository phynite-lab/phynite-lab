import json
import tempfile
import unittest
from pathlib import Path

from backend.local_api.desktop_server import DesktopApplication
from backend.local_api.domain.phynite_core import ApiError
from backend.local_api.snapshots import build_project_snapshot


class LabbookTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.app = DesktopApplication(Path(folder.name), 49230, 'http://127.0.0.1:3911')
        self.addCleanup(self.app.close)
        self.form = dict(title='Compare', body='ΔE = ?\n eV', project='', state='open')

    def request(self, method='GET', key='', data=None):
        result = self.app.dispatch(method, '/__local/labbook' + ('/' + key if key else ''),
                                   json.dumps(data or {}).encode(), {'Authorization': 'Bearer ' + self.app.token}, {})
        return json.loads(result['body'])

    def test_workspace_discussion_and_versioned_changes(self):
        first = self.request('POST', data=self.form)['entry']
        self.assertNotIn('ownerId', first)
        self.assertEqual(self.request()['entries'][0]['body'], self.form['body'])
        key = first['id']
        self.request('PUT', key, dict(action='reply', value='Check cutoff', revision=1))
        with self.assertRaises(ApiError):
            self.request('PUT', key, dict(action='trash', revision=1))
        entry = self.request('PUT', key, dict(action='move', value='resolved', revision=2))['entry']
        self.assertEqual(entry['state'], 'resolved')
        self.assertEqual(entry['replies'][0]['body'], 'Check cutoff')
        with self.assertRaises(ApiError):
            self.request('PUT', key, dict(action='purge', revision=3))
        self.assertTrue(self.request('PUT', key, dict(action='trash', revision=3))['entry']['trashed'])
        self.assertFalse(self.request('PUT', key, dict(action='restore', revision=4))['entry']['trashed'])
        self.request('PUT', key, dict(action='trash', revision=5))
        self.request('PUT', key, dict(action='purge', revision=6))
        self.assertEqual(self.request()['entries'], [])

    def test_category_and_self_assignment_are_local_and_versioned(self):
        row = self.request('POST', data={**self.form, 'category': 'observation', 'assigned': True})['entry']
        self.assertEqual(row['category'], 'observation')
        self.assertTrue(row['assigned'])
        for invalid in ['other', 1, None]:
            with self.assertRaises(ApiError):
                self.request('PUT', row['id'], dict(action='assign', value=invalid, revision=1))
        saved = self.request('PUT', row['id'], dict(action='assign', value=False, revision=1))
        self.assertFalse(saved['entry']['assigned'])
        self.assertEqual(saved['entry']['revision'], 2)

    def test_legacy_activity_and_revision_guard(self):
        first = self.request('POST', data={**self.form, 'category':'note'})['entry']
        key = first['id']
        self.assertNotIn('activity', first)
        edit = dict(action='edit', revision=1, value={'title':'Updated', 'body':r'# $E_0$'})
        self.request('PUT', key, edit)
        for invalid in (edit, {**edit, 'revision':2, 'value':{'title':'Title','body':'','state':'resolved'}},
                        {**edit, 'revision':2, 'value':{'title':'','body':''}}):
            with self.assertRaises(ApiError):
                self.request('PUT', key, invalid)
        self.request('PUT', key, dict(action='reply', value='Looks good', revision=2))
        self.request('PUT', key, dict(action='move', value='progress', revision=3))
        self.request('PUT', key, dict(action='assign', value=True, revision=4))
        self.request('PUT', key, dict(action='trash', revision=5))
        self.request('PUT', key, dict(action='restore', revision=6))
        current = self.request()['entries'][0]
        self.assertEqual(current['body'], edit['value']['body'])
        events = current['activity']
        self.assertEqual([e['type'] for e in events], ['edit','reply','move','assign','trash','restore'])
        self.assertTrue(events[0]['renamed'])
        self.assertEqual(events[1]['replyIndex'], 0)
        self.assertEqual(events[2]['state'], 'progress')
        self.assertTrue(events[3]['assigned'])
        self.assertEqual([e['revision'] for e in events], list(range(2, 8)))
        self.assertNotIn('Looks good', str(events))

    def test_link_is_not_an_export_or_monitoring_grant(self):
        result = self.app.dispatch('POST', '/v1/projects', b'{"name":"Research"}', {'Authorization': 'Bearer ' + self.app.token}, {})
        project = json.loads(result['body'])['project']['id']
        self.request('POST', data={**self.form, 'project': project, 'body': 'private-workspace-content'})
        snapshot = build_project_snapshot(self.app.services, self.app.services.owner, project, self.app.services.data_dir / "snapshot")
        self.assertNotIn('private-workspace-content', str(snapshot))

    def test_local_session_and_payload_required(self):
        with self.assertRaises(ApiError):
            self.app.dispatch('GET', '/__local/labbook', b'', {}, {})
        for invalid in ({'title': ' '}, {'state': 'bogus'}, {'category': 'bogus'}, {'assigned': 0}, {'project': 'unknown'}, {'ownerId': 'someone'}, {'body': 'x' * 16001}):
            with self.assertRaises(ApiError):
                self.request('POST', data={**self.form, **invalid})
        self.assertEqual(self.request()['entries'], [])
