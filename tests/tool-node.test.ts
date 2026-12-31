import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { validateToolManifest } from '../lib/tools-sdk.ts';
import { executeToolNode, inspectToolGraph, readNodeTool, sourceHash } from '../lib/tool-node.ts';
import { runLocalTools } from '../lib/tools-sdk-run.ts';
import { copyWorkflowNodes, emptyProjectWorkflow, parseWorkflowClipboard, workflowFingerprints } from '../lib/project-workflow.ts';
import { parseStructureText } from '../lib/structure-parsers.ts';

const example = (id: string) => readFileSync(new URL('../examples/tools/' + id + '.json', import.meta.url), 'utf8');
const source = example('energy-window');
const sample = JSON.parse(source);
const config = (text = source) => ({ source: text, sha256: sourceHash(text), scalar: '0.125', values: {} });
const node = (id: string, text: string) => ({ id, name: id, kind: 'tool' as const, resources: [],
  position: { x: 0, y: 0 }, configuration: { source: text, sha256: sourceHash(text), values: {} } });

test('Studio v2 uses exact decimals and independent display units in both execution paths', async () => {
  const values = { reference: 125, tolerance: 0.1, display: 'eV' };
  const input = { ...config(), scalar: '0.1251', values };
  const result = executeToolNode(input);
  const offline = await runLocalTools([source], { format: 'scalar', text: input.scalar }, [values]);
  assert.equal(result.manifestSha256, createHash('sha256').update(source).digest('hex'));
  assert.equal(result.value, '125.1');
  assert.equal(result.display, input.scalar);
  assert.equal(result.comparison?.withinTolerance, true);
  assert.deepEqual(result.comparison, offline.steps[0].comparison);
  assert.equal(executeToolNode({ ...input, scalar: '0.12510000000000000001' }).comparison?.withinTolerance, false);
  const hidden = executeToolNode({ ...input, values: { ...values, compare: false } });
  assert.deepEqual(hidden.parameters, { compare: false, display: 'eV' });
  assert.equal(hidden.comparison, undefined);
});

test('manifest rejects duplicate keys, invalid bindings, conditions and unsupported host versions', async () => {
  const [toggle, ref, tol, unit] = sample.fields;
  for (const fields of [[toggle, toggle], [{ ...toggle, id: 'constructor' }], [{ ...toggle, binding: 'script' }],
    [toggle, ref], [toggle, { ...ref, visibleWhen: { field: 'compare', equals: 'true' } }, tol],
    [toggle, ref, { ...tol, default: 0 }], [{ ...unit, options: ['K', 'meV'] }], [{ ...unit, options: ['meV', 'meV'] }]]) {
    assert.equal(validateToolManifest(JSON.stringify({ ...sample, fields })).ok, false);
  }
  assert.equal(validateToolManifest(source.replace('"label":', '"label": "duplicate", "lab\\u0065l":')).ok, false);
  assert.throws(() => readNodeTool({ ...config(), source: source.trim() }), /SHA-256/);
  const future = JSON.stringify({ ...sample, minAppVersion: '999.1.0' });
  assert.throws(() => readNodeTool(config(future)), /Update/);
  await assert.rejects(() => runLocalTools([future], { format: 'scalar', text: '1' }), /manifest/);
});

test('integer, text and dropdown survive copying and are fingerprinted as user inputs', async () => {
  const text = JSON.stringify({ ...sample, fields: [
    { type: 'integer', id: 'count', label: 'Count', min: 1, max: 6, required: true },
    { type: 'text', id: 'result', label: 'Sample name', required: true },
    { type: 'select', id: 'binding', label: 'Phase', required: false, options: ['BCC','FCC'] },
  ] });
  const values = { count: 3, result: 'Si', binding: 'FCC' };
  assert.deepEqual(executeToolNode({ ...config(text), values }).parameters, values);
  const invalid: Record<string, number | string | boolean>[] = [{ count: 3.1 }, { count: 0 }, { count: 7 }, { binding: 'other' }, { result: '<tag>' }, { extra: false }];
  for (const bad of invalid) {
    assert.throws(() => executeToolNode({ ...config(text), values: { ...values, ...bad } }), /parameter/);
  }
  assert.throws(() => executeToolNode(config(text)), /Required/);
  const graph = emptyProjectWorkflow('project');
  graph.nodes = [{ ...node('energy', text), configuration: { ...config(text), values } }];
  const first = await workflowFingerprints(graph);
  const clipboard = parseWorkflowClipboard(copyWorkflowNodes(graph, ['energy'], 1));
  assert.deepEqual(clipboard.nodes[0].configuration.values, values);
  graph.nodes[0].position.x = 40;
  assert.deepEqual(await workflowFingerprints(graph), first);
  values.count = 4;
  assert.notDeepEqual(await workflowFingerprints(graph), first);
});

test('v1 cells chain into a scalar conversion, incompatible tools and unordered atom counts fail closed', () => {
  const cell = node('cell', example('cell-volume')), convert = node('convert', example('volume-scale'));
  const edge = { source: cell.id, target: convert.id, port: 'scalar' };
  assert.deepEqual(inspectToolGraph([cell, convert], [{ source: 'input', target: 'cell', port: 'structure' }, edge], true), [{ id:'cell' }, { id:'convert' }]);
  assert.throws(() => inspectToolGraph([cell, node('convert', source)], [edge], true), /units/);
  const structure = parseStructureText('Si\n1\n2 0 0\n0 3 0\n0 0 4\nSi\n1\nDirect\n0 0 0\n', 'POSCAR');
  const volume = executeToolNode(cell.configuration, null, structure);
  assert.equal(executeToolNode(convert.configuration, volume).value, '0.024');
  assert.throws(() => executeToolNode(config(), volume), /unit/);
  structure.atoms[0].occupancy = 0.5;
  for (const id of ['number-density', 'volume-per-atom']) {
    assert.throws(() => executeToolNode(node(id, example(id)).configuration, null, structure), /ordered/);
  }
  assert.equal(executeToolNode(cell.configuration, null, structure).value, '24');
});
