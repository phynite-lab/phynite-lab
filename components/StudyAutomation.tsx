'use client';

import { useEffect, useState } from 'react';
import { ChevronRight, Download, Pause, Play, Square } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { localRequest } from '@/lib/local-api';
import { isMdParameter } from '@/lib/md-parameter-study';
import { parameterDefinition, type StudyParameter, type StudyProvenance } from '@/lib/workflow-parameter-study';
import type { Replication } from '@/lib/paper-evidence';
import { units, type Metric } from '@/lib/scientific-compare';
import { ParameterReview } from './PaperEvidence';
import { UiSelect } from './UiSelect';

const metrics = { tempK:'Temperature', pressureBar:'Pressure', potentialEnergyEv:'Potential energy' } as const;
export type StudySpec = {
  question:string; hypothesis:string; reference:string; metric:Metric; windowPs:[number,number]|null;
  axis:StudyParameter; values:number[]; tolerance:number; maxJobs:number; cpuHours:number;
  wallSeconds:number; durationSeconds:number; maxParallel:number;
};
type Cluster = { name:string; profileSha256:string; scheduler:'slurm'|'pbs'; nodes:number; ranksPerNode:number; queue:string; wallSeconds:number };
type Case = { cluster?:Partial<Cluster>; target:string; x:number; machine:string; cpus:number; memoryMiB:number; hash:string; fixedSha256:string };
type Attempt = { jobId?:string; manifestSha256?:string; inputSha256?:string; index:number; state:string; value?:number; count?:number; diagnostic?:string; warning?:string; warnings?:string[]; runId:string };
export type StudyRecord = {
  id:string; project:string; study?:string; proposedStudy?:string; spec:StudySpec; replication?:Replication; agent?:string; reason?:string; status:string; updatedAt:string;
  events:{at:string;event:string}[]; attempts:Attempt[]; analysis:Record<string,number|string>;
  approval?:string; review?:{baseline:number; cases:Case[]; reservedCpuHours:number; sourceSha256:string; templateSha256:string; revision:number};
};
const active = (row:StudyRecord) => ['running','paused','stopping'].includes(row.status);
const readable = (key:string) => key.replaceAll('-', ' ');
const format = (value:number) => Number(value.toPrecision(9)).toString();

export function useStudyPlans(project:string, visible:boolean) {
  const [rows, setRows] = useState<StudyRecord[]>();
  const [issue, setIssue] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    let timer:ReturnType<typeof setTimeout>;
    const read = async () => {
      if (abort.signal.aborted) return;
      let delay = 6000;
      try {
        if (!document.hidden) {
          const {studies} = await localRequest<{studies:StudyRecord[]}>('studies/'+project, 'POST', {action:'list'}, abort.signal);
          if (abort.signal.aborted) return;
          if (studies.some(active)) delay = 1500;
          setRows(studies.sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)));
          setIssue('');
        }
      } catch (error) {
        if (!abort.signal.aborted) { setRows(undefined); setIssue((error as Error).message); }
      }
      if (!abort.signal.aborted) timer = setTimeout(read, delay);
    };
    void read();
    return () => { abort.abort(); clearTimeout(timer); };
  }, [project, version, visible]);
  return { rows, issue, update(row:StudyRecord) {
    setRows(old => [row,...(old ?? []).filter(item => item.id !== row.id)]);
    setVersion(v => v+1);
  }};
}

export function StudyAutomation({ project, targets, plans, proposal, disabled, prepare }:{
  project:string; targets:{id:string; provenance:StudyProvenance}[]; plans:ReturnType<typeof useStudyPlans>;
  proposal?:StudyRecord; disabled:boolean; prepare:(ids:string[])=>Promise<number|undefined>;
}) {
  const {t} = useLocale();
  const meta = targets[0].provenance;
  const md = isMdParameter(meta.parameter);
  const mesh = ['k-grid','cutoff','density-cutoff'].includes(meta.parameter);
  const history = plans.rows?.filter(item=>item.study===meta.studyId) ?? [];
  const current = history.find(active) ?? history[0];
  const [editing,setEditing] = useState(false);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [custom,setCustom] = useState<StudySpec>();
  const original = proposal && proposal.spec.axis === meta.parameter &&
    JSON.stringify(proposal.spec.values) === JSON.stringify(targets.map(item=>item.provenance.value)) ? proposal : undefined;
  const record = editing ? undefined : current;
  const spec:StudySpec = record?.spec ?? custom ?? original?.spec ?? current?.spec ?? {
    axis:meta.parameter, values:targets.map(item => item.provenance.value), question:meta.question ?? '', hypothesis:'',
    reference:'', metric:md?'tempK':'energy', windowPs:md?[0,1]:null, tolerance:md?1:.001,
    maxJobs:targets.length, maxParallel:1, wallSeconds:1800, durationSeconds:1800*targets.length, cpuHours:targets.length*3,
  };
  const set = (patch:Partial<StudySpec>) => setCustom({...spec,...patch});
  const unit = units[spec.metric];
  const action = async (operation:string) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const payload:Record<string,unknown> = { action:operation, id:record?.id };
      if (operation === 'review') {
        const revision = await prepare(targets.map(item=>item.id));
        if (revision === undefined) throw Error(t('Save the inputs before review.', 'Simpan input sebelum meninjau.'));
        Object.assign(payload, {revision, study:meta.studyId, spec});
        if (editing && current?.replication) payload.reviseFrom = current.id;
        else if (!custom || original?.replication) payload.id = original?.id;
      } else if (operation === 'approve') payload.approval = record?.approval;
      else if (operation === 'resume' && record?.reason === 'review-warnings')
        payload.warnings = record.attempts.filter(a=>a.warning).map(a=>a.manifestSha256);
      const next = await localRequest<StudyRecord>('studies/'+project,'POST',payload);
      plans.update(next); setEditing(false); setCustom(undefined);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  };
  const limit = (key:'maxJobs'|'maxParallel'|'wallSeconds'|'durationSeconds'|'cpuHours'|'tolerance', label:string) =>
    <label>{label}<input type="number" min={key==='tolerance'||key==='cpuHours'?0:1} max={key==='maxJobs'||key==='maxParallel'?targets.length:undefined}
      step={key==='cpuHours'||key==='tolerance'?'any':1} required value={spec[key] || ''} onChange={e=>set({[key]:Number(e.target.value)})}/></label>;
  const info = record?.review;
  const cluster = info?.cases[0].cluster;
  const replication = current?.replication ?? original?.replication;
  const attempts = record?.attempts ?? [];
  const verified = attempts.filter(item=>item.state==='verified').length;
  const fit = record?.analysis;
  const rule = mesh ? t('Stop when the spread of three consecutive energies is within tolerance.','Berhenti bila rentang tiga energi berurutan memenuhi toleransi.')
    : spec.axis==='velocity-seed' ? t('Report mean and standard error from at least three distinct seeds. Check independence and equilibration.','Rata-rata dan galat baku perlu tiga seed berbeda. Periksa independensi dan kesetimbangan.')
    : md ? t('Use the same sample times in every case.','Gunakan waktu sampel yang sama di setiap kasus.')
    : parameterDefinition(spec.axis).geometry ? t('Fit a local minimum with five or more points. Fractional coordinates stay fixed.','Estimasi minimum lokal dengan minimal lima titik. Koordinat fraksional tetap.')
    : t('Compare every case against the first.','Bandingkan setiap kasus dengan kasus pertama.');
  return <details className="study-driver" open={!!record || !!original || editing || undefined}>
    <summary><ChevronRight size={14}/>{t('Research plan','Rencana riset')}
      <span>{record ? readable(record.reason || record.status) : t('Set limits','Atur batas')}</span>
      {info && <small>{verified} / {spec.maxJobs} {t('measured','terukur')}</small>}</summary>
    <div className="study-driver-body">
      {error && <p role="alert" className="study-validation">{error}</p>}
      {replication && <details className="study-paper" open={!record}>
        <summary>{t('Publication','Publikasi')} · {replication.citation || 'PDF '+replication.sourceId.slice(0,10)}
          {replication.page ? ' · p. '+replication.page : ''} · {replication.level}</summary>
        <ParameterReview parameters={replication.parameters}/>
        <p>{t('Compare these candidates with the saved inputs. Missing or ambiguous values require independent review.',
          'Cocokkan kandidat ini dengan input tersimpan. Tinjau sendiri nilai yang hilang atau ambigu.')}</p>
        {replication.result && <p>{t('Reported','Dilaporkan')} · {replication.result.value} {replication.result.unit}</p>}
      </details>}
      {!record && <form className="study-fields" onSubmit={e=>{e.preventDefault();void action('review');}}>
        {original?.agent && <p>{custom ? t('Edited as a new local plan.','Diedit sebagai rencana lokal baru.') : t('Proposed by ','Diusulkan oleh ')+original.agent}</p>}
        <label>{t('Research question','Pertanyaan riset')}<input value={spec.question} required maxLength={320} onChange={e=>set({question:e.target.value})}/></label>
        <label>{t('Hypothesis','Hipotesis')}<input value={spec.hypothesis} required maxLength={320} onChange={e=>set({hypothesis:e.target.value})}/></label>
        {!replication && <label>{t('Reference (optional)','Referensi (opsional)')}<input value={spec.reference} maxLength={320} onChange={e=>set({reference:e.target.value})}/></label>}
        {md && <div className="study-driver-grid">
          <UiSelect compact label={t('Observable','Besaran')} options={Object.entries(metrics).map(([value,label])=>({value,label:label+' · '+units[value as Metric]}))}
            value={spec.metric} disabled={!!replication} onChange={value=>set({metric:value as Metric})}/>
          {([0,1] as const).map(i=><label key={i}>{i?t('Until (ps)','Sampai (ps)'):t('From (ps)','Dari (ps)')}
            <input type="number" required step="any" min={0} value={spec.windowPs![i]} onChange={e=>{ const windowPs:[number,number]=[...spec.windowPs!]; windowPs[i]=Number(e.target.value);set({windowPs}); }}/></label>)}
        </div>}
        <div className="study-driver-grid">
          {limit('maxJobs', t('Job limit','Batas job'))}
          {limit('cpuHours', 'CPU-hours')}
          {!mesh && limit('maxParallel', t('Parallel jobs','Job paralel'))}
          {limit('wallSeconds', t('Per job (s)','Per job (s)'))}
          {limit('durationSeconds', t('Total time (s)','Waktu total (s)'))}
          {(mesh || parameterDefinition(spec.axis).geometry) && limit('tolerance',t('Tolerance','Toleransi')+' · '+unit)}
        </div>
        <p>{rule} {t('Only the primary solver runs. Queue time counts toward limits.','Hanya solver utama yang dijalankan. Waktu antre termasuk batas.')}</p>
        <div className="study-driver-actions">
          {editing && <button type="button" className="study-secondary" onClick={()=>{setEditing(false);setCustom(undefined);}}>{t('Cancel','Batal')}</button>}
          <button className="study-primary" disabled={disabled || busy}>{busy?t('Checking…','Memeriksa…'):t('Review plan','Tinjau rencana')}</button>
        </div>
      </form>}
      {info && record && <>
        <div className="study-driver-goal">
          <strong>{spec.question}</strong>
          <p>{spec.hypothesis}</p>
          {spec.reference && !replication && <p>{spec.reference}</p>}
        </div>
        <div className="study-driver-meta" aria-label={t('Compute limits','Batas komputasi')}>
          <strong>{cluster?.name || (info.cases[0].machine==='personal' ? t('Your computer','Komputer Anda') : info.cases[0].machine)}</strong>
          {cluster?.scheduler && <span>{cluster.scheduler==='slurm'?'Slurm':'OpenPBS'}{cluster.queue && ' · '+cluster.queue}</span>}
          {cluster?.nodes ? <span>{cluster.nodes} × {cluster.ranksPerNode} MPI · {cluster.wallSeconds} s</span>
            : <span>{[...new Set(info.cases.map(row=>row.cpus))].join(', ')} CPU</span>}
          <span>{[...new Set(info.cases.map(row=>row.memoryMiB))].join(', ')} MiB</span>
          <span>{format(info.reservedCpuHours)} / {spec.cpuHours} CPU-h</span>
          <span>{spec.maxParallel} {t('parallel','paralel')}</span><span>{spec.wallSeconds} s / job</span><span>{spec.durationSeconds} s {t('overall','total')}</span>
        </div>
        <p>{rule} {(mesh || parameterDefinition(spec.axis).geometry) && '≤ '+spec.tolerance+' '+unit} {spec.windowPs && metrics[spec.metric as keyof typeof metrics]+' · '+spec.windowPs.join('–')+' ps'}</p>
        {record.status==='review' && <p>{t('Approval runs these cases while Phynite Lab stays open. Limits include queue time.',
          'Setelah disetujui, kasus ini berjalan selama Phynite Lab terbuka. Batas waktu mencakup antrean.')}</p>}
        {record.status==='paused' && <p>{t('No new jobs will start. Running jobs and time limits continue.',
          'Tidak ada job baru. Job yang aktif dan batas waktu tetap berjalan.')}</p>}
        <ol className="study-driver-list">
          {info.cases.map((item,i)=>{
            const a=attempts[i];
            return <li key={item.target}><span>{item.x} {meta.unit} {i===0?'· baseline':''}</span>
              <span>{a?.diagnostic || a?.warnings?.join(', ') || a?.warning || a?.state || (i>=spec.maxJobs || (!active(record) && record.status!=='review')?t('Excluded','Dikecualikan'):t('Waiting','Menunggu'))}</span>
              <span>{a?.value!==undefined ? format(a.value)+' '+unit : '—'}{a?.count && ' · n='+a.count}</span></li>;
          })}
        </ol>
        {fit && <div className="study-driver-meta">
          {typeof fit.spread==='number' && <span>{t('Spread','Rentang')} {format(fit.spread)} {unit}</span>}
          {typeof fit.mean==='number' && <span>{t('Mean','Rerata')} {format(fit.mean)} ± {format(Number(fit.standardError))} {unit} (SE)</span>}
          {typeof fit.volumePerAtomA3==='number' && <span>V₀ {format(fit.volumePerAtomA3)} Å³/atom</span>}
          {typeof fit.bulkModulusGPa==='number' && <span>B₀ {format(fit.bulkModulusGPa)} GPa</span>}
          {typeof fit.fitQuality==='string' && <span>{readable(fit.fitQuality)}</span>}
          {fit.fit && <span>{fit.fit==='quadratic' ? 'Minimum '+format(Number(fit.minimumAt))+'% · RMSE '+format(Number(fit.rmseEvPerAtom))+' '+unit : readable(String(fit.fit))}</span>}
        </div>}
        {fit?.status==='review-warnings' && <p role="status">{t('Solver warnings require review. Further measurements cannot establish convergence for this plan.','Tinjau peringatan solver. Pengukuran berikutnya tidak dapat memastikan konvergensi rencana ini.')}</p>}
        <div className="study-driver-actions">
          {record.status==='review' && <button className="study-primary" disabled={disabled || busy} onClick={()=>void action('approve')}><Play size={13}/>{t('Approve & run','Setujui & jalankan')}</button>}
          {record.status==='running' && <button className="study-secondary" disabled={busy} onClick={()=>void action('pause')}><Pause size={13}/>{t('Pause','Jeda')}</button>}
          {/* An approved study uses its saved inputs. Recheck those on the server even if the Add node inventory is refreshing. */}
          {record.status==='paused' && <button className="study-primary" disabled={busy} onClick={()=>void action('resume')}><Play size={13}/>{record.reason==='review-warnings'?t('Continue collection only','Lanjutkan pengukuran saja'):t('Resume','Lanjutkan')}</button>}
          {['running','paused'].includes(record.status) && <button className="study-secondary" disabled={busy} onClick={()=>void action('stop')}><Square size={12}/>{t('Stop','Hentikan')}</button>}
          {!active(record) && <button className="study-secondary" onClick={()=>{setCustom(record.spec);setEditing(true);}}>{t('Revise plan','Revisi')}</button>}
        </div>
        <details className="study-ledger">
          <summary>{t('Experiment ledger','Riwayat eksperimen')} · {record.events.length}</summary>
          {cluster?.profileSha256 && <p>{t('Cluster profile','Profil klaster')} · {cluster.profileSha256}</p>}
          <p>{t('Fixed inputs','Input tetap')} · {info.cases[0].fixedSha256}</p>
          <p>{t('Fixed template','Template tetap')} · {info.templateSha256}</p>
          <p>{t('Structure','Struktur')} · {info.sourceSha256}</p>
          {record.events.map((item,i)=><div key={i}><time>{new Date(item.at).toLocaleString()}</time> {readable(item.event)}</div>)}
          {history.map(item=><a key={item.id} download={'study-'+item.id+'.json'} href={'data:application/json;charset=utf-8,'+encodeURIComponent(JSON.stringify(item,null,2))}>
            <Download size={13}/>{t('Export ledger','Ekspor riwayat')} · {new Date(item.updatedAt).toLocaleString()}</a>)}
        </details>
      </>}
    </div>
  </details>;
}
