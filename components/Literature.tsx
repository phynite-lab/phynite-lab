'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowUpRight, BookOpenText, Bookmark, Download, Plus, Search, X } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import type { AiPaper } from '@/lib/ai-literature';
import { PaperEvidence } from './PaperEvidence';
import { citationBibtex, citationCsl, citationDraft, citationIdentity, isIdentifierQuery, readingDraft, reviewLimit, type Screening } from '@/lib/literature-citation';
import type { LiteratureResult } from '@/lib/public-literature';

function download(papers:AiPaper[], bib=false) {
  const link = document.createElement('a');
  link.download = bib ? 'phynite-references.bib' : papers.length > 1 ? 'phynite-references.json' : 'phynite-reference.json';
  link.href = URL.createObjectURL(new Blob([bib ? citationBibtex(papers) : JSON.stringify(papers.flatMap(citationCsl),null,2)],{type:bib?'application/x-bibtex':'application/json'}));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href),5000);
}

function Papers({papers, onAdd, onFollow, mark}:{
  mark:(paper:AiPaper)=>React.ReactNode;
  papers:AiPaper[]; onAdd:(paper:AiPaper)=>void; onFollow:(id:string)=>void;
}) {
  const {t}=useLocale();
  return <ol className="lit-list">{papers.map(paper =>
    <li key={citationIdentity(paper)}>
      {paper.doi || paper.source === 'arXiv'
        ? <button type="button" onClick={() => onFollow(citationIdentity(paper))}>{paper.title}</button>
        : <a href={paper.url} rel="noopener noreferrer" target="_blank">{paper.title} <ArrowUpRight size={12} /></a>}
      <span>{[paper.authors[0] && paper.authors[0] + (paper.authors.length > 1 ? ' et al.' : ''),paper.year,paper.sources?.join(' + ')||paper.source,paper.conflicts && t('Check ','Periksa ')+paper.conflicts.join(', '),paper.abstract ? t('Abstract','Abstrak') : 'Metadata'].filter(Boolean).join(' · ')}</span>
      <div>{mark(paper)}<button className="v6-button" type="button" aria-label={t('Cite ','Kutip ') + paper.title} onClick={() => onAdd(paper)}><Plus/>{t('Cite','Kutip')}</button></div>
    </li>)}</ol>;
}

type View = { result:LiteratureResult; query:string };
type Draft = ReturnType<typeof citationDraft> & { list?:boolean };
export function Literature({ onAdd, onClose, rows, edit, title, setTitle, projects, initialProject }: {
  projects:{id:string;name:string}[]; initialProject:string;
  title:string; setTitle:(title:string)=>void;
  onAdd:(draft:Draft)=>void; onClose:()=>void; rows:Screening[]; edit:(rows:Screening[])=>void;
}) {
  const {t,intlLocale} = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const inFlight = useRef<AbortController|null>(null);
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState('');
  const [query,setQuery] = useState('');
  const [history,setHistory] = useState<View[]>([]);
  const [view,setView] = useState<View>();
  const [local,showLocal] = useState(false);
  const [project,chooseProject] = useState(initialProject || (projects.length===1?projects[0].id:''));
  const [review, showReview] = useState(false);
  const labels = { review:t('To review','Perlu ditinjau'), include:t('Include','Sertakan'), exclude:t('Exclude','Kecualikan') };
  const included = rows.filter(row => row.decision === 'include').map(row => row.paper);
  function openReview() {
    showReview(true);
    dialog.current?.scrollTo(0,0);
  }
  function mark(paper:AiPaper) {
    const id = citationIdentity(paper);
    const saved = rows.some(row => citationIdentity(row.paper) === id);
    const label = saved ? t('In reading list','Di daftar bacaan') : rows.length >= reviewLimit
      ? t('Reading list full','Daftar bacaan penuh') : t('Add to reading list','Tambah ke daftar bacaan');
    return <button type="button" className="v6-button lit-mark" aria-label={label + ' · ' + paper.title}
      title={label} aria-pressed={saved} disabled={!saved && rows.length >= reviewLimit}
      onClick={() => saved ? openReview() : edit([...rows,{paper,decision:'review',note:''}])}>
      <Bookmark fill={saved ? 'currentColor' : 'none'}/></button>;
  }
  const result = view?.result;
  const details = result?.kind === 'paper' ? result : null;
  const [sort,setSort] = useState('relevance');
  const [from,setFrom] = useState(''), [to,setTo] = useState('');
  useEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    search.current?.focus();
    return () => { inFlight.current?.abort(); modal.close(); };
  },[]);

  async function find(value:string, intent:'search'|'follow'|'graph'|'excerpts' = 'search') {
    const text = value.trim();
    if (!text) return;
    const identifier = isIdentifierQuery(text);
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    setError(''); setBusy(true);
    try {
      const request = identifier ? {query:text,graph:intent === 'graph',excerpts:intent === 'excerpts'}
        : {query:text,sort,...(from && {yearFrom:Number(from)}),...(to && {yearTo:Number(to)})};
      const response = await fetch('/api/local/literature',{method:'POST',cache:'no-store',signal:controller.signal,
        headers:{'Content-Type':'application/json'},body:JSON.stringify({public:true,...request})});
      const payload = await response.json() as LiteratureResult & { error?:string };
      if (!response.ok) throw Error(payload.error || t('No source verified.','Sumber belum terverifikasi.'));
      if (controller.signal.aborted) return;
      if (intent === 'search') setHistory([]);
      if (intent === 'follow' && view) setHistory(prev => [...prev.slice(-7),view]);
      if (details && payload.kind === 'paper' && (intent === 'graph' || intent === 'excerpts')) {
        if (citationIdentity(details.paper) !== citationIdentity(payload.paper)) throw Error(t('The source changed. Look it up again.','Sumber berubah. Cari ulang.'));
        // Keep the citation as first inspected, including its retrieval time.
        payload.paper = details.paper;
        payload.warnings = [...new Set([...details.warnings,...payload.warnings])];
        if (intent === 'graph') {
          payload.oaSections = details.oaSections;
          payload.excerptUrl = details.excerptUrl;
        } else { payload.references = details.references; payload.citations = details.citations; }
      }
      setQuery(text); setView({result:payload,query:text});
      dialog.current?.scrollTo(0,0);
    } catch (reason) {
      if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : t('Search failed.','Pencarian gagal.'));
    } finally { if (!controller.signal.aborted) setBusy(false); }
  }

  const evidence = (paper:AiPaper) => paper.abstract ? t('Abstract','Abstrak') : 'Metadata';
  const add = (paper:AiPaper) => {
    dialog.current?.close();
    onAdd(citationDraft(paper));
  };
  const follow = (id:string) => void find(id,'follow');
  return <dialog className="lit-dialog" data-evidence={local} ref={dialog} aria-labelledby="lit-title" onCancel={onClose}>
    <header>
      {(local || review || history.length > 0) && <button type="button" aria-label={t('Previous results','Hasil sebelumnya')} disabled={busy} onClick={() => {
        if (local) {showLocal(false);return;}
        if (review) { showReview(false); return; }
        const previous = history[history.length - 1];
        setHistory(history.slice(0,-1)); setView(previous); setQuery(previous.query); setError('');
      }}><ArrowLeft size={15}/></button>}
      <BookOpenText size={15}/><h2 id="lit-title">{local ? t('Project evidence','Bukti proyek') : review ? t('Reading list','Daftar bacaan') : t('Literature','Literatur')}</h2>
      {!local && !review && <button type="button" className="lit-review-button" disabled={busy}
        onClick={()=>{showLocal(true);dialog.current?.scrollTo(0,0);}}>{t('Evidence','Bukti')}</button>}
      {!local && !review && rows.length > 0 && <button className="lit-review-button" type="button" disabled={busy}
        onClick={openReview}><Bookmark size={13}/>{t('Review','Tinjau')} · {rows.length}</button>}
      <button type="button" aria-label={t('Close','Tutup')} onClick={onClose}><X size={15}/></button>
    </header>
    {local ? <div className="lit-local">
      <label>{t('Local project','Proyek lokal')}
        <select value={project} onChange={e=>chooseProject(e.target.value)}>
          <option value="">{t('Choose a project','Pilih proyek')}</option>
          {projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </label>
      {projects.some(p=>p.id===project) ? <PaperEvidence project={project} key={project} paper={details?.paper}/> :
        <p>{projects.length ? t('Select a destination for the PDF and claims.','Pilih tujuan PDF dan klaim.') :
          t('Save a local project first.','Simpan proyek lokal terlebih dahulu.')}</p>}
    </div> : review ? <form className="lit-screen" onSubmit={event => {
      event.preventDefault();
      if (!rows.length) return;
      dialog.current?.close();
      onAdd(readingDraft(title.trim() || t('Reading list','Daftar bacaan'),rows,labels));
    }}>
      <p>{t('Save to Labbook before leaving this page. CSL includes only papers marked Include.',
        'Simpan ke Labbook sebelum meninggalkan halaman ini. CSL hanya memuat artikel yang disertakan.')}</p>
      <input type="text" aria-label={t('Research question','Pertanyaan riset')} placeholder={t('Research question','Pertanyaan riset')}
        value={title} maxLength={150} onChange={e=>setTitle(e.target.value)}/>
      <ol>{rows.map((row,i) => {
        const {paper}=row;
        const change = (next:Partial<Screening>)=>edit(rows.map((item,index)=>i===index?{...item,...next}:item));
        return <li key={citationIdentity(paper)}>
          <a href={paper.url} target="_blank" rel="noopener noreferrer">{paper.title} <ArrowUpRight size={12}/></a>
          <span>{[paper.year,citationIdentity(paper),evidence(paper)].filter(Boolean).join(' · ')}</span>
          <select aria-label={t('Decision for ','Keputusan untuk ') + paper.title} value={row.decision}
            onChange={e=>change({decision:e.target.value as Screening['decision']})}>
            {Object.entries(labels).map(([key,label])=><option key={key} value={key}>{label}</option>)}
          </select>
          <input type="text" maxLength={260} value={row.note} onChange={e=>change({note:e.target.value})}
            placeholder={t('Reason or method to check','Alasan atau metode untuk dicek')} aria-label={t('Note for ','Catatan untuk ') + paper.title}/>
          <button type="button" className="v6-button" aria-label={t('Remove ','Hapus ') + paper.title}
            onClick={()=>{edit(rows.filter(item=>item!==row));if(rows.length===1)showReview(false);}}><X/></button>
        </li>;
      })}</ol>
      <div className="lit-actions">
        <button className="v6-button" type="submit"><Plus/>{t('Draft in Labbook','Draf di Labbook')}</button>
        <button className="v6-button" type="button" disabled={!included.length} onClick={()=>download(included)}><Download/> CSL JSON ({included.length})</button>
        <button className="v6-button" type="button" disabled={!included.length} onClick={()=>download(included,true)}><Download/> BibTeX</button>
      </div>
    </form> : <>
    <form onSubmit={event=>{event.preventDefault(); void find(query);}}>
      <div className="lit-query">
        <input type="search" required maxLength={300} ref={search} autoComplete="off" spellCheck={false} disabled={busy}
          value={query} onChange={event=>setQuery(event.target.value)}
          aria-label={t('Public keywords, DOI or arXiv ID','Kata kunci publik, DOI, atau ID arXiv')} placeholder={t('Public keywords, DOI or arXiv ID','Kata kunci publik, DOI, atau ID arXiv')}/>
        {busy ? <button key="cancel" className="v6-button" type="button" onClick={()=>{inFlight.current?.abort(); setBusy(false);}}>{t('Cancel','Batal')}</button>
          : <button key="search" className="v6-button" type="submit" disabled={!query.trim()}><Search/>{t('Search','Cari')}</button>}
      </div>
      <div className="lit-scope">
        <p>{t('Public search · Crossref, arXiv, OpenAlex and Semantic Scholar.',
          'Pencarian publik · Crossref, arXiv, OpenAlex, dan Semantic Scholar.')}</p>
        <details><summary>{t('Keyword filters','Filter kata kunci')}</summary>
          <div>
            <select value={sort} onChange={e=>setSort(e.target.value)} aria-label={t('Order','Urutan')} disabled={busy}>
              <option value="relevance">{t('Relevance','Relevansi')}</option>
              <option value="recent">{t('Newest','Terbaru')}</option>
              <option value="citations">{t('Citations','Sitasi')}</option>
            </select>
            <input type="number" min={1800} max={2100} placeholder={t('From','Dari')} aria-label={t('First year','Tahun awal')} value={from} onChange={e=>setFrom(e.target.value)} disabled={busy}/>
            <input type="number" min={1800} max={2100} placeholder={t('To','Sampai')} aria-label={t('Last year','Tahun akhir')} value={to} onChange={e=>setTo(e.target.value)} disabled={busy}/>
          </div>
        </details>
      </div>
    </form>
    {error && <p role="alert">{error}</p>}
    {busy && <div className="lit-loading" role="status"><span>{t('Checking sources…','Memeriksa sumber…')}</span><i/><i/><i/></div>}
    {!busy && !error && <div className="lit-results">
      {result?.kind==='search' && <div className="lit-providers">{result.providers.map(item=>
        <small key={item.name} title={item.retrievedAt}>{item.name} · {item.status==='ok'?item.count:item.status}</small>)}</div>}
      {result?.warnings.map(message=><p key={message} role="status">{message}</p>)}
      {result?.kind === 'search' && (result.papers.length ? <Papers mark={mark} papers={result.papers} onAdd={add} onFollow={follow}/>
        : <p role="status">{t('No matches. Try a DOI or a broader search.','Tidak ada hasil. Coba DOI atau pencarian yang lebih luas.')}</p>)}
      {details && <div className="lit-reader">
        <span>{[details.paper.source,details.paper.year,evidence(details.paper),new Date(details.paper.retrievedAt).toLocaleDateString(intlLocale)].filter(Boolean).join(' · ')}</span>
        <h3>{details.paper.title}</h3>
        <p>{details.paper.authors.join(', ')}</p>
        <a href={details.paper.url} rel="noopener noreferrer" target="_blank">{citationIdentity(details.paper)} <ArrowUpRight size={12}/></a>
        {details.paper.abstract && <p className="lit-abstract">{details.paper.abstract}</p>}
        <div className="lit-actions">
          {mark(details.paper)}
          <button className="v6-button" type="button" onClick={()=>add(details.paper)}><Plus/>{t('Add to Labbook','Tambahkan ke Labbook')}</button>
          <button className="v6-button" type="button" onClick={()=>download([details.paper])}><Download/> CSL JSON</button>
          <button type="button" className="v6-button" onClick={()=>download([details.paper],true)}><Download/> BibTeX</button>
          <button type="button" className="v6-button" onClick={()=>showLocal(true)}>{t('Record evidence','Catat bukti')}</button>
          {!details.references.length && !details.citations.length && <button type="button" className="v6-button" onClick={()=>void find(citationIdentity(details.paper),'graph')}>{t('Trace citations','Telusuri sitasi')}</button>}
          {!details.oaSections.length && <button type="button" className="v6-button" onClick={()=>void find(citationIdentity(details.paper),'excerpts')}>{t('Find open text','Cari teks terbuka')}</button>}
        </div>
        {details.oaSections.length > 0 && <section><p>{t('arXiv excerpts. Check the original for equations, figures and tables.','Cuplikan arXiv. Periksa sumber asli untuk persamaan, gambar, dan tabel.')}</p>
          {details.excerptUrl && <a href={details.excerptUrl} target="_blank" rel="noopener noreferrer">{details.excerptUrl} <ArrowUpRight size={12}/></a>}
          {details.oaSections.map((section,i)=><details key={i}><summary>{section.title}</summary><p>{section.text}</p></details>)}
        </section>}
        {(details.references.length > 0 || details.citations.length > 0) && <section>
          <p>{t('OpenAlex · up to 15 papers in each direction','OpenAlex · maksimal 15 artikel per arah')}</p>
          <details><summary>{t('References','Referensi')} ({details.references.length})</summary><Papers mark={mark} papers={details.references} onAdd={add} onFollow={follow}/></details>
          <details><summary>{t('Cited by','Dikutip oleh')} ({details.citations.length})</summary><Papers mark={mark} papers={details.citations} onAdd={add} onFollow={follow}/></details>
        </section>}
      </div>}
    </div>}
    </>}
  </dialog>;
}
