"""Live evidence uses a temporary workspace and an ephemeral IPv4 loopback listener."""
from __future__ import annotations

import hashlib
from http.server import ThreadingHTTPServer
import json
import os
from pathlib import Path
import secrets
import select
import shutil
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import Mock, patch

from backend.local_api.desktop_server import DesktopApplication, handler_for
from backend.local_api.domain.phynite_core import ApiError, owner_partition
from backend.local_api.evidence import EvidenceAccess
from backend.local_api.domain.project_workflow import ProjectWorkflowApi


ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT / 'packages/phynite-lab/bin/phynite-lab.mjs'
SCOPE = {'agent': 'review', 'project': 'project-A'}
JSON = {'Content-Type': 'application/json'}


class LiveEvidenceTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.root = Path(root.name)
        self.app = DesktopApplication(self.root, 1, 'http://127.0.0.1:3000')
        self.addCleanup(self.app.close)
        self.store = self.app.services
        self.owner = self.store.owner
        for project in ['project-A', 'project-B']:
            self.store.put_item({'PK': owner_partition(self.owner), 'SK': 'PROJECT#' + project, 'id': project,
                                 'ownerId': self.owner, 'entityType': 'PROJECT', 'createdAt': '2026-10-01T00:00:00Z',
                                 'name': 'confidential'})
        self.insert('CALCULATION', 'qe', status='FAILED', failureReason='out of memory at /private/path')
        self.insert('MD_SIMULATION', 'unrelated', project='project-B')
        self.insert('PROJECT_RUN', 'workflow', status='pending', createdAt='2026-10-01T00:00:00.123456Z', sha256='b' * 64)
        self.insert('CALCULATION', 'draft', status='DRAFT')
        self.insert('CALCULATION', 'foreign', owner='other')
        self.insert('STRUCTURE', 'private-structure')

    def insert(self, kind, name, *, project='project-A', owner=None, **fields):
        owner = owner or self.owner
        self.store.put_item({'PK': owner_partition(owner), 'SK': f'{kind}#{name}', 'id': name, 'ownerId': owner,
                             'GSI1PK': 'PROJECT#' + project, 'GSI1SK': f'{kind}#{name}', 'projectId': project,
                             'entityType': kind, 'createdAt': '2026-10-01T00:00:00Z', 'status': 'COMPLETED',
                             'inputKey': '/private/input.json', 'logTail': 'confidential', **fields})

    def test_route_enforces_identity_and_operation_without_a_browser_bearer(self):
        def dispatch(route, authorization, body, headers=None, query=None, method='POST'):
            response = self.app.dispatch(method, '/__local/evidence/' + route, json.dumps(body).encode(),
                                         {**JSON, 'Authorization': authorization, **(headers or {})}, query or {})
            return json.loads(response['body'])

        secret = secrets.token_hex(32)
        admin = self.app.evidence.admin
        credential = 'Evidence ' + secret
        grant = {**SCOPE, 'action': 'grant', 'digest': hashlib.sha256(secret.encode()).hexdigest()}
        read = {**SCOPE, 'action': 'runs_list'}
        for authorization in ['', 'Bearer ' + self.app.token, credential]:
            with self.assertRaises(ApiError):
                dispatch('access', authorization, grant)
        for headers in [{'Origin': self.app.ui_origin}, {'Sec-Fetch-Site': 'same-origin'},
                        {'X-Phynite-Worker-Token': self.store.worker_token}]:
            with self.assertRaises(ApiError):
                dispatch('access', admin, grant, headers)
        self.assertTrue(dispatch('access', admin, grant)['granted'])
        with patch.object(ProjectWorkflowApi, 'advance', side_effect=AssertionError('read attempted to run work')):
            result = dispatch('read', credential, read)
        self.assertEqual([item['id'] for item in result['runs']], ['workflow', 'qe'])
        self.assertEqual(result['runs'][0]['snapshotSha256'], 'b' * 64)
        self.assertNotRegex(json.dumps(result), r'confidential|private|foreign|unrelated')
        for changed in [{'agent': 'other'}, {'project': 'project-B'}, {'action': 'grant'}, {'file': '/private'},
                        {'action': 'diagnostics', 'run': 'unrelated'}, {'action': 'diagnostics', 'run': 'draft'}, {'action': 'submit'}]:
            with self.assertRaises(ApiError):
                dispatch('read', credential, {**read, **changed})
        for extra in [{'method': 'GET'}, {'query': {'project': 'project-B'}}, {'headers': {'Origin': self.app.ui_origin}}]:
            with self.assertRaises(ApiError):
                dispatch('read', credential, read, **extra)
        with self.assertRaises(ApiError):
            self.app.dispatch('GET', '/v1/projects', b'', {'Authorization': credential}, {})
        self.store.update_item(self.owner, 'PROJECT', 'project-A', {'deleting': True})
        with self.assertRaises(ApiError):
            dispatch('read', credential, read)
        self.assertTrue(dispatch('access', admin, {**SCOPE, 'action': 'revoke'})['revoked'])

    def test_research_session_must_still_be_bound_and_no_read_can_refresh_it(self):
        connections = self.app.connections
        access = self.app.evidence
        agent = secrets.token_hex(32)
        grant = json.dumps({**SCOPE, 'action': 'grant', 'digest': hashlib.sha256(agent.encode()).hexdigest()}).encode()
        read = json.dumps({**SCOPE, 'action': 'projects_list'}).encode()
        headers = {**JSON, 'Authorization': 'Evidence ' + agent}
        cloud = Mock(account='account')
        monitor = Mock(saved={'account': 'account'})
        with patch.object(connections, 'cloud', cloud), patch.object(connections, 'monitor', monitor), \
                patch.object(connections, '_research_owner', 'account'):
            cloud.current_research_user.return_value = {'id': 'account'}
            access.request('POST', '/__local/evidence/access', grant, {**JSON, 'Authorization': access.admin}, {})
            self.assertEqual(access.request('POST', '/__local/evidence/read', read, headers, {})['projects'][0]['id'], SCOPE['project'])
            restarted = EvidenceAccess(self.store, connections, secrets.token_urlsafe(48))
            with self.assertRaises(ApiError):
                restarted.request('POST', '/__local/evidence/read', read, headers, {})
            cloud.current_research_user.return_value = None
            with self.assertRaises(ApiError):
                access.request('POST', '/__local/evidence/read', read, headers, {})
            cloud.status.assert_not_called()
            cloud.refresh_access.assert_not_called()

    @unittest.skipUnless(shutil.which('node') and CLI.exists() and (ROOT / 'sdk/python/phynite_lab.py').exists(),
                         'Source checkout with Node.js is required for the CLI, SDK and MCP integration')
    def test_cli_sdk_and_open_mcp_session_observe_live_updates_and_revocation(self):
        from sdk.python.phynite_lab import EvidenceClient, EvidenceError

        server = ThreadingHTTPServer(('127.0.0.1', 0), handler_for(self.app))
        self.addCleanup(server.server_close)
        self.app.origin = 'http://127.0.0.1:' + str(server.server_port)
        self.app.publish_transport()
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        credential = self.root / 'agent'
        env = {'HOME': str(self.root), 'PATH': os.environ['PATH'], 'PHYNITE_AGENT': 'review',
               'PHYNITE_GRANT_FILE': str(credential)}
        private = [self.app.token, self.app.evidence.admin, 'confidential', '/private/', 'unrelated']

        def cli(*args, allowed=True):
            process = subprocess.run([str(CLI), *args], env=env, text=True, capture_output=True, timeout=10)
            self.assertEqual(process.returncode, 0 if allowed else 1)
            self.assertFalse(any(value in process.stdout + process.stderr for value in private))
            if allowed:
                return json.loads(process.stdout)

        live = ['--live', '--data-dir', str(self.root)]
        scope = ['--agent', 'review', '--project', 'project-A']
        cli('access', 'grant', *live, '--agent', 'review', '--project', 'missing', '--credential', str(credential), allowed=False)
        self.assertFalse(credential.exists())
        self.assertTrue(cli('access', 'grant', *live, *scope, '--credential', str(credential))['granted'])
        self.assertEqual(credential.stat().st_mode & 0o777, 0o600)
        self.assertNotIn(self.app.token, credential.read_text())
        private.append(json.loads(credential.read_text())['token'])
        cli('access', 'grant', *live, *scope, '--credential', str(credential), allowed=False)
        self.assertEqual(cli('access', 'list', *live)['grants'][0]['projectId'], 'project-A')
        self.assertEqual(cli('projects', 'list'), {'live': True, 'projects': [{'id': 'project-A'}]})
        cli('runs', 'list', '--project', 'project-B', allowed=False)
        cli('studies', 'compare', '--study', 'manual', allowed=False)
        client = EvidenceClient('review', credential, executable=str(CLI))
        with self.assertRaises(EvidenceError):
            client.paper_excerpts()
        source = self.app.papers.handle('project-A', dict(action='register', title='Fixture', citation='doi:10.1234/test',
            abstract='Read the selected words only. confidential', provider='Crossref', retrievedAt='2026-12-01T00:00:00Z'))
        claim = self.app.papers.handle('project-A', dict(action='claim', text='Test claim', method='DFT',
            source=source['id'], section=0, quote='selected words', citation=source['citation'], result=None))
        permission = dict(action='permission', id=claim['id'], agent='review', allow=True)
        self.app.papers.handle('project-A', permission)
        self.assertEqual(client.paper_excerpts()['excerpts'][0]['quote'], 'selected words')
        self.assertEqual(client.diagnostics('qe')['diagnostic'], 'OUT_OF_MEMORY')
        self.assertEqual(len(client.runs_list('project-A', require_live=True)['runs']), 2)
        triage = client.runs_triage('project-A')
        self.assertEqual(triage["counts"], {"PROJECT_RUN": {"pending": 1}, "CALCULATION": {"failed": 1}})
        self.assertEqual(triage["failures"][0]["category"], "OUT_OF_MEMORY")
        self.assertEqual(triage["recent"][0]["id"], "qe")
        self.assertFalse(any(value in json.dumps(triage) for value in private))
        with self.assertRaises(EvidenceError):
            client.runs_triage('project-B')
        self.insert('MD_ANALYSIS', 'analysis')
        self.assertEqual(len(client.runs_list('project-A', require_live=True)['runs']), 3)
        for i in range(23):
            self.insert("MD_SIMULATION", f"md-{i}", updatedAt=f"2026-12-30T11:00:{i:02d}Z",
                        status="FAILED", failureReason="Lost atoms at /private/location")
        self.insert("MD_SIMULATION", "last", updatedAt="2026-12-30T11:00:22.002Z",
                    status="FAILED", failureReason="Unphysical atom overlap")
        triage = client.runs_triage('project-A')
        self.assertEqual(len(triage['recent']), 20)
        self.assertEqual(triage['recent'][0]['id'], 'last')
        self.assertEqual(triage['counts']['MD_SIMULATION']['failed'], 24)
        self.assertEqual({row['category']: row['count'] for row in triage['failures']},
                         {'OUT_OF_MEMORY': 1, 'MD_INSTABILITY': 23, 'ATOM_OVERLAP': 1})
        with subprocess.Popen([str(CLI), 'mcp', '--stdio'], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.PIPE, text=True, env=env) as child:
            def request(method, params=None):
                child.stdin.write(json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or {}}) + '\n')
                child.stdin.flush()
                self.assertTrue(select.select([child.stdout], [], [], 8)[0])
                data = child.stdout.readline()
                self.assertFalse(any(value in data for value in private))
                return json.loads(data).get('result')

            try:
                request('initialize')
                self.assertEqual({tool['name'] for tool in request('tools/list')['tools']},
                                 {'projects_list', 'runs_list', 'runs_triage', 'diagnostics', 'paper_excerpts'})
                selected = {'name':'paper_excerpts','arguments':{}}
                self.assertTrue(request('tools/call', selected)['structuredContent']['untrustedText'])
                self.app.papers.handle('project-A', {**permission, 'allow': False})
                self.assertTrue(request('tools/call', selected)['isError'])
                prompts = request('prompts/list')['prompts']
                self.assertEqual([template["name"] for template in prompts], ["triage_experiment"])
                review = {"name": "triage_experiment", "arguments": {"project": "project-A"}}
                result = request("prompts/get", review)
                self.assertEqual(json.loads(result["messages"][0]["content"]["text"].splitlines()[-1]), triage)
                self.assertIsNone(request("prompts/get", {**review, "arguments": {"project": "project-B"}}))
                query = {'name': 'diagnostics', 'arguments': {'run': 'workflow'}}
                self.assertEqual(request('tools/call', query)['structuredContent']['status'], 'pending')
                self.store.update_item(self.owner, 'PROJECT_RUN', 'workflow', {'status': 'running'})
                self.assertEqual(request('tools/call', query)['structuredContent']['status'], 'running')
                self.assertTrue(request('tools/call', {'name': 'access_grant'})['isError'])
                self.assertTrue(cli('access', 'revoke', *live, *scope)['revoked'])
                self.assertTrue(request('tools/call', query)['isError'])
                self.assertIsNone(request('prompts/get', review))
            finally:
                child.terminate()
        with self.assertRaises(EvidenceError):
            client.projects_list()
        self.assertEqual(cli('access', 'list', *live)['grants'], [])
        replacement = self.root / 'replacement'
        cli('access', 'grant', *live, *scope, '--credential', str(replacement))
        cli('projects', 'list', allowed=False)
        self.assertTrue(EvidenceClient('review', replacement, executable=str(CLI)).projects_list()['live'])

    @unittest.skipUnless((ROOT / 'sdk/python/phynite_lab.py').is_file(), 'Source checkout with the Python SDK required')
    def test_public_lookup_has_no_grant_and_uses_stdin(self):
        from sdk.python.phynite_lab import lookup_public_literature, EvidenceError

        with patch.dict(os.environ, {'PHYNITE_GRANT_FILE': 'private', 'PHYNITE_AGENT': 'agent',
                                     'API_KEY': 'not-public'}), patch('subprocess.run') as run:
            run.return_value = subprocess.CompletedProcess([], 0, b'{"kind":"search","papers":[]}')
            self.assertEqual(lookup_public_literature("silicon", year_from=2010)["papers"], [])
            self.assertEqual(run.call_args.args[0], ['phynite-lab', 'literature', '--public'])
            self.assertEqual(set(run.call_args.kwargs['env']) - {'HOME', 'PATH'}, set())
            self.assertEqual(json.loads(run.call_args.kwargs['input']),
                             {"query": "silicon", "yearFrom": 2010, "graph": False, "excerpts": False})
            run.return_value = subprocess.CompletedProcess([], 1, b'')
            with self.assertRaises(EvidenceError):
                lookup_public_literature("bad query")
