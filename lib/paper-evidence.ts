import type { compareSamples, Metric, Sample } from './scientific-compare.ts';

export type SourceLevel = 'metadata'|'abstract'|'full-text';
export type Source = {id:string; title:string; level:SourceLevel; citation?:string; sha256?:string; pages?:number;
  indexedAt:string; warnings?:string[]; provider?:string; retrievedAt?:string};
export type Parameter = {field:string; status:'missing'|'candidate'|'ambiguous';
  candidates:{value:string; unit:string; source:string; uncertain:boolean}[]};
export type Replication = {id:string; sourceId:string; quoteSha256:string; level:SourceLevel; citation:string; method:'DFT'|'MD';
  page:number|null; parameters:Parameter[]; result:null|{metric:Metric; unit:string; value:number}};
export type Claim = Replication & {text:string; section:number; quote:string; recordedAt:string; teamQueued:boolean};
export type Library = {sources:Source[]; claims:Claim[]};
export const studyLink = (project:string) => '/projects/'+encodeURIComponent(project)+'?layout=full&tab=tool%3Astudy';

type RunProof = {jobId?:string; inputSha256?:string; value?:number; state:string; warning?:string; manifestSha256?:string};
type LinkedPlan = {id:string; project:string; study?:string; replication?:Replication; attempts:RunProof[];
  spec:{metric:Metric; windowPs:[number,number]|null}};

const isDigest = (value?:string) => !!value && /^[0-9a-f]{64}$/.test(value);

// A publication number is user-transcribed, never a synthetic baseline or
// proof that the chosen Hamiltonian, potential or ensemble matches the paper.
export function publicationReport(data:ReturnType<typeof compareSamples>, samples:Sample[], plan:LinkedPlan) {
  const source=plan.replication, published=source?.result;
  if (!source || !published || data.projectId!==plan.project || data.studyId==='manual' || plan.study!==data.studyId ||
    !isDigest(source.id) || !isDigest(source.sourceId) || !isDigest(source.quoteSha256) ||
    (source.level==='full-text' ? !Number.isSafeInteger(source.page) || Number(source.page)<1
      : source.level!=='abstract' || source.page!==null) ||
    source.method!==(data.metric==='energy'?'DFT':'MD') ||
    published.metric!==data.metric || published.unit!==data.unit || plan.spec.metric!==data.metric ||
    !Number.isFinite(published.value) || (plan.spec.windowPs
      ? data.windowPs?.from!==plan.spec.windowPs[0] || data.windowPs?.to!==plan.spec.windowPs[1]
      : data.windowPs || data.metric!=='energy')) return;
  const rows=data.runs.map(run=>{
    const matches=samples.filter(s=>s.id===run.id);
    const proofs=plan.attempts.filter(a=>a.jobId===run.id);
    const [sample]=matches, [proof]=proofs;
    const verified=matches.length===1 && proofs.length===1 && run.diagnostic==='ready' && run.status==='completed'
      && sample.diagnostic==='ready' && sample.status==='completed' && sample.value===run.value
      && proof.state==='verified' && !proof.warning && !sample.warnings?.length
      && isDigest(sample.manifestSha256) && sample.manifestSha256===proof.manifestSha256
      && isDigest(sample.inputSha256) && proof.inputSha256===sample.inputSha256
      && run.value!==null && run.value===proof.value && Number.isFinite(run.value-published.value);
    return {id:run.id, diagnostic:verified || run.diagnostic!=='ready' ? run.diagnostic : 'unverified',
      manifestSha256:sample?.manifestSha256, inputSha256:sample?.inputSha256,
      measured:verified ? run.value : null, difference:verified ? run.value!-published.value : null};
  });
  const {id,sourceId,citation,level,page,method,quoteSha256}=source;
  return {schema:'phynite-replication-v1', project:data.projectId, study:data.studyId, plan:plan.id,
    source:{id,sourceId,citation,level,page,method,quoteSha256}, published, windowPs:data.windowPs, rows,
    interpretation:'Numerical differences only. The publication value was entered by the reader. Physical comparability is unassessed.'};
}
