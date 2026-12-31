import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { changeLocalTools, latestToolVersions, localToolStorageKey, parseLocalTools } from '../lib/tools-sdk-registry.ts';
import { executeToolNode } from '../lib/tool-node.ts';
import { runLocalTools, toolInputLimit } from '../lib/tools-sdk-run.ts';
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
    { schema: 'phynite-tool-v1' }, { publisher: 'phynite', id: 'phynite.example' },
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

const fixture = (name: string) => readFileSync(new URL('../examples/tools/' + name + '.json', import.meta.url), 'utf8');
const volume = fixture('cell-volume');
const density = fixture('number-density');
const scale = fixture('volume-scale');
const perAtom = fixture('volume-per-atom');
const pressure = fixture('pressure');
const sha256 = (content: string) => createHash('sha256').update(content, 'utf8').digest('hex');

test('typed ports keep total, normalized and reciprocal quantities separate', () => {
  for (const manifest of [volume, density, scale, perAtom, pressure]) assert.ok(validateToolManifest(manifest).ok);
  for (const invalid of [
    volume.replace('structure', 'scalar'), density.replace('atoms/Å³', 'Å³/atom'),
    perAtom.replace('Å³/atom', 'Å³'), pressure.replaceAll('GPa', 'nm'),
    scale.replaceAll('nm³', 'nm³/atom'), scale.replace('convert-units', 'cell-volume'),
    volume.replaceAll('example-lab', 'phynitelab'), density.replaceAll('example-lab', 'phynite-lab'),
  ]) assert.equal(validateToolManifest(invalid).ok, false, invalid);
  assert.equal(previewConversion('4.02', 'Å', 'pm'), '402');
  assert.equal(previewConversion('4.02', 'Å', 'nm'), '0.402');
  assert.equal(previewConversion('2', 'ps', 'fs'), '2000');
  assert.equal(previewConversion('0.01', 'atoms/Å³', 'atoms/nm³'), '10');
  assert.equal(previewConversion('1', 'Å³', 'Å³/atom'), null);
  assert.equal(previewConversion('1', 'Å³/atom', 'atoms/Å³'), null);
});

test('library is profile-scoped and preserves original source across explicit version changes', () => {
  assert.notEqual(localToolStorageKey('a/b', 'c'), localToolStorageKey('a', 'b/c'));
  assert.notEqual(localToolStorageKey('a', 'b'), localToolStorageKey('a', 'c'));
  const first = '\uFEFF' + source.replaceAll('\n', '\r\n');
  const second = source.replace('2.0.0', '2.0.1');
  const stored = changeLocalTools(null, { action: 'install', source: first });
  assert.deepEqual(JSON.parse(stored), [{ source: first, enabled: true }]);
  for (const conflict of [first, source, source.replace('Energy', 'Different'), source.replace('"local"', '"local-preview"'), '{}']) {
    assert.throws(() => changeLocalTools(stored, { action: 'install', source: conflict }));
  }
  const updated = changeLocalTools(stored, { action: 'install', source: second });
  const off = changeLocalTools(updated, { action: 'disable', source: first });
  assert.deepEqual(parseLocalTools(off)?.map(item => item.enabled), [false, true]);
  assert.equal(changeLocalTools(off, { action: 'enable', source: first }), updated);
  assert.equal(changeLocalTools(off, { action: 'uninstall', source: second }), changeLocalTools(stored, { action: 'disable', source: first }));
  assert.throws(() => changeLocalTools(stored, { action: 'uninstall', source: second }));
  assert.throws(() => changeLocalTools(null, { action: 'install', source: source.replace('"local"', '"local-preview"') }));
  for (const corrupt of ['{}', '[null]', '[', stored.replace('true', '"true"'), stored.replace('convert-units', 'exec'), stored.replace('enabled', 'entrypoint')]) {
    assert.equal(parseLocalTools(corrupt), null);
    assert.throws(() => changeLocalTools(corrupt, { action: 'install', source }));
  }
});

test('new imports, local runs and CLI accept only v2 while pinned legacy nodes replay byte-for-byte', async t => {
  const { id, name, publisher, inputs, outputs, capability } = example;
  const legacy = '\uFEFF' + JSON.stringify({ schema: 'phynite-tool-v1', id, name, publisher, version: '1.0.0',
    target: 'local', inputs, outputs, capability }) + '\r\n';
  assert.deepEqual(validateToolManifest(legacy), { ok: false, issue: 'schema' });
  assert.throws(() => changeLocalTools(null, { action: 'install', source: legacy }), /Incompatible/);
  await assert.rejects(runLocalTools([legacy], { format: 'scalar', text: '0.125' }), /manifest/);

  const dir = mkdtempSync(join(tmpdir(), 'phynite-tools-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'tool.json');
  const cli = fileURLToPath(new URL('../scripts/validate-tool.mjs', import.meta.url));
  for (const [text, exit] of [[legacy, 1], [source, 0]] as const) {
    writeFileSync(file, text);
    const result = spawnSync(process.execPath, ['--experimental-strip-types', cli, file], { encoding: 'utf8' });
    assert.equal(result.status, exit, result.stderr);
    if (exit === 1) assert.match(result.stderr, /schema/);
  }

  const existing = JSON.stringify([{ source: legacy, enabled: true }]);
  const stored = changeLocalTools(existing, { action: 'install', source });
  const tools = parseLocalTools(stored)!;
  assert.equal(tools[0].source, legacy);
  assert.deepEqual(latestToolVersions(tools), [tools[1]]);
  assert.deepEqual(latestToolVersions([tools[0]], 'manage'), []);
  const result = executeToolNode({ source: tools[0].source, sha256: sha256(legacy), values: {}, scalar: '0.125' });
  assert.equal(result.value, '125');
  assert.equal(result.unit, 'meV/atom');
  assert.equal(result.manifestSha256, sha256(legacy));
  assert.equal(changeLocalTools(stored, { action: 'uninstall', source }), existing);
});

test('one enabled version per ID, ordered numerically and compatible with the current host', () => {
  const versions = ['2.9.8', '2.10.1', '2.10.0', '2.10.2', '3.0.0'].map(version => ({
    source: JSON.stringify({ ...example, version, ...(version === '3.0.0' && { minAppVersion: '99.0.0' }) }),
    enabled: version !== '2.10.2',
  }));
  const tools = parseLocalTools(JSON.stringify([...versions, { source: volume, enabled: true }]))!;
  assert.deepEqual(latestToolVersions(tools), [tools[1], tools[5]]);
  assert.deepEqual(latestToolVersions(tools, 'manage'), [tools[1], tools[5]]);
  assert.throws(() => changeLocalTools(null, { action: 'install', source: tools[4].source }), /Incompatible/);
  tools[1].enabled = false;
  assert.deepEqual(latestToolVersions(tools), [tools[2], tools[5]]);
  for (const tool of tools) tool.enabled = false;
  assert.deepEqual(latestToolVersions(tools), []);
  assert.deepEqual(latestToolVersions(tools.slice(0, 4), 'manage'), [tools[3]]);
});

test('all bundled tool examples install directly as v2', () => {
  const dir = new URL('../examples/tools/', import.meta.url);
  let stored = '';
  for (const file of readdirSync(dir).filter(file => file.endsWith('.json'))) {
    const source = readFileSync(new URL(file, dir), 'utf8');
    assert.equal(JSON.parse(source).schema, 'phynite-tool-v2');
    stored = changeLocalTools(stored || null, { action: 'install', source });
  }
  const tools = parseLocalTools(stored)!;
  assert.ok(tools.length > 0);
  assert.deepEqual(latestToolVersions(tools), tools);
});

const poscar = '\uFEFFTest cell\r\n1\r\n3 0 0\r\n1 4 0\r\n1 1 -5\r\nSi\r\n2\r\nDirect\r\n0 0 0\r\n.5 .5 .5\r\n';
const extxyz = '2\nLattice="3 0 0 1 4 0 1 1 5" Properties=species:S:1:pos:R:3 pbc="T T T"\nSi 0 0 0\nSi 1 2 3\n';

test('local runs retain checksums, vectors, exact UTF-8 input and each compatible tool in order', async () => {
  const input = { format: 'POSCAR', text: poscar, fileName: 'POSCAR' } as const;
  const run = await runLocalTools([volume, scale], input);
  assert.deepEqual(run.input, { ...input, sha256: sha256(poscar) });
  assert.deepEqual(run.cell, { volumeAngstrom3: 60, atomCount: 2, vectorsAngstrom: [[3, 0, 0], [1, 4, 0], [1, 1, -5]] });
  assert.deepEqual(run.steps.map(step => [step.value, step.manifest.outputs[0].unit, step.sha256, step.source]),
    [['60', 'Å³', sha256(volume), volume], ['0.06', 'nm³', sha256(scale), scale]]);
  const normalized = await runLocalTools([perAtom], { format: 'EXTXYZ', text: extxyz });
  assert.equal(normalized.steps[0].value, '30');
  const numbered = await runLocalTools([density], input);
  assert.equal(Number(numbered.steps[0].value), 2 / 60);
  const scaled = await runLocalTools([volume], { ...input, text: poscar.replace('cell\r\n1', 'cell\r\n-480') });
  assert.equal(scaled.steps[0].value, '480');
  const scalar = await runLocalTools([pressure], { format: 'scalar', text: '  +2.1234567890123456789e1 ' });
  assert.equal(scalar.steps[0].value, '2.1234567890123456789');
});

test('invalid runs reject incompatible chains, malformed values, synthesized cells and extra frames', async () => {
  const input = { format: 'POSCAR', text: poscar } as const;
  for (const chain of [[], [volume, source], [source, volume], [perAtom, scale], ['{}'], [source.replace('convert-units', 'execute')]]) {
    await assert.rejects(runLocalTools(chain, input));
  }
  await assert.rejects(runLocalTools([volume], { format: 'scalar', text: '1' }));
  await assert.rejects(runLocalTools([pressure], { format: 'scalar', text: '1e900' }));
  await assert.rejects(runLocalTools([pressure], input));
  await assert.rejects(runLocalTools([volume], { ...input, text: poscar.replace('1 1 -5', '1 1 0') }));
  await assert.rejects(runLocalTools([volume], { ...input, text: poscar.padEnd(toolInputLimit + 1) }));
  for (const text of [
    extxyz + extxyz, extxyz.replace(/Lattice="[^"]+"/, ''), extxyz.replace('T T T', 'T T F'),
    extxyz.replace('"T T T"', 'F'), extxyz.replace('species:S:1:pos:R:3', 'species:S:1:force:R:3'),
    extxyz.replace('2\n', '4\n'), extxyz.replace('1 1 5', '1 1 5 0'), extxyz.replace('Si 0', 'Si NaN'),
  ]) await assert.rejects(runLocalTools([density], { format: 'EXTXYZ', text }));
});

test('expanded decimals and source snapshots survive chained async digest operations', async () => {
  const reverse = source.replace('energy-scale', 'energy-reverse')
    .replace('"meV/atom"', '"temp"').replace('"eV/atom"', '"meV/atom"').replace('"temp"', '"eV/atom"');
  const definitions = [source, reverse];
  const input = { format: 'scalar' as const, text: '1e99' };
  const pending = runLocalTools(definitions, input);
  input.text = '42';
  definitions[1] = volume;
  const run = await pending;
  assert.equal(run.steps[0].value, '1' + '0'.repeat(102));
  assert.equal(run.steps[1].value, '1' + '0'.repeat(99));
  assert.equal(run.input.text, '1e99');
  assert.equal(run.steps[1].source, reverse);
  assert.equal(run.steps[1].sha256, sha256(reverse));
});
