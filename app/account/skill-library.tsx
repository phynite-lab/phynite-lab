'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { BookOpen, Braces, Check, ChevronRight, Copy, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import { agents } from '@/components/ExternalSkills';
import { WorkspaceLoading } from '@/components/WorkspaceLoading';
import { localRequest } from '@/lib/local-api';
import { useLocale } from '../locale-provider';
import { confirmUnsavedSettings, useUnsavedSettings } from '../use-unsaved-settings';
import './skill-library.css';

type Agent = keyof typeof agents;
type Fields = { name: string; description: string; instructions: string };
type Skill = Fields & {
  id: string; version: number; scope: 'core' | 'personal';
  agents: Record<Agent, 'installed' | 'not_installed' | 'disabled' | 'occupied' | 'unsupported'>;
};
type Catalog = { skills: Skill[] };
type Filter = 'all' | 'core' | 'personal' | 'off';
type Revision = Pick<Skill, 'id' | 'version'>;
type Change = ({ action: 'create' } & Fields) | ({ action: 'update' } & Revision & Fields)
  | ({ action: 'delete' | 'enable' | 'disable' } & Revision);
type Editor = { source?: Skill; duplicate?: boolean };
function activation(skill: Skill) {
  const states = Object.values(skill.agents);
  const enabled = states.includes('installed');
  const partial = enabled && states.some(state => state !== 'installed');
  const blocked = (Object.keys(agents) as Agent[]).filter(key =>
    skill.agents[key] === 'occupied' || skill.agents[key] === 'unsupported');
  return { enabled, partial, blocked };
}
const endpoint = 'external-skills/library';

export function SkillLibrary() {
  const { t } = useLocale();
  const [catalog, setCatalog] = useState<Catalog>();
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [expanded, setExpanded] = useState('');
  const [editor, setEditor] = useState<Editor>();
  const [confirmDelete, setConfirmDelete] = useState('');
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const addButton = useRef<HTMLButtonElement>(null);
  const loadError = t('Could not load skills.', 'Skill tidak dapat dimuat.');
  useEffect(() => {
    let active = true;
    void localRequest<Catalog>(endpoint).then(value => {
      if (active) setCatalog(value);
    }).catch(() => { if (active) setError(loadError); });
    return () => { active = false; };
  }, [loadError, reload]);

  const clearDetail = () => { setExpanded(''); setConfirmDelete(''); setError(''); };
  const closeEditor = () => {
    setEditor(undefined);
    setError('');
    requestAnimationFrame(() => addButton.current?.focus());
  };
  async function change(data: Change) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const updated = await localRequest<Catalog>(endpoint, 'POST', data);
      setCatalog(updated);
      setConfirmDelete('');
      if (data.action === 'create' || data.action === 'update') {
        const saved = updated.skills.find(item => data.action === 'create'
          ? item.scope === 'personal' && !catalog?.skills.some(previous => previous.id === item.id)
          : item.id === data.id);
        setFilter('personal');
        setQuery('');
        setExpanded(saved?.id ?? '');
        closeEditor();
      } else if (data.action === 'delete') setExpanded('');
    } catch (failure) {
      if (data.action === 'enable' || data.action === 'disable') setReload(value => value + 1);
      setError(failure instanceof Error ? failure.message : t('Could not save this change.', 'Perubahan tidak dapat disimpan.'));
    } finally { setBusy(false); }
  }
  if (editor) return <SkillEditor {...editor} busy={busy} error={error} cancel={closeEditor} save={change} />;
  if (!catalog && !error) return <WorkspaceLoading label={t('Loading skills…', 'Memuat skill…')} />;
  const skills = catalog?.skills ?? [];
  const matches = (skill: Skill, key: Filter) => key === 'all' || key === skill.scope
    || (key === 'off' && !activation(skill).enabled);
  const labels = { all: t('All', 'Semua'), core: t('Core', 'Bawaan'), personal: t('Personal', 'Pribadi'), off: t('Off', 'Nonaktif') };
  const terms = query.trim().toLocaleLowerCase().split(/\s+/);
  const visible = skills.filter(skill => matches(skill, filter) && terms.every(term =>
    [skill.name, skill.description, skill.instructions].some(text => text.toLocaleLowerCase().includes(term))));
  return <div className="skill-library">
    {error && <div role="alert" className="settings-notice">{error}
      <button type="button" className="v6-button" onClick={() => { setError(''); setCatalog(undefined); setReload(value => value + 1); }}>
        {t('Reload skills', 'Muat ulang skill')}
      </button>
    </div>}
    {catalog && <>
      <div className="skill-filters" role="group" aria-label={t('Filter skills', 'Filter skill')}>
        {(Object.keys(labels) as Filter[]).map(key => <button key={key} type="button" aria-pressed={key === filter}
          onClick={() => { setFilter(key); clearDetail(); }}>{labels[key]}<span>{skills.filter(item => matches(item, key)).length}</span>
        </button>)}
      </div>
      <div className="skill-toolbar">
        <label><Search size={14} aria-hidden="true" /><input type="search" value={query}
          placeholder={t('Search skills', 'Cari skill')} aria-label={t('Search skills', 'Cari skill')}
          onChange={event => { setQuery(event.target.value); clearDetail(); }} /></label>
        <button className="v6-button" type="button" ref={addButton} disabled={busy} onClick={() => { clearDetail(); setEditor({}); }}>
          <Plus aria-hidden="true" />{t('Add skill', 'Tambah skill')}
        </button>
      </div>
      {!visible.length && <p className="skill-empty" role="status">{query.trim() ? t('No matches. Try another name or keyword.', 'Tidak ada hasil. Coba nama atau kata kunci lain.')
        : filter === 'personal' ? t('Add a skill or make a copy of a core skill.', 'Tambahkan skill atau salin skill bawaan.')
        : t('No skills in this filter.', 'Tidak ada skill dalam filter ini.')}</p>}
      {(['core', 'personal'] as const).map(scope => {
        const group = visible.filter(skill => skill.scope === scope);
        if (!group.length) return null;
        const Icon = scope === 'core' ? BookOpen : Braces;
        return <section className="skill-group" key={scope}>
          <h2>{labels[scope]} <span>{group.length}</span></h2>
          <ul>{group.map(skill => {
            const { id, name, description, instructions, version } = skill;
            const { enabled, partial, blocked } = activation(skill);
            const open = expanded === id;
            const unavailable = blocked.length > 0;
            return <li key={id}>
              <div className="skill-row">
                <button type="button" aria-expanded={open} aria-controls={'skill-' + id}
                  onClick={() => { setExpanded(open ? '' : id); setConfirmDelete(''); }}>
                  <Icon size={15} aria-hidden="true" />
                  <span><strong>{name}<ChevronRight size={13} aria-hidden="true" /></strong><small>{description}</small></span>
                </button>
                {partial && <small>{t('Partially active', 'Aktif sebagian')}</small>}
                {unavailable && !enabled ? <small>{t('Unavailable', 'Tidak tersedia')}</small> :
                  <button type="button" role="switch" aria-checked={enabled} disabled={busy}
                    aria-label={name} title={enabled ? t('Disable for all agents', 'Nonaktifkan untuk semua agen') : t('Enable for all agents', 'Aktifkan untuk semua agen')}
                    onClick={() => void change({ action: enabled ? 'disable' : 'enable', id, version })}><span /></button>}
              </div>
              {open && <div className="skill-content" id={'skill-' + id}>
                <p>{instructions}</p>
                {unavailable ? <p>{t('Check the skill folders for ', 'Periksa folder skill untuk ')}{blocked.map(key => agents[key]).join(', ')}.
                  {t(' Existing or edited files stay untouched.', ' Berkas lama atau yang sudah diedit tidak diubah.')}</p>
                  : partial ? <p>{t('Turn this skill off and back on to restore it for all agents.', 'Nonaktifkan lalu aktifkan kembali agar skill tersedia untuk semua agen.')}</p>
                  : <p>{t('Shared across Codex, Claude Code and Antigravity.', 'Bisa digunakan bersama di Codex, Claude Code, dan Antigravity.')}
                    {scope === 'personal' && enabled && t(' Disable before editing or deleting.', ' Nonaktifkan sebelum mengedit atau menghapus.')}</p>}
                {confirmDelete === id ? <div className="skill-actions">
                  <span>{t('Delete this personal skill?', 'Hapus skill pribadi ini?')}</span>
                  <button className="v6-button" type="button" disabled={busy} onClick={() => setConfirmDelete('')}>{t('Cancel', 'Batal')}</button>
                  <button className="v6-button skill-danger" type="button" disabled={busy} onClick={() => void change({ action: 'delete', id, version })}>{t('Delete skill', 'Hapus skill')}</button>
                </div> : <div className="skill-actions">
                  <button className="v6-button" type="button" disabled={busy} onClick={() => { setError(''); setEditor({source:skill, duplicate:true}); }}>
                    <Copy />{t('Make a copy', 'Buat salinan')}
                  </button>
                  {scope === 'personal' && <>
                    <button className="v6-button" type="button" disabled={busy || enabled} onClick={() => { setError(''); setEditor({source:skill}); }}>
                      <Pencil />{t('Edit', 'Edit')}
                    </button>
                    <button className="v6-button" type="button" disabled={busy || enabled} onClick={() => setConfirmDelete(id)}>
                      <Trash2 />{t('Delete', 'Hapus')}
                    </button>
                  </>}
                </div>}
              </div>}
            </li>;
          })}</ul>
        </section>;
      })}
    </>}
  </div>;
}

function SkillEditor({ source, duplicate, busy, error, cancel, save }: Editor & {
  busy: boolean; error: string; cancel: () => void; save: (data: Change) => Promise<void>;
}) {
  const { t } = useLocale();
  const editing = source && !duplicate;
  const [name, setName] = useState(() => source ? duplicate ? (t('Copy of ', 'Salinan ') + source.name).slice(0, 80) : source.name : '');
  const [description, setDescription] = useState(source?.description ?? '');
  const [instructions, setInstructions] = useState(source?.instructions ?? '');
  const dirty = name !== (source?.name ?? '') || description !== (source?.description ?? '') || instructions !== (source?.instructions ?? '');
  useUnsavedSettings(dirty);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const fields = { name: name.trim(), description: description.trim(), instructions };
    void save(editing ? { action: 'update', id: source.id, version: source.version, ...fields } : { action: 'create', ...fields });
  };
  return <form className="skill-editor" data-settings-dirty={dirty || undefined} onSubmit={submit}>
    <h2>{editing ? t('Edit skill', 'Edit skill') : t('New personal skill', 'Skill pribadi baru')}</h2>
    <label>{t('Name', 'Nama')}<input autoFocus required disabled={busy} maxLength={80} value={name} onChange={event => setName(event.target.value)}
      placeholder={t('e.g. Review a band gap', 'Misalnya, Tinjau celah pita')} /></label>
    <label>{t('Description', 'Deskripsi')}<input required disabled={busy} maxLength={300} value={description} onChange={event => setDescription(event.target.value)}
      placeholder={t('When should the agent use this skill?', 'Kapan agen perlu memakai skill ini?')} /></label>
    <label>{t('Instructions', 'Instruksi')}<textarea required disabled={busy} maxLength={16000} rows={10} value={instructions}
      placeholder={t('Describe the inputs, checks and expected result. Leave out secrets.', 'Jelaskan input, pemeriksaan dan hasil yang diharapkan. Hindari data rahasia.')}
      onChange={event => setInstructions(event.target.value)} /></label>
    {error && <p role="alert">{error}</p>}
    <div className="skill-actions">
      <span>{t('Saved locally. Enable once for all agents.', 'Disimpan lokal. Aktifkan sekali untuk semua agen.')}</span>
      <button type="button" className="v6-button" disabled={busy} onClick={() => { if (!dirty || confirmUnsavedSettings()) cancel(); }}>{t('Cancel', 'Batal')}</button>
      <button type="submit" className="v6-button" disabled={busy || !dirty || !name.trim() || !description.trim() || !instructions.trim()}>
        <Check />{busy ? t('Saving…', 'Menyimpan…') : t('Save skill', 'Simpan skill')}
      </button>
    </div>
  </form>;
}
