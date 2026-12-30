"""Owner-local project index only exposes metadata needed by the list."""
import json
from pathlib import Path
import tempfile
import unittest

from backend.local_api.desktop_server import DesktopApplication
from backend.local_api.domain.phynite_core import owner_partition


class ProjectListTests(unittest.TestCase):
    def test_latest_job_and_formula_do_not_disclose_payloads(self):
        with tempfile.TemporaryDirectory() as directory:
            app = DesktopApplication(Path(directory), 49120, 'http://127.0.0.1:3000')
            try:
                def call(method, data=b''):
                    result = app.dispatch(method, '/v1/projects', data, {'Authorization': 'Bearer ' + app.token}, {})
                    self.assertLess(result['statusCode'], 300, result)
                    return json.loads(result['body'])

                project = call('POST', b'{"name": "test"}')['project']['id']
                owner = app.services.owner
                for kind, identifier, date, fields in (
                    ('CALCULATION', 'qe', '2026-10-01', {}),
                    ('MD_SIMULATION', 'md', '2026-10-02', {}),
                    ('STRUCTURE', 'si', '2026-10-02', {'formula': 'Si'}),
                    ('CALCULATION', 'hpc', '2026-10-03', {'executionAffinity': {'scheduler': 'slurm', 'profileSha256': 'f' * 64}}),
                ):
                    app.services.put_item({'PK': owner_partition(owner), 'SK': f'{kind}#{identifier}', 'entityType': kind,
                                           'ownerId': owner, 'projectId': project, 'id': identifier, 'createdAt': date,
                                           'computeBackend': 'LOCAL_MAC', 'computeTarget': 'personal', 'status': 'COMPLETED',
                                           'logTail': 'confidential', 'inputFiles': {'a': 'secret'}, **fields})
                row, = call('GET')['projects']
                self.assertEqual(row['primaryFormula'], 'Si')
                self.assertCountEqual(row['tags'], ['MD', 'QE'])
                self.assertEqual(row['latestRun'], {'kind': 'CALCULATION', 'id': 'hpc', 'status': 'COMPLETED',
                                                    'createdAt': '2026-10-03', 'updatedAt': '2026-10-03', 'compute': 'hpc'})
            finally:
                app.close()
