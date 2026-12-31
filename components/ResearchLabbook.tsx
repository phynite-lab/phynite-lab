'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpenText, ArchiveRestore, Box, ChevronRight, MessagesSquare, NotebookPen, Pencil, CircleCheck, CircleDashed, Clock3, Layers, MessageSquare, Plus, Search, Trash2, UserRound, UserRoundMinus, X } from 'lucide-react';
import Link from 'next/link';
import { useLocale } from '@/app/locale-provider';
import { useSession } from '@/app/use-session';
import { localRequest } from '@/lib/local-api';
import { projectColor } from '@/lib/project-list';
import type { Screening } from '@/lib/literature-citation';
import { LabbookActivity, type LabbookEvent } from './LabbookActivity';
import { LabbookEntryEditor, LabbookMarkdown, MarkdownField } from './LabbookMarkdown';
import { Literature } from './Literature';
import { useResearchShell } from './ResearchShellContext';
import './research-labbook.css';

const columnIcons = { open: CircleDashed, progress: Clock3, resolved: CircleCheck };
const columns = ['open', 'progress', 'resolved'] as const;
type State = typeof columns[number];
const categories = ['question','issue','decision','observation','note'] as const;
type Category = typeof categories[number];
type Entry = {
  id: string; title: string; body: string; project: string; state: State; revision: number; category?: Category; assigned?: boolean;
  createdAt: string; activity?: {
    type: 'edit'|'reply'|'assign'|'trash'|'restore'|'move'; state?: State; assigned?: boolean; renamed?: boolean;
    revision:number; createdAt:string; replyIndex?:number;
  }[];
  replies: { body: string; createdAt: string }[]; updatedAt: string; trashed: boolean;
};
type Change = { action: 'edit'; value: { title:string; body:string } } | { action: 'assign'; value: boolean } | { action: 'trash' | 'restore' | 'purge' } | { action: 'reply' | 'move'; value: string };

export function ResearchLabbook() {
  const shell = useResearchShell()!;
  const { session } = useSession();
  const { t, intlLocale } = useLocale();
  const states = { open: t('Open','Terbuka'), progress: t('In progress','Sedang dikerjakan'), resolved: t('Resolved','Selesai') };
  const kinds = { note:t('Note','Catatan'), question:t('Question','Pertanyaan'), issue:t('Issue','Masalah'), decision:t('Decision','Keputusan'), observation:t('Observation','Pengamatan') };
  const filters = [
    ['all', t('All','Semua'), Layers], ['mine', t('Mine','Milik saya'), UserRound], ['unassigned', t('Unassigned','Belum ditugaskan'), UserRoundMinus],
  ] as const;
  const [filter,setFilter] = useState<typeof filters[number][0]>('all');
  const [entries, setEntries] = useState<Entry[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [project, setProject] = useState('');
  const [trash, setTrash] = useState(false);
  const [selected, setSelected] = useState('');
  const [draft, setDraft] = useState<State>('open');
  const [busy, setBusy] = useState(false);
  const [literature,setLiterature] = useState(false);
  const [citation, setCitation] = useState<{title:string;body:string;list?:boolean}>();
  const [readingList, editReadingList] = useState<Screening[]>([]);
  const [question, setQuestion] = useState('');
  const [editor, setEditor] = useState(0);
  const [editing, edit] = useState(false);
  const [body, setBody] = useState('');
  const [confirm, setConfirm] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const sequence = useRef(0);
  const changes = useRef<BroadcastChannel | null>(null);
  const current = entries.find(item => item.id === selected);
  const sources = shell.projects.filter(item => item.remoteId);
  const linked = (entry: Entry) => sources.find(item => item.remoteId === entry.project);
  const projectName = (entry: Entry) => !entry.project ? 'Workspace' : linked(entry)?.name ?? t('Unavailable project', 'Proyek tidak tersedia');
  const formatTime = (iso: string) => new Date(iso).toLocaleString(intlLocale, {dateStyle:'medium',timeStyle:'short'});
  const refresh = useCallback(async () => {
    const id = ++sequence.current;
    try {
      const data = await localRequest<{ entries: Entry[] }>('labbook');
      if (sequence.current !== id) return;
      setEntries(data.entries); setReady(true); setError('');
    } catch (reason) { if (id === sequence.current) setError(String(reason)); }
  }, []);
  useEffect(() => {
    let active = true;
    const update = () => { if (active && !dialog.current?.open) void refresh(); };
    queueMicrotask(update);
    window.addEventListener('focus', update);
    // Announce mutations to other local tabs without transmitting note contents.
    try {
      const channel = new BroadcastChannel('phynite:labbook');
      channel.onmessage = update;
      changes.current = channel;
    } catch { /* Refresh on focus if cross-tab events are unavailable. */ }
    return () => {
      active = false;
      changes.current?.close();
      changes.current = null;
      window.removeEventListener('focus', update);
    };
  }, [refresh]);
  const filtered = entries.filter(item => item.trashed === trash &&
    (filter === 'all' || Boolean(item.assigned) === (filter === 'mine')) && (!project || item.project === project) &&
    [item.title, item.body, kinds[item.category ?? 'question'], projectName(item), ...item.replies.map(reply => reply.body)].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  function open(state: State, id = '', paper?:{title:string;body:string;list?:boolean}) {
    setCitation(paper); setBody(paper?.body ?? ''); edit(false);
    setEditor(n => n + 1); setSelected(id); setDraft(state); setConfirm(false); setError('');
    dialog.current?.showModal();
    requestAnimationFrame(() => dialog.current?.querySelector<HTMLElement>(id ? '.book-sheet-close' : paper ? 'textarea' : 'input')?.focus());
  }
  async function mutate(payload: Change | Pick<Entry, 'title' | 'body' | 'project' | 'state' | 'category' | 'assigned'>) {
    if (busy) return false;
    setBusy(true); setError(''); sequence.current++;
    try {
      const change = 'action' in payload;
      if (change && !current) throw new Error(t('Reopen the entry.', 'Buka ulang catatan.'));
      const result = change && current ?
        await localRequest<{entry?:Entry}>('labbook/' + current.id, 'PUT', { ...payload, revision:current.revision }) :
        await localRequest<{entry?:Entry}>('labbook','POST',payload);
      changes.current?.postMessage('changed');
      const saved = result.entry;
      if (!change && saved) {
        if (citation?.list) { editReadingList([]); setQuestion(''); }
        if (project && saved.project !== project) setProject('');
        if (filter !== 'all' && (filter === 'mine') !== Boolean(saved.assigned)) setFilter('all');
      }
      setEntries(items => [...(saved ? [saved] : []), ...items.filter(item => item.id !== (saved?.id || selected))]);
      if (!change || ['trash','purge','restore'].includes(payload.action)) { dialog.current?.close(); setQuery(''); }
      return true;
    } catch (reason) {
      setError(String(reason));
      return false;
    }
    finally { setBusy(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (!selected) void mutate({
      title:String(form.get('title')), body, project:String(form.get('project') ?? ''), state:draft,
      category:form.get('category') as Category, assigned:form.has('assigned'),
    });
  }
  function close() {
    if (editing) dialog.current?.querySelector<HTMLFormElement>('.lab-entry-edit')?.requestSubmit();
    else if (!busy) dialog.current?.close();
  }
  const events: LabbookEvent[] = [];
  if (current) {
    events.push({id:'created',time:current.createdAt,label:current.category === 'note' ? t('created this note','membuat catatan ini') : t('created this thread','membuat diskusi ini')});
    // Never infer order from timestamps. Several actions can land in one second.
    const recorded = new Set(current.activity?.map(event => event.replyIndex));
    current.replies.forEach((reply,i) => {
      if (!recorded.has(i)) events.push({id:'reply-' + i,time:reply.createdAt,label:'',body:reply.body});
    });
    for (const event of current.activity ?? []) {
      if (event.type === 'reply') {
        const reply = current.replies[event.replyIndex!];
        if (reply) events.push({id:'reply-' + event.replyIndex,time:reply.createdAt,label:'',body:reply.body});
        continue;
      }
      const label = event.type === 'move' && event.state ? t('set status to ', 'mengubah status ke ') + states[event.state]
        : event.type === 'assign' ? event.assigned ? t('took ownership','mengambil tugas') : t('removed the assignment','melepas tugas')
        : event.type === 'trash' ? t('moved this entry to Trash','memindahkan catatan ini ke Sampah')
        : event.type === 'restore' ? t('restored this entry','memulihkan catatan ini')
        : event.renamed ? t('changed the title','mengganti judul') : t('updated this entry','menyunting catatan ini');
      events.push({id:'event-' + event.revision,time:event.createdAt,label});
    }
  }
  const StatusIcon = columnIcons[current?.state || draft];
  const retry = error && <div role="alert">{error} <button type="button" className="v6-button" onClick={() => void refresh()}>{t('Refresh','Muat ulang')}</button></div>;
  return <main className="v6-labbook">
    <header><h1>Labbook</h1>{trash && <span>{t('Trash', 'Sampah')}</span>}</header>
    <div className="book-tools">
      {filters.map(([id,label,Icon]) => <button key={id} className="v6-button" aria-pressed={!trash && filter === id}
        onClick={() => { setTrash(false); setFilter(id); }}><Icon />{label}</button>)}
      <select aria-label={t('Filter by project','Filter proyek')} value={project} onChange={event => setProject(event.target.value)}>
        <option value="">{t('All projects','Semua proyek')}</option>
        {sources.map(item => <option key={item.key} value={item.remoteId}>{item.name}</option>)}
      </select>
      <label><Search size={14}/><input value={query} onChange={event => setQuery(event.target.value)} type="search" aria-label={t('Search Labbook','Cari Labbook')} placeholder={t('Search Labbook','Cari Labbook')}/></label>
      {!trash && <button className="v6-button" type="button" onClick={() => setLiterature(true)}><BookOpenText />{t('Literature','Literatur')}</button>}
      <button className="v6-button" aria-pressed={trash} aria-label={t('Trash','Sampah')} onClick={() => { setTrash(!trash); setFilter('all'); setQuery(''); setProject(''); }}><Trash2/></button>
    </div>
    {literature && <Literature projects={sources.map(p=>({id:p.remoteId!,name:p.name}))} initialProject={project} rows={readingList} edit={editReadingList} title={question} setTitle={setQuestion} onClose={() => setLiterature(false)}
      onAdd={paper => { setLiterature(false); setQuery(''); open('open','',paper); }} />}
    {!selected && retry}
    <div className="book-columns" aria-busy={!ready && !error}>
      {columns.map(state => {
        const Icon = columnIcons[state];
        const cards = filtered.filter(entry => entry.state === state);
        return <section key={state} data-state={state}>
          <header><Icon size={14}/><h2>{states[state]}</h2>{ready && <span>{cards.length}</span>}
          {!trash && <button type="button" aria-label={t('Add entry to ','Tambah catatan ke ') + states[state]} onClick={() => open(state)}><Plus size={14}/></button>}</header>
          {!ready && !error && <div className="workspace-feedback-notes" aria-hidden="true"><i /><i /></div>}
          {cards.map(entry => <button key={entry.id} type="button" className="book-card" onClick={() => open(state,entry.id)}>
            <span>{entry.project && <i style={{ background:projectColor(session!.user.id, entry.project) }} />}{projectName(entry)}<small>{kinds[entry.category ?? 'question']}</small></span>
            <strong>{entry.title}</strong><span>{formatTime(entry.updatedAt)}<MessageSquare size={14}/>{entry.replies.length}{entry.assigned && <UserRound aria-label={t('Assigned to me','Ditugaskan kepada saya')} size={14}/>}</span>
          </button>)}
          {ready && !cards.length && <p>{trash ? t('Nothing in Trash','Sampah kosong') : query || project ? t('No matches','Tidak ada hasil') : t('No entries','Belum ada catatan')}</p>}
        </section>;
      })}
    </div>
    <dialog ref={dialog} className={current ? 'book-sheet' : 'book-new'} aria-labelledby="book-title"
      onCancel={event => { event.preventDefault(); close(); }} onClose={() => { setSelected(''); setError(''); }}>
      <header>
        {current?.category === 'note' ? <NotebookPen size={14} /> : <MessagesSquare size={14} />}
        <span>Labbook</span><ChevronRight size={12} />
        <h2 id="book-title">{current ? current.category === 'note' ? kinds.note : t('Thread','Diskusi')
          : citation?.list ? t('Reading list','Daftar bacaan') : citation ? t('Cite paper','Kutip artikel') : states[draft]}</h2>
        {current && !current.trashed && !editing && <>
          <button type="button" className="book-resolve" disabled={busy}
            onClick={() => void mutate({action:'move',value:current.state === 'resolved' ? 'open' : 'resolved'})}>
            {current.state === 'resolved' ? <><ArchiveRestore size={14}/>{t('Reopen','Buka kembali')}</> : <><CircleCheck size={14}/>{t('Resolve','Selesaikan')}</>}
          </button>
          <button type="button" aria-label={t('Move to Trash','Buang ke Sampah')} title={t('Move to Trash','Buang ke Sampah')} disabled={busy}
            onClick={() => void mutate({action:'trash'})}><Trash2 size={14} /></button>
        </>}
        <button type="button" className="book-sheet-close" aria-label={t('Close','Tutup')} disabled={busy} onClick={close}><X size={15} /></button>
      </header>
      {!selected ? <form key={editor} onSubmit={submit}>
        <input name="title" defaultValue={citation?.title} aria-label={t('Title','Judul')} required maxLength={160} placeholder={t('Title','Judul')}/>
        <MarkdownField name="body" text={body} setText={setBody} maxLength={16000} label={t('Notes','Catatan')}
          placeholder={t('Write in Markdown or LaTeX…','Tulis Markdown atau LaTeX…')} t={t} />
        {retry}
        <div className="book-assignment">
          <select name="project" aria-label={t('Project','Proyek')} defaultValue={project}><option value="">Workspace</option>
            {sources.map(item => <option key={item.key} value={item.remoteId}>{item.name}</option>)}
          </select>
          <select name="category" defaultValue={citation ? 'observation' : 'question'} aria-label={t('Entry type','Jenis catatan')}>
            {categories.map(kind => <option key={kind} value={kind}>{kinds[kind]}</option>)}
          </select>
          <label><input name="assigned" type="checkbox" defaultChecked={filter === 'mine'}/>{t('Assign to me','Tugaskan ke saya')}</label>
          <button className="v6-button" type="submit" disabled={busy}>{t('Create entry','Buat catatan')}</button>
        </div>
      </form> : current ? <div className="book-sheet-scroll" key={editor}>
        <article>
          {retry}
          {editing ? <LabbookEntryEditor entry={current} t={t} titleLimit={160} done={dismiss => { edit(false); if (dismiss) dialog.current?.close(); }}
            save={value => mutate({action:'edit',value})} /> : <>
            <div className="book-sheet-title">
              <h1>{current.title}</h1>
              {!current.trashed && <button type="button" aria-label={t('Edit entry','Sunting catatan')} title={t('Edit entry','Sunting catatan')}
                onClick={() => edit(true)} disabled={busy}><Pencil size={14} /></button>}
            </div>
            {current.body && <LabbookMarkdown text={current.body} />}
          </>}
          {current.trashed && <div className="book-actions">
            <button type="button" className="v6-button" disabled={busy} onClick={() => void mutate({action:'restore'})}><ArchiveRestore/>{t('Restore','Pulihkan')}</button>
            <button type="button" disabled={busy} className="v6-button" data-danger onClick={() => confirm ? void mutate({action:'purge'}) : setConfirm(true)}>
              {confirm ? t('Confirm permanent deletion','Konfirmasi hapus permanen') : t('Delete permanently','Hapus permanen')}
            </button>
          </div>}
          <LabbookActivity events={events} disabled={busy || editing}
            comment={current.trashed ? undefined : value => mutate({action:'reply',value})} />
        </article>
        <aside inert={editing}>
          <section>
            <h3>{t('Properties','Properti')}</h3>
            <label><StatusIcon size={14} />{states[current.state]}
              {!current.trashed && <select aria-label={t('Status','Status')} value={current.state} disabled={busy}
                onChange={e => void mutate({action:'move',value:e.target.value})}>
                {columns.map(state => <option key={state} value={state}>{states[state]}</option>)}
              </select>}
            </label>
            <button type="button" disabled={busy || current.trashed} aria-label={current.assigned ? t('Unassign','Lepas tugas') : t('Assign to me','Tugaskan ke saya')}
              onClick={() => void mutate({action:'assign',value:!current.assigned})}>
              <UserRound size={14} />{current.assigned ? t('You','Anda') : t('Unassigned','Belum ditugaskan')}
            </button>
          </section>
          <section><h3>{t('Type','Jenis')}</h3><span>{kinds[current.category ?? 'question']}</span></section>
          <section><h3>{current.project ? t('Project','Proyek') : 'Workspace'}</h3>
            {linked(current) ? <Link href={linked(current)!.href + '?tab=tool%3Anotes'} title={t('Project notes','Catatan proyek')}>
              <Box size={14}/>{projectName(current)}</Link> : <span>{current.project ? projectName(current) : t('Local workspace','Ruang kerja lokal')}</span>}
          </section>
        </aside>
      </div> : <p>{t('Entry no longer available.','Catatan tidak tersedia.')}</p>}
    </dialog>
  </main>;
}
