"""Isolated desktop scheduler tests. Numeric fixtures test decisions, not solver performance."""
import json
import os
import shutil
import subprocess
import tempfile
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from backend.local_api.desktop_server import DesktopApplication, handler_for
from backend.local_api.domain.phynite_core import ApiError, owner_partition
from backend.local_api.studies import StudyDriver, attempt_key, validate
from backend.local_api.study_science import evaluate, quadratic

PLAN = dict(question='What cutoff stabilizes Si total energy?', hypothesis='Three mesh values agree.',
            reference='', metric='energy', windowPs=None, axis='cutoff', values=[30,40,50,60,70],
            tolerance=0.001, maxJobs=5, cpuHours=1, wallSeconds=60, maxParallel=1, durationSeconds=360)
ROOT = Path(__file__).resolve().parents[2]
CLI = ROOT/'packages/phynite-lab/bin/phynite-lab.mjs'


class StudyDecisions(unittest.TestCase):
    def test_strict_bounds(self):
        validate(PLAN)
        for change in [dict(maxJobs=6),dict(maxJobs=True),dict(axis='command'),dict(cpuHours=-1),
                       dict(maxParallel=2),dict(axis='target-temperature'),dict(values=[1,2,3,4,4]),
                       dict(wallSeconds=361),dict(tolerance=float('nan')),dict(values=[5,4,3,2,1]),
                       dict(values=[1,2,3,4,float('inf')]),dict(shell='ignored'),dict(windowPs=[0,1])]:
            with self.subTest(change=change), self.assertRaises(ApiError):
                validate({**PLAN,**change})

    def test_stability_needs_three_points_and_full_spread(self):
        rows = [dict(x=i,value=y) for i,y in enumerate([1,1.0009,1.0018,1.0017])]
        check = lambda data: evaluate('k-grid', data, .001)['status']
        self.assertEqual(check(rows[:2]), 'recorded')
        self.assertEqual(check(rows[:3]), 'outside-tolerance')
        self.assertEqual(check(rows), 'within-tolerance')
        rows[-1]['warning']='solver-warning'
        self.assertEqual(check(rows), 'review-warnings')
        self.assertEqual(check(rows+[{}]), 'missing-evidence')

    def test_equation_of_state_fits_volume_per_atom_and_refuses_extrapolation(self):
        cell = dict(vectors=[[2,0,0],[0,2,0],[0,0,2]], periodic=[True]*3)
        data = [dict(x=x,value=-5+2*(x/100)**2,atoms=2) for x in (-4,-2,0,2,4)]
        fit = evaluate('volume',data,.001,cell)
        self.assertAlmostEqual(fit['volumePerAtomA3'],4)
        self.assertAlmostEqual(fit['bulkModulusGPa'],160.2176634)
        data[0]['value'] += .001
        self.assertNotIn('bulkModulusGPa',evaluate('volume',data,.000001,cell))
        self.assertNotIn('volumePerAtomA3',evaluate('volume',data,.01,{**cell,'periodic':[True,True,False]}))

    def test_flat_and_edge_minima_never_produce_a_modulus(self):
        x = [-2, -1, 0, 1, 3]
        for y in ([-155.26763]*5, [-155.26763, -155.26763000000003]+[-155.26763]*3):
            self.assertEqual(quadratic(x,y,15), {'fit':'unresolved'})
        # A least-squares parabola alone cannot bracket an observed minimum.
        self.assertEqual(quadratic(x, [0, .05, .01, .06, .18], 15)['fit'], 'unbracketed')
        nominal = quadratic(x, [1e-5*(v-.25)**2 for v in x], 15)
        shifted = quadratic(x, [-10500+1e-5*(v-.25)**2 for v in x], 15)
        self.assertAlmostEqual(nominal['minimumAt'], shifted['minimumAt'], places=6)
        self.assertAlmostEqual(nominal['bulkModulusGPa'], shifted['bulkModulusGPa'], places=6)

    def test_non_extrapolating_fit_and_replica_statistics(self):
        x = [-4,-2,0,2,4]
        self.assertAlmostEqual(quadratic(x, [(v-.7)**2+20 for v in x])['minimumAt'], .7)
        self.assertEqual(quadratic(x, [-(v-.7)**2 for v in x])['fit'],'non-convex')
        self.assertEqual(quadratic(x, [(v-6)**2 for v in x])['fit'],'unbracketed')
        rows = [dict(x=i,value=i) for i in (1,2,3)]
        stats = evaluate('velocity-seed',rows,1)
        self.assertEqual(stats['mean'],2)
        self.assertAlmostEqual(stats['standardError'], 1/3**.5)
        self.assertEqual(evaluate('velocity-seed',rows+rows,1)['status'],'duplicate-seed')


class DesktopStudies(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.app = DesktopApplication(self.root, 1, 'http://127.0.0.1:3000')
        self.addCleanup(self.app.close)
        self.driver = self.app.studies
        self.store, self.owner = self.app.services, self.app.services.owner
        self.project = 'prj_test'
        self.store.put_item({'PK': owner_partition(self.owner), 'SK': 'PROJECT#'+self.project, 'id': self.project,
                             'entityType':'PROJECT','ownerId':self.owner, 'createdAt':'2026-12-12T00:00:00Z'})
        self.calls = []
        self.work = self.driver.workflow
        self.graph = {'nodes':[dict(id='s',kind='structure',configuration={})]+[
            dict(id=str(i),kind='scf',configuration=dict(compilerVersion=1,execution=dict(vcpus=2,memoryMiB=4096,qeInput=f'&SYSTEM\n ecutwfc = {v}\n/'),
                 parameterStudy=dict(studyId='test',caseIndex=i,parameter='cutoff',value=v,
                                     sourceSha256='a'*64,templateSha256='b'*64)))
            for i,v in enumerate(PLAN['values'])]}
        self.work.load = lambda *_: dict(revision=1,workflow=self.graph)
        self.work.plan = lambda owner,project,req: (
            dict(order=['s',*req['targets']],nodes=[dict(nodeId=req['targets'][0],action='run')],errors=[],
                 compilerSha256='a'*64,compute=dict(hasSharedCompute=False)), self.graph)
        self.work.start = self.submit
        self.work.advance = lambda *_: None
        self.work.get_run = self.status
        self.terminal = None

    def submit(self,owner,project,payload):
        import hashlib
        key = 'run_'+hashlib.sha256((project+':'+payload['idempotencyKey']).encode()).hexdigest()[:40]
        self.calls.append(key)
        self.work.put_new(owner,'PROJECT_RUN',key,{'projectId':project,'targets':payload['targets']})
        self.work.put_new(owner,'CALCULATION','job-'+key,dict(projectId=project,status='COMPLETED'))

    def status(self,owner,project,key):
        run = self.store.get_item(owner,'PROJECT_RUN',key)
        return dict(run=dict(status=self.terminal or 'running', attempts=[
            dict(nodeId=run['targets'][0],status=self.terminal or 'running',jobId='job-'+key,jobKind='CALCULATION',
                 error='SCF failed to converge at private path')]))

    def bind_cases(self, proposal):
        for node in self.graph['nodes'][1:]:
            node['configuration']['parameterStudy']['studyId'] = proposal['proposedStudy']

    def review(self, plan=PLAN, **fields):
        study = self.graph['nodes'][1]['configuration']['parameterStudy']['studyId']
        return self.driver.handle(self.project, dict(action='review',revision=1,study=study,spec=plan,**fields))

    def approve(self, row):
        return self.driver.handle(self.project, dict(action='approve',id=row['id'],approval=row['approval']))

    def test_approval_hash_bounds_and_project_isolation(self):
        with self.assertRaises(ApiError):
            self.review({**PLAN,'cpuHours':.01})
        row = self.review()
        with self.assertRaises(ApiError):
            self.approve({**row,'approval':'stale'})
        self.graph['nodes'][1]['configuration']['potential']='different'
        with self.assertRaises(ApiError):
            self.approve(row)
        self.assertFalse(self.calls)

    def test_review_pins_cluster_allocation_without_retaining_login_details(self):
        profile = dict(name='Materials', scheduler='slurm', profileSha256='c'*64, connection={'hostname':'private.host'})
        for node in self.graph['nodes'][1:]:
            node['configuration'].update(computeTarget='hpc', hpc={'clusterId':'lab'},
                resolvedHpcCompute=dict(vcpus=8, memoryMiB=4096,
                    executionAffinity=dict(scheduler='slurm',profileSha256=profile['profileSha256']),
                    settings=dict(hpcAllocation=dict(nodes=2,ranksPerNode=4,wallSeconds=300,queue='normal',account='sensitive'))))
        limits = {**PLAN, 'cpuHours':4, 'wallSeconds':300, 'durationSeconds':1800}
        with patch('backend.local_api.studies.HpcProfileStore.get', return_value=profile):
            with self.assertRaises(ApiError):
                self.review()
            with self.assertRaises(ApiError):
                self.review({**limits, 'cpuHours':3})
            row = self.review(limits)
            cluster = row['review']['cases'][0]['cluster']
            self.assertEqual((cluster['name'],cluster['nodes'],cluster['ranksPerNode']), ('Materials',2,4))
            self.assertAlmostEqual(row['review']['reservedCpuHours'], 10/3)
            self.assertNotIn('private.host', json.dumps(row))
            self.assertNotIn('sensitive', json.dumps(row))
            profile['profileSha256'] = 'd'*64
            with self.assertRaises(ApiError):
                self.approve(row)
            profile['profileSha256'] = 'c'*64
            self.graph['nodes'][2]['configuration']['resolvedHpcCompute']['settings']['hpcAllocation']['queue']='other'
            with self.assertRaises(ApiError):
                self.approve(row)
        self.assertFalse(self.calls)

    def test_study_link_is_checked_at_approval_and_before_further_dispatch(self):
        papers = self.driver.papers
        def call(action, **kwargs):
            return papers.handle(self.project, dict(action=action, **kwargs))
        source = call('register', title='Fixture', citation='doi:10.1234/test', abstract='ecutwfc=80 Ry.',
                      provider='Crossref', retrievedAt='2026-12-01T00:00:00Z')
        claim = call('claim', text='Test claim', method='DFT', source=source['id'], section=0,
                     quote='ecutwfc=80 Ry.', citation=source['citation'], result=None)
        spec = {**PLAN,'reference':source['citation']}
        draft = call('replicate',id=claim['id'],spec=spec)
        self.bind_cases(draft)
        row = self.review(spec,id=draft['id'])
        with patch.object(papers,'verified_claim',return_value={**claim,'quoteSha256':'f'*64}):
            with self.assertRaises(ApiError):
                self.approve(row)
        self.approve(row)
        saved = self.driver.rows()[0]
        saved['replication']['quoteSha256']='a'*64
        self.driver.save(saved)
        self.driver.tick()
        self.assertFalse(self.calls)
        self.assertEqual(self.driver.rows()[0]['reason'],'review-required')

    def test_matching_values_do_not_link_another_proposal(self):
        first, second = [self.driver.draft(self.project, PLAN, agent, 'attempt') for agent in ('first','second')]
        self.assertNotEqual(first['proposedStudy'], second['proposedStudy'])
        self.bind_cases(first)
        records = StudyDriver(self.work.api,self.app.evidence).handle(self.project, dict(action='list'))['studies']
        self.assertEqual([r['id'] for r in records if r['proposedStudy']==first['proposedStudy']], [first['id']])
        with self.assertRaises(ApiError):
            self.review(id=second['id'])
        self.assertEqual(self.review(id=first['id'])['agent'], 'first')
        self.assertFalse(self.calls)

    def test_revising_limits_preserves_the_paper_and_requires_new_approval(self):
        def call(action, **kwargs):
            return self.driver.papers.handle(self.project, dict(action=action, **kwargs))
        source = call('register', title='Fixture', citation='doi:10.1234/test', abstract='ecutwfc=80 Ry.',
                      provider='Crossref', retrievedAt='2026-12-01T00:00:00Z')
        claim = call('claim', text='Test claim', method='DFT', source=source['id'], section=0,
                     quote='ecutwfc=80 Ry.', citation=source['citation'], result=None)
        spec = {**PLAN,'reference':source['citation']}
        draft = call('replicate',id=claim['id'],spec=spec)
        self.bind_cases(draft)
        old = self.review(spec,id=draft['id'])
        with self.assertRaises(ApiError):
            self.review({**spec, 'reference':'doi:10.1234/other'}, reviseFrom=old['id'])
        revised = self.review({**spec, 'wallSeconds':80}, reviseFrom=old['id'])
        self.assertEqual(revised['replication'], old['replication'])
        self.assertEqual(revised['revisionOf'], old['id'])
        self.assertNotEqual(revised['approval'], old['approval'])
        with self.assertRaises(ApiError):
            self.approve({**revised, 'approval':old['approval']})
        self.assertEqual(self.driver.scoped(self.project,old['id'])['spec'],spec)
        self.assertFalse(self.calls)

    def test_case_label_cannot_hide_undeclared_model_changes(self):
        self.graph['nodes'][2]['configuration']['execution']['qeInput'] += '\n extra = 1'
        with self.assertRaises(ApiError):
            self.review()
        self.graph['nodes'][2]['configuration']['execution']['qeInput'] = '&SYSTEM\n ecutwfc = 80\n/'
        with self.assertRaises(ApiError):
            self.review()
        self.assertFalse(self.calls)

    def test_resume_never_replays_intent_and_rechecks_approval(self):
        row = self.approve(self.review())
        self.driver.tick()
        restarted = StudyDriver(self.work.api,self.app.evidence)
        restarted.workflow = self.work
        restarted.tick()
        self.assertEqual(self.calls,[attempt_key(row,0)[1]])
        self.driver.handle(self.project,dict(action='pause',id=row['id']))
        self.terminal = 'completed'
        with patch('backend.local_api.studies.observation',return_value=dict(value=-2,invariantSha256='c'*64)):
            self.driver.tick()
        self.assertEqual(len(self.calls),1)
        self.driver.handle(self.project,dict(action='resume',id=row['id']))
        self.graph['nodes'][2]['configuration']['execution']['vcpus']=3
        self.driver.tick()
        self.assertEqual(self.driver.rows()[0]['reason'],'review-required')
        self.assertEqual(len(self.calls),1)

    def test_no_resubmit_after_lost_receipt(self):
        self.approve(self.review())
        self.work.start = lambda *_: None
        self.driver.tick()
        self.driver.tick()
        row = self.driver.rows()[0]
        self.assertEqual(row['status'],'stopped')
        self.assertEqual(row['attempts'][0]['diagnostic'],'NO_RECEIPT')

    def test_pause_does_not_disable_wall_limit(self):
        row = self.approve(self.review())
        self.driver.tick()
        self.driver.handle(self.project,dict(action='pause',id=row['id']))
        with patch.object(self.work,'cancel') as cancel, patch('time.time',return_value=time.time()+61):
            self.terminal='cancelled'
            self.driver.tick()
            cancel.assert_called_once()
        self.assertEqual(self.driver.rows()[0]['reason'],'wall-limit')
        self.assertEqual(len(self.calls),1)

    def test_stops_after_three_verified_values(self):
        self.approve(self.review())
        self.terminal='completed'
        with patch('backend.local_api.studies.observation',return_value=dict(value=-2,invariantSha256='e'*64)):
            for _ in range(7):
                self.driver.tick()
        row = self.driver.rows()[0]
        self.assertEqual(row['status'],'completed')
        self.assertEqual(row['reason'],'within-tolerance')
        self.assertEqual(len(set(self.calls)),3)
        self.assertEqual(len(row['attempts']),3)

    def test_warnings_pause_each_case_and_can_never_signal_convergence(self):
        row = self.approve(self.review({**PLAN, 'maxJobs':3}))
        self.terminal='completed'
        def sample(*_,**kw):
            return dict(value=-2, invariantSha256='e'*64, manifestSha256=str(len(self.calls)), warning='solver-warning')
        with patch('backend.local_api.studies.observation', side_effect=sample):
            self.driver.tick()
            for _ in range(2):
                self.driver.tick()
                paused = self.driver.rows()[0]
                self.assertEqual(paused['reason'],'review-warnings')
                warnings = [a['manifestSha256'] for a in paused['attempts']]
                for stale in (None, warnings[:-1], warnings+['other']):
                    with self.assertRaises(ApiError):
                        self.driver.handle(self.project,dict(action='resume',id=row['id'],warnings=stale))
                self.assertEqual(self.driver.rows()[0]['status'],'paused')
                self.driver.handle(self.project,dict(action='resume',id=row['id'], warnings=warnings))
                self.driver.tick()
            self.driver.tick()
        self.assertEqual(self.driver.rows()[0]['reason'],'collected-with-warnings')
        self.assertEqual(len(self.calls),3)

    def test_failure_is_classified_and_no_further_dispatch(self):
        self.approve(self.review())
        self.terminal='failed'
        for _ in range(5):
            self.driver.tick()
        row = self.driver.rows()[0]
        self.assertEqual(row['attempts'][0]['diagnostic'],'SCF_CONVERGENCE')
        self.assertNotIn('private path', json.dumps(row))
        self.assertEqual(len(self.calls),1)

    @unittest.skipUnless(shutil.which('node') and CLI.exists() and (ROOT/'sdk/python/phynite_lab.py').exists(),
                         'Needs source checkout and Node')
    def test_live_sdk_cli_mcp_scope_and_revocation(self):
        from sdk.python.phynite_lab import EvidenceClient, EvidenceError
        with ThreadingHTTPServer(('127.0.0.1',0),handler_for(self.app)) as server:
            self.app.origin='http://127.0.0.1:'+str(server.server_port)
            self.app.publish_transport()
            threading.Thread(target=server.serve_forever,daemon=True).start()
            self.addCleanup(server.shutdown)
            env = dict(HOME=str(self.root),PATH=os.environ['PATH'],PHYNITE_AGENT='agent')
            args = ['--live','--agent','agent','--project',self.project,'--data-dir',str(self.root)]
            def cli(*cmd,content=None):
                return subprocess.run([str(CLI),*cmd],env=env,timeout=10,check=True,text=True,
                                      capture_output=True,input=content).stdout
            def grant(file,*flags):
                env['PHYNITE_GRANT_FILE']=str(self.root/file)
                cli('access','grant',*args,*flags,'--credential',env['PHYNITE_GRANT_FILE'])
                return EvidenceClient('agent',env['PHYNITE_GRANT_FILE'],executable=str(CLI))
            client = grant('reader')
            with self.assertRaises(EvidenceError):
                client.study_propose(PLAN,'first')
            client = grant('study','--studies')
            self.assertTrue(client.study_validate(PLAN)['valid'])
            ident = client.study_propose(PLAN,'first')['id']
            self.assertEqual(client.study_propose(PLAN,'first')['id'],ident)
            with self.assertRaises(EvidenceError):
                client.study_propose({**PLAN,'cpuHours':2},'first')
            self.assertEqual(client.study_status(ident)['status'],'draft')
            requests=[('initialize',{}),('tools/list',{}),('tools/call',dict(name='study_approve',arguments=dict(id=ident))),
                      ('tools/call',dict(name='study_results',arguments=dict(id=ident)))]
            output=cli('mcp','--stdio',content=''.join(json.dumps(dict(jsonrpc='2.0',id=i,method=m,params=p))+'\n'
                                                       for i,(m,p) in enumerate(requests)))
            tools,denied,result=[json.loads(line)['result'] for line in output.splitlines()[1:]]
            from backend.local_api.studies import AGENT_ACTIONS
            self.assertEqual({t['name'] for t in tools['tools'] if t['name'].startswith('study_')},AGENT_ACTIONS)
            self.assertTrue(denied['isError'])
            self.assertEqual(result['structuredContent']['results'],[])
            self.assertFalse(self.calls)
            self.bind_cases(self.driver.scoped(self.project, ident))
            self.approve(self.review(id=ident))
            self.assertEqual(client.study_pause(ident)['status'],'paused')
            self.assertEqual(client.study_stop(ident)['status'],'stopping')
            cli('access','revoke',*args)
            with self.assertRaises(EvidenceError):
                client.study_results(ident)
