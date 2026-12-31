import { sha256 } from '@noble/hashes/sha2.js';
import { phyniteCalculations, phyniteMdSimulations } from './phynite-api';
import { referenceForComparison } from './workflow-parameter-study';
import type { ProjectWorkflow, WorkflowAttempt } from './project-workflow';
import { collectResultArtifacts } from './result-artifacts';
import { readMdThermoEvidence } from './study-evidence';
import { checkScfOutput, diagnosticFor, energyMeasurement, mdMeasurement, type Metric, type Sample } from './scientific-compare';

type Artifact = { path:string; role?:string; sizeBytes?:number; sha256?:string; downloadUrl?:string };
async function checkedFile(files: Artifact[] | undefined, path: string, limit:number, signal:AbortSignal, digestOnly=false) {
  const matches = files?.filter(file => file.path === path);
  if (matches && matches.length > 1) throw Error('unverified');
  const file = matches?.[0];
  if (!file?.downloadUrl || !file.sha256 || !file.sizeBytes || file.sizeBytes > limit || file.sizeBytes < 1 ||
      !Number.isSafeInteger(file.sizeBytes)) throw Error('missing-evidence');
  const url = new URL(file.downloadUrl, location.href);
  if (url.origin !== location.origin) throw Error('unverified');
  const response = await fetch(url, { signal, redirect:'error', cache:'no-store' });
  if (!response.ok || !response.body) throw Error('missing-evidence');
  const reader = response.body.getReader();
  // Structure sources can be binary. Hash those streams without keeping or
  // decoding the trajectory in the browser.
  const bytes = digestOnly ? undefined : new Uint8Array(file.sizeBytes);
  const digest = sha256.create();
  let offset = 0;
  while (true) {
    const part = await reader.read();
    if (part.done) break;
    if (offset + part.value.length > file.sizeBytes) { await reader.cancel(); throw Error('unverified'); }
    digest.update(part.value);
    bytes?.set(part.value, offset);
    offset += part.value.length;
  }
  const hash = digest.digest();
  if (offset !== file.sizeBytes || Array.from(hash, n => n.toString(16).padStart(2,'0')).join('') !== file.sha256) throw Error('unverified');
  return { text:bytes ? new TextDecoder('utf-8',{ fatal:true }).decode(bytes) : '', hash:file.sha256 };
}

export type RunCandidate = { id:string; attempt:Pick<WorkflowAttempt,'status'|'error'|'jobId'|'jobKind'|'outdated'|'executedNode'>; label:string; axis:string; studyId:string };
export async function readSample(graph:ProjectWorkflow, candidate:RunCandidate, metric:Metric, start:number, end:number, signal:AbortSignal):Promise<Sample> {
  const project = graph.projectId;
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
      const artifacts = result.artifactPagination?.nextCursor
        ? await collectResultArtifacts(cursor=>phyniteCalculations.artifactPage(id,cursor), result.artifactPagination.manifestSha256)
        : result.artifacts;
      const input = await checkedFile(artifacts, 'inputs/scf.in', 2000000, signal);
      const stages = result.summary?.stageConvergence;
      if (Array.isArray(stages)) for (const stage of stages) {
        const proof = stage?.scfAccuracy;
        if (proof?.source === 'qe-stage-xml') {
          const xml = await checkedFile(artifacts,proof.xmlPath,20000000,signal,true);
          if (xml.hash !== proof.xmlSha256) throw Error('unverified');
        }
      }
      const study = axis ? attempt.executedNode?.study : undefined;
      if (axis && !Number.isFinite(study?.value)) throw Error('stale');
      const reference = await referenceForComparison(graph,study);
      const data = energyMeasurement(result.summary ?? {}, result.provenance ?? {}, input.text, input.hash, axis, study?.value, reference);
      const output = await checkedFile(artifacts, 'logs/scf.out', 20000000, signal);
      const warnings = checkScfOutput(output.text, result.summary?.totalEnergyRy, data.atoms);
      if (study) data.invariant = JSON.stringify([study.sourceSha256, study.templateSha256, data.invariant]);
      return { id, status:row.status, ...data, warnings, diagnostic:'ready', manifestSha256:result.artifactPagination?.manifestSha256 };
    }
    if (metric !== 'energy' && attempt.jobKind === 'MD_SIMULATION') {
      const { simulation, result, manifestSha256 } = await phyniteMdSimulations.get(attempt.jobId);
      const manifest = result as { provenance?:Record<string,unknown>; calculationId?:string; status?:string } | undefined;
      if (simulation.projectId !== project || simulation.id !== id || simulation.status !== 'COMPLETED' ||
          !manifest?.provenance || manifest.status !== 'completed' || manifest.calculationId !== id) throw Error('unverified');
      const files = result?.artifacts;
      const provenance = manifest.provenance;
      const source = provenance.source as { path?:string; sha256?:string } | undefined;
      if (typeof provenance.ovitoVersion !== 'string' || !provenance.ovitoVersion.trim() ||
          provenance.ovitoVersion.trim().toLowerCase() === 'unknown' || provenance.positionUnits !== 'angstrom') throw Error('unverified');
      if (!source?.path || !source.sha256 || files?.find(row => row.path === 'data.structure')?.role !== 'input' ||
          files.find(row => row.path === 'in.lammps')?.role !== 'input' ||
          files.find(row => row.path === 'thermo.json')?.role !== 'data') throw Error('unverified');
      const original = await checkedFile(files,source.path,64000000,signal,true);
      if (original.hash !== source.sha256) throw Error('unverified');
      const structure = await checkedFile(files,'data.structure',64000000,signal,true);
      const potential = await checkedFile(files,'potential-provenance.json',2000000,signal);
      if (JSON.stringify(JSON.parse(potential.text)) !== JSON.stringify(provenance.potential)) throw Error('missing-model');
      const input = await checkedFile(files, 'in.lammps', 2000000, signal);
      const thermo = await checkedFile(result?.artifacts, 'thermo.json', 20000000, signal);
      const data = mdMeasurement(metric, readMdThermoEvidence(JSON.parse(thermo.text)), start, end, manifest.provenance, input.text, input.hash, axis, attempt.executedNode?.study?.value);
      return { id, status:row.status, ...data, diagnostic:'ready', manifestSha256,
        invariant:JSON.stringify([structure.hash, provenance.ovitoVersion, provenance.positionUnits, data.invariant]) };
    }
    throw Error('missing-evidence');
  } catch (reason) {
    const code = reason instanceof Error ? reason.message : '';
    const diagnostic = code === 'stale' || code === 'missing-model' || code === 'not-converged' || code === 'unverified' ? code : 'missing-evidence';
    return { ...row, diagnostic };
  }
}
