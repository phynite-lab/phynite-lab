import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { ProjectWorkflow } from '../lib/project-workflow.ts';
import { attachMaterial, readMaterialFile, sortedMaterials, unpackMaterial } from '../lib/research-materials.ts';

const source = '\uFEFF2\r\nLattice="5.43 0 0 0 5.43 0 0 0 5.43" pbc="T F T"\r\nSi 0 0 0\r\nSi 1.3575 1.3575 1.3575\r\n';
const material = { id: 'str_sample', name: 'Unit cell', formula: 'Si', atomCount: 2, status: 'READY', createdAt: '', updatedAt: '2026-01-02', spaceGroup: '', projectId: 'pr_sample', sha256: '1'.repeat(64), source: 'Local file',
  project: { name: 'Thin films', id: 'pr_sample', href: '/projects/pr_sample' } };

test('material import retains source bytes, checksum, atom positions and periodic axes', async () => {
  const review = await readMaterialFile(new File([source], 'unit-cell.xyz'));
  assert.equal(review.source.content, source);
  assert.equal(review.source.sha256, createHash('sha256').update(source).digest('hex'));
  const input = { structure: review.payload, text: null, filename: 'structure.json', sha256: material.sha256 };
  const parsed = unpackMaterial(input, material.sha256);
  assert.deepEqual(parsed.lattice.periodic, [true, false, true]);
  assert.equal(parsed.atoms[1].x, .25);
  assert.equal(parsed.source.content, source);
  assert.equal(parsed.source.filename, 'unit-cell.xyz');
  assert.throws(() => unpackMaterial(input, '0'.repeat(64)), /checksum/);
  await assert.rejects(readMaterialFile(new File(['wrong'], 'invalid.xyz')), /atom count/);
});

test('materials filter by formula or project and sort atom counts numerically', () => {
  const rows = [{ ...material, id: 'str_10', formula: 'C', atomCount: 10 }, material];
  assert.deepEqual(sortedMaterials(rows, 'si', { key: 'name', descending: false }), [material]);
  assert.deepEqual(sortedMaterials(rows, 'films', { key: 'atomCount', descending: false }), [material, rows[0]]);
  assert.equal(rows[0].atomCount, 10);
});

test('attaching a structure adds only one matching local reference and preserves the rest of the workflow', () => {
  const workflow: ProjectWorkflow = { version: 1, projectId: material.projectId, nodes: [], edges: [], groups: [] };
  const next = attachMaterial(workflow, material, material.sha256);
  assert.deepEqual(next.nodes[0].resources, [{ kind: 'structure', id: material.id, sha256: material.sha256 }]);
  assert.equal(workflow.nodes.length, 0);
  assert.equal(attachMaterial(next, material, material.sha256), next);
  assert.throws(() => attachMaterial(next, material, 'bad'), /checksum/);
  assert.throws(() => attachMaterial(next, { ...material, projectId: 'other' }, material.sha256), /project/);
});
