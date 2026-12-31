'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { ArrowUpRight, ChevronRight, Download, X } from 'lucide-react';
import { SchedulerHistory, statusLabel } from './SchedulerHistory';
import { activityPhase } from '@/lib/scheduler-reading';
import type { WorkflowNode } from '@/lib/project-workflow';
import { projectToolSet, reviewToolSet } from '@/lib/tool-set';
import { toolKey } from '@/lib/tools-sdk-registry';
import { useLocalTools, downloadToolJson } from './use-local-tools';
import { localRequest } from '@/lib/local-api';
import type { Library } from '@/lib/paper-evidence';
import { useStudyPlans } from './StudyAutomation';
import { ResearchMemory } from './ResearchMemory';
import { useCanvasWorkspace } from './CanvasWorkspace';
import { useProjectLedger } from './useProjectLedger';
import { phyniteApi } from '@/lib/phynite-api';
import { diagnosticMessages } from '@/lib/scientific-compare';
import { experimentDiagnostic, ledgerExport, matchedExperiments, timing, type Experiment } from '@/lib/experiment-ledger';
import { useLocale } from '@/app/locale-provider';
import './experiment-ledger.css';

function downloaded(filename:string, content:string, mime:string) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content],{type:mime}));
  link.download = filename;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),5000);
}

function RunDetails({row,projectId,onSave,asOf}:{row:Experiment;projectId:string;asOf:string;onSave:()=>void}) {
  const {t,intlLocale} = useLocale();
  const [note,setNote] = useState('');
  const [message,setMessage] = useState('');
  const [saving,setSaving] = useState(false);
  const diagnostic = experimentDiagnostic(row);
  const seconds = timing(row);
  const digest = row.inputSha256 || row.snapshotSha256;
  const labels = {CALCULATION:'QE',MD_SIMULATION:'MD',MD_ANALYSIS:t('MD analysis','Analisis MD'),
    PROJECT_RUN:t('Workflow','Alur kerja'),MLIP_JOB:'MLIP'};
  const label = row.name || row.calculationType || labels[row.kind] || row.kind;
  const resources = row.effectiveResources;
  const target = row.compute === 'personal' ? t('This computer','Komputer ini') : row.compute?.toUpperCase();
  const state = statusLabel(activityPhase(row,asOf),t);
  async function decide(event:FormEvent) {
    event.preventDefault();
    if (!note.trim() || saving) return;
    setSaving(true);
    try {
      await phyniteApi('/v1/projects/' + encodeURIComponent(projectId) + '/research-events',{method:'POST',body:{
        eventType:'decision',title:t('Decision on ','Keputusan untuk ') + row.id,
        summary:note.trim(),runId:row.id,jobKind:row.kind,
      }});
      setNote('');setMessage(t('Saved to the timeline.','Disimpan di linimasa.'));onSave();
    } catch { setMessage(t('Could not record the decision. Check project access.','Keputusan gagal disimpan. Periksa akses proyek.')); }
    finally { setSaving(false); }
  }
  return <details className="ledger-row">
    <summary>
      <ChevronRight size={13}/>
      <span><strong>{label}</strong><small>{[row.id.slice(-8),target,new Date(row.createdAt).toLocaleString(intlLocale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'})].filter(Boolean).join(' · ')}</small></span>
      <span data-issue={!!diagnostic}>{state}</span>
    </summary>
    <div>
      {diagnostic && <p className="ledger-problem">{diagnosticMessages(t)[diagnostic]}</p>}
      <dl>
        <dt>Run ID</dt><dd>{row.id}</dd>
        {row.calculationType && <><dt>{t('Method','Metode')}</dt><dd>{row.calculationType}</dd></>}
        {seconds != null && <><dt>{t('Elapsed','Durasi')}</dt><dd>{seconds} s</dd></>}
        {row.solverTimeSeconds != null && <><dt>Solver</dt><dd>{row.solverTimeSeconds} s</dd></>}
        {resources?.vcpus != null && <><dt>CPU</dt><dd>{resources.vcpus} vCPU</dd></>}
        {resources?.memoryMiB != null && <><dt>{t('Allocated','Alokasi')}</dt><dd>{resources.memoryMiB} MiB</dd></>}
        {row.memoryPeakMiB != null && <><dt>{t('Peak RAM','Puncak RAM')}</dt><dd>{row.memoryPeakMiB} MiB</dd></>}
        {row.completedAt && <><dt>{t('Finished','Selesai')}</dt><dd>{row.completedAt}</dd></>}
      </dl>
      <SchedulerHistory run={row} asOf={asOf}/>
      {digest && <p>{row.inputSha256 ? 'Input' : 'Snapshot'} SHA-256<code>{digest}</code></p>}
      <form onSubmit={decide}>
        <textarea rows={2} maxLength={1000} aria-label={t('Decision','Keputusan')} placeholder={t('Why keep or reject this run?','Alasan menerima atau menolak run ini?')}
          disabled={saving} value={note} onChange={event=>{setNote(event.target.value);setMessage('');}}/>
        <button className="v6-button" disabled={!note.trim() || saving}>{t('Record decision','Catat keputusan')}</button>
        {message && <small role="status">{message}</small>}
      </form>
    </div>
  </details>;
}

function CanvasTools({ nodes }: { nodes:WorkflowNode[] }) {
  const { t } = useLocale();
  const { tools } = useLocalTools();
  const set = useMemo(() => {
    if (!tools) return;
    try {
      const text = projectToolSet(nodes);
      return { text, ...reviewToolSet(text, tools) };
    } catch { return; }
  }, [nodes,tools]);
  return <details className="ledger-extensions">
    <summary>{t('Canvas tools', 'Alat Canvas')}{set && ' · ' + set.entries.length}</summary>
    {!set ? <p role="alert">{t('Check each tool version. Only intact v2 sources can be exported together.',
      'Periksa setiap versi alat. Hanya sumber v2 utuh yang bisa diekspor bersama.')}</p> : <>
      {set.entries.map(({ manifest, state }) => <div key={toolKey(manifest)}>
        <span>{toolKey(manifest)}</span>
        <small>{state === 'enabled' ? t('Ready','Siap') : state === 'disabled' ? t('Disabled','Nonaktif')
          : state === 'conflict' ? t('Different source','Sumber berbeda') : t('Missing','Belum terpasang')}</small>
      </div>)}
      <p>{t('Only the original tool definitions. No project data or inputs.',
        'Hanya definisi asli alat. Data proyek dan input tetap lokal.')}</p>
      <code>SHA-256 {set.sha256}</code>
      <button type="button" className="v6-button" onClick={() => downloadToolJson(set.text, 'phynite-tools')}>
        <Download size={14}/>{t('Export tool set', 'Ekspor kumpulan alat')}</button>
    </>}
  </details>;
}

type OpenStudies = (target?:{md:boolean;study:{id:string;name:string}})=>void;
function ProjectEvidence({projectId,onStudies}:{projectId:string;onStudies?:OpenStudies}){
  const {t}=useLocale();
  const [open,setOpen]=useState(false);
  const {rows,issue}=useStudyPlans(projectId,open);
  const [library,setLibrary]=useState<Library>();
  const [error,setError]=useState('');
  useEffect(()=>{
    if(!open)return;
    const abort=new AbortController();
    localRequest<Library>('papers/'+projectId,'POST',{action:'list'},abort.signal)
      .then(data=>{if(!abort.signal.aborted)setLibrary(data);})
      .catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    return ()=>abort.abort();
  },[open,projectId]);
  return <details className="ledger-evidence" onToggle={e=>{setOpen(e.currentTarget.open);if(!e.currentTarget.open){setLibrary(undefined);setError('');}}}>
    <summary>{t('Evidence & studies','Bukti & studi')}</summary>
    {open && <>
      {(issue || error) && <p role="alert">{issue || error}</p>}
      {!issue && !error && !(library && rows) && <p role="status">{t('Loading…','Memuat…')}</p>}
      {library && rows && <div>
        <small>{library.sources.length} {t('sources','sumber')} · {library.claims.length} {t('claims','klaim')} · {rows.length} {t('plans','rencana')}</small>
        {library.claims.map(claim=><article key={claim.id}>
          <strong>{claim.text}</strong>
          <small>{claim.citation || 'PDF '+claim.sourceId.slice(0,8)} · {claim.level} {claim.page && ' · p. '+claim.page}</small>
        </article>)}
        {rows.map(row=><article key={row.id}>
          <strong>{row.spec.question}</strong>
          {row.spec.reference && <small>{row.replication && !row.replication.citation
            ? 'PDF '+row.replication.sourceId.slice(0,10)+' · p. '+row.replication.page : row.spec.reference}</small>}
          <small>{row.reason || row.status} · {row.attempts.filter(a=>a.state==='verified').length}/{row.spec.maxJobs}</small>
          {row.attempts.map(a=><code key={a.runId}>{a.runId.slice(-8)} · {a.diagnostic || a.warning || a.state}</code>)}
          {onStudies && row.study && row.attempts.length>=2 && <button type="button" className="v6-button"
            onClick={()=>onStudies({md:row.spec.metric!=='energy',study:{id:row.study!,name:row.spec.question}})}>Scientific Compare <ArrowUpRight/></button>}
        </article>)}
        {onStudies && <button type="button" className="v6-button" onClick={()=>onStudies()}>{t('Open Studies','Buka Studi')} <ArrowUpRight/></button>}
      </div>}
    </>}
  </details>;
}

export function ResearchContextPanel({ projectId, nodes, onClose, onCompare, onStudies }: {
  nodes:WorkflowNode[]; projectId:string; onClose:()=>void; onCompare?:(md:boolean)=>void; onStudies?:OpenStudies;
}) {
  const { t, intlLocale } = useLocale();
  const team = useCanvasWorkspace().projects.find(item=>item.id === projectId);
  const {data,failed,retry,more,loading} = useProjectLedger(projectId,true);
  const [timeline,setTimeline] = useState(false);
  const [filter,setFilter] = useState('all');
  const [query,setQuery] = useState('');
  const runs = matchedExperiments(data?.runs ?? [],filter,query);
  const events = (data?.events ?? []).filter(event=>[event.title,event.summary,event.runId].join(' ').toLowerCase().includes(query.toLowerCase().trim()));
  const first = runs.find(row=>row.kind === 'MD_SIMULATION' || row.calculationType === 'Total energy');
  function download(format:'json'|'csv') {
    if (!data) return;
    downloaded('phynite-runs.'+format,ledgerExport(runs,data,format),format==='csv' ? 'text/csv' : 'application/json');
  }
  const label = t('Research context','Konteks riset');
  return <aside className="research-context-panel" aria-label={label} onKeyDown={event=>{if(event.key === 'Escape')onClose();}}>
    <header><div><strong>{label}</strong><small>{data?.project.name}</small></div>
      <button type="button" onClick={onClose} aria-label={t('Close research context','Tutup konteks riset')}><X size={15}/></button>
    </header>
    <ProjectEvidence projectId={projectId} onStudies={onStudies}/>
    {team && <ResearchMemory key={team.workspace+team.code} workspace={team.workspace} code={team.code}/>}
    {nodes.some(node => node.kind === 'tool') && <CanvasTools nodes={nodes}/>}
    <div className="ledger-tabs">
      <button type="button" className="v6-button" aria-pressed={!timeline} onClick={()=>setTimeline(false)}>
        {t('Runs','Run')}{data && ' · '+data.totalRuns}
      </button>
      <button type="button" className="v6-button" aria-pressed={timeline} onClick={()=>setTimeline(true)}>{t('Timeline','Linimasa')}</button>
      {onCompare && <button type="button" className="v6-button" onClick={()=>onCompare(first?.kind === 'MD_SIMULATION')}>Scientific Compare <ArrowUpRight/></button>}
    </div>
    <div className="ledger-tools">
      <input type="search" value={query} placeholder={t('Search history','Cari riwayat')} aria-label={t('Search history','Cari riwayat')} onChange={event=>setQuery(event.target.value)}/>
      {!timeline && <select aria-label={t('Run filter','Filter run')} value={filter} onChange={event=>setFilter(event.target.value)}>
        <option value="all">{t('All runs','Semua run')}</option>
        <option value="active">{t('Active','Aktif')}</option>
        <option value="complete">{t('Completed','Selesai')}</option>
        <option value="issues">{t('Diagnostics','Diagnostik')}</option>
      </select>}
    </div>
    <div className="ledger-history" aria-busy={loading}>
      {failed ? <p role="alert">{t('History unavailable.','Riwayat tidak tersedia.')} <button type="button" className="v6-button" onClick={retry}>{t('Retry','Coba lagi')}</button></p>
        : !data ? <p role="status">{t('Loading history…','Memuat riwayat…')}</p>
        : timeline ? <>
          {events.map(event=><article key={event.id}><small>{new Date(event.createdAt).toLocaleString(intlLocale)}</small>
            <strong>{event.title}</strong>{event.summary && <p>{event.summary}</p>}</article>)}
          {!events.length && <p>{query?t('No matching events','Tidak ada hasil'):t('No events yet','Belum ada aktivitas')}</p>}
          {data.events.length < data.totalEvents && <button type="button" className="v6-button" disabled={loading} onClick={()=>more('events')}>{t('Older events','Aktivitas sebelumnya')}</button>}
        </> : <>
          {runs.map(row=><RunDetails key={row.kind+row.id} row={row} asOf={data.generatedAt} projectId={projectId} onSave={retry}/>)}
          {!runs.length && <p>{data.totalRuns?t('No matching runs','Tidak ada hasil'):t('No runs yet','Belum ada run')}</p>}
          {data.nextBefore && <button type="button" className="v6-button" disabled={loading} onClick={()=>more('runs')}>{t('Older runs','Run sebelumnya')}</button>}
        </>}
    </div>
    {data && !timeline && !!runs.length && <footer><Download size={14}/><small>{t('Export visible runs','Ekspor run terlihat')} ({runs.length})</small>
      <button type="button" className="v6-button" onClick={()=>download('csv')}>CSV</button>
      <button type="button" className="v6-button" onClick={()=>download('json')}>JSON</button>
    </footer>}
  </aside>;
}
