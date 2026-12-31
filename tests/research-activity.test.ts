import assert from 'node:assert/strict';
import test from 'node:test';
import { activityRuns } from '../lib/research-activity.ts';
import { activityPhase, parseDispatch } from '../lib/scheduler-reading.ts';
import type { StudioProjectItem } from '../lib/project-navigation';

const createdAt = '2026-12-28T15:00:00Z';
const updatedAt = '2026-12-28T15:03:00Z';
const project: StudioProjectItem = {
  key: 'md:project', id: 'local', remoteId: 'project', kind: 'dft', name: 'Project', tags: ['QE'],
  description: '', href: '/projects/project', structures: [], updatedAt, lastOpenedAt: updatedAt,
  latestRun: { id: 'job', kind: 'CALCULATION', status: 'RUNNING', createdAt, updatedAt, compute: 'hpc' },
};
const receipt = { id: 'job', projectId: 'project', name: 'Job', calculationType: 'DFT', status: 'RUNNING', computeTarget: 'personal', createdAt };

test('active jobs appear once and only a matching job can supply the HPC target', () => {
  const rows = activityRuns([project], { recentRuns: [receipt, { ...receipt, id: 'older', status: 'FAILED' }], activeRuns: [receipt] });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].computer, 'hpc');
  assert.equal(rows[0].project?.id, 'local');
  assert.equal(rows[0].updated, updatedAt);
  assert.equal(rows[1].computer, undefined);
});

test('fresh receipts supersede cached summaries and exclude drafts', () => {
  const completedAt = '2026-12-28T15:07:00Z';
  const rows = activityRuns([project], {
    recentRuns: [{ ...receipt, status: 'COMPLETED', completedAt }, { ...receipt, id: 'draft', status: 'DRAFT' }],
    activeRuns: [],
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].status, 'COMPLETED');
  assert.equal(rows[0].updated, completedAt);
  assert.equal(activityRuns([project], { activeRuns: [], recentRuns: [] }).length, 0);
  assert.equal(activityRuns([project], null)[0].id, 'job');
});


test('HPC leases use the latest scheduler reading without implying solver success', () => {
  const phase = (state:string,phase:string,extra:Record<string,string>={}) => {
    const event = { state,phase,...extra };
    return {...receipt, ...parseDispatch({scheduler:'slurm',schedulerStatus:{
      scheduler:'slurm',jobId:'123',observedAt:updatedAt, ...event,history:[{...event,at:updatedAt, private:'secret'}],
      hostname:'secret',log:'secret'
    }})};
  };
  const waiting = phase('PENDING','waiting',{reason:'priority'});
  assert.equal(activityPhase(waiting,updatedAt),'QUEUED');
  assert.equal(activityPhase(waiting,'2026-12-28T15:05:01Z'),'STALE');
  assert.equal(activityPhase(waiting),'UNKNOWN');
  assert.equal(activityPhase({...receipt,scheduler:'pbs'},updatedAt),'AWAITING');
  assert.equal(activityPhase(phase('COMPLETED','exited',{exitCode:'0'}),updatedAt),'VERIFYING');
  assert.equal(activityPhase(phase('COMPLETED','exited',{exitCode:'0:9'}),updatedAt),'REVIEW');
  assert.equal(activityPhase(phase('COMPLETED','exited'),updatedAt),'REVIEW');
  assert.equal(activityPhase(phase('SUSPENDED','held'),updatedAt),'HELD');
  assert.equal(activityPhase({...waiting,status:'FAILED'},updatedAt),'FAILED');
  assert.equal(JSON.stringify(waiting).includes('secret'),false);
  assert.equal(waiting.schedulerStatus?.history[0].reason,'priority');
  assert.deepEqual(parseDispatch({scheduler:'pbs',schedulerStatus:waiting.schedulerStatus}),{scheduler:'pbs'});
  const [row] = activityRuns([], { recentRuns:[], activeRuns:[waiting] });
  assert.equal(row.computer,'hpc');
  assert.equal(row.updated,updatedAt);
});
