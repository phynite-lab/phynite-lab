import assert from 'node:assert/strict';
import test from 'node:test';
import { listProjects, projectMethods, selectProject } from '../lib/project-list.ts';

const rows = [
  { key: 'a', name: 'Study 2', description: 'Defect', primaryFormula: 'Si', method: 'DFT', activity: 'Queued', active: true, compute: 'HPC', updatedAt: '2026-12-30T05:20:00Z' },
  { key: 'b', name: 'Study 12', description: '', primaryFormula: 'Ar', method: 'MD', activity: 'Completed', active: false, compute: 'Local', updatedAt: '2026-12-30T06:00:00+02:00' },
  { key: 'c', name: 'Blank', description: '', method: '', activity: 'Draft', active: false, compute: '', updatedAt: '2026-12-28T12:00:00Z' },
];

test('sort project fields, keep missing values last and pinned rows first', () => {
  for (const column of ['updated', 'material', 'name', 'activity', 'compute', 'method'] as const) {
    const sorted = listProjects(rows, 'all', '', [], { column, descending: column === 'updated' });
    if (column === 'updated') assert.equal(sorted[0].key, 'a');
    if (column === 'name') assert.deepEqual(sorted.map(x => x.key), ['c', 'a', 'b']);
    if (['method', 'material', 'compute'].includes(column)) assert.equal(sorted.at(-1)?.key, 'c');
    assert.equal(listProjects(rows, 'all', '', ['b'], { column, descending: true })[0].key, 'b');
  }
});

test('search active runs and mixed-method projects without guessing draft engines', () => {
  const order = { column: 'name', descending: false } as const;
  assert.deepEqual(listProjects(rows, 'active', 'Si', [], order), [rows[0]]);
  assert.deepEqual(listProjects(rows, 'md', 'si', [], order), []);
  assert.deepEqual(listProjects(rows, 'dft', 'defect', [], order), [rows[0]]);
  assert.equal(projectMethods({ tags: ['MD', 'QE', 'LAMMPS'] }), 'DFT + MD');
  assert.equal(projectMethods({ tags: [] }), '');
});

test('shift selection follows visible order and tolerates removed anchors', () => {
  assert.deepEqual(selectProject(['c', 'a', 'b'], ['b'], 'b', 'c', true), ['b', 'c', 'a']);
  assert.deepEqual(selectProject(['c', 'b'], [], 'a', 'c', true), ['c']);
  assert.deepEqual(selectProject(['b'], ['b'], 'b', 'b', false), []);
});
