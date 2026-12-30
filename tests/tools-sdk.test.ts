import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { previewConversion, toolManifestLimit, validateToolManifest, type ToolManifest } from '../lib/tools-sdk.ts';

const source = readFileSync(new URL('../examples/tools/energy.json', import.meta.url), 'utf8');
const example: ToolManifest = JSON.parse(source);

test('the sample is a declarative scalar converter with independent input and output units', () => {
  assert.deepEqual(validateToolManifest(source), { ok: true, manifest: example });
  const escaped = { ...example, name: 'Energy "shift": ΔE' };
  assert.deepEqual(validateToolManifest(JSON.stringify(escaped)), { ok: true, manifest: escaped });
  assert.equal(previewConversion('0.125', 'eV/atom', 'meV/atom'), '125');
  assert.equal(previewConversion('125', 'meV/atom', 'eV/atom'), '0.125');
  assert.equal(previewConversion('-1.5e-4', 'eV/atom', 'meV/atom'), '-0.15');
  assert.equal(previewConversion('0.00000000000000000001', 'eV', 'meV'), '0.00000000000000001');
  assert.equal(previewConversion('3.14159265358979323846', 'meV', 'eV'), '0.00314159265358979323846');
  assert.equal(previewConversion('1', 'eV/atom', 'meV'), null);
  assert.equal(previewConversion('2', 'meV', 'meV'), null);
  for (const invalid of ['', '.', '1e1000', '1 + 2', '3.2eV', 'NaN', 'Infinity', '0xff', '1'.repeat(49)]) {
    assert.equal(previewConversion(invalid, 'eV', 'meV'), null);
  }
});

test('invalid metadata, permissions, ports and mismatched quantities cannot enter the preview', () => {
  const input = example.inputs[0];
  const output = example.outputs[0];
  for (const patch of [
    { schema: 'phynite-tool-v2' }, { publisher: 'phynite', id: 'phynite.example' },
    { id: 'example-lab.other.thing' }, { publisher: 'other' }, { name: '<svg>' }, { name: 'abc\nxyz' },
    { name: 'x'.repeat(65) }, { version: '1.0' }, { version: '01.1.0' }, { version: [1, 2, 3] },
    { target: 'hpc' }, { capability: 'execute' }, { command: 'anything' }, { permissions: [] }, { url: 'file:example' },
    { inputs: [] }, { inputs: [null] }, { outputs: [output, output] }, { outputs: [input] },
    { inputs: [{ ...input, type: 'string' }] }, { inputs: [{ ...input, extra: {} }] },
    { outputs: [{ ...output, id: input.id }] }, { outputs: [{ ...output, unit: 'meV' }] },
    { outputs: [{ ...output, unit: 'eV/atom' }] }, { outputs: [{ ...output, unit: '__proto__' }] },
  ]) {
    assert.equal(validateToolManifest(JSON.stringify({ ...example, ...patch })).ok, false, JSON.stringify(patch));
  }
});

test('strict JSON rejects duplicate or inherited keys and enforces UTF-8 byte limits', () => {
  for (const invalid of [
    '', 'null', '[{}]', '[]', '{}', '{',
    source.replace('{', '{"__proto__":{},'),
    source.replace('{', '{"target":"remote",'),
    source.replace('{', '{"\\u0069d":"duplicate",'),
    source.replace('"unit":', '"unit":"other","unit":'),
  ]) assert.equal(validateToolManifest(invalid).ok, false);
  assert.deepEqual(validateToolManifest('ø'.repeat(toolManifestLimit / 2 + 1)), { ok: false, issue: 'size' });
  assert.equal(validateToolManifest(source.padEnd(toolManifestLimit)).ok, true);
});
