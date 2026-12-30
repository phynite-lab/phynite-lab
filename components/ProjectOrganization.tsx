'use client';

import { useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { categoryStorageKey, parseProjectCategories, type ProjectCategory } from '@/lib/project-categories';
import { normalizeProjectColor, projectColors } from '@/lib/project-list';
import type { StudioProjectItem } from '@/lib/project-navigation';

const categoryChange = 'phynite:project-categories-change';
function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(categoryChange, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(categoryChange, listener);
  };
}

// Categories span the account's workspaces, including the combined view. Only
// local IDs are saved. Never copy guest directory codes into this store.
export function useProjectCategories(owner: string, account: string) {
  const key = categoryStorageKey(owner, account);
  const stored = useSyncExternalStore(subscribe, () => {
    try { return window.localStorage.getItem(key); } catch { return null; }
  }, () => null);
  const categories = useMemo(() => parseProjectCategories(stored), [stored]);
  const saveCategories = (next: ProjectCategory[]) => {
    if (window.localStorage.getItem(key) !== stored) throw Error('Categories changed.');
    window.localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new Event(categoryChange));
  };
  return { key, categories, saveCategories };
}

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter(value => value !== id) : [...ids, id];
}

export function ProjectOrganization({ color, onColor, categories, selected, onSelect, onAdd, disabled }: {
  color: string; onColor: (value: string) => void; categories: ProjectCategory[];
  selected: string[]; onSelect: (ids: string[]) => void; onAdd: () => void; disabled: boolean;
}) {
  const { t } = useLocale();
  const hex = normalizeProjectColor(color);
  return <>
    <fieldset className="p6-details" disabled={disabled}>
      <legend>{t('Project color', 'Warna project')}</legend>
      <div className="p6-color-picker">
        <input type="color" value={hex ?? projectColors[0]} aria-label={t('Custom color', 'Warna khusus')}
          onChange={event => onColor(event.target.value.toUpperCase())} />
        <input type="text" value={color} aria-label={t('Hex color', 'Warna heksadesimal')} autoComplete="off" spellCheck={false}
          placeholder="#RRGGBB" maxLength={7} required pattern="#?[a-fA-F0-9]{6}" aria-invalid={!hex}
          onChange={event => onColor(event.target.value)} onBlur={() => { if (hex) onColor(hex); }} />
        <div className="p6-swatches" role="group" aria-label={t('Recommended colors', 'Rekomendasi warna')}>
          {projectColors.map(tint => <button key={tint} type="button" className="p6-icon" title={tint}
            aria-label={t(`Project color ${tint}`, `Warna project ${tint}`)} aria-pressed={hex === tint} onClick={() => onColor(tint)}>
            <span className="p6-color" style={{ background: tint }}>{hex === tint && <Check size={12} />}</span>
          </button>)}
        </div>
      </div>
      {!hex && <small role="alert">{t('Enter six hex digits, e.g. #58A2B3.', 'Masukkan enam digit heksadesimal, misalnya #58A2B3.')}</small>}
    </fieldset>
    <fieldset className="p6-details" disabled={disabled}>
      <legend>{t('Categories', 'Kategori')}</legend>
      <div className="p6-category-list">
        {categories.map(category => <button type="button" key={category.id} className="v6-button" title={category.name}
          aria-pressed={selected.includes(category.id)} onClick={() => onSelect(toggle(selected, category.id))}>
          {selected.includes(category.id) && <Check />}<span>{category.name}</span>
        </button>)}
        <button type="button" className="v6-button" onClick={onAdd}><Plus />{t('New category', 'Kategori baru')}</button>
      </div>
    </fieldset>
  </>;
}

export function ProjectCategoryDialog({ initial, categories, projects, onSave, onClose }: {
  initial?: ProjectCategory; categories: ProjectCategory[]; projects: StudioProjectItem[];
  onSave: (items: ProjectCategory[], created?: string) => void; onClose: () => void;
}) {
  const { t } = useLocale();
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(initial?.name ?? '');
  const [projectIds, setProjectIds] = useState(initial?.projectIds ?? []);
  const [deleting, setDeleting] = useState(false);
  const [failed, setFailed] = useState(false);
  const clean = name.trim();
  const duplicate = categories.some(item => item.id !== initial?.id && item.name.toLowerCase() === clean.toLowerCase());
  const title = deleting ? t('Delete category?', 'Hapus kategori?') : initial ? t('Edit category', 'Edit kategori') : t('New category', 'Kategori baru');
  useLayoutEffect(() => { dialog.current?.showModal(); }, []);
  const save = () => {
    if (!deleting && (!clean || duplicate)) return;
    const category = { id: initial?.id ?? crypto.randomUUID(), name: clean, projectIds };
    const next = deleting ? categories.filter(item => item.id !== category.id)
      : initial ? categories.map(item => item.id === category.id ? category : item) : [...categories, category];
    try {
      onSave(next, initial ? undefined : category.id);
      dialog.current?.close();
    } catch { setFailed(true); }
  };
  return <dialog className="studio-dialog" ref={dialog} aria-labelledby="project-category-title" onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); save(); }}>
      <h2 id="project-category-title">{title}</h2>
      {deleting ? <p>{t(`Remove “${initial?.name}” from all projects? Your projects will stay intact.`,
        `Hapus kategori “${initial?.name}” dari semua project? Semua project tetap tersimpan.`)}</p> : <>
        <input required autoFocus maxLength={80} aria-label={t('Category name', 'Nama kategori')} placeholder={t('Category name', 'Nama kategori')}
          value={name} onChange={event => setName(event.target.value)} />
        {duplicate && <p role="alert">{t('That category already exists.', 'Kategori tersebut sudah ada.')}</p>}
        {!!projects.length && <fieldset className="p6-details">
          <legend>{t('Projects', 'Project')}</legend>
          <div className="p6-category-projects">{projects.map(project => {
            const id = project.remoteId ?? project.id;
            return <label key={project.key}><input type="checkbox" checked={projectIds.includes(id)}
              onChange={() => setProjectIds(toggle(projectIds, id))} /><span>{project.name}</span></label>;
          })}</div>
        </fieldset>}
      </>}
      {failed && <p role="alert">{t('Could not save categories. Check browser storage and try again.', 'Kategori gagal disimpan. Periksa penyimpanan browser dan coba lagi.')}</p>}
      <footer>
        {initial && !deleting && <button type="button" className="v6-button" data-danger onClick={() => setDeleting(true)}>
          <Trash2 />{t('Delete category', 'Hapus kategori')}</button>}
        <button type="button" className="v6-button" onClick={() => deleting ? setDeleting(false) : dialog.current?.close()}>{t('Cancel', 'Batal')}</button>
        <button className="v6-button" data-danger={deleting} disabled={!deleting && (!clean || duplicate)}>
          {deleting ? t('Delete', 'Hapus') : initial ? t('Save changes', 'Simpan perubahan') : t('Create category', 'Buat kategori')}
        </button>
      </footer>
    </form>
  </dialog>;
}
