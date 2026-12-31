import type { Dispatch } from './scheduler-reading.ts';
import { diagnosticFor } from './scientific-compare.ts';

export type Experiment = Dispatch & {
  id:string; kind:'CALCULATION'|'MD_SIMULATION'|'MD_ANALYSIS'|'PROJECT_RUN'|'MLIP_JOB';
  status:string; name?:string; calculationType?:string;
  compute?:'personal'|'slurm'|'pbs'|'cloud';
  createdAt:string; startedAt?:string; completedAt?:string; updatedAt?:string;
  inputSha256?:string; snapshotSha256?:string; effectiveResources?:{vcpus?:number;memoryMiB?:number};
  wallTimeSeconds?:number; solverTimeSeconds?:number; memoryPeakMiB?:number;
  failureCategory?:string; failureReason?:string; resultSummary?:{converged?:boolean; jobDone?:boolean};
};
export type ResearchEvent = {id:string; eventType:string; createdAt:string; title:string; summary?:string; runId?:string};
export type Ledger = {
  project:{id:string;name:string}; generatedAt:string; events:ResearchEvent[]; runs:Experiment[];
  totalRuns:number; totalEvents:number; nextBefore?:string|null;
};

export function experimentDiagnostic(row:Experiment) {
  if (row.kind === 'CALCULATION' && row.status === 'COMPLETED' && row.resultSummary?.converged === false) return 'not-converged';
  if (!['FAILED','BLOCKED','INTERRUPTED'].includes(row.status.toUpperCase())) return;
  switch (row.failureCategory) {
    case 'MD_INSTABILITY': return 'md-instability';
    case 'ATOM_OVERLAP': return 'atom-overlap';
    case 'SCF_CONVERGENCE': return 'not-converged';
    case 'OUT_OF_MEMORY': return 'memory';
    case 'MISSING_PSEUDOPOTENTIAL': return 'missing-model';
    default: return diagnosticFor(row.failureReason ?? '');
  }
}

export function timing(row:Experiment) {
  if (Number.isFinite(row.wallTimeSeconds) && row.wallTimeSeconds! >= 0) return row.wallTimeSeconds;
  if (row.startedAt && row.completedAt) {
    const seconds = (Date.parse(row.completedAt) - Date.parse(row.startedAt)) / 1000;
    if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  }
  return null;
}

export function matchedExperiments(rows:Experiment[], filter:string, query:string) {
  const term = query.trim().toLowerCase();
  return rows.filter(row => {
    const status = row.status.toUpperCase();
    if (filter === 'issues' && !experimentDiagnostic(row)) return false;
    if (filter === 'active' && !['PENDING','PREPARING','RUNNING','QUEUED','CANCEL_REQUESTED'].includes(status)) return false;
    if (filter === 'complete' && status !== 'COMPLETED') return false;
    return !term || [row.id,row.name,row.kind,row.calculationType,row.status,row.compute,
      row.inputSha256,row.snapshotSha256,row.schedulerStatus?.jobId,row.schedulerStatus?.state,row.schedulerStatus?.reason,experimentDiagnostic(row)].join(' ').toLowerCase().includes(term);
  });
}

// The local export is an explicit projection. Exclude file names, notes, raw
// failures, host/profile identifiers, solver input and unpublished parameters.
export function ledgerRow(row:Experiment) {
  const digest = (value?:string) => value && /^[a-f0-9]{64}$/.test(value) ? value : null;
  return { runId:row.id, kind:row.kind, status:row.status, compute:row.compute ?? null,
    createdAt:row.createdAt, startedAt:row.startedAt ?? null, completedAt:row.completedAt ?? null,
    elapsedSeconds:timing(row), solverSeconds:row.solverTimeSeconds ?? null,
    vcpus:row.effectiveResources?.vcpus ?? null, memoryMiB:row.effectiveResources?.memoryMiB ?? null,
    peakMemoryMiB:row.memoryPeakMiB ?? null, diagnostic:experimentDiagnostic(row) ?? null,
    inputSha256:digest(row.inputSha256), snapshotSha256:digest(row.snapshotSha256) };
}

export function ledgerExport(rows:Experiment[], context:Ledger, format:'json'|'csv') {
  const runs = rows.map(ledgerRow);
  if (format === 'json') return JSON.stringify({schema:'phynite-experiment-ledger-v1',
    projectId:context.project.id, generatedAt:context.generatedAt, totalRuns:context.totalRuns,
    exportedRuns:runs.length, runs},null,2);
  if (!runs.length) return '';
  const cell = (value:unknown) => '"' + (typeof value === 'string' && /^[\s@+=-]/.test(value) ? "'" : '') +
    String(value ?? '').replaceAll('"','""') + '"';
  return [Object.keys(runs[0]).join(','),...runs.map(run=>Object.values(run).map(cell).join(','))].join('\r\n');
}
