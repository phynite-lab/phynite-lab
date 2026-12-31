import { phyniteCalculations, phyniteMdSimulations } from './phynite-api';
import type { WorkflowAttempt } from './project-workflow';
import { readMdThermoEvidence } from './study-evidence';
import { diagnosticFor, energyMeasurement, mdMeasurement, type Metric, type Sample } from './scientific-compare';

type Artifact = { path:string; sizeBytes?:number; sha256?:string; downloadUrl?:string };
async function checkedFile(files: Artifact[] | undefined, path: string, limit:number, signal:AbortSignal) {
  const file = files?.find(file => file.path === path);
  if (!file?.downloadUrl || !file.sha256 || !file.sizeBytes || file.sizeBytes > limit || file.sizeBytes < 1 ||
      !Number.isSafeInteger(file.sizeBytes)) throw Error('missing-evidence');
  const url = new URL(file.downloadUrl, location.href);
  if (url.origin !== location.origin) throw Error('unverified');
  const response = await fetch(url, { signal, redirect:'error', cache:'no-store' });
  if (!response.ok || !response.body) throw Error('missing-evidence');
  const reader = response.body.getReader();
  const bytes = new Uint8Array(file.sizeBytes);
  let offset = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    if (offset + part.value.length > bytes.length) { await reader.cancel(); throw Error('unverified'); }
    bytes.set(part.value, offset);
    offset += part.value.length;
  }
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  if (offset !== bytes.length || Array.from(hash, n => n.toString(16).padStart(2,'0')).join('') !== file.sha256) throw Error('unverified');
  return { text: new TextDecoder('utf-8',{ fatal:true }).decode(bytes), hash:file.sha256 };
}

export type RunCandidate = { id:string; attempt:WorkflowAttempt; label:string; axis:string; studyId:string };
export async function readSample(project:string, candidate:RunCandidate, metric:Metric, start:number, end:number, signal:AbortSignal):Promise<Sample> {
  const { id, attempt, axis } = candidate;
  const row = { id, status:attempt.status, value:null };
  if (attempt.outdated) return { ...row, diagnostic:'stale' };
  if (!['completed','reused'].includes(attempt.status)) return { ...row, diagnostic:diagnosticFor(attempt.error) };
  if (!attempt.jobId) return { ...row, diagnostic:'missing-evidence' };
  try {
    if (metric === 'energy' && attempt.jobKind === 'CALCULATION') {
      const { calculation, result } = await phyniteCalculations.get(attempt.jobId);
      if (calculation.projectId !== project || calculation.id !== id || calculation.status !== 'COMPLETED' ||
          calculation.calculationType !== 'Total energy' || result?.calculationId !== id || result.status !== 'completed') throw Error('unverified');
      const input = await checkedFile(result.artifacts, 'inputs/scf.in', 2000000, signal);
      const data = energyMeasurement(result.summary ?? {}, result.provenance ?? {}, input.text, input.hash, axis);
      return { id, status:row.status, ...data, diagnostic:'ready' };
    }
    if (metric !== 'energy' && attempt.jobKind === 'MD_SIMULATION') {
      const { simulation, result } = await phyniteMdSimulations.get(attempt.jobId);
      const manifest = result as { provenance?:Record<string,unknown>; calculationId?:string; status?:string } | undefined;
      if (simulation.projectId !== project || simulation.id !== id || simulation.status !== 'COMPLETED' ||
          !manifest?.provenance || manifest.status !== 'completed' || manifest.calculationId !== id) throw Error('unverified');
      const input = await checkedFile(result?.artifacts, 'in.lammps', 2000000, signal);
      const thermo = await checkedFile(result?.artifacts, 'thermo.json', 20000000, signal);
      const data = mdMeasurement(metric, readMdThermoEvidence(JSON.parse(thermo.text)), start, end, manifest.provenance, input.text, input.hash, axis, attempt.executedNode?.study?.value);
      return { id, status:row.status, ...data, diagnostic:'ready' };
    }
    throw Error('missing-evidence');
  } catch (reason) {
    const code = reason instanceof Error ? reason.message : '';
    const diagnostic = code === 'stale' || code === 'missing-model' || code === 'not-converged' || code === 'unverified' ? code : 'missing-evidence';
    return { ...row, diagnostic };
  }
}
