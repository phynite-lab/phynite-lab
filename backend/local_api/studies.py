"""User-approved, project-scoped experiments driven by the desktop scheduler."""
from __future__ import annotations

import copy
import hashlib
import re
import secrets
import threading
import time

from .domain.failure_digest import classify_scientific_failure
from .domain.phynite_core import ApiError, json_safe, utc_now
from .domain.workflow_compiler import invoke
from .domain.project_workflow import ProjectWorkflowApi, digest, identifier
from .hpc_profiles import HpcProfileStore
from .papers import PaperLibrary
from .study_science import CELL, MD, MESH, UNITS, evaluate, number
from .team_observation import observation

KIND = 'LOCAL_STUDY'
ACTIVE = ('running', 'paused', 'stopping')
AXES = (*MESH, *MD, *CELL, 'charge', 'smearing', 'shear-xy', 'shear-xz', 'shear-yz')
AGENT_ACTIONS = {'study_propose', 'study_validate', 'study_status', 'study_results', 'study_pause', 'study_stop'}


def require(condition, message='Review the study parameters and limits.'):
    if not condition:
        raise ApiError(422, message, 'STUDY_REVIEW')


def validate(spec):
    require(isinstance(spec, dict) and set(spec) == {'question', 'hypothesis', 'reference', 'metric', 'windowPs',
            'axis', 'values', 'tolerance', 'maxJobs', 'cpuHours', 'wallSeconds', 'maxParallel', 'durationSeconds'})
    axis, values = spec['axis'], spec['values']
    require(axis in AXES and isinstance(values, list) and 2 <= len(values) <= 32 and all(map(number, values))
            and len(set(values)) == len(values))
    for field in ('question', 'hypothesis', 'reference'):
        text = spec[field]
        require(isinstance(text, str) and len(text) <= 320 and (field == 'reference' or text.strip())
                and not re.search(r'[\x00-\x1f\ud800-\udfff]', text), 'Enter a question and hypothesis, each up to 320 characters.')
    require(number(spec['tolerance']) and spec['tolerance'] > 0 and number(spec['cpuHours']) and 0 < spec['cpuHours'] <= 1000000)
    for k, hi in [('durationSeconds', 5184000), ('wallSeconds', 5184000), ('maxJobs', len(values)), ('maxParallel', 32)]:
        require(type(spec[k]) is int and 1 <= spec[k] <= hi)
    require(spec['maxParallel'] <= spec['maxJobs'] and spec['wallSeconds'] <= spec['durationSeconds'])
    if axis in MESH:
        require(min(values) > 0 and values == sorted(values) and spec['maxJobs'] >= 3 and spec['maxParallel'] == 1,
                'Use at least three increasing values and run one case at a time for convergence.')
        require(all(v <= {'k-grid':128, 'cutoff':2000, 'density-cutoff':16000}[axis] for v in values))
    if axis in ('velocity-seed', 'k-grid'):
        require(all(type(v) is int and 0 < v <= 2147483646 for v in values))
    if axis == 'velocity-seed':
        require(spec['maxJobs'] >= 3, 'Use at least three independent velocity seeds.')
    if axis == 'target-temperature':
        require(0 < min(values) <= max(values) <= 100000)
    if axis in CELL or axis.startswith('shear-'):
        require(min(values) >= (-100 if axis.startswith('shear-') else -99) and max(values) <= 100)
    if axis == 'charge':
        require(max(map(abs,values)) <= 100)
    if axis == 'smearing':
        require(0 < min(values) and max(values) <= 1)
    window, metric = spec['windowPs'], spec['metric']
    require(isinstance(metric, str) and metric in UNITS)
    if axis in MD:
        require(metric != 'energy' and isinstance(window, list) and len(window) == 2 and all(map(number, window))
                and 0 <= window[0] < window[1], 'Choose an MD observable and an equilibrated interval in ps.')
    else:
        require(window is None and metric == 'energy')
    return spec


def fixed_inputs(node, meta, source):
    # Compare the compiled execution, not the mutable labels on a case.
    execution = node['configuration']['execution']
    if node['kind'] == 'scf':
        require(node['configuration'].get('compilerVersion') == 1 and execution.get('qeInput'))
        script = invoke('qeInvariant', [execution['qeInput'], meta['parameter'], meta['value'], meta.get('referenceCell')])
        return digest([script, execution.get('pseudopotentials', {})])
    stage = meta.get('stage', {}).get('id')
    require(isinstance(node['configuration'].get('components'), list))
    workflow = copy.deepcopy(execution['workflow'])
    enabled = [step for step in workflow['steps'] if step['enabled']]
    replica = meta['parameter']=='velocity-seed'
    kinds = ('velocity',) if replica else ('nvt','npt')
    selected = [step for step in enabled if step['kind'] in kinds]
    require(len(selected)==1 and selected[0]['id']==stage, 'Restore the recorded MD stage before approval.')
    if replica:
        require(not any(step['kind']=='langevin' for step in enabled))
        first = next((i for i, step in enumerate(enabled) if 'totalSteps' in step['params']), -1)
        require(first > enabled.index(selected[0]) and selected[0]['params']['temperatureK'] >= 1e-6)
    fields = ['velocitySeed'] if meta['parameter']=='velocity-seed' else ['tempStartK','tempEndK']
    for field in fields:
        require(selected[0]['params'][field] == meta['value'])
        selected[0]['params'].pop(field)
    for step in workflow['steps']:
        step.pop('id',None)
        step.pop('name',None)
    return digest([workflow, source['resources']])


def attempt_key(study, index):
    key = 'study_' + digest([study['id'], index, study['approval']])[:48]
    return key, 'run_' + hashlib.sha256((study['project'] + ':' + key).encode()).hexdigest()[:40]


class StudyDriver:
    def __init__(self, api, evidence):
        self.workflow = ProjectWorkflowApi(api)
        self.services, self.owner, self.evidence = api.services, api.services.owner, evidence
        self.lock = threading.RLock()
        self.papers = PaperLibrary(evidence, self)

    def rows(self, project=None):
        return [json_safe(r) for r in self.services.list_owner_items(self.owner, KIND)
                if project is None or r.get('project') == project]

    def save(self, row, event=None):
        if event:
            row['events'].append({'at': utc_now(), 'event': event})
        row['updatedAt'] = utc_now()
        with self.services.table.atomic():
            self.services.put_item(row)
            if event and row.get('started') and row['identity'][1]:
                self.publish_progress(row, event)
        return row

    def publish_progress(self, row, event):
        reason = {'pause': 'paused', 'resume': 'resumed', 'stop': 'user-stop', 'verified': 'measured'}.get(event, event)
        if reason not in ('approved', 'resumed', 'measured') and reason != row.get('reason'):
            return
        verified = [a for a in row['attempts'] if a['state'] == 'verified']
        spec = row['spec']
        progress = {'studyId': row['id'], 'measured': len(verified), 'limit': spec['maxJobs'], 'reason': reason}
        if row['status'] == 'completed' and verified and not any(a.get('warning') for a in verified):
            analysis = row['analysis']
            metric = spec['metric']
            measurement = {'name': metric, 'unit': UNITS[metric], 'value': analysis.get('mean', verified[-1]['value'])}
            if 'standardError' in analysis:
                measurement['standardError'] = analysis['standardError']
            progress['measurement'] = measurement
        self.evidence.connections.research_event(row['identity'], row['project'],
            'study:' + row['id'] + ':' + str(len(row['events'])),
            {'kind': 'study', 'state': row['status'].upper(), 'progress': progress})

    def scoped(self, project, key):
        require(identifier(key))
        row = json_safe(self.services.get_item(self.owner, KIND, key))
        require(row and row['project'] == project and row['identity'] == list(self.evidence.identity(project)),
                'Study unavailable for this project.')
        return row

    @staticmethod
    def public(row):
        return {k: row[k] for k in ('id','project','study','proposedStudy','agent','spec','status','events','attempts','analysis',
                'review','approval','started','reason','updatedAt','replication','revisionOf') if k in row}

    def draft(self, project, spec, agent=None, key=None, replication=None):
        identity = list(self.evidence.identity(project))
        spec = validate(spec)
        ident = digest([identity, project, agent, key])[:32] if key else secrets.token_hex(16)
        existing = self.services.get_item(self.owner, KIND, ident)
        if existing:
            require(json_safe(existing['spec']) == spec, 'Use a new proposal ID for a changed plan.')
            return json_safe(existing)
        values = {'project': project, 'identity': identity, 'spec': spec, 'agent': agent, 'status':'draft',
                  'events': [], 'attempts': [], 'analysis': {}}
        if key:
            # A random, ordinary Canvas study ID can survive a reload without
            # copying an agent identity, private reference or draft into the graph.
            values['proposedStudy'] = 'study_' + secrets.token_hex(16)
        if replication:
            values['replication'] = replication
        row = self.workflow.put_new(self.owner, KIND, ident, values)
        require(row)
        return self.save(row, 'proposed')

    def review(self, project, study, revision, spec):
        validate(spec)
        require(identifier(study) and type(revision) is int)
        saved = self.workflow.load(self.owner, project)
        require(saved['revision'] == revision, 'The workflow changed. Review it again.')
        nodes = []
        for node in saved['workflow']['nodes']:
            meta = node['configuration'].get('parameterStudy')
            if isinstance(meta, dict) and meta.get('studyId') == study and node['kind'] in ('scf','md'):
                require(type(meta.get('caseIndex')) is int)
                nodes.append((meta['caseIndex'], node['id'], meta))
        nodes.sort(key=lambda t: t[0])
        require([i for i,_,_ in nodes] == list(range(len(spec['values']))), 'Use all distinct cases of the saved study.')
        cases = []
        for i, target, meta in nodes:
            require(meta.get('parameter') == spec['axis'] and number(meta.get('value')) and meta['value'] == spec['values'][i],
                    'The saved cases differ from the proposal.')
            for field in ('sourceSha256', 'templateSha256'):
                require(meta.get(field) == nodes[0][2].get(field) and re.fullmatch('[a-f0-9]{64}',str(meta.get(field))))
            require(meta.get('referenceCell') == nodes[0][2].get('referenceCell'), 'Use one reference geometry.')
            request = {'revision': revision, 'targets':[target], 'rerun':[target]}
            plan, graph = self.workflow.plan(self.owner, project, request)
            require(not plan['errors'], (plan['errors'] or [{}])[0].get('message','Preflight failed.'))
            selected = [n for n in graph['nodes'] if n['id'] in plan['order']]
            node = next(n for n in selected if n['id'] == target)
            require(node['kind'] == ('md' if spec['axis'] in MD else 'scf')
                    and len(selected) == 2 and any(n['kind'] == 'structure' for n in selected)
                    and [n['nodeId'] for n in plan['nodes'] if n['action']=='run'] == [target],
                    'Connect each case directly to a saved structure. Review other dependencies separately.')
            fixed = fixed_inputs(node, meta, next(n for n in selected if n['kind']=='structure'))
            require(not cases or fixed == cases[0]['fixedSha256'],
                    'The compiled cases change more than one variable. Restore the fixed settings and potential.')
            cfg = node['configuration']
            execution = cfg.get('execution', {})
            require(cfg.get('computeTarget','personal') in ('personal','hpc') and not plan['compute']['hasSharedCompute'])
            hpc = cfg.get('resolvedHpcCompute')
            destination = {}
            if cfg.get('computeTarget') == 'hpc':
                require(hpc and hpc['settings']['hpcAllocation']['wallSeconds'] <= spec['wallSeconds'],
                        'Use an approved limit covering the full scheduler walltime.')
                machine = cfg['hpc']['clusterId']
                profile = HpcProfileStore(self.services).get(machine)
                affinity = hpc.get('executionAffinity') or {}
                require(profile and profile['profileSha256'] == affinity.get('profileSha256')
                        and profile['scheduler'] == affinity.get('scheduler'), 'Review the selected cluster again.')
                allocated = hpc['settings']['hpcAllocation']
                destination = {'name': profile['name'], 'profileSha256': profile['profileSha256'],
                               'scheduler': profile['scheduler'], 'nodes': allocated['nodes'],
                               'ranksPerNode': allocated['ranksPerNode'], 'queue': allocated.get('queue', ''),
                               'wallSeconds': allocated['wallSeconds']}
            else:
                require(not hpc and execution.get('computeTarget','personal') == 'personal' and not execution.get('executionAffinity'))
                machine = 'personal'
            allocation = hpc or execution
            cpus = allocation.get('vcpus')
            require(type(cpus) is int and cpus > 0 and type(allocation.get('memoryMiB')) is int and allocation['memoryMiB']>0, 'Select an explicit CPU and memory allocation.')
            require(i == 0 or machine == cases[0]['machine'] and destination == cases[0]['cluster'],
                    'Select one compute destination and scheduler allocation for the whole study.')
            cases.append({'cluster':destination, 'target':target, 'x':meta['value'], 'kind':node['kind'], 'machine':machine, 'cpus':cpus,
                          'memoryMiB':allocation.get('memoryMiB'), 'hash':digest([plan,graph]), 'fixedSha256':fixed,
                          'compilerSha256':plan['compilerSha256'], 'referenceCell':meta.get('referenceCell')})
        seconds = sum(c['cpus'] for c in cases[:spec['maxJobs']]) * spec['wallSeconds']
        require(seconds <= spec['cpuHours'] * 3600, f'Allow at least {seconds / 3600:.6g} CPU-hours or reduce the requested allocation.')
        return {'study': study, 'revision': revision, 'cases': cases, 'reservedCpuHours': seconds/3600,
                'templateSha256':nodes[0][2]['templateSha256'], 'sourceSha256':nodes[0][2]['sourceSha256'],
                'baseline':cases[0]['x'], 'unit':UNITS[spec['metric']]}

    def bind_reference(self, row, review):
        if row.get('replication'):
            self.papers.verify_reference(row['project'], row['identity'], row['replication'])
            review['replicationSha256'] = digest(row['replication'])

    @staticmethod
    def unchanged(row):
        reference = digest(row['replication']) if row.get('replication') else None
        return (reference == row['review'].get('replicationSha256')
                and digest([row['identity'],row['spec'],row['review']]) == row['approval'])

    def handle(self, project, data):
        require(isinstance(data,dict) and identifier(project))
        with self.lock:
            ident = list(self.evidence.identity(project))
            action = data.get('action')
            if action == 'list':
                return {'studies': [self.public(r) for r in self.rows(project) if r['identity']==ident]}
            if action == 'review':
                spec = data.get('spec')
                review = self.review(project, data.get('study'), data.get('revision'), spec)
                parent = self.scoped(project, data['reviseFrom']) if data.get('reviseFrom') else None
                if parent:
                    require(not data.get('id') and parent.get('study') == review['study'] and parent.get('replication')
                            and parent['status'] in ('review', 'stopped', 'completed'))
                row = parent or (self.scoped(project, data['id']) if data.get('id') else self.draft(project, spec))
                require((parent or row['status'] in ('draft','review')) and (not row['agent'] or row['spec']==spec),
                        'Review the original proposal or start a new plan.')
                require(row.get('proposedStudy', review['study']) == review['study'],
                        'Open the saved cases for this proposal.')
                if row.get('replication'):
                    require(all(spec[field] == row['spec'][field] for field in ('metric', 'axis', 'reference', 'values')),
                            'Keep the publication and observable linked. Create a new replication draft to change the cases.')
                self.bind_reference(row, review)
                if parent:
                    row = self.draft(project, spec, replication=parent['replication'])
                    row['revisionOf'] = parent['id']
                row.update(study=review['study'], review=review, approval=digest([ident,spec,review]), status='review', spec=spec)
                return self.public(self.save(row, 'reviewed'))
            row = self.scoped(project, data.get('id'))
            if action == 'approve':
                require(row['status']=='review' and data.get('approval') == row['approval'])
                review = self.review(project, row['study'], row['review']['revision'], row['spec'])
                self.bind_reference(row, review)
                require(digest([ident,row['spec'],review]) == row['approval'], 'Preflight changed. Review the study again.')
                require(not any(r.get('study')==row['study'] and r['status'] in ACTIVE for r in self.rows(project)),
                        'An approved plan already exists for this study.')
                row.update(status='running', started=time.time())
                return self.public(self.save(row, 'approved'))
            require(set(data) <= {'action','id','warnings'})
            return self.public(self.control(row, action, data.get('warnings')))

    def control(self, row, action, warnings=None):
        require(action in ('pause','resume','stop') and row['status'] in ACTIVE)
        if action == 'stop':
            row.update(status='stopping', reason='user-stop')
        elif action == 'pause':
            require(row['status']=='running')
            row.update(status='paused', reason='paused')
        else:
            require(row['status']=='paused' and time.time() < row['started']+row['spec']['durationSeconds'])
            require(self.unchanged(row))
            # The visible warning set can change while a second tab is open.
            # A click must not acknowledge any newly finished calculation.
            warned = [a['manifestSha256'] for a in row['attempts'] if a.get('warning')]
            needs_review = row.get('reason') == 'review-warnings'
            require((warned and warnings == warned) if needs_review else warnings is None,
                    'The warning list changed. Review the latest results before continuing.')
            review = self.review(row['project'], row['study'], row['review']['revision'], row['spec'])
            self.bind_reference(row, review)
            require(review == row['review'], 'Preflight changed. Stop and review a new plan.')
            if needs_review:
                row['acknowledged'] = warned
                self.save(row, 'acknowledged-collection-only')
            row.update(status='running', reason='')
        return self.save(row, action)

    def agent(self, agent, project, data):
        action=data.get('action')
        require(isinstance(action, str) and action in AGENT_ACTIONS)
        extra = {'spec', 'requestId'} if action=='study_propose' else {'spec'} if action=='study_validate' else {'id'}
        require(set(data) == {'agent', 'project', 'action'} | extra)
        with self.lock:
            if action == 'study_validate':
                validate(data.get('spec'))
                return {'valid':True, 'requiresDesktopReview':True}
            if action == 'study_propose':
                require(identifier(data.get('requestId')))
                row=self.draft(project, data.get('spec'), agent, data['requestId'])
            else:
                row=self.scoped(project, data.get('id'))
                require(row['agent']==agent)
                if action in ('study_pause','study_stop'):
                    row=self.control(row, action[6:])
            summary={k:row[k] for k in ('id','status','reason') if k in row}
            if action == 'study_results':
                summary['analysis']=row['analysis']
                summary['unit']=UNITS[row['spec']['metric']]
                summary['results']=[{k:r[k] for k in ('index','value','state','warning','diagnostic','count') if k in r}
                                    for r in row['attempts']]
            return summary

    def launch(self, row):
        index = len(row['attempts'])
        case = row['review']['cases'][index]
        project, target = row['project'], case['target']
        key, receipt = attempt_key(row, index)
        payload = {'revision': row['review']['revision'], 'targets': [target], 'rerun': [target],
                   'compilerSha256': case['compilerSha256'], 'idempotencyKey': key}
        plan, graph = self.workflow.plan(self.owner, project, payload)
        require(not plan['errors'] and digest([plan, graph]) == case['hash'], 'Approved input changed.')
        require(list(self.evidence.identity(project)) == row['identity'])
        now = time.time()
        if not row['started'] <= now < row['started'] + row['spec']['durationSeconds']:
            return self.finish(row, 'duration-limit')
        # Commit the only possible receipt before dispatch. A crash on either
        # side of start() can never cause a fresh key or an unreviewed retry.
        intent = {'index': index, 'runId': receipt, 'x': case['x'], 'state': 'pending', 'at': now}
        row['attempts'].append(intent)
        self.save(row, 'reserved')
        self.workflow.start(self.owner, project, {**payload, 'reviewedPlan': plan, 'reviewedWorkflow': graph})
        intent['state'] = 'queued'
        self.save(row, 'submitted')

    def finish(self, row, reason):
        pending = any(a['state'] in ('pending', 'queued', 'running') for a in row['attempts'])
        complete = reason in ('within-tolerance', 'cases-complete', 'job-limit', 'collected-with-warnings')
        status = 'stopping' if pending else 'completed' if complete else 'stopped'
        if row.get('reason') != reason or row['status'] != status:
            row.update(status=status, reason=reason)
            self.save(row, reason)

    def reconcile(self, row, attempt):
        project, receipt = row['project'], attempt['runId']
        case = row['review']['cases'][attempt['index']]
        run = self.services.get_item(self.owner, 'PROJECT_RUN', receipt)
        if not run:
            # No proof of acceptance. Retain the intention and require review.
            attempt.update(state='interrupted', diagnostic='NO_RECEIPT')
            self.save(row, 'interrupted')
            return
        require(run['projectId'] == project and run['targets'] == [case['target']])
        if row['status'] == 'stopping' and case['target'] not in run.get('cancelRequests', []):
            self.workflow.cancel(self.owner, project, receipt, {})
        self.workflow.advance(self.owner, project, receipt)
        view = self.workflow.get_run(self.owner, project, receipt)['run']
        current = next((a for a in view['attempts'] if a['nodeId'] == case['target']), {})
        state = current.get('status')
        if state in ('completed', 'failed', 'cancelled', 'blocked') or view['status'] in ('failed', 'cancelled'):
            attempt.update(state='failed', ended=time.time())
            if current.get('jobId'):
                attempt['jobId'] = current['jobId']
            if state == 'completed' and current.get('jobKind') == ('MD_SIMULATION' if case['kind']=='md' else 'CALCULATION'):
                job = self.services.get_item(self.owner, current['jobKind'], current['jobId'])
                sample = (job and job.get('projectId') == project and job.get('status') == 'COMPLETED'
                          and observation(self.services, job, case['kind'], study={**row['spec'], **case}))
                if not sample:
                    attempt['diagnostic'] = 'UNVERIFIED_RESULT'
                elif any(a.get('invariantSha256') and a['invariantSha256'] != sample['invariantSha256']
                         for a in row['attempts']):
                    attempt['diagnostic'] = 'INCOMPATIBLE_INPUT'
                elif row['spec']['axis'] == 'velocity-seed' and sample.get('seed') != attempt['x']:
                    attempt['diagnostic'] = 'SEED_MISMATCH'
                else:
                    attempt.update(state='verified', **sample)
            elif state == 'cancelled':
                attempt['state'] = 'cancelled'
            else:
                attempt['diagnostic'] = classify_scientific_failure(str(current.get('error', '')))
            self.save(row, attempt['state'])
        elif state in ('running', 'queued') and attempt['state'] != state:
            attempt.update(state=state, jobId=current.get('jobId'))
            self.save(row, state)

    def advance(self, row):
        spec, attempts = row['spec'], row['attempts']
        now = time.time()
        if row['status'] != 'stopping':
            if now < row['started'] or now >= row['started'] + spec['durationSeconds']:
                self.finish(row, 'duration-limit')
            elif any(a['state'] in ('pending','queued','running') and now >= a['at'] + spec['wallSeconds']
                     for a in attempts):
                self.finish(row, 'wall-limit')
            elif not self.unchanged(row):
                self.finish(row, 'review-required')
            else:
                try:
                    require(list(self.evidence.identity(row['project'])) == row['identity'])
                except ApiError:
                    self.finish(row, 'access-revoked')
        for attempt in attempts:
            if attempt['state'] in ('pending','queued','running'):
                self.reconcile(row, attempt)
        if row['status'] in ('stopping', 'stopped'):
            return self.finish(row, row['reason'])
        if any(a['state'] in ('interrupted','failed','cancelled') for a in attempts):
            return self.finish(row, 'case-failed')
        verified = [a for a in attempts if a['state'] == 'verified']
        if verified:
            analysis = evaluate(spec['axis'], verified, spec['tolerance'], row['review']['cases'][0].get('referenceCell'))
            if row['analysis'] != analysis:
                row['analysis'] = analysis
                self.save(row, analysis['status'])
            if analysis['status'] == 'review-warnings':
                if len(verified) == spec['maxJobs']:
                    return self.finish(row, 'collected-with-warnings')
                if any(a.get('warning') and a['manifestSha256'] not in row.get('acknowledged', []) for a in verified):
                    if row.get('reason') != 'review-warnings':
                        row.update(status='paused', reason='review-warnings')
                        self.save(row, 'review-warnings')
                    return
            elif analysis['status'] not in ('recorded', 'outside-tolerance'):
                return self.finish(row, analysis['status'])
        if len(verified) == spec['maxJobs']:
            return self.finish(row, 'cases-complete' if len(verified) == len(spec['values']) else 'job-limit')
        # Only one new submission per tick. Quantities reserved at approval
        # assume every permitted job consumes its entire wall allocation.
        if (row['status'] == 'running' and len(attempts) < spec['maxJobs']
                and len(attempts) - len(verified) < spec['maxParallel']):
            self.launch(row)

    def tick(self):
        with self.lock:
            for row in self.rows():
                if row.get('status') not in ACTIVE:
                    continue
                try:
                    self.advance(row)
                except (ApiError, KeyError, ValueError, TypeError, OSError):
                    # Never schedule past a changed approval, failed dispatch
                    # or unverifiable receipt. Later ticks drain pending work.
                    self.finish(row, row.get('reason') if row['status']=='stopping' else 'review-required')
