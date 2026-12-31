import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { strToU8, unzipSync, zipSync } from 'fflate';
import { buildStudyReplayPackage } from '../lib/study-evidence.ts';
import { compareReplay, preflightReplay } from '../lib/replay-preflight.ts';

// Protocol fixtures only. No solver runs or experimental measurements.
const blob = (bytes: Uint8Array) => new Blob([bytes.slice()]);
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const part = (path: string, role: string, content: string) => ({ path, role, bytes: strToU8(content) });
const model = part('model.upf', 'data', 'fixture-model');
const source = part('source.xyz', 'data', 'fixture-source');

async function packageFixture({ md = false, runId = 'fixture', input = 'fixture-input', energy = 0, missing = false,
  version = 'fixture v1', temperature = 1, structure = 'fixture', sampleTime = 1, fakeId = false, fakeRole = false, fakeModel = false, synthetic = false, xml = false, wrongXml = false } = {}) {
  const files = md
    ? [part('in.lammps', 'input', input), part('data.structure', 'input', structure), part('log.lammps', 'log', 'fixture'), source,
      part('thermo.json', 'data', JSON.stringify([{ timePs: 0, step: 0, tempK: 0 }, { timePs: sampleTime, step: 1, tempK: temperature },
        { timePs: 2, step: 2, tempK: 0 }]))]
    : [part('inputs/scf.in', 'input', input), part('logs/scf.out', 'log', 'fixture'), xml ? part('evidence/scf.xml','evidence','fixture') : part('data/fixture.dat', 'data', 'fixture')];
  if (!missing) files.push(model);
  const artifacts = files.map(file => ({ path: file.path, sizeBytes: file.bytes.length, sha256: digest(file.bytes), role: fakeRole ? 'log' : file.role }));
  const modelIdentity = [{ filename: model.path, sha256: fakeModel ? 'a'.repeat(64) : digest(model.bytes) }];
  const provenance = md ? {
    source: { path: source.path, sha256: digest(source.bytes) }, lammpsVersion: version, timeUnits: 'ps', ovitoVersion: 'fixture v1',
    potential: { files: modelIdentity },
  } : {
    modelIdentity, software: { quantumEspresso: version }, solverExecutables: [{ name: 'pw.x', sha256: 'b'.repeat(64) }],
    executedStructure: [{ inputFile: files[0].path, inputSha256: artifacts[0].sha256, atomicNumbers: [1] }],
  };
  const runtime = {
    version: 2, status: 'completed', calculationId: fakeId ? 'different' : runId,
    ...(md ? { kind: 'md-simulation' } : { calculationType: 'Total energy' }),
    provenance: { ...provenance, syntheticData: synthetic }, artifacts,
    summary: { converged: true, jobDone: true, totalEnergyRy: energy, stageConvergence: [{
      stage: 'scf', calculationMode: 'scf', jobDone: true, electronicConvergence: 'converged', hybridConvergence: 'not-applicable',
      scfAccuracy: { status: 'verified', source: 'qe-log-bound', residualRy: 0, residualUpperRy: 0, thresholdRy: 1e-6,
        ...(xml && {source:'qe-stage-xml',xmlPath:'evidence/scf.xml',xmlSha256:wrongXml ? 'f'.repeat(64) : digest(files[2].bytes)}) },
    }] },
  };
  return buildStudyReplayPackage([
    ...files.map(file => ({ ...file, path: md ? file.path : 'executed/' + file.path })),
    part('runtime/result-manifest.json', 'runtime', JSON.stringify(runtime)),
  ], {
    domain: md ? 'md' : 'dft', name: 'fixture', runId,
    dependencies: [{ name: model.path, sha256: digest(model.bytes), source: 'fixture', included: !missing }],
  });
}

test('native MD and DFT package checks validate role, runtime, solver and dependency identities', async () => {
  for (const md of [true, false]) {
    const read = async (opts = {}) => preflightReplay(blob(await packageFixture({ md, ...opts })));
    const report = await read();
    assert.deepEqual(report.issues, []);
    assert.equal(report.runId, 'fixture');
    assert.equal(report.domain, md ? 'md' : 'dft');
    await assert.rejects(read({ fakeId: true }), /Run identity/);
    await assert.rejects(read({ fakeRole: true }), /role/);
    await assert.rejects(read({ fakeModel: true }), /dependency identities/);
    await assert.rejects(read({ synthetic: true }), /synthetic/);
    assert.match((await read({ version: 'unknown' })).issues.join(' '), /version unavailable/);
    const missing = await read({ missing: true });
    assert.match(missing.issues.join(' '), /missing models/);
    assert.equal(missing.energy, undefined);
  }
});

test('rerun tolerances require a distinct run with matching inputs, solver build, models and measured units', async () => {
  const report = await preflightReplay(blob(await packageFixture()));
  const rerun = await preflightReplay(blob(await packageFixture({ runId: 'rerun', energy: 0.001 })));
  const changed = await preflightReplay(blob(await packageFixture({ runId: 'other', input: 'changed' })));
  assert.equal(compareReplay(report, rerun, 0.02).withinTolerance, true);
  assert.equal(compareReplay(report, rerun, 0.01).withinTolerance, false);
  assert.equal(compareReplay(report, rerun, 0.02).unit, 'eV/atom');
  assert.throws(() => compareReplay(report, changed, 1), /same verified inputs/);
  assert.throws(() => compareReplay(report, report, 1), /distinct/);
  assert.throws(() => compareReplay(report, rerun, 0), /positive/);
});

test('ZIP preflight rejects traversal, concealed members, duplicate names and forged checksums or sizes', async () => {
  const valid = await packageFixture();
  const files = unzipSync(valid);
  const altered = (extra: Record<string, Uint8Array>) => preflightReplay(blob(zipSync({ ...files, ...extra })));
  for (const unsafe of ['../secret', '/absolute', 'C:/outside', 'path\\traversal', 'executed/../other', 'STUDY-MANIFEST.JSON']) {
    await assert.rejects(altered({ [unsafe]: strToU8('fixture') }), /Unsafe or duplicate/);
  }
  await assert.rejects(altered({ 'extra.txt': strToU8('hidden') }), /unlisted/);
  await assert.rejects(altered({ 'executed/inputs/scf.in': strToU8('tampered') }), /SHA-256/);
  const corrupt = valid.slice();
  corrupt[30] ^= 1;
  await assert.rejects(preflightReplay(blob(corrupt)), /original Phynite/);
  const tooLarge = valid.slice();
  const view = new DataView(tooLarge.buffer);
  const centralOffset = view.getUint32(view.byteLength - 6, true);
  view.setUint32(centralOffset + 24, 300_000_000, true);
  await assert.rejects(preflightReplay(blob(tooLarge)), /size limit/);
  const compressedBomb = valid.slice();
  const bomb = new DataView(compressedBomb.buffer);
  bomb.setUint32(centralOffset + 24, 1, true);
  bomb.setUint32(22, 1, true);
  await assert.rejects(preflightReplay(blob(compressedBomb)), /size limit/);
  const symlink = valid.slice();
  new DataView(symlink.buffer).setUint32(centralOffset + 38, 0xa000 << 16, true);
  await assert.rejects(preflightReplay(blob(symlink)), /original Phynite/);
});

test('model attachment requires exact local bytes and never changes the original manifest', async () => {
  for (const md of [true, false]) {
    const archive = blob(await packageFixture({ md, missing: true }));
    const original = await preflightReplay(archive);
    await assert.rejects(preflightReplay(archive, [new Blob(['different model'])]), /SHA-256/);
    const verified = await preflightReplay(archive, [blob(model.bytes)]);
    assert.equal(verified.manifestSha256, original.manifestSha256);
    assert.deepEqual(verified.issues, []);
    assert.equal(verified.dependencies[0].matched, true);
    assert.equal(verified.dependencies[0].included, false);
    assert.ok(md ? verified.md : verified.energy);
  }
});

test('MD replay compares sample means on the same clock and exact executed inputs only', async () => {
  const read = async (opts = {}) => preflightReplay(blob(await packageFixture({ md: true, runId: 'second', ...opts })));
  const reference = await read({ runId: 'first' });
  const repeat = await read({ temperature: 4 });
  const window = { fromPs: 0, toPs: 2, metric: 'tempK' as const };
  const receipt = compareReplay(reference, repeat, 1, window);
  assert.equal(receipt.unit, 'K');
  assert.equal(receipt.delta, 1);
  assert.equal(receipt.samples, 3);
  assert.equal(receipt.withinTolerance, true);
  assert.equal(compareReplay(reference, repeat, 0.1, window).withinTolerance, false);
  assert.doesNotMatch(JSON.stringify(receipt), /fixture-input|fixture-model|model.upf|fixture-source/);
  assert.throws(() => compareReplay(reference, repeat, 1), /observable/);
  assert.throws(() => compareReplay(reference, repeat, 1, { ...window, fromPs: 1.1 }), /interval/);
  assert.throws(() => compareReplay(reference, repeat, 1, { ...window, metric: 'pressureBar' }), /interval/);
  for (const variant of [{ version: 'v9' }, { structure: 'changed' }, { input: 'changed' }, { sampleTime: 1.1 }, { missing: true }]) {
    const changed = await read(variant);
    assert.throws(() => compareReplay(reference, changed, 1, window), /same verified inputs/);
  }
});

test('SCF archives accept retained QE stage XML only when bound to the reported checksum', async () => {
  const archive = await packageFixture({ xml:true });
  const manifest = JSON.parse(new TextDecoder().decode(unzipSync(archive)['study-manifest.json']));
  assert.deepEqual(manifest.missingRoles,[]);
  const result = await preflightReplay(blob(archive));
  assert.deepEqual(result.issues,[]);
  assert.equal(result.energy?.value,0);
  await assert.rejects(preflightReplay(blob(await packageFixture({xml:true,wrongXml:true}))),/stage XML/);
});
