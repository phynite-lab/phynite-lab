import assert from 'node:assert/strict';
import test from 'node:test';
import { assignProjectCategories, categoryProjects, categoryStorageKey, parseProjectCategories } from '../lib/project-categories.ts';
import { listProjects, normalizeProjectColor, projectColor, projectColors, projectMethods, selectProject, setProjectColor } from '../lib/project-list.ts';

const rows = [
  { key: 'a', name: 'Study 2', description: 'Defect', primaryFormula: 'Si', method: 'DFT', activity: 'Queued', active: true, compute: 'HPC', updatedAt: '2026-12-30T05:20:00Z' },
  { key: 'b', name: 'Study 12', description: '', primaryFormula: 'Ar', method: 'MD', activity: 'Completed', active: false, compute: 'Local', updatedAt: '2026-12-30T06:00:00+02:00' },
  { key: 'c', name: 'Blank', description: '', method: '', activity: 'Draft', active: false, compute: '', updatedAt: '2026-12-28T12:00:00Z' },
];

test('sort project fields, keep missing values last and pinned rows first', () => {
  for (const column of ['updated', 'material', 'name', 'activity', 'compute', 'method'] as const) {
    const sorted = listProjects(rows, '', [], { column, descending: column === 'updated' });
    if (column === 'updated') assert.equal(sorted[0].key, 'a');
    if (column === 'name') assert.deepEqual(sorted.map(x => x.key), ['c', 'a', 'b']);
    if (['method', 'material', 'compute'].includes(column)) assert.equal(sorted.at(-1)?.key, 'c');
    assert.equal(listProjects(rows, '', ['b'], { column, descending: true })[0].key, 'b');
  }
});

test('search active runs and mixed-method projects without guessing draft engines', () => {
  const order = { column: 'name', descending: false } as const;
  assert.deepEqual(listProjects(rows, 'Queued', [], order), [rows[0]]);
  assert.deepEqual(listProjects(rows, 'md', [], order), [rows[1]]);
  assert.deepEqual(listProjects(rows, 'defect', [], order), [rows[0]]);
  assert.equal(projectMethods({ tags: ['MD', 'QE', 'LAMMPS'] }), 'DFT + MD');
  assert.equal(projectMethods({ tags: [] }), '');
});

test('shift selection follows visible order and tolerates removed anchors', () => {
  assert.deepEqual(selectProject(['c', 'a', 'b'], ['b'], 'b', 'c', true), ['b', 'c', 'a']);
  assert.deepEqual(selectProject(['c', 'b'], [], 'a', 'c', true), ['c']);
  assert.deepEqual(selectProject(['b'], ['b'], 'b', 'b', false), []);
});

test('custom categories start empty, stay account-specific and preserve other project memberships', () => {
  assert.deepEqual(parseProjectCategories(null), []);
  assert.deepEqual(parseProjectCategories('invalid'), []);
  assert.deepEqual(parseProjectCategories('[{},{"id":"ok","name":"test","projectIds":[42]}]'), []);
  assert.notEqual(categoryStorageKey('me', 'team'), categoryStorageKey('me', 'other'));
  assert.notEqual(categoryStorageKey('me', 'team'), categoryStorageKey('you', 'team'));
  const initial = [{ id: 'x', name: 'Catalysis', projectIds: ['other'] }, { id: 'y', name: '2026', projectIds: [] }];
  const categories = assignProjectCategories(initial, 'remote', ['x', 'y']);
  assert.deepEqual(parseProjectCategories(JSON.stringify(categories)), categories);
  const items = rows.map(row => ({ ...row, id: row.key, remoteId: row.key === 'b' ? 'remote' : undefined }));
  const grouped = categoryProjects(items, categories);
  assert.deepEqual(grouped.map(row => row.categoryNames), [[], ['Catalysis', '2026'], []]);
  assert.deepEqual(categoryProjects(items, categories, categories[0]), [grouped[1]]);
  assert.deepEqual(listProjects(grouped, 'catalysis', [], { column:'name', descending:false }), [grouped[1]]);
  assert.deepEqual(assignProjectCategories(categories, 'remote', []), initial);
});

test('project colors support the entire RGB range and read legacy swatches', () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const storage = new Map([['phynite:project-color:owner:abc', projectColors[2]]]);
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: (key: string) => storage.get(key), setItem: (key: string, value: string) => storage.set(key, value),
  } } });
  try {
    assert.equal(projectColor('owner', 'abc'), projectColors[2]);
    for (const hex of ['#000000', '#ffffff', '012aEF', '#FE1234']) {
      setProjectColor('owner', 'abc', hex);
      assert.equal(projectColor('owner', 'abc'), '#' + hex.replace('#', '').toUpperCase());
    }
    for (const invalid of ['#def', '##345678', 'blue', '#12345678', 'url(test)']) {
      assert.equal(normalizeProjectColor(invalid), null);
      assert.throws(() => setProjectColor('owner', 'abc', invalid));
    }
    assert.equal(projectColor('owner', 'abc'), '#FE1234');
    assert.ok(projectColors.includes(projectColor('another', 'abc')));
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});
