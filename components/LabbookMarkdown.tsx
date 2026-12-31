'use client';

import { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { Bold, Code, Eye, Heading2, Link2, List, Pencil, Search, Sigma, X } from 'lucide-react';
import './labbook-markdown.css';

const Markdown = lazy(() => import('./AiResponseContent').then(module => ({ default: module.AiResponseContent })));
type Translate = (en: string, id: string) => string;
const english: Translate = en => en;

export function LabbookMarkdown({ text }: { text: string }) {
  return <div className="lab-prose">
    <Suspense fallback={<div className="lab-plain">{text}</div>}><Markdown text={text} /></Suspense>
  </div>;
}

export function MarkdownField({ text, setText, label, placeholder, t = english, maxLength, name, autoFocus, save }: {
  text: string; setText: (value: string) => void; label: string; placeholder: string;
  t?: Translate; maxLength?: number; name?: string; autoFocus?: boolean; save?: () => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null);
  const find = useRef<HTMLInputElement>(null);
  const [preview, show] = useState(false);
  const [search, searching] = useState(false);
  const [missing, noMatch] = useState(false);
  const [limit, setLimit] = useState(false);
  const controls = [
    [Heading2, t('Heading', 'Judul bagian'), '## ', '', ''],
    [Bold, t('Bold', 'Tebal'), '**', '**', ''],
    [List, t('List', 'Daftar'), '- ', '', ''],
    [Code, t('Code', 'Kode'), '\x60', '\x60', ''],
    [Link2, t('Link', 'Tautan'), '[', '](https://)', ''],
    [Sigma, t('Equation', 'Persamaan'), '$', '$', 'E = mc^2'],
  ] as const;
  function insert(el: HTMLTextAreaElement | null | undefined, before: string, after: string, example: string) {
    if (!el) return;
    const { selectionStart: start, selectionEnd: end } = el;
    const selected = text.slice(start, end) || example;
    const prefix = (before === '## ' || before === '- ') && start && text[start - 1] !== '\n' ? '\n' + before : before;
    const next = text.slice(0, start) + prefix + selected + after + text.slice(end);
    if (maxLength && next.length > maxLength) { setLimit(true); return; }
    setText(next);
    el.focus();
    requestAnimationFrame(() => el.setSelectionRange(start + prefix.length, start + prefix.length + selected.length));
  }
  function nextMatch() {
    const el = input.current, query = find.current?.value;
    if (!el || !query) return;
    let offset = text.indexOf(query, el.selectionEnd);
    if (offset < 0) offset = text.indexOf(query);
    noMatch(offset < 0);
    if (offset >= 0) {
      el.focus();
      el.setSelectionRange(offset, offset + query.length);
    }
  }
  useLayoutEffect(() => {
    const el = input.current;
    if (!el || preview) return;
    // CSS field-sizing covers supported engines. Keep the textarea in document flow elsewhere.
    if (!CSS.supports('field-sizing', 'content')) {
      el.style.height = 'auto';
      el.style.height = el.scrollHeight + 'px';
    }
  }, [text, preview]);
  return <div className="lab-markdown-field" onKeyDown={event => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape' && (search || preview)) {
      event.preventDefault(); event.stopPropagation(); searching(false); show(false);
      requestAnimationFrame(() => input.current?.focus());
    }
    if (!event.metaKey && !event.ctrlKey) return;
    const key = event.key.toLowerCase();
    if (key === 's' && save) { event.preventDefault(); save(); }
    if (!preview && key === 'f') { event.preventDefault(); searching(true); requestAnimationFrame(() => find.current?.focus()); }
    if (!preview && key === 'b' && event.target === input.current) { event.preventDefault(); insert(input.current, '**', '**', ''); }
  }}>
    <div className="lab-format" role="group" aria-label="Markdown">
      {!preview && controls.map(([Icon, title, left, right, example]) =>
        <button key={title} type="button" aria-label={title} title={title} onClick={event => insert(event.currentTarget.closest('.lab-markdown-field')?.querySelector('textarea'), left, right, example)}><Icon size={14} /></button>)}
      {!preview && <button type="button" title={t('Find in note', 'Cari di catatan')} aria-label={t('Find in note', 'Cari di catatan')}
        onClick={() => { searching(value => !value); requestAnimationFrame(() => find.current?.focus()); }}><Search size={14} /></button>}
      <button type="button" onClick={() => { searching(false); show(!preview); if (preview) requestAnimationFrame(() => input.current?.focus()); }}>
        {preview ? <><Pencil size={13} />{t('Edit', 'Sunting')}</> : <><Eye size={14} />{t('Preview', 'Pratinjau')}</>}
      </button>
    </div>
    {search && <div className="lab-find">
      <input ref={find} type="search" aria-label={t('Find in note', 'Cari di catatan')} placeholder={t('Find in note', 'Cari di catatan')}
        onChange={() => noMatch(false)} onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); nextMatch(); } }} />
      {missing && <span role="status">{t('No match', 'Tidak ditemukan')}</span>}
      <button type="button" onClick={nextMatch}>{t('Find next','Cari berikutnya')}</button>
      <button type="button" aria-label={t('Close search', 'Tutup pencarian')} onClick={() => { searching(false); input.current?.focus(); }}><X size={14} /></button>
    </div>}
    {limit && <small role="alert">{t('Too long to add formatting.', 'Format melebihi batas karakter.')}</small>}
    <textarea ref={input} autoFocus={autoFocus} name={name} spellCheck hidden={preview} aria-label={label} placeholder={placeholder}
      value={text} maxLength={maxLength} onChange={e => { setText(e.target.value); setLimit(false); }} />
    {preview && (text ? <LabbookMarkdown text={text} /> : <p className="lab-plain">{placeholder}</p>)}
  </div>;
}

type EntryText = { title:string; body:string };
const same = (a: EntryText, b: EntryText) => a.title === b.title && a.body === b.body;

/** Acknowledgement and the live update can arrive in either order. Never rebase a draft over another author's text. */
export function LabbookEntryEditor({ entry, save, done, t = english, titleLimit = 240 }: {
  entry: EntryText; save: (next: EntryText) => Promise<boolean>; done: (dismiss: boolean) => void; t?: Translate; titleLimit?: number;
}) {
  const [draft, update] = useState<EntryText>({ title:entry.title, body:entry.body });
  const [base, reset] = useState(draft);
  const [pending, submitting] = useState<EntryText>();
  const [failed, fail] = useState(false);
  const [closing, finish] = useState<'read' | 'dismiss' | false>(false);
  const changed = !same(base, draft);
  const conflict = !same(entry, base) && !(pending && same(entry, pending));
  async function write() {
    if (pending || conflict || !changed || !draft.title.trim()) return;
    const next = { title:draft.title.trim(), body:draft.body };
    submitting(next);
    try {
      if (await save(next)) {
        reset(next);
        update(current => current === draft ? next : current);
        fail(false);
      } else fail(true);
    } catch { fail(true); }
    finally { submitting(undefined); }
  }
  const commit = useEffectEvent(write);
  const leave = useEffectEvent(done);
  useEffect(() => {
    if (pending || failed || conflict || !draft.title.trim()) return;
    if (!changed) {
      if (closing) leave(closing === 'dismiss');
      return;
    }
    const timer = setTimeout(commit, closing ? 0 : 1400);
    return () => clearTimeout(timer);
  }, [draft, changed, closing, conflict, pending, failed]);
  useEffect(() => {
    if (!changed && !pending) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [changed, pending]);
  return <form className="lab-entry-edit" onSubmit={event => {
    event.preventDefault();
    fail(false);
    // requestSubmit() from the sheet's Close action has no submit button.
    finish((event.nativeEvent as SubmitEvent).submitter ? 'read' : 'dismiss');
  }} onKeyDown={event => {
    if (!event.defaultPrevented && !event.nativeEvent.isComposing && (event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault(); void write();
    }
  }}>
    <div className="lab-edit-head">
      <input autoFocus aria-label={t('Entry title', 'Judul catatan')} value={draft.title} maxLength={titleLimit} required
        onChange={e => { finish(false); fail(false); update({ ...draft, title:e.target.value }); }} />
      <span role="status">{conflict || failed ? t('Not saved','Belum tersimpan') : !draft.title.trim() ? t('Add a title','Tambahkan judul')
        : pending || changed ? t('Saving…','Menyimpan…') : t('Saved','Tersimpan')}</span>
      <button type="submit" disabled={!!conflict || !draft.title.trim()} data-entry-done>{t('Done','Selesai')}</button>
    </div>
    {conflict && <p role="alert">{t('This text changed in another editor. Copy your draft before opening the latest version.',
      'Teks berubah di editor lain. Salin draf sebelum membuka versi terbaru.')}</p>}
    <MarkdownField label={t('Description', 'Deskripsi')} placeholder={t('Write in Markdown or LaTeX…', 'Tulis Markdown atau LaTeX…')}
      t={t} text={draft.body} setText={body => { finish(false); fail(false); update({ ...draft, body }); }} maxLength={16000} save={() => void write()} />
    {(conflict || failed || !draft.title.trim()) && <button type="button" disabled={!!pending} onClick={() => done(false)}>
      {t('Discard unsaved edits', 'Buang suntingan yang belum tersimpan')}
    </button>}
  </form>;
}
