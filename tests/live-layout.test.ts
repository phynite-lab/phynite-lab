import { test } from 'node:test';
import assert from 'node:assert/strict';
import { layoutRevision, moveNode, projectLayout, reconcilePositions, topology } from '../lib/live-layout.ts';
import type { ProjectWorkflow } from '../lib/project-workflow.ts';

const original: ProjectWorkflow = {
  version: 1, projectId: 'private', groups: [],
  nodes: [
    { id: 'private-1', name: 'Secret structure', kind: 'structure', configuration: { formula: 'Si' }, position: { x: 8, y: 1 }, resources: [{ kind: 'structure', id: 'unit-cell', sha256: 'private' }] },
    { id: 'private-2', name: 'Private solver', kind: 'scf', configuration: { cutoff: 75 }, position: { x: 50, y: -4 }, resources: [] },
  ],
  edges: [{ id: 'private-3', source: 'private-1', target: 'private-2', port: 'structure' }],
};

test('live canvas projects only the team layout including an empty project', () => {
  assert.deepEqual(projectLayout(original), { type: 'layout', nodes: [{ x: 8, y: 1 }, { x: 50, y: -4 }], edges: [[0, 1]] });
  assert.deepEqual(projectLayout({ ...original, nodes: [], edges: [] }), { type: 'layout', nodes: [], edges: [] });
  assert.equal(projectLayout({ ...original, nodes: [] }), null);
  assert.equal(projectLayout({ ...original, nodes: original.nodes.slice(1) }), null);
  assert.equal(projectLayout({ ...original, edges: Array(1025).fill(original.edges[0]) }), null);
});

test('team movements are incremental and preserve local scientific changes', () => {
  const base = topology(original);
  const current = structuredClone(original);
  current.nodes[1].configuration.cutoff = 90;
  const moved = { x: 27, y: 7, configuration: { formula: 'remote' } };
  const updated = moveNode(base, current, 0, moved)!;
  assert.deepEqual(updated.nodes[0].position, { x: 27, y: 7 });
  assert.equal(updated.nodes[0].configuration, current.nodes[0].configuration);
  assert.equal(updated.nodes[1].configuration.cutoff, 90);
  assert.equal(updated.edges, current.edges);
  assert.equal(updated.nodes[0].resources, current.nodes[0].resources);
  assert.equal(current.nodes[0].position.x, 8);
  assert.equal(moveNode(base, updated, 1, { x: 1, y: 9 })!.nodes[0], updated.nodes[0]);
  assert.equal(moveNode(base, current, 1, { x: Infinity, y: 7 }), null);
  assert.equal(moveNode(base, current, 2, moved), null);
  assert.equal(moveNode(base, { ...current, projectId: 'other' }, 0, moved), null);
  assert.equal(moveNode(base, { ...current, edges: [] }, 0, moved), null);
  assert.equal(moveNode(base, { ...current, nodes: [...current.nodes].reverse() }, 0, moved), null);
});

test('a returning editor reuses the topology revision and keeps offline team movements', async () => {
  const identity = topology(original);
  const revision = await layoutRevision(identity);
  assert.match(revision, /^[0-9a-f]{32}$/);
  const sent = projectLayout(original)!;
  const incoming = structuredClone(sent);
  incoming.nodes[0] = { x: 101, y: 202 };
  incoming.nodes[1] = { x: 131, y: 232 };
  const current = structuredClone(original);
  current.nodes[1].position.x = 135;
  current.nodes[0].configuration.formula = 'GaN';
  assert.equal(await layoutRevision(topology(current)), revision);
  const next = reconcilePositions(identity, sent, incoming, current)!;
  assert.deepEqual(next.nodes[0].position, incoming.nodes[0]);
  assert.equal(next.nodes[0].configuration.formula, 'GaN');
  assert.equal(next.nodes[1], current.nodes[1]);
  assert.equal(next.edges, current.edges);
  assert.equal(reconcilePositions(identity, sent, { ...incoming, edges: [] }, current), null);
  assert.equal(reconcilePositions(identity, sent, { ...incoming, nodes: [] }, current), null);
  const changed = { ...current, nodes:[...current.nodes].reverse() };
  assert.notEqual(await layoutRevision(topology(changed)), revision);
  assert.equal(reconcilePositions(identity, sent, incoming, changed), null);
});
