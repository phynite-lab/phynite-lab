import assert from 'node:assert/strict';
import test from 'node:test';
import { activityRuns } from '../lib/research-activity.ts';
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
