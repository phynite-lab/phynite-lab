import { qeResultAccepted } from './qe-convergence.ts';
import type { WorkflowAttemptStatus } from './project-workflow.ts';

export const units = { energy:'eV/atom', tempK:'K', pressureBar:'bar', potentialEnergyEv:'eV' } as const;
export type Metric = keyof typeof units;
type Diagnostic = 'ready' | 'not-completed' | 'not-converged' | 'missing-evidence' | 'incompatible' |
  'stale' | 'missing-model' | 'scheduler' | 'isolation' | 'memory' | 'walltime' | 'unverified';
export type Sample = { id:string; status:WorkflowAttemptStatus; value:number | null; diagnostic:Diagnostic;
  inputSha256?:string; invariant?:string; seed?:number; count?:number };
export type Selection = { projectId:string; studyId:string; baselineId:string; metric:Metric; tolerance:number };

export function diagnosticFor(reason = ''): Diagnostic {
  if (/out.of.memory|oom.kill|memory limit/i.test(reason)) return 'memory';
  if (/wall.?time|time limit|timed? out/i.test(reason)) return 'walltime';
  if (/pseudopotential|\bUPF\b|missing potential|model file/i.test(reason)) return 'missing-model';
  if (/isolation|sandbox/i.test(reason)) return 'isolation';
  if (/\b(slurm|pbs|sbatch|qsub|scheduler)\b/i.test(reason)) return 'scheduler';
  if (/not converged|convergence not achieved/i.test(reason)) return 'not-converged';
  return 'not-completed';
}

// A comparison may ignore only the declared axis. Keep mesh shifts, model
// identity, and every other line of the exact executed input in the invariant.
export function qeInvariant(input:string, axis:string) {
  const key = axis === 'cutoff' ? 'ecutwfc' : axis === 'density-cutoff' ? 'ecutrho' : '';
  if (key) {
    const expression = new RegExp('(^\\s*' + key + '\\s*=\\s*)[0-9.eEdD+-]+(?=\\s*,?\\s*$)', 'gim');
    if (input.match(expression)?.length === 1) return input.replace(expression, '$1<varied>');
  }
  if (axis === 'k-grid') {
    const mesh = /(^\s*K_POINTS\s+[{(]?automatic[})]?\s*\n\s*)\d+\s+\d+\s+\d+(?=\s+[01]\s+[01]\s+[01]\s*$)/gim;
    if (input.match(mesh)?.length === 1) return input.replace(mesh, '$1<mesh>');
  }
  return input;
}

type Dict = Record<string, unknown>;
const isHash = (s:unknown): s is string => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
function hashes(value:unknown) {
  if (!Array.isArray(value) || !value.length || !value.every(item => isHash(item?.sha256))) return null;
  return value.map(item => [item.filename, item.sha256]).sort();
}
export function energyMeasurement(summary:Dict, provenance:Dict, input:string, inputSha256:string, axis:string) {
  const executed = Array.isArray(provenance.executedStructure) && provenance.executedStructure.find(row => row?.inputFile === 'inputs/scf.in');
  const models = hashes(provenance.modelIdentity);
  const pw = Array.isArray(provenance.solverExecutables) && provenance.solverExecutables.find(file => file?.name === 'pw.x')?.sha256;
  if (!models) throw Error('missing-model');
  if (!isHash(pw) || !isHash(inputSha256) || executed?.inputSha256 !== inputSha256 ||
      !Array.isArray(executed.atomicNumbers) || !executed.atomicNumbers.length ||
      !executed.atomicNumbers.every((n:number) => Number.isInteger(n) && n > 0) ||
      provenance.syntheticData !== false || !input.trim()) throw Error('unverified');
  if (summary.converged === false) throw Error('not-converged');
  if (!qeResultAccepted(summary, 'Total energy')) throw Error('unverified');
  const energy = summary.totalEnergyRy;
  if (typeof energy !== 'number' || !Number.isFinite(energy)) throw Error('missing-evidence');
  // CODATA 2022 Rydberg energy in eV.
  const value = energy * 13.605693122990 / executed.atomicNumbers.length;
  if (!Number.isFinite(value)) throw Error('unverified');
  return { value, inputSha256, invariant:JSON.stringify([pw, models, executed.atomicNumbers, qeInvariant(input, axis)]) };
}

function mdInvariant(script:string, axis:string, expectedValue?:number) {
  const manual = /^# Begin (?:editable|block-composed) LAMMPS input$/m.test(script);
  const physical = axis === 'target-temperature';
  let normalized = script;
  let seed:number | undefined;
  if (physical) {
    // Match the runner's single guided, constant-temperature NVT/NPT stage.
    // The initial velocity seed, pressure, damping and other stages stay fixed.
    const target = /^(print "PHYNITE_STAGE_BEGIN (\d{3}) [\w-]+ (nvt|npt)"\ntimestep \S+\nfix ph\2_int all \3 temp )([\d.eE+-]+) \4(?= )/gm;
    const matches = [...script.matchAll(target)];
    if (manual || matches.length !== 1 || !Number.isFinite(expectedValue) || Number(matches[0][4]) !== expectedValue ||
        expectedValue! <= 0 || expectedValue! > 100_000) throw Error('stale');
    normalized = script.replace(target, '$1<target> <target>');
  } else {
    const command = /^(velocity all create \S+ )(\d+) mom yes rot yes dist gaussian$/gm;
    const matches = [...script.matchAll(command)];
    // A second stochastic stream shared across trajectories invalidates the
    // independence assumption, as does initialization after dynamics starts.
    if (!manual && matches.length === 1 && !/^fix \S+ all langevin /m.test(script) &&
        !/^run [1-9]/m.test(script.slice(0,matches[0].index))) {
      const recorded = Number(matches[0][2]);
      if (Number.isInteger(recorded) && recorded >= 1 && recorded <= 2_147_483_646) {
        seed = recorded;
        normalized = script.replace(command, '$1<seed> mom yes rot yes dist gaussian');
      }
    }
    if (axis === 'velocity-seed' && (!seed || seed !== expectedValue)) throw Error('stale');
  }
  // Component UUIDs in generated log markers vary even for identical settings.
  const marker = /^(print "PHYNITE_STAGE_(?:BEGIN|END) \d{3} md-comp-)[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}(?= [a-z-]+"$)/gm;
  return { seed, normalized: normalized.replace(marker, '$1<id>') };
}

export function mdMeasurement(metric:Exclude<Metric,'energy'>, rows:Dict[], from:number, to:number, provenance:Dict,
    script:string, inputSha256:string, axis = '', expectedValue?:number) {
  if (![from,to].every(Number.isFinite) || from < 0 || from >= to || !rows.length ||
      rows.some((row,i) => !Number.isFinite(row.timePs) || (i && Number(row.timePs) < Number(rows[i-1].timePs))) ||
      from < Number(rows[0].timePs) || to > Number(rows.at(-1)?.timePs)) throw Error('missing-evidence');
  const potential = provenance.potential as Dict;
  const source = (provenance.source as Dict)?.sha256;
  if (!potential || (potential.kind !== 'builtin' && !hashes(potential.files))) throw Error('missing-model');
  const version = provenance.lammpsVersion;
  if (provenance.syntheticData !== false || provenance.timeUnits !== 'ps' || !isHash(source) || !isHash(inputSha256)
      || !script.trim() || typeof version !== 'string' || !version.trim() || /^unknown$/i.test(version.trim())) throw Error('unverified');
  const samples:Dict[] = [];
  for (const row of rows) {
    if (Number(row.timePs) < from || Number(row.timePs) > to) continue;
    if (!Number.isFinite(row[metric]) || !Number.isFinite(row.step)) throw Error('missing-evidence');
    const previous = samples.at(-1);
    // LAMMPS may reprint a stage boundary (including the final run 0).
    // Minimization steps also share a time, but are distinct physical states.
    if (previous && previous.timePs === row.timePs) {
      const keys = Object.keys(row);
      if (keys.length !== Object.keys(previous).length || keys.some(key => row[key] !== previous[key])) throw Error('missing-evidence');
      continue;
    }
    samples.push(row);
  }
  if (samples.length < 2) throw Error('missing-evidence');
  const value = samples.reduce((sum,row) => sum + Number(row[metric]) / samples.length, 0);
  if (!Number.isFinite(value)) throw Error('unverified');
  const { seed, normalized } = mdInvariant(script, axis, expectedValue);
  const invariant = JSON.stringify([metric, from, to, samples.map(row => row.timePs), source, version, potential, normalized]);
  return { value, count:samples.length, inputSha256, seed, invariant };
}

export function compareSamples(selection:Selection, samples:Sample[]) {
  const { metric, baselineId, tolerance } = selection;
  const baseline = samples.find(row => row.id === baselineId);
  if (!baseline || samples.length < 2 || samples.length > 32 || new Set(samples.map(s => s.id)).size !== samples.length ||
      !Number.isFinite(tolerance) || tolerance <= 0) throw Error('Choose a baseline, 2–32 distinct runs and a positive tolerance.');
  const verified = (row:Sample) => row.diagnostic === 'ready' && !!row.invariant && Number.isFinite(row.value)
    && (row.status === 'completed' || row.status === 'reused');
  const runs = samples.map(row => {
    const value = verified(row) ? row.value : null;
    let diagnostic:Diagnostic = value === null ? row.diagnostic === 'ready' ? 'unverified' : row.diagnostic
      : !verified(baseline) ? 'unverified' : row.invariant !== baseline.invariant ? 'incompatible' : 'ready';
    const difference = diagnostic === 'ready' ? value! - baseline.value! : null;
    if (difference !== null && !Number.isFinite(difference)) diagnostic = 'unverified';
    return { id:row.id, status:row.status, value, delta:diagnostic === 'ready' ? difference : null, diagnostic };
  });
  return { schema:'phynite-evidence-v1' as const, ...selection, unit:units[metric], runs };
}

export function replicaEstimate(samples:Sample[]) {
  if (samples.length < 3 || samples.some(row => row.status !== 'completed' || row.diagnostic !== 'ready' ||
    !row.invariant || row.invariant !== samples[0].invariant || !Number.isSafeInteger(row.seed) || !(row.seed! > 0) ||
    !Number.isFinite(row.value)) || new Set(samples.map(row => row.seed)).size !== samples.length) return null;
  const mean = samples.reduce((sum,row) => sum + row.value! / samples.length, 0);
  const error = Math.sqrt(samples.reduce((sum,row) => sum + (row.value! - mean) ** 2, 0) / (samples.length * (samples.length - 1)));
  return [mean,error].every(Number.isFinite) ? { mean,error } : null;
}
