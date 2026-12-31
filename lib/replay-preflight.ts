import { sha256 } from '@noble/hashes/sha2.js';
import { energyMeasurement, mdMeasurement, units, type Metric } from './scientific-compare.ts';
import { qeResultAccepted } from './qe-convergence.ts';
import { missingStudyRoles, readMdThermoEvidence, validateStudyEvidence } from './study-evidence.ts';

const maxBytes = 200_000_000;
const manifestPath = 'study-manifest.json';
const runtimePath = 'runtime/result-manifest.json';
const evidencePath = 'study-evidence.json';
const scfPath = 'executed/inputs/scf.in';
const retained = new Set([manifestPath, runtimePath, evidencePath, scfPath, 'potential-provenance.json', 'in.lammps', 'thermo.json']);
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const zipError = 'Use an original Phynite study ZIP with regular files and intact local and central records.';
const sizeError = 'Study ZIP exceeds the file count, metadata or 200 MB expanded size limit.';
const manifestError = 'Malformed or unsupported study manifest.';
const hash = (s: unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const text = (s: unknown): s is string => typeof s === 'string' && s.length <= 1000 && !!s.trim() && !/[\x00-\x1f\x7f]/.test(s);
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function check(condition: unknown, message = zipError): asserts condition {
  if (!condition) throw new Error(message);
}

const crcTable = Uint32Array.from({ length: 256 }, (_, index) => {
  let n = index;
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n >>> 0;
});

type Entry = { size: number; digest: string; content?: string; role?: string };

// Only the bounded, single-disk ZIP subset emitted by buildStudyReplayPackage.
// Stream individual members in memory. Never unpack to disk or interpret scripts.
async function inspectArchive(archive: Blob) {
  check(archive.size >= 22 && archive.size <= maxBytes + 5_000_000, sizeError);
  const end = new DataView(await archive.slice(-22).arrayBuffer());
  check(end.getUint32(0, true) === 0x06054b50 && end.getUint32(4, true) === 0 && !end.getUint16(20, true));
  const count = end.getUint16(10, true), offset = end.getUint32(16, true), length = end.getUint32(12, true);
  check(count && count <= 4096 && length <= 4_000_000, sizeError);
  check(end.getUint16(8, true) === count && offset + length === archive.size - 22);
  const central = new DataView(await archive.slice(offset, offset + length).arrayBuffer());
  let pos = 0, next = 0, total = 0;
  const entries = new Map<string, Entry>();
  const paths = new Set<string>();
  for (let i = 0; i < count; i++) {
    const u16 = (at: number) => central.getUint16(pos + at, true);
    const u32 = (at: number) => central.getUint32(pos + at, true);
    check(pos + 46 <= length && u32(0) === 0x02014b50 && u32(42) === next);
    const nameLength = u16(28), method = u16(10), compressed = u32(20), size = u32(24);
    check(nameLength && nameLength <= 512 && pos + 46 + nameLength <= length);
    check([0, 8].includes(method) && !(u16(8) & ~0x806) && !u16(30) && !u16(32) && !u16(34) && !u32(38));
    const path = utf8.decode(new Uint8Array(central.buffer, pos + 46, nameLength));
    check(/^[A-Za-z0-9_./-]+$/.test(path) && path.split('/').every(part => part && part !== '.' && part !== '..')
      && !paths.has(path.toLowerCase()), 'Unsafe or duplicate study file path.');
    paths.add(path.toLowerCase());
    total += size;
    check(total <= maxBytes + 4_000_000 && (!retained.has(path) || size <= (path === 'thermo.json' ? 20_000_000 : 8_000_000)), sizeError);
    const start = next + 30 + nameLength;
    check(start + compressed <= offset && (method !== 0 || compressed === size));
    const local = new DataView(await archive.slice(next, start).arrayBuffer());
    check(local.getUint32(0, true) === 0x04034b50 && !local.getUint16(28, true) &&
      utf8.decode(new Uint8Array(local.buffer, 30)) === path);
    for (let j = 4; j < 28; j++) check(local.getUint8(j) === central.getUint8(pos + 2 + j));
    const bytes = archive.slice(start, start + compressed).stream();
    const stream = method === 8 ? bytes.pipeThrough(new DecompressionStream('deflate-raw')) : bytes;
    const reader = stream.getReader();
    const digest = sha256.create();
    const content = retained.has(path) ? new Uint8Array(size) : undefined;
    let written = 0, crc = 0xffffffff;
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        check(written + part.value.length <= size, sizeError);
        digest.update(part.value);
        for (const byte of part.value) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
        content?.set(part.value, written);
        written += part.value.length;
      }
    } finally { await reader.cancel().catch(() => {}); }
    check(written === size && ((crc ^ 0xffffffff) >>> 0) === u32(16), 'Study file length or ZIP checksum mismatch.');
    entries.set(path, { size, digest: hex(digest.digest()),
      content: content && utf8.decode(content) });
    pos += 46 + nameLength;
    next = start + compressed;
  }
  check(next === offset && pos === length);
  check(total - (entries.get(manifestPath)?.size ?? 0) <= maxBytes, sizeError);
  return entries;
}

function parseJson(entry?: Entry): Record<string, unknown> {
  try {
    const data: unknown = JSON.parse(entry?.content ?? '');
    check(record(data), manifestError);
    return data;
  } catch { throw new Error(manifestError); }
}

type MdWindow = { metric: Exclude<Metric, 'energy'>; fromPs: number; toPs: number };
type Observation = { value: number; inputSha256: string; invariantSha256: string; count?: number };

function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function fileDigest(file: Blob) {
  const digest = sha256.create();
  const reader = file.stream().getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return hex(digest.digest());
      digest.update(chunk.value);
    }
  } finally { reader.releaseLock(); }
}

export type ReplayReport = {
  runId: string; domain: 'md' | 'dft'; files: number; version?: string; issues: string[];
  manifestSha256: string;
  dependencies: Array<{ name: string; sha256: string; included: boolean; matched?: boolean }>;
  energy?: Observation;
  md?: { firstPs: number; lastPs: number; measure: (window: MdWindow) => Observation };
};

export async function preflightReplay(archive: Blob, modelsOnDevice: readonly Blob[] = []): Promise<ReplayReport> {
  const files = await inspectArchive(archive);
  const manifest = parseJson(files.get(manifestPath));
  check(manifest.schemaVersion === 1 && text(manifest.name) && text(manifest.runId)
    && (manifest.domain === 'md' || manifest.domain === 'dft') && Array.isArray(manifest.files), manifestError);
  const report: ReplayReport = { manifestSha256: files.get(manifestPath)!.digest, runId: manifest.runId, domain: manifest.domain, files: files.size - 1, issues: [], dependencies: [] };
  const { issues, dependencies } = report;
  const md = report.domain === 'md';
  const declared = new Set<string>();
  for (const row of manifest.files) {
    check(record(row) && text(row.path) && row.path !== manifestPath && !declared.has(row.path)
      && text(row.role) && hash(row.sha256), manifestError);
    const file = files.get(row.path);
    check(file && file.size === row.sizeBytes && file.digest === row.sha256, 'Missing study file or SHA-256 mismatch.');
    declared.add(row.path);
    file.role = row.role;
  }
  check(declared.size === files.size - 1, 'Study ZIP contains unlisted files.');
  for (const role of missingStudyRoles(report.domain, manifest.files)) issues.push('Missing executed ' + role + ' file.');
  const models = manifest.dependencies ?? [];
  check(Array.isArray(models) && models.length <= 512, manifestError);
  const contents = new Set([...files.values()].map(file => file.digest));
  for (const model of models) {
    check(record(model) && text(model.name) && hash(model.sha256) && text(model.source)
      && typeof model.included === 'boolean' && !dependencies.some(dep => dep.name === model.name), manifestError);
    check(!model.included || contents.has(model.sha256), 'Included model checksum has no matching file.');
    dependencies.push({ name: model.name, sha256: model.sha256, included: model.included });
  }
  if (!dependencies.length) issues.push('Missing model dependency inventory.');
  // A filename alone cannot attest to a model. No files are installed or uploaded.
  check(modelsOnDevice.length <= 512 && modelsOnDevice.reduce((sum, file) => sum + file.size, 0) <= maxBytes,
    'Select at most 512 model files totaling up to 200 MB.');
  for (const file of modelsOnDevice) {
    const digest = await fileDigest(file);
    const matches = dependencies.filter(dep => !dep.included && dep.sha256 === digest);
    check(matches.length, 'Selected model does not match a missing SHA-256 checksum.');
    for (const dep of matches) dep.matched = true;
  }
  if (dependencies.some(dep => !dep.included && !dep.matched)) issues.push('Acquire the missing models under their original licenses and verify their SHA-256 hashes.');
  if (files.has(evidencePath)) {
    const study = validateStudyEvidence(parseJson(files.get(evidencePath)));
    const run = study.runs.find(item => item.runId === report.runId);
    check(files.get(evidencePath)?.role === 'evidence' && run && [...files.values()].some(entry =>
      entry.role === 'input' && entry.digest === run.inputSha256), 'Study evidence does not identify the packaged run and input.');
  }
  if (!files.has(runtimePath)) {
    issues.push('Missing result manifest. Solver version and run identity cannot be checked.');
    return report;
  }
  const runtime = parseJson(files.get(runtimePath));
  check(files.get(runtimePath)?.role === 'runtime' && runtime.calculationId === report.runId
    && (md ? runtime.kind === 'md-simulation' : text(runtime.calculationType) && !runtime.kind),
  'Run identity or domain differs from the runtime record.');
  check(runtime.version === 1 || runtime.version === 2, 'Unsupported result manifest version.');
  const provenance = runtime.provenance;
  check(record(provenance) && provenance.syntheticData === false, 'Missing provenance or synthetic result.');
  if (runtime.status !== 'completed') issues.push('The solver run did not complete.');
  const artifacts = new Set<string>();
  check(Array.isArray(runtime.artifacts), 'Missing runtime artifact inventory.');
  for (const row of runtime.artifacts) {
    check(record(row) && text(row.path) && text(row.role), manifestError);
    const path = md ? row.path : 'executed/' + row.path;
    const file = files.get(path);
    check(file && !artifacts.has(path) && file.role === row.role && file.size === row.sizeBytes && file.digest === row.sha256,
      'Runtime artifact role, size or checksum mismatch.');
    artifacts.add(path);
  }
  for (const path of declared) {
    if (path !== runtimePath && path !== evidencePath && (md || !path.startsWith('submitted/'))) {
      check(artifacts.has(path), 'Missing runtime record for a packaged artifact.');
    }
  }
  const potential = record(provenance.potential) ? provenance.potential : {};
  const expected = md ? potential.files : provenance.modelIdentity ?? provenance.pseudopotentials;
  if (md && potential.kind === 'builtin') {
    const builtin = files.get('potential-provenance.json');
    check(builtin && dependencies.length === 1 && dependencies[0].sha256 === builtin.digest
      && dependencies[0].name === (potential.id ?? 'builtin-potential') && JSON.stringify(parseJson(builtin)) === JSON.stringify(potential),
      'Built-in potential parameters differ from runtime provenance.');
  } else if (!Array.isArray(expected) || !expected.length) {
    issues.push('Runtime model identities are unavailable.');
  } else {
    check(expected.length === dependencies.length && dependencies.every(dep =>
      expected.some(model => record(model) && model.filename === dep.name && model.sha256 === dep.sha256)),
    'Model dependency identities differ from runtime provenance.');
  }
  const software = record(provenance.software) ? provenance.software : {};
  const version = md ? provenance.lammpsVersion : software.quantumEspresso;
  if (!text(version) || /unknown|not installed/i.test(version) || !/\d/.test(version)) issues.push('Solver version unavailable.');
  else report.version = version;
  if (md) {
    const source = provenance.source;
    check(record(source) && text(source.path) && hash(source.sha256) && files.get(source.path)?.digest === source.sha256,
      'Missing MD source or source checksum mismatch.');
    if (files.get('in.lammps')?.role !== 'input' || files.get('data.structure')?.role !== 'input') issues.push('Missing executed LAMMPS input or structure.');
    if (!text(provenance.ovitoVersion) || !/\d/.test(provenance.ovitoVersion)) issues.push('OVITO version unavailable.');
    const thermo = files.get('thermo.json');
    const script = files.get('in.lammps');
    const structure = files.get('data.structure');
    if (thermo && !issues.length && script?.content && structure?.size) {
      check(thermo.role === 'data' && thermo.content, 'Missing measured thermodynamic data.');
      const rows = readMdThermoEvidence(JSON.parse(thermo.content));
      check(provenance.timeUnits === 'ps' && rows.every((row, i) => !i || row.timePs >= rows[i-1].timePs),
        'MD comparison needs ordered physical time in ps.');
      report.md = {
        firstPs: rows[0].timePs, lastPs: rows[rows.length - 1].timePs,
        measure: ({ metric, fromPs, toPs }) => {
          try {
            const { value, invariant, count } = mdMeasurement(metric, rows, fromPs, toPs, provenance, script.content!, script.digest);
            const identity = JSON.stringify([structure.digest, provenance.ovitoVersion, provenance.positionUnits, invariant]);
            return { value, count, inputSha256: script.digest, invariantSha256: hex(sha256(new TextEncoder().encode(identity))) };
          } catch { throw new Error('Choose a common interval in ps with at least two verified samples of this observable.'); }
        },
      };
    }
  } else {
    const executables = provenance.solverExecutables;
    if (!Array.isArray(executables) || !executables.some(item => record(item) && item.name === 'pw.x' && hash(item.sha256))) {
      issues.push('Missing pw.x executable checksum.');
    }
    if (!Array.isArray(provenance.executedStructure) || !provenance.executedStructure.length) issues.push('Missing executed input identities.');
    else for (const row of provenance.executedStructure) {
      check(record(row) && text(row.inputFile) && hash(row.inputSha256) &&
        files.get('executed/' + row.inputFile)?.digest === row.inputSha256 && files.get('executed/' + row.inputFile)?.role === 'input',
      'Executed input checksum differs from runtime provenance.');
    }
    const summary = record(runtime.summary) ? runtime.summary : {};
    if (!qeResultAccepted(summary, String(runtime.calculationType))) issues.push('Incomplete QE convergence evidence.');
    for (const stage of Array.isArray(summary.stageConvergence) ? summary.stageConvergence : []) {
      const accuracy = stage?.scfAccuracy;
      if (accuracy?.source !== 'qe-stage-xml') continue;
      const xml = text(accuracy.xmlPath) && files.get('executed/' + accuracy.xmlPath);
      check(xml && xml.role === 'evidence' && xml.size && xml.digest === accuracy.xmlSha256,
        'QE stage XML differs from its convergence evidence.');
    }
    const input = files.get(scfPath);
    if (runtime.calculationType === 'Total energy' && input?.content && !issues.length) {
      try {
        const measurement = energyMeasurement(summary, provenance, input.content, input.digest, '');
        const digest = sha256(new TextEncoder().encode(measurement.invariant));
        report.energy = { value: measurement.value, inputSha256: input.digest, invariantSha256: hex(digest) };
      } catch { issues.push('Total energy per atom could not be verified.'); }
    }
  }
  return report;
}

export function compareReplay(reference: ReplayReport, rerun: ReplayReport, tolerance: number, window?: MdWindow) {
  check(Number.isFinite(tolerance) && tolerance > 0, 'Enter a positive tolerance for this observable.');
  const md = reference.domain === 'md';
  const mismatch = md
    ? 'Choose distinct MD runs with the same verified inputs, structure, models, software versions and sample times.'
    : 'Choose distinct total-energy runs with the same verified inputs, models and QE build.';
  check(reference.runId !== rerun.runId && reference.domain === rerun.domain && !reference.issues.length && !rerun.issues.length
    && reference.version && reference.version === rerun.version, mismatch);
  check(md ? window && ['tempK', 'pressureBar', 'potentialEnergyEv'].includes(window.metric) : !window,
    'Select an MD observable and a common time window for MD runs only.');
  const before = window ? reference.md?.measure(window) : reference.energy;
  const after = window ? rerun.md?.measure(window) : rerun.energy;
  check(before && after && before.inputSha256 === after.inputSha256 && before.invariantSha256 === after.invariantSha256, mismatch);
  const delta = after.value - before.value;
  check(Number.isFinite(delta), 'The difference is outside the supported numeric range.');
  const metric = window?.metric ?? 'energy';
  const evidence = (report: ReplayReport, value: number) => ({ runId: report.runId, manifestSha256: report.manifestSha256,
    models: report.dependencies.map(model => ({ sha256: model.sha256, included: model.included })), value });
  return {
    schema: 'phynite-replay-v1', domain: reference.domain, version: reference.version, metric, unit: units[metric],
    reference: evidence(reference, before.value), rerun: evidence(rerun, after.value),
    inputSha256: before.inputSha256, invariantSha256: before.invariantSha256,
    ...(window && { averaging: 'sample mean', fromPs: window.fromPs, toPs: window.toPs, samples: before.count }),
    delta, tolerance, withinTolerance: Math.abs(delta) <= tolerance, physicalValidation: 'unassessed',
  };
}
