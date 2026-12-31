'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowRight, FileUp, Search } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import type { AiPaper } from '@/lib/ai-literature';
import { citationIdentity } from '@/lib/literature-citation';
import { localRequest } from '@/lib/local-api';
import { studyLink, type Claim, type Library, type Parameter, type Source } from '@/lib/paper-evidence';
import { units, type Metric } from '@/lib/scientific-compare';
import { isMdParameter } from '@/lib/md-parameter-study';
import { studyParameters, studyValues, type StudyParameter } from '@/lib/workflow-parameter-study';
import type { StudySpec } from './StudyAutomation';
import './literature.css';

type Page = {page:number; sectionIndices:number[]};
type Index = {sectionCount:number; pagesIndex:Page[]; toc:{title:string; pageStart:number}[];
  captions:{text:string;page:number}[]; references:{text:string;page:number}[]};
type Section = {text:string; reference:string; sectionIndex:number; page?:number};
type Agent = {name:string; excerpts:string[]};
type Method = 'DFT'|'MD';

export function ParameterReview({parameters}:{parameters:Parameter[]}) {
  const {t}=useLocale();
  const labels:Record<string,string>={
    functional:t('Functional','Fungsional'), pseudopotential:t('Pseudopotential','Pseudopotensial'),
    kMesh:'K-point mesh', convergence:t('SCF tolerance','Toleransi SCF'),
    temperature:t('Temperature','Suhu'), pressure:t('Pressure','Tekanan'), timeStep:t('Time step','Langkah waktu'),
    ensemble:t('Ensemble','Ensembel'), duration:t('Duration','Durasi'), potential:t('Potential','Potensial'), seed:'Velocity seed',
  };
  return <dl className="lit-parameters">
    {parameters.map(row=><div key={row.field} data-status={row.status}>
      <dt>{labels[row.field] ?? row.field}</dt><dd>{row.status==='missing' ? t('Missing','Tidak disebutkan') :
        (row.status==='ambiguous' ? t('Review · ','Periksa · '):'')+
        row.candidates.map(c=>[c.value,c.unit].filter(Boolean).join(' ')).join(' / ')}</dd>
    </div>)}
  </dl>;
}

function Observable({method,value,onChange,disabled}:{method:Method;value:Metric;onChange:(v:Metric)=>void;disabled?:boolean}) {
  const {t}=useLocale();
  const labels={energy:t('Energy','Energi'),tempK:t('Temperature','Suhu'),pressureBar:t('Pressure','Tekanan'),
    potentialEnergyEv:t('Potential energy','Energi potensial')};
  return <select value={value} aria-label={t('Observable','Besaran')} disabled={disabled}
    onChange={e=>onChange(e.target.value as Metric)}>
    {(Object.keys(labels) as Metric[]).filter(k=>(k==='energy')===(method==='DFT')).map(k=>
      <option value={k} key={k}>{labels[k]} · {units[k]}</option>)}
  </select>;
}

function Replicate({project,claim}:{project:string;claim:Claim}){
  const {t}=useLocale();
  const md=claim.method==='MD';
  const [axis,setAxis]=useState<StudyParameter>(md?'target-temperature':'cutoff');
  const [metric,setMetric]=useState<Metric>(claim.result?.metric ?? (md?'tempK':'energy'));
  const [status,setStatus]=useState<'idle'|'busy'|'saved'>('idle');
  const [error,setError]=useState('');
  const axes=studyParameters.filter(p=>isMdParameter(p.id)===md);
  const unit=axes.find(a=>a.id===axis)!.unit;
  async function submit(event:FormEvent<HTMLFormElement>){
    event.preventDefault();
    if(status!=='idle')return;
    setStatus('busy'); setError('');
    const form=new FormData(event.currentTarget);
    try{
      const values=studyValues(String(form.get('values')));
      const spec:StudySpec={question:String(form.get('question')),hypothesis:String(form.get('hypothesis')),
        reference:claim.citation||'pdf:'+claim.sourceId,metric,axis,values,tolerance:Number(form.get('tolerance')),
        windowPs:md?[Number(form.get('from')),Number(form.get('until'))]:null,
        maxJobs:values.length,maxParallel:1,wallSeconds:1800,durationSeconds:1800*values.length,cpuHours:values.length*3};
      await localRequest('papers/'+project,'POST',{action:'replicate',id:claim.id,spec});
      setStatus('saved');
    }catch(e){setStatus('idle');setError((e as Error).message);}
  }
  if (status==='saved') return <div className="lit-actions">
    <span role="status">{t('Draft saved','Draf tersimpan')}</span>
    <a className="v6-button" href={studyLink(project)}>{t('Open Studies','Buka Studi')} <ArrowRight/></a>
  </div>;
  return <form onSubmit={submit}>
    <p>{t('Check the source and bind the fixed inputs on Canvas. Review resource limits in Studies before approval.',
      'Periksa sumber dan input tetap di Kanvas. Tinjau batas komputasi di Studi sebelum menyetujui.')}</p>
    <label>{t('Research question','Pertanyaan riset')}<input name="question" required maxLength={320}/></label>
    <label>{t('Hypothesis','Hipotesis')}<input name="hypothesis" required maxLength={320} defaultValue={claim.text}/></label>
    <div className="lit-pair">
      <label>{t('Variable','Variabel')}<select value={axis} onChange={e=>setAxis(e.target.value as StudyParameter)}>
        {axes.map(p=><option value={p.id} key={p.id}>{t(p.en,p.idLabel)}</option>)}</select></label>
      <label>{t('Cases','Kasus')} ({unit})
        <input key={axis} name="values" required placeholder={t('Comma-separated','Pisahkan dengan koma')}/></label>
      <label>{t('Observable','Besaran')}<Observable method={claim.method} value={metric} onChange={setMetric} disabled={!!claim.result}/></label>
      <label>{t('Tolerance','Toleransi')} ({units[metric]})<input name="tolerance" type="number" min="0" step="any" required/></label>
      {md && <><label>{t('From','Dari')} (ps)<input name="from" type="number" step="any" min="0" required/></label>
        <label>{t('Until','Sampai')} (ps)<input name="until" type="number" step="any" min="0" required/></label></>}
    </div>
    {error && <p role="alert">{error}</p>}
    <button className="v6-button" type="submit" disabled={status!=='idle'}>{t('Save replication draft','Simpan draf replikasi')}</button>
  </form>;
}

function ExcerptAccess({project,claim}:{project:string;claim:Claim}) {
  const {t}=useLocale();
  const [agents,setAgents]=useState<Agent[]>();
  const [error,setError]=useState('');
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    const abort=new AbortController();
    localRequest<{agents:Agent[]}>('papers/'+project,'POST',{action:'agents'},abort.signal)
      .then(r=>{if(!abort.signal.aborted)setAgents(r.agents);})
      .catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    const refresh=()=>setRevision(v=>v+1);
    window.addEventListener('focus',refresh);
    return ()=>{abort.abort();window.removeEventListener('focus',refresh);};
  },[project,revision]);
  async function toggle(agent:string,allow:boolean){
    setError('');setAgents(undefined);
    try{await localRequest('papers/'+project,'POST',{action:'permission',agent,allow,id:claim.id});}
    catch(e){setError((e as Error).message);}
    finally{setRevision(v=>v+1);}
  }
  return <section className="lit-agents">
    <p>{t('Only the quoted text, its citation and page are available to selected agents this session.',
      'Hanya kutipan, sitasi, dan halaman ini yang dapat dibaca agen terpilih selama sesi ini.')}</p>
    {error && <p role="alert">{error}</p>}
    {agents?.length===0 && <small>{t('No live agent grant for this project.','Belum ada izin agen aktif untuk proyek ini.')}</small>}
    {agents?.map(agent=><label key={agent.name}>
      <input type="checkbox" checked={agent.excerpts.includes(claim.id)} onChange={e=>void toggle(agent.name,e.target.checked)}/>{agent.name}
    </label>)}
  </section>;
}

function EvidenceMatrix({project,claims,onRead}:{project:string;claims:Claim[];onRead:(claim:Claim)=>void}) {
  const {t}=useLocale();
  const [active,setActive]=useState('');
  return <section className="lit-matrix">
    <h3>{t('Evidence matrix','Matriks bukti')} · {claims.length}</h3>
    {claims.length===0 && <p>{t('Select an excerpt to record a claim.','Pilih kutipan untuk mencatat klaim.')}</p>}
    {claims.map(claim=><details key={claim.id}>
      <summary><span>{claim.text}<small>{[claim.citation||'PDF · '+claim.sourceId.slice(0,8),
        claim.level,claim.page && 'p. '+claim.page].filter(Boolean).join(' · ')}</small></span>
        <span>{claim.method}{claim.result && <small>{claim.result.value} {claim.result.unit}</small>}</span></summary>
      <blockquote>{claim.quote}</blockquote>
      <button className="v6-button" type="button" onClick={()=>onRead(claim)}>{t('Locate source','Buka sumber')}</button>
      <details><summary>{t('Configuration draft','Draf konfigurasi')}</summary><ParameterReview parameters={claim.parameters}/></details>
      <details onToggle={e=>{if(e.currentTarget.open)setActive(claim.id);else setActive(v=>v===claim.id?'':v);}}>
        <summary>{t('Agent access','Akses agen')}</summary>{active===claim.id && <ExcerptAccess project={project} claim={claim}/>}
      </details>
      {claim.level!=='metadata' && <details><summary>{t('Create replication study','Buat studi replikasi')}</summary>
        <Replicate project={project} claim={claim}/></details>}
    </details>)}
  </section>;
}

function Reader({project,source,start,saved}:{project:string;source:Source;start:number;saved:(claim:Claim)=>void}) {
  const {t}=useLocale();
  const [index,setIndex]=useState<Index>();
  const [section,setSection]=useState<Section>();
  const [position,go]=useState(start);
  const [query,setQuery]=useState('');
  const [hits,setHits]=useState<{hits:(Omit<Section,'text'>&{snippet:string})[];totalMatches:number}>();
  const [selection,setSelection]=useState('');
  const [method,setMethod]=useState<Method>('DFT');
  const [metric,setMetric]=useState<Metric>('energy');
  const [draft,setDraft]=useState<{quote:string;method:Method;section:number;parameters:Parameter[]}>();
  const [error,setError]=useState('');
  const [waiting,pending]=useState(false);
  const path='papers/'+project;
  const id=source.id;
  useEffect(()=>{
    const abort=new AbortController();
    localRequest<Index>(path,'POST',{action:'index',source:id},abort.signal)
      .then(value=>{if(!abort.signal.aborted)setIndex(value);})
      .catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    return ()=>abort.abort();
  },[path,id]);
  useEffect(()=>{
    const abort=new AbortController();
    localRequest<Section>(path,'POST',{action:'read',section:position,source:id},abort.signal)
      .then(value=>{if(!abort.signal.aborted)setSection(value);})
      .catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    return ()=>abort.abort();
  },[path,id,position]);
  function move(i:number){
    if(i!==position){setSection(undefined);go(i);}
    setHits(undefined);setSelection('');setDraft(undefined);setError('');
  }
  const jump=(page:number)=>move(index?.pagesIndex[page-1]?.sectionIndices[0] ?? 0);
  async function run(task:()=>Promise<void>){
    if(waiting)return;
    setError('');pending(true);
    try{await task();}catch(e){setError((e as Error).message);}finally{pending(false);}
  }
  function selectText(field:HTMLTextAreaElement){
    setSelection(field.value.slice(field.selectionStart,field.selectionEnd));
  }
  const ready=draft && draft.section===position && draft.method===method && draft.quote===selection ? draft : undefined;
  return <section className="lit-reader-local">
    <div className="lit-actions"><strong>{source.title}</strong>
      <small>{source.level} {source.pages && '· '+source.pages+' pp.'}</small></div>
    {source.warnings?.map(message=><p key={message}>{message}</p>)}
    {index && source.pages && <>
      <form className="lit-query" onSubmit={e=>{e.preventDefault();void run(async()=>{
        setHits(await localRequest(path,'POST',{action:'search',source:id,query}));
      });}}>
        <input type="search" aria-label={t('Search PDF','Cari PDF')} placeholder={t('Find methods, tables or references','Cari metode, tabel, atau referensi')}
          maxLength={200} required value={query} onChange={e=>setQuery(e.target.value)}/>
        <button type="submit" disabled={waiting} className="v6-button"><Search/>{t('Find','Cari')}</button>
      </form>
      {hits && <div className="lit-hits"><small>{hits.totalMatches} {t('matching sections','bagian cocok')}</small>
        {hits.hits.map(hit=><button key={hit.sectionIndex} onClick={()=>move(hit.sectionIndex)}>
          <strong>{hit.reference}</strong> {hit.snippet}</button>)}</div>}
      <div className="lit-jumps">
        {([['toc',t('Sections','Bagian')],['captions',t('Figures & tables','Gambar & tabel')],['references',t('References','Referensi')]] as const)
          .map(([key,label])=>index[key].length>0 && <details key={key}><summary>{label} · {index[key].length}</summary>
            <div className="lit-hits">{index[key].map((item,i)=>
              <button key={i} onClick={()=>jump('page' in item ? item.page : item.pageStart)}>
                {'title' in item ? item.title : item.text}</button>)}</div>
          </details>)}
      </div>
      <small>{t('Extracted text only. Check scans, equations and tables against the PDF.',
        'Hanya teks hasil ekstraksi. Periksa pindaian, persamaan, dan tabel di PDF asli.')}</small>
    </>}
    {index && section ? <>
      {source.pages && <div className="lit-actions">
        <button type="button" className="v6-button" disabled={!position} onClick={()=>move(position-1)}>{t('Previous','Sebelumnya')}</button>
        <select aria-label={t('PDF page','Halaman PDF')} value={section.page} onChange={e=>jump(Number(e.target.value))}>
          {index.pagesIndex.map(p=><option key={p.page} value={p.page}>{t('Page','Halaman')} {p.page}</option>)}
        </select>
        <button type="button" className="v6-button" disabled={position+1>=index.sectionCount} onClick={()=>move(position+1)}>{t('Next','Berikutnya')}</button>
        <small>{section.reference}</small>
      </div>}
      <textarea key={position} readOnly aria-label={t('Source text','Teks sumber')} value={section.text}
        onSelect={e=>selectText(e.currentTarget)} onBlur={e=>selectText(e.currentTarget)}
        onMouseUp={e=>selectText(e.currentTarget)} onKeyUp={e=>selectText(e.currentTarget)}/>
      <div className="lit-actions">
        <select aria-label={t('Method','Metode')} value={method} onChange={e=>{setMethod(e.target.value as Method);setMetric(e.target.value==='MD'?'tempK':'energy');}}>
          <option>DFT</option><option>MD</option></select>
        <button type="button" className="v6-button" disabled={waiting || !selection.trim() || selection.length>2000}
          onClick={()=>void run(async()=>setDraft(await localRequest(path,'POST',{action:'extract',source:id,section:position,quote:selection,method})))}>
          {t('Use selection','Gunakan pilihan')}</button>
        <small>{selection.length}/2000 · {t('Select text above','Pilih teks di atas')}</small>
      </div>
      {ready && <form onSubmit={e=>{
        e.preventDefault(); const form=new FormData(e.currentTarget);
        void run(async()=>{
          const number=form.get('value');
          const claim=await localRequest<Claim>(path,'POST',{action:'claim',source:id,section:position,quote:ready.quote,
            method,text:String(form.get('claim')).trim(),citation:source.citation||String(form.get('citation')??'').trim(),
            result:number ? {value:Number(number),metric,unit:units[metric]}:null});
          saved(claim);
        });
      }}>
        <blockquote>{ready.quote}</blockquote>
        <details open><summary>{t('Configuration draft','Draf konfigurasi')}</summary>
          <ParameterReview parameters={ready.parameters}/></details>
        <small>{t('Check each candidate against the original. No settings are applied automatically.',
          'Periksa kandidat di sumber asli. Tidak ada pengaturan yang diterapkan otomatis.')}</small>
        {!source.citation && <label>{t('Public citation · optional','Sitasi publik · opsional')}
          <input name="citation" placeholder="doi:10.… / arXiv:…" maxLength={240}/></label>}
        <label>{t('Research claim','Klaim riset')}<input name="claim" maxLength={320} required/></label>
        {source.level!=='metadata' && <div className="lit-pair">
          <label>{t('Published observable','Besaran publikasi')}<Observable method={method} value={metric} onChange={setMetric}/></label>
          <label>{t('Reported value · optional','Nilai publikasi · opsional')}<input name="value" type="number" step="any"/></label>
        </div>}
        <p>{t('In team projects, claims with a DOI or arXiv ID appear in Research Memory. Quotes and PDF files stay local.',
          'Di proyek tim, klaim bersitasi DOI atau arXiv masuk Research Memory. Kutipan dan PDF tetap lokal.')}</p>
        <button className="v6-button" type="submit" disabled={waiting}>{t('Save claim','Simpan klaim')}</button>
      </form>}
    </> : !error && <p role="status">{t('Reading source…','Membaca sumber…')}</p>}
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function PaperEvidence({project,paper}:{project:string;paper?:AiPaper}) {
  const {t}=useLocale();
  const [library,update]=useState<Library>();
  const [selection,pick]=useState<{id:string;section:number}>();
  const [error,setError]=useState('');
  const [busy,setBusy]=useState(false);
  const file=useRef<HTMLInputElement>(null);
  const path='papers/'+project;
  useEffect(()=>{
    const abort=new AbortController();
    localRequest<Library>(path,'POST',{action:'list'},abort.signal).then(data=>{if(!abort.signal.aborted)update(data);})
      .catch(e=>{if(!abort.signal.aborted)setError(e.message);});
    return ()=>abort.abort();
  },[path]);
  async function addSource(pdf?:File) {
    if(busy || !library)return;
    setBusy(true);setError('');
    try{
      let next:Source;
      if(pdf){
        if(pdf.size>10485760)throw Error(t('Choose a PDF up to 10 MiB.','Pilih PDF maksimal 10 MiB.'));
        const response=await fetch('/api/local/'+path+'/pdf',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/pdf'},body:pdf});
        const result=await response.json() as Source & {error?:string};
        if(!response.ok)throw Error(result.error);
        next=result;
      }else if(paper){
        next=await localRequest(path,'POST',{action:'register',title:paper.title,citation:citationIdentity(paper),
          abstract:paper.abstract||'',provider:paper.source,retrievedAt:paper.retrievedAt});
      }else return;
      update({...library,sources:[next,...library.sources.filter(s=>s.id!==next.id)]});
      pick({id:next.id,section:0});
    }catch(e){setError((e as Error).message);}
    finally{setBusy(false);}
  }
  const current=library?.sources.find(s=>s.id===selection?.id);
  return <>
    <div className="lit-actions">
      <input type="file" hidden accept="application/pdf,.pdf" ref={file} onChange={e=>{
        const pdf=e.target.files?.[0];if(pdf)void addSource(pdf);e.target.value='';
      }}/>
      <button className="v6-button" type="button" disabled={!library || busy} onClick={()=>file.current?.click()}><FileUp/>{t('Import PDF','Impor PDF')}</button>
      {paper && <button type="button" className="v6-button" disabled={!library || busy} onClick={()=>void addSource()}>
        {paper.abstract?t('Index abstract','Indeks abstrak'):t('Index metadata','Indeks metadata')}</button>}
      <small>{busy ? t('Indexing…','Mengindeks…'):t('On this device · 10 MiB · 150 pages','Di perangkat ini · 10 MiB · 150 halaman')}</small>
    </div>
    {error && <p role="alert">{error}</p>}
    {!library && !error && <div role="status" className="lit-loading"><i/><i/></div>}
    {library && <>
      {library.sources.length>0 && <select aria-label={t('Indexed source','Sumber terindeks')} value={selection?.id ?? ''}
        onChange={e=>pick({id:e.target.value,section:0})}>
        <option value="">{t('Evidence matrix','Matriks bukti')}</option>
        {library.sources.map(s=><option key={s.id} value={s.id}>{s.title}</option>)}</select>}
      {current && <Reader key={current.id+':'+selection!.section} project={project} source={current} start={selection!.section} saved={claim=>{
        update({...library,claims:[claim,...library.claims.filter(c=>c.id!==claim.id)]});pick(undefined);
      }}/>}
      {!current && <EvidenceMatrix project={project} claims={library.claims}
        onRead={claim=>pick({id:claim.sourceId,section:claim.section})}/>}
    </>}
  </>;
}
