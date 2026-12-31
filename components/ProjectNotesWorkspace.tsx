'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Check, ChevronDown, Download, Link2, MoreHorizontal, Pencil, Plus, RefreshCcw } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { LabbookMarkdown, MarkdownField } from './LabbookMarkdown';
import { LabbookActivity, type LabbookEvent } from './LabbookActivity';
import { NoteDraftSaver, NoteRecovery, type NoteDraftStatus } from '@/lib/note-recovery';
import { noteContentIssue, notesRequest, type NoteDetail, type NoteDraft, type NoteProposal, type NoteRevision, type NoteHistory, type ProjectNote } from '@/lib/project-notes';
import './project-notes.css';

const canRecoverOffline = (error: unknown) => error instanceof TypeError || error instanceof Error && 'status' in error && Number(error.status) >= 500;

async function claimEditor(key: string): Promise<{ id: string; release: () => void }> {
  let id = crypto.randomUUID();
  try { id = sessionStorage.getItem(key) || id; } catch { /* The mounted editor still has an identity. */ }
  if (!navigator.locks) return { id: crypto.randomUUID(), release: () => {} };
  return new Promise((resolve, reject) => {
    const attempt = (candidate: string) => {
      void navigator.locks.request(`phynite-note:${candidate}`, { ifAvailable: true }, async lock => {
        if (!lock) { attempt(crypto.randomUUID()); return; }
        try { sessionStorage.setItem(key, candidate); } catch { /* Recovery remains under this editor identity. */ }
        await new Promise<void>(release => resolve({ id: candidate, release }));
      }).catch(reject);
    };
    attempt(id);
  });
}

type Props = { owner: string; projectId: string; visible: boolean };
export function ProjectNotesWorkspace({ owner, projectId, visible }: Props) {
  const { t } = useLocale();
  const [opened, setOpened] = useState(visible), [notes, setNotes] = useState<ProjectNote[]>([]), [selected, setSelected] = useState(''), [visited, setVisited] = useState<string[]>([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const createId = useRef<string | null>(null);
  if (visible && !opened) setOpened(true);
  useEffect(() => {
    if (!opened) return;
    let live = true;
    const load = async () => {
      let listed: ProjectNote[];
      try { listed = (await notesRequest<{ notes: ProjectNote[] }>(projectId)).notes; }
      catch (failure) {
        if (!canRecoverOffline(failure)) throw failure;
        const recovered = await new NoteRecovery(indexedDB).list(owner, projectId);
        listed = [...new Map(recovered.filter(d => d.checkpoint).map(d => [d.noteId, d.checkpoint!.note])).values()];
        if (!listed.length) throw failure;
        if (live) setError('Core is unavailable. Browser drafts are available below; keep or export your changes.');
      }
      if (live) {
        const requested = new URLSearchParams(location.search).get('note');
        const active = listed.find(note => note.id === requested) ?? listed[0];
        setNotes(listed); setReady(true);
        if (active) { setSelected(active.id); setVisited([active.id]); }
      }
    };
    void load().catch(failure => { if (live) { setReady(true); setError(failure.message); } });
    return () => { live = false; };
  }, [owner, projectId, opened]);
  const create = async () => {
    setBusy(true); setError(''); createId.current ??= crypto.randomUUID();
    try {
      const data = await notesRequest<NoteDetail>(projectId, '', { requestId: createId.current, name: t('Untitled note', 'Catatan baru'), text: '' });
      createId.current = null; setNotes(current => [...current.filter(n => n.id !== data.note.id), data.note]); setVisited(current => [...new Set([...current, data.note.id])]); setSelected(data.note.id);
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  };
  const choose = (id: string) => {
    setSelected(id); setVisited(current => [...new Set([...current, id])]);
  };
  const newLabel = t('New note', 'Catatan baru');
  return <div className="project-notes">
    {error && <p className="note-error" role="alert">{error}</p>}
    {!ready && <div className="workspace-feedback-notes" aria-label={t('Opening notes…', 'Membuka catatan…')}><i /><i /></div>}
    {ready && !notes.length && !error && <div className="note-blank">
      <h2>{t('Project notes', 'Catatan proyek')}</h2>
      <button className="v6-button" type="button" disabled={busy} onClick={() => void create()}><Plus size={14} />{newLabel}</button>
    </div>}
    {visited.map(id => <section className="note-editor-host" hidden={id !== selected} key={id}>
      <ProjectNoteEditor owner={owner} projectId={projectId} noteId={id} visible={id === selected && visible}
        onNote={note => setNotes(current => current.some(n => n.id === note.id) ? current.map(n => n.id === note.id ? note : n) : [...current, note])}
        selector={<div className="note-picker">
          <label>{t('Project note', 'Catatan proyek')} <ChevronDown size={12} />
            <select aria-label={t('Project note', 'Catatan proyek')} value={id} onChange={event => choose(event.currentTarget.value)}>
              {notes.map(note => <option value={note.id} key={note.id}>{note.name}</option>)}
            </select>
          </label>
          <button aria-label={newLabel} title={newLabel} type="button" disabled={busy} onClick={() => void create()}><Plus size={14} /></button>
        </div>} />
    </section>)}
  </div>;
}

function ProjectNoteEditor({ owner, projectId, noteId, visible, selector, onNote }: Props & {
  noteId: string; selector: React.ReactNode; onNote: (note: ProjectNote) => void;
}) {
  const { t } = useLocale();
  const [detail, setDetail] = useState<NoteDetail>(), [draft, setDraft] = useState<NoteDraft>(), [proposals, setProposals] = useState<NoteProposal[]>([]), [history, setHistory] = useState<NoteHistory>({revisions:[],comments:[]}), [compare, setCompare] = useState<NoteRevision>();
  const [status, setStatus] = useState<NoteDraftStatus>({ browserSequence: 0, coreSequence: 0 }), [error, setError] = useState(''), [busy, setBusy] = useState(false), [editing, edit] = useState(false), [copied, copy] = useState(false), [online, setOnline] = useState(true);
  const saver = useRef<NoteDraftSaver | null>(null), current = useRef<NoteDraft | undefined>(undefined), pendingSave = useRef<{ signature: string; id: string } | null>(null);
  // Reading history and clipboard permissions must never block the save queue.
  const [notice, setNotice] = useState('');
  const inFlight = useRef(false);
  const commentSend = useRef<{ text:string; revision:string; requestId:string } | null>(null);
  const callbacks = useRef({ onNote });
  useEffect(() => { callbacks.current = { onNote }; }, [onNote]);
  const update = (text: string, name = current.current?.name ?? '') => {
    if (!current.current) return;
    const next = { ...current.current, text, name, sequence: current.current.sequence + 1, updatedAt: Date.now() };
    current.current = next; setDraft(next); saver.current?.update(next);
  };
  useEffect(() => {
    let live = true, release = () => {};
    const load = async () => {
      const editor = await claimEditor(`phynite:note-editor:${owner}:${projectId}:${noteId}`);
      release = editor.release; if (!live) { release(); return; }
      const key = `${owner}:${projectId}:${noteId}:${editor.id}`;
      let recovery: NoteRecovery | undefined;
      try { recovery = new NoteRecovery(indexedDB); } catch { /* Core autosave remains available. */ }
      const [savedResult, draftsResult, browserResult] = await Promise.allSettled([notesRequest<NoteDetail>(projectId, noteId), notesRequest<{ drafts: Array<NoteDraft & { id: string }> }>(projectId, `${noteId}/drafts`), recovery?.get(key)]);
      if (!live) return;
      const browser = browserResult.status === 'fulfilled' ? browserResult.value : undefined;
      if (!recovery || browserResult.status === 'rejected') setStatus(value => ({ ...value, browserError: 'Unavailable' }));
      const saved = savedResult.status === 'fulfilled' ? savedResult.value : canRecoverOffline(savedResult.reason) ? browser?.checkpoint : undefined;
      if (!saved) throw savedResult.status === 'rejected' ? savedResult.reason : new Error('Open this note online once to enable browser recovery.');
      if (savedResult.status === 'rejected') { setOnline(false); setError('Core is unavailable. Your recovered browser draft can be edited and exported.'); }
      const core = draftsResult.status === 'fulfilled' ? draftsResult.value.drafts.find(d => d.editorId === editor.id) : undefined;
      const previous = browser && (!core || browser.sequence >= core.sequence) ? browser : core;
      // A clean checkpoint from another visit is never a conflicting edit.
      const aligned = previous && previous.text === saved.revision.text && previous.name === saved.note.name;
      const clean = previous?.checkpoint && previous.text === previous.checkpoint.revision.text && previous.name === previous.checkpoint.note.name;
      const recovered = aligned || clean ? undefined : previous;
      const next: NoteDraft = { key, owner, projectId, noteId, editorId: editor.id, sequence: previous ? previous.sequence + 1 : 1, baseRevision: recovered?.baseRevision ?? saved.note.head, text: recovered?.text ?? saved.revision.text, name: recovered?.name ?? saved.note.name, updatedAt: Date.now(), checkpoint: saved };
      current.current = next; setDraft(next); setDetail(saved);
      edit(!next.text || !!recovered);
      saver.current = new NoteDraftSaver(async value => { if (!recovery) throw new Error('Browser recovery is unavailable. Export a copy of your draft.'); await recovery.put(value); }, async value => {
        const issue = noteContentIssue(value.text); if (issue) throw new Error(issue);
        const { editorId, baseRevision, sequence, text, name } = value;
        const result = await notesRequest<{ conflict: boolean }>(projectId, `${noteId}/drafts`, { editorId, baseRevision, sequence, text, name }, 'PUT');
        if (result.conflict) throw new Error('This note changed in another editor. Compare or save a copy; this draft is retained.');
      }, value => { if (live) setStatus(value); });
      saver.current.update(next);
      if (recovered && recovered.baseRevision !== saved.note.head) setError(t('Recovered draft has an older base. Compare or save a copy before replacing it.', 'Draft yang dipulihkan memakai revisi lama. Bandingkan atau simpan salinan sebelum menggantinya.'));
      void notesRequest<{ proposals: NoteProposal[] }>(projectId, `${noteId}/proposals`).then(data => { if (live) setProposals(data.proposals); }).catch(failure => { if (live) setNotice(failure.message); });
    };
    void load().catch(failure => { if (live) setError(failure.message); });
    const connectivity = () => setOnline(navigator.onLine);
    connectivity(); window.addEventListener('online', connectivity); window.addEventListener('offline', connectivity);
    return () => { live = false; saver.current?.dispose(); saver.current = null; release(); window.removeEventListener('online', connectivity); window.removeEventListener('offline', connectivity); };
  }, [owner, projectId, noteId, t]);
  const dirty = Boolean(draft && detail && (draft.text !== detail.revision.text || draft.name !== detail.note.name || draft.baseRevision !== detail.note.head));
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (dirty && current.current && status.browserSequence < current.current.sequence && status.coreSequence < current.current.sequence) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn); return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, status]);
  const install = (saved: NoteDetail, reset: boolean) => {
    const previous = current.current; if (!previous) return;
    const next = { ...previous, text: saved.revision.text, name: saved.note.name, baseRevision: saved.note.head, sequence: previous.sequence + 1, checkpoint: saved };
    setDetail(saved); callbacks.current.onNote(saved.note); current.current = next; setDraft(next); saver.current?.update(next); if (reset) edit(false);
  };
  const save = async (): Promise<NoteDetail | undefined> => {
    const value = current.current;
    if (!value || inFlight.current || busy || value.baseRevision !== detail?.note.head || !value.name.trim()) return;
    if (!dirty) return detail;
    const issue = noteContentIssue(value.text); if (issue) { setError(issue); return; }
    const signature = JSON.stringify([value.baseRevision, value.text, value.name]);
    if (pendingSave.current?.signature !== signature) pendingSave.current = { signature, id: crypto.randomUUID() };
    inFlight.current = true; setBusy(true); setError('');
    try {
      await saver.current?.flush('browser');
      const saved = await notesRequest<NoteDetail>(projectId, `${noteId}/save`, { baseRevision: value.baseRevision, text: value.text, name: value.name, requestId: pendingSave.current.id });
      if (saved.note.head !== saved.revision.id || saved.revision.parentRevision !== value.baseRevision) {
        throw new Error(t('The note changed in another editor. Compare the latest revision.', 'Catatan berubah di editor lain. Bandingkan revisi terbaru.'));
      }
      pendingSave.current = null;
      if (current.current?.sequence === value.sequence) install(saved, false);
      else if (current.current) { setDetail(saved); callbacks.current.onNote(saved.note); current.current = { ...current.current, baseRevision: saved.note.head, checkpoint: saved, sequence: current.current.sequence + 1 }; setDraft(current.current); saver.current?.update(current.current); }
      return saved;
    } catch (failure) { setError((failure as Error).message); } finally { inFlight.current = false; setBusy(false); }
  };
  const saveCopy = async () => {
    const value = current.current; if (!value) return;
    setBusy(true); setError('');
    try { const copy = await notesRequest<NoteDetail>(projectId, '', { requestId: crypto.randomUUID(), name: value.name.slice(0, 190) + ' copy', text: value.text }); callbacks.current.onNote(copy.note); setError(t(`Copy saved: ${copy.note.name}. Select it from Project note. Your draft is retained.`, `Salinan tersimpan: ${copy.note.name}. Buka dari Catatan setelah memuat ulang daftar. Draft Anda tetap disimpan.`)); } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  };
  const decide = async (proposal: NoteProposal, hunk: NoteProposal['hunks'][number], decision: 'accepted' | 'rejected') => {
    if (decision === 'accepted' && dirty) { setError(t('Save or compare your draft before accepting changes.', 'Simpan atau bandingkan draft sebelum menerima perubahan.')); return; }
    setBusy(true); setError('');
    try {
      await saver.current?.flush('core');
      const result = await notesRequest<NoteDetail & { proposal: NoteProposal }>(projectId, `${noteId}/decision`, { proposalId: proposal.id, hunkId: hunk.id, editorId: current.current?.editorId, decision });
      setProposals(current => current.map(p => p.id === result.proposal.id ? result.proposal : p));
      if (decision === 'accepted') install(result, true);
    } catch (failure) { setError((failure as Error).message); } finally { setBusy(false); }
  };
  const exportNote = () => {
    if (!draft) return;
    const url = URL.createObjectURL(new Blob([draft.text], { type: 'text/markdown;charset=utf-8' })), anchor = document.createElement('a'); anchor.href = url; anchor.download = draft.name.replace(/[^\p{L}\p{N} _-]/gu, '_') + '.md'; document.body.appendChild(anchor); anchor.click(); anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const [commentCount, commented] = useState(0);
  useEffect(() => {
    if (!visible) return;
    const url = new URL(location.href);
    if (url.searchParams.get('note') !== noteId) {
      url.searchParams.set('note',noteId);
      window.history.replaceState(window.history.state, '', url);
    }
  }, [visible, noteId]);
  const autosave = useEffectEvent(() => void save());
  const conflict = draft?.baseRevision !== detail?.note.head;
  const invalid = draft && (noteContentIssue(draft.text) || (!draft.name.trim() && t('Add a title', 'Tambahkan judul')));
  useEffect(() => {
    if (!dirty || invalid || conflict || busy || error) return;
    const timer = setTimeout(autosave, visible ? 1250 : 0);
    return () => clearTimeout(timer);
  }, [draft, visible, dirty, conflict, invalid, busy, error]);
  useEffect(() => {
    if (!visible || !detail) return;
    let live = true;
    void notesRequest<NoteHistory>(projectId, noteId + '/history')
      .then(result => { if (live) setHistory(result); })
      .catch(failure => { if (live) setNotice(failure.message); });
    return () => { live = false; };
  }, [projectId, noteId, visible, detail, commentCount]);
  const pending = dirty || busy;
  if (!detail || !draft) return <div className="note-empty">{error || t('Opening note…', 'Membuka catatan…')}</div>;
  const issue = error || status.coreError;
  const state = invalid || (issue ? t('Review needed', 'Perlu ditinjau') : conflict ? t('Conflict', 'Konflik')
    : pending ? !online && status.browserSequence >= draft.sequence ? t('Draft saved', 'Draf tersimpan') : t('Saving…', 'Menyimpan…')
      : t('Saved', 'Tersimpan'));
  function revision(id: string) {
    void notesRequest<{ revision: NoteRevision }>(projectId, noteId + '/history/' + id)
      .then(data => setCompare(data.revision)).catch(failure => setNotice(failure.message));
  }
  const events: LabbookEvent[] = [...history.revisions].reverse().map(r => ({
    id: r.id, time: r.createdAt,
    label: r.revision === 1 ? t('created this note', 'membuat catatan ini') :
      r.provenance ? t('accepted a proposed edit', 'menerima usulan') : t('edited this note', 'menyunting catatan ini'),
    action: { label: 'v' + r.revision, run: () => revision(r.id) },
  }));
  for (const c of history.comments ?? []) events.push({ id:c.id, time:c.createdAt, label:'', body:c.text,
    action: { label:'v' + c.revision, run:() => revision(c.parentRevision) } });
  // Compare UTC timestamps without the suffix so legacy whole seconds sort before fractions.
  events.sort((a,b) => a.time.replace(/Z$/, '').localeCompare(b.time.replace(/Z$/, '')));
  async function addComment(text:string) {
    const saved = await save();
    if (!saved || current.current?.text !== saved.revision.text) return false;
    if (commentSend.current?.text !== text || commentSend.current.revision !== saved.note.head) {
      commentSend.current = { text, requestId:crypto.randomUUID(), revision:saved.note.head };
    }
    try {
      await notesRequest(projectId, noteId + '/comments', commentSend.current);
      commentSend.current = null; commented(count => count + 1); return true;
    } catch (cause) { setNotice((cause as Error).message); return false; }
  }
  async function copyLink() {
    const url = new URL(location.pathname, location.origin);
    url.searchParams.set('tab', 'tool:notes'); url.searchParams.set('note', noteId);
    try {
      await navigator.clipboard.writeText(url.href);
      setNotice(''); copy(true); setTimeout(() => copy(false), 1800);
    } catch { setNotice(t('Allow clipboard access to copy a local link.', 'Izinkan akses papan klip untuk menyalin tautan lokal.')); }
  }
  const editLabel = editing ? t('Done', 'Selesai') : t('Edit note', 'Sunting catatan');
  const linkLabel = t('Copy local link', 'Salin tautan lokal');
  return <article className="project-note" onKeyDown={event => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !event.defaultPrevented) {
      event.preventDefault(); void save();
    }
  }}>
    <div className="note-controls">{selector}
      <span className="note-status" role="status">{copied ? t('Link copied', 'Tautan disalin') : state}</span>
      <button type="button" title={linkLabel} aria-label={linkLabel} onClick={() => void copyLink()}>{copied ? <Check size={14} /> : <Link2 size={15} />}</button>
      <details onMouseDown={event => { if ((event.target as Element).closest("button")) event.preventDefault(); }} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false; }}
        onKeyDown={event => { if (event.key === 'Escape') { event.currentTarget.open = false; event.currentTarget.querySelector('summary')?.focus(); } }}>
        <summary aria-label={t('Note options', 'Pilihan catatan')}><MoreHorizontal size={16} /></summary>
        <div onClick={event => { event.currentTarget.closest('details')!.open = false; }}>
          <button type="button" onClick={exportNote}><Download size={14}/>{t('Download Markdown', 'Unduh Markdown')}</button>
          <button type="button" onClick={() => void notesRequest<{ proposals: NoteProposal[] }>(projectId, noteId + '/proposals')
            .then(data => setProposals(data.proposals)).catch(failure => setNotice(failure.message))}><RefreshCcw size={14} />{t('Refresh proposals', 'Muat ulang proposal')}</button>
        </div>
      </details>
    </div>
    <div className="note-document-heading">
      {editing ? <input aria-label={t('Note title', 'Judul catatan')} value={draft.name} maxLength={200} placeholder={t('Note title', 'Judul catatan')}
        onChange={event => update(draft.text, event.target.value)} /> : <h1>{draft.name}</h1>}
      <button type="button" title={editLabel} aria-label={editLabel} disabled={!!(editing && (busy || invalid || conflict))}
        onClick={async () => {
          if (!editing) { edit(true); return; }
          const saved = await save();
          if (saved && current.current?.text === saved.revision.text && current.current.name === saved.note.name) edit(false);
        }}>{editing ? <><Check size={14} />{editLabel}</> : <Pencil size={15} />}</button>
    </div>
    {notice && <div className="note-error" role="alert"><p>{notice}</p>
      <button type="button" onClick={() => setNotice('')}>{t('Dismiss', 'Tutup')}</button></div>}
    {status.browserError && <div className="note-error" role="alert"><p>{t(
      'Browser recovery is unavailable. Keep the editor open until the app saves your changes.',
      'Pemulihan di browser tidak tersedia. Biarkan editor terbuka sampai aplikasi menyimpan perubahan.'
    )}</p></div>}
    {issue && <div className="note-error" role="alert"><p>{issue}</p><button type="button" onClick={() => void notesRequest<NoteDetail>(projectId, noteId).then(data => setCompare(data.revision)).catch(failure => setError(failure.message))}>{t('Compare latest', 'Bandingkan revisi terbaru')}</button><button type="button" disabled={busy} onClick={() => void saveCopy()}>{t('Save copy', 'Simpan salinan')}</button><button type="button" onClick={() => { setError(''); saver.current?.update(current.current!); void save(); }}>{t('Retry save', 'Coba simpan draft lagi')}</button></div>}
    {compare && <section className="note-comparison"><h3>{t('Compare with saved revision', 'Bandingkan dengan revisi tersimpan')} v{compare.revision}</h3><pre>{compare.text}</pre><p>{t('Opening this revision keeps the previous editor draft in browser recovery and app history.', 'Membuka revisi ini tetap menyimpan draft editor sebelumnya di recovery browser dan riwayat aplikasi.')}</p><button type="button" onClick={() => { const copy = current.current; if (!copy) return; void notesRequest<NoteDetail>(projectId, '', { requestId: crypto.randomUUID(), name: copy.name.slice(0, 180) + ' recovered draft', text: copy.text }).then(saved => { callbacks.current.onNote(saved.note); return notesRequest<NoteDetail>(projectId, noteId); }).then(data => { install(data, true); setCompare(undefined); setError(''); }).catch(failure => setError(failure.message)); }}>{t('Keep draft as copy and open latest', 'Simpan draft sebagai salinan dan buka terbaru')}</button><button type="button" onClick={() => setCompare(undefined)}>{t('Close comparison', 'Tutup perbandingan')}</button></section>}

    <div className="note-writing">
      {editing ? <MarkdownField text={draft.text} setText={update} label={t('Note source editor','Editor sumber catatan')} t={t}
        placeholder={t('Write in Markdown. Use $…$ for math or $$…$$ for a display equation.', 'Tulis Markdown. Pakai $…$ untuk rumus atau $$…$$ untuk blok persamaan.')}
        save={() => void save()} /> : <LabbookMarkdown text={draft.text} />}
    </div>
    {proposals.map(p => <section className="note-proposal" key={p.id}><h3>{t('Proposal', 'Usulan')} · {p.status === 'open' && p.expectedHead !== detail.note.head ? t('Stale', 'Kedaluwarsa') : p.status}</h3>{p.hunks.map(h => <div key={h.id}><p>{h.reason}</p><pre className="note-before">{h.before}</pre><pre className="note-after">{h.after}</pre><span>{h.decision}</span>{h.decision === 'pending' && <><button type="button" disabled={busy || dirty || p.status !== 'open' || p.expectedHead !== detail.note.head} onClick={() => void decide(p, h, 'accepted')}>{t('Accept hunk', 'Terima bagian')}</button><button type="button" disabled={busy} onClick={() => void decide(p, h, 'rejected')}>{t('Reject', 'Tolak')}</button></>}</div>)}</section>)}
    <LabbookActivity events={events} disabled={busy || !!invalid || conflict} comment={addComment} />
  </article>;
}
