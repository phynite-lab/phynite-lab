'use client';

import { useTeamProjects } from './LiveCanvas';
import { useCanvasWorkspace } from './CanvasWorkspace';

import { LoadingRows } from './WorkspaceLoading';

import { SidebarExpand } from './ResearchDestinations';
import { ResearchStatusIcon } from './ResearchStatusIcon';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronRight, Copy, FolderOpen, FolderTree, Link2, MoreHorizontal, Palette, Pencil, Pin, PinOff, Plus, Search, SlidersHorizontal, Trash2, UsersRound, X } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import type { StudioProjectItem } from '@/lib/project-navigation';
import type { CalculationProjectSummary } from '@/lib/workspace-storage';
import { categoryProjects, type ProjectCategory } from '@/lib/project-categories';
import { listProjects, projectColor, projectMethods, selectProject, type ProjectColumn, type ProjectSort } from '@/lib/project-list';
import { useResearchShell } from './ResearchShellContext';

export type WorkspaceProjectEntry = StudioProjectItem & { local?: CalculationProjectSummary };
type ProjectAction = (project: WorkspaceProjectEntry) => void;

function ProjectMenu({ title, trigger, children, text = false }: {
  title: string; trigger: ReactNode; children: ReactNode; text?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null), menu = useRef<HTMLDivElement>(null);
  const dismiss = () => { setOpen(false); button.current?.focus({ preventScroll: true }); };
  useLayoutEffect(() => {
    if (!open || !button.current || !menu.current) return;
    const popover = menu.current, anchor = button.current;
    const show = () => {
      const rect = anchor.getBoundingClientRect();
      popover.style.left = Math.max(6, rect.right - popover.offsetWidth) + 'px';
      const above = rect.top - popover.offsetHeight - 5;
      const below = rect.bottom + 5;
      const lastTop = innerHeight - popover.offsetHeight - 6;
      popover.style.top = Math.max(6, below <= lastTop ? below : above >= 6 ? above : lastTop) + 'px';
    };
    show();
    const outside = (event: Event) => {
      if (event.target instanceof Node && !anchor.contains(event.target) && !popover.contains(event.target)) setOpen(false);
    };
    popover.querySelector<HTMLButtonElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    document.addEventListener('pointerdown', outside);
    document.addEventListener('focusin', outside);
    window.addEventListener('resize', show);
    document.addEventListener('scroll', show, true);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('resize', show);
      document.removeEventListener('scroll', show, true);
    };
  }, [open]);
  return <>
    <button type="button" ref={button} aria-expanded={open} aria-haspopup="menu" aria-label={title} title={title}
      className={text ? 'v6-button' : 'p6-icon'} onClick={() => setOpen(!open)}>{trigger}</button>
    {open && <div role="menu" ref={menu} className="p6-menu" aria-label={title}
      onClick={event => { if ((event.target as Element).closest('button')) dismiss(); }}
      onKeyDown={event => {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); dismiss(); return; }
        if (!['ArrowDown', 'ArrowUp', 'Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        const items = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
        event.preventDefault();
        const index = items.indexOf(document.activeElement as HTMLButtonElement);
        const next = event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : (index + (['ArrowUp', 'ArrowLeft'].includes(event.key) ? -1 : 1) + items.length) % items.length;
        items[next]?.focus();
      }}>{children}</div>}
  </>;
}

export function WorkspaceHome({ projects, owner, categories, onCategory, canCreate, onCreate, onEdit, onFiles, onDuplicate, onDelete, onTrash, trashCount, children }: {
  projects: WorkspaceProjectEntry[]; owner: string; canCreate: boolean;
  categories: ProjectCategory[]; onCategory: (category?: ProjectCategory) => void;
  onCreate: (category?: string) => void; onEdit: (project: WorkspaceProjectEntry, focusColor?: boolean) => void;
  onFiles: ProjectAction; onDuplicate: (local: CalculationProjectSummary) => void; onDelete: ProjectAction;
  onTrash: () => void; trashCount: number; children: ReactNode;
}) {
  const shell = useResearchShell();
  const workspace = useCanvasWorkspace();
  const team = workspace.spaces.find(space => space.id === workspace.selected);
  const combined = workspace.selected === 'all';
  const teamProjects = useTeamProjects(workspace.selected);
  const projectReady = shell?.projectsReady && workspace.ready && !teamProjects.loading;
  const total = projects.length + teamProjects.projects.length;
  const { t, intlLocale } = useLocale();
  const [sort, setSort] = useState<ProjectSort>({ column: 'updated', descending: true });
  const [filterId, setFilterId] = useState('');
  const filter = categories.find(item => item.id === filterId);
  const [search, setSearch] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const searchInput = useRef<HTMLInputElement>(null);
  const anchor = useRef('');
  const query = shell?.projectQuery ?? '';
  const pins = shell?.preferences.pinnedProjectKeys;
  const titles: Record<ProjectColumn, string> = {
    name: t('Project', 'Project'), material: t('Material', 'Material'), method: t('Calculation', 'Kalkulasi'),
    activity: t('Latest run', 'Eksekusi terakhir'), compute: t('Compute', 'Komputasi'), updated: t('Updated', 'Diperbarui'),
  };
  const filters = [{ id: '', name: t('All projects', 'Semua project') }, ...categories];
  const directoryOnly = !!team && !projects.length;
  const columns: ProjectColumn[] = directoryOnly ? ['name', 'updated'] : Object.keys(titles) as ProjectColumn[];
  const rows = useMemo(() => {
    const statuses: Record<string, string> = {
      DRAFT: t('Draft', 'Draf'), IDLE: t('Draft', 'Draf'), QUEUED: t('Queued', 'Dalam antrean'),
      RUNNING: t('Running', 'Berjalan'), COMPLETED: t('Completed', 'Selesai'), FAILED: t('Failed', 'Gagal'),
      ERROR: t('Error', 'Kesalahan'), CANCELLED: t('Cancelled', 'Dibatalkan'), CANCEL_REQUESTED: t('Cancelling', 'Membatalkan'),
      PREPARING: t('Preparing', 'Menyiapkan'),
    };
    const targets = { personal: t('Your computer', 'Komputer Anda'), hpc: 'HPC', cloud: 'Phynite Cloud' };
    const projectWorkspaces = new Map(workspace.projects.map(item => [item.id, item.workspace]));
    const local = categoryProjects(projects, categories, filter).map(project => {
      const space = workspace.spaces.find(item => item.id === projectWorkspaces.get(project.remoteId ?? project.id));
      const run = project.latestRun;
      const status = (run?.status ?? project.activityState ?? 'draft').toUpperCase();
      return {
        ...project, guest: null, method: projectMethods(project), activity: statuses[status] || status,
        shared: !!space, workspaceName: space?.name ?? t('Personal', 'Pribadi'),
        status, compute: run?.compute ? targets[run.compute] : '',
        updatedAt: run && Date.parse(run.updatedAt) > Date.parse(project.updatedAt) ? run.updatedAt : project.updatedAt,
      };
    });
    // The directory carries project names and timestamps. Scientific details stay on the host.
    const guests = filter ? [] : teamProjects.projects.map(guest => ({
      guest, key: JSON.stringify([guest.workspaceId, guest.code]), name: guest.name, description: '',
      activity: '', method: '', compute: '', updatedAt: guest.updatedAt,
    }));
    return listProjects([...local, ...guests], query, pins ?? [], sort);
  }, [projects, teamProjects.projects, workspace.projects, workspace.spaces, categories, filter, query, pins, sort, t]);
  const localRows = rows.filter(row => row.guest === null);
  const visible = localRows.map(row => row.key);
  const checked = localRows.filter(row => selected.includes(row.key));
  const toggleSort = (column: ProjectColumn) => setSort(previous => ({ column, descending: previous.column === column ? !previous.descending : column === 'updated' }));
  const toggleSearch = () => { setSearch(true); requestAnimationFrame(() => searchInput.current?.focus()); };
  const closeSearch = () => { setSearch(false); shell?.setProjectQuery(''); };
  const clear = () => { setSelected([]); anchor.current = ''; };
  const onSelectionDelete = () => {
    const first = checked[0];
    if (!first) return;
    // Canonical deletion is irreversible. Confirm every project individually.
    onDelete(first);
  };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || document.querySelector('dialog[open],[aria-modal="true"]')
        || (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable="true"],[role="menu"],aside,nav'))) return;
      if (event.key === '/' && !event.metaKey && !event.ctrlKey && !event.altKey) { event.preventDefault(); toggleSearch(); }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a' && visible.length) { event.preventDefault(); setSelected(visible); }
      if (event.key === 'Escape') { clear(); closeSearch(); setMessage(''); }
      if (event.key === 'Delete' && checked.length && !event.repeat) { event.preventDefault(); onSelectionDelete(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(''), 4000);
    return () => clearTimeout(timer);
  }, [message]);
  const refresh = shell?.refreshProjects;
  const hasActiveJobs = projects.some(project => project.runningCount || ['RUNNING', 'QUEUED', 'PREPARING', 'CANCEL_REQUESTED'].includes(project.latestRun?.status ?? ''));
  useEffect(() => {
    if (!refresh || !hasActiveJobs) return;
    const id = setInterval(() => { if (!document.hidden) refresh(); }, 5000);
    return () => clearInterval(id);
  }, [refresh, hasActiveJobs]);
  if (!shell) return null;
  const create = () => onCreate(filter?.id);
  const newCategory = t('New category', 'Kategori baru');
  const editCategory = t('Edit category', 'Edit kategori');
  const selectFilter = (id: string) => { setFilterId(id); clear(); };
  const newButton = <button type="button" className="v6-button" disabled={!canCreate} onClick={create}><Plus size={14} />{t('New project', 'Project baru')}</button>;
  const copy = async (entries: WorkspaceProjectEntry[]) => {
    try {
      await navigator.clipboard.writeText(entries.map(row => new URL(row.href, window.location.href).href).join('\n'));
      setMessage(t('Local links copied.', 'Tautan lokal disalin.'));
    } catch { setMessage(t('Clipboard access is unavailable.', 'Papan klip tidak dapat diakses.')); }
  };
  const pin = (key: string, pinned: boolean) => shell.changePreferences({ type: 'project', key, pinned });
  const allPinned = checked.every(row => pins?.includes(row.key));
  const day = new Intl.DateTimeFormat(intlLocale, { month: 'short', day: 'numeric', year: 'numeric' });
  const dateLabel = (value: string) => {
    const now = new Date(), date = new Date(value);
    if (!Number.isFinite(date.getTime())) return '—';
    const elapsed = Math.floor((now.getTime() - date.getTime()) / 60000);
    if (elapsed >= 0 && elapsed < 1) return t('Just now', 'Baru saja');
    if (elapsed >= 1 && elapsed < 60) return t(`${elapsed} min ago`, `${elapsed} mnt lalu`);
    if (date.toDateString() === now.toDateString()) return date.toLocaleTimeString(intlLocale, { hour: '2-digit', minute: '2-digit' });
    now.setDate(now.getDate() - 1);
    return date.toDateString() === now.toDateString() ? t('Yesterday', 'Kemarin') : day.format(date);
  };
  const options = <>
    <span>{t('Sort by', 'Urutkan')}</span>
    {columns.map(key => <button key={key} role="menuitemradio" aria-checked={sort.column === key} onClick={() => toggleSort(key)}>
      {titles[key]}{sort.column === key && (sort.descending ? <ArrowDown aria-label={t('Descending', 'Menurun')} /> : <ArrowUp aria-label={t('Ascending', 'Menaik')} />)}
    </button>)}
    {!team && <><hr /><button role="menuitem" onClick={onTrash}><Trash2 />{t('Trash', 'Sampah')} {trashCount || ''}</button></>}
  </>;
  const empty = projectReady && !shell.projectsError && !teamProjects.offline && !total;
  return <>
    <header className="p6-heading">
      <SidebarExpand />
      <h1>{t('Projects', 'Project')}</h1>{projectReady && <span>{total}</span>}
      <div className="p6-spacer" />
      {!empty && <>
        {newButton}
        <div className="p6-phone-controls" data-filter={filter?.id ?? 'all'}>
          <ProjectMenu title={t('Filter and sort', 'Filter dan urutkan')} text
            trigger={<>{t('Filter and sort', 'Filter dan urutkan')}<SlidersHorizontal size={14} /></>}>
            <button role="menuitem" disabled={!canCreate} onClick={create}><Plus />{t('New project', 'Project baru')}</button>
            <button role="menuitem" onClick={toggleSearch}><Search />{t('Search projects', 'Cari project')}</button>
            <hr /><span>{t('Categories', 'Kategori')}</span>
            {filters.map(({ id, name }) =>
              <button key={id} role="menuitemradio" aria-checked={(filter?.id ?? '') === id} onClick={() => selectFilter(id)}>
                <span>{name}</span>{(filter?.id ?? '') === id && <Check />}
              </button>)}
            {filter && <button role="menuitem" onClick={() => onCategory(filter)}><Pencil />{editCategory}</button>}
            <button role="menuitem" onClick={() => onCategory()}><Plus />{newCategory}</button>
            <hr />{options}
          </ProjectMenu>
        </div>
      </>}
    </header>
    {teamProjects.board}
    {teamProjects.offline && <p className="p6-message" role="status">{t('Team projects are temporarily unavailable.', 'Project tim untuk sementara tidak tersedia.')}</p>}
    {children}
    {workspace.failed && <p role="alert" className="p6-message">{t('Could not load workspaces.', 'Workspace gagal dimuat.')} <button className="v6-button" onClick={() => void workspace.refresh()}>{t('Retry', 'Coba lagi')}</button></p>}
    {shell.projectsError && <p role="alert" className="p6-message">{shell.projectsError} <button className="v6-button" onClick={shell.refreshProjects}>{t('Retry', 'Coba lagi')}</button></p>}
    {message && <p role="status" className="p6-message">{message}</p>}
    {workspace.failed ? null : empty ? <div className="p6-empty"><FolderOpen size={24} />
      <h2>{team ? t(`Create a project in ${team.name}`, `Buat project di ${team.name}`) : t('Create your first project', 'Buat project pertama Anda')}</h2>
      <p>{t('Start with a structure or build a workflow on the Canvas.', 'Mulai dengan struktur atau buat alur kerja di Canvas.')}</p>
      {newButton}
      <button type="button" className="v6-button" onClick={() => onCategory()}><Plus />{newCategory}</button>
      {categories.map(item => <button type="button" key={item.id} className="v6-button" onClick={() => onCategory(item)}>
        <Pencil /><span>{item.name}</span></button>)}
      {!team && <button type="button" className="v6-button" onClick={onTrash}><Trash2 size={14} />{t('Trash', 'Sampah')} {trashCount || ''}</button>}
    </div> : <>
      <div className="p6-filters" data-selected={!!checked.length}>
        <div className="p6-category-list">
          {filters.map(({ id, name }) => <button key={id} type="button" className="v6-button" title={name}
            aria-pressed={(filter?.id ?? '') === id} onClick={() => selectFilter(id)}><span>{name}</span></button>)}
          {filter && <button type="button" className="p6-icon" aria-label={editCategory} title={editCategory}
            onClick={() => onCategory(filter)}><Pencil size={14} /></button>}
          <button type="button" className="v6-button" onClick={() => onCategory()}><Plus />{newCategory}</button>
        </div>
        <div className="p6-spacer" />
        {!!checked.length && <ProjectMenu title={t(`${checked.length} selected`, `${checked.length} dipilih`)} text
          trigger={<>{t(`${checked.length} selected`, `${checked.length} dipilih`)}<ChevronDown size={14} /></>}>
          <button role="menuitem" onClick={() => { checked.forEach(row => pin(row.key, !allPinned)); clear(); }}><Pin />{allPinned ? t('Unpin', 'Lepas pin') : t('Pin to top', 'Sematkan')}</button>
          <button role="menuitem" onClick={() => void copy(checked)}><Link2 />{t('Copy links', 'Salin tautan')}</button>
          <button role="menuitem" className="p6-danger" onClick={onSelectionDelete}><Trash2 />{checked.length > 1 ? t('Review first deletion', 'Tinjau penghapusan pertama') : t('Delete', 'Hapus')}</button>
          <button role="menuitem" onClick={clear}><X />{t('Clear selection', 'Batalkan pilihan')}</button>
        </ProjectMenu>}
        <button className="p6-icon" aria-label={t('Filter projects', 'Saring project')} aria-expanded={search} onClick={search ? closeSearch : toggleSearch}><Search size={14} /></button>
        <ProjectMenu trigger={<SlidersHorizontal size={14} />} title={t('Project options', 'Opsi project')}>
          {options}
        </ProjectMenu>
      </div>
      {(search || (query && !shell?.projectSearchOpen)) && <div className="p6-search"><Search size={14} />
        <input ref={searchInput} type="search" value={query} aria-label={t('Search projects', 'Cari project')}
          placeholder={t('Search projects, materials, or methods', 'Cari project, material, atau metode')}
          onKeyDown={event => { if (event.key === 'Escape') { event.preventDefault(); closeSearch(); } }}
          onChange={event => { shell.setProjectQuery(event.target.value); clear(); }} />
        <button className="p6-icon" aria-label={t('Close search', 'Tutup pencarian')} onClick={closeSearch}><X size={14} /></button>
      </div>}
      <table className="p6-table" data-directory={directoryOnly} aria-label={t('Projects', 'Project')} aria-busy={!projectReady && !shell.projectsError}>
        <thead><tr>
          <th aria-label={t('Select', 'Memilih')} />
          {columns.map(key => <th scope="col" key={key} aria-sort={sort.column !== key ? 'none' : sort.descending ? 'descending' : 'ascending'}>
            <button type="button" onClick={() => toggleSort(key)}>{titles[key]}{sort.column === key && (sort.descending ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}</button>
          </th>)}<th aria-label={t('Actions', 'Tindakan')} />
        </tr></thead>
        <tbody>
          {!projectReady && !shell.projectsError && !rows.length && <LoadingRows columns={columns.length + 2} />}
          {rows.map(row => {
            const updated = dateLabel(row.updatedAt);
            const time = <td aria-label={titles.updated + ' · ' + updated}><time title={new Date(row.updatedAt).toLocaleString(intlLocale)} dateTime={row.updatedAt}>{updated}</time></td>;
            if (row.guest) return <tr key={row.key} className="p6-guest">
              <td><UsersRound size={14} aria-label={t('Team project', 'Project tim')} /></td>
              <td><button type="button" className="p6-open" title={row.name} onClick={() => teamProjects.open(row.guest)}>
                {row.name}{combined && <small>{row.guest.workspaceName}</small>}
              </button></td>
              {!directoryOnly && <><td /><td /><td /><td /></>}
              {time}
              <td><ChevronRight size={14} aria-hidden="true" /></td>
            </tr>;
            const selectedRow = selected.includes(row.key), pinned = pins?.includes(row.key);
            const id = row.remoteId ?? row.id;
            const color = projectColor(owner, id);
            const labels = [...(combined ? [row.workspaceName] : []), ...row.categoryNames].join(' · ');
            return <tr key={row.key} data-selected={selectedRow}>
              <td><button type="button" aria-pressed={selectedRow} className="p6-icon" aria-label={t(`Select ${row.name}`, `Pilih ${row.name}`)}
                onClick={event => {
                  setSelected(selectProject(visible, checked.map(row => row.key), anchor.current, row.key, event.shiftKey));
                  if (!event.shiftKey || !visible.includes(anchor.current)) anchor.current = row.key;
                }}><span className="p6-color" style={{ background: color }}>{selectedRow && <Check size={12} />}</span></button></td>
              <td><Link href={row.href} title={row.description || row.name} onClick={event => {
                if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
                event.preventDefault(); shell.navigate('projects', row.href);
              }}>{pinned && <Pin size={12} />}{row.name}{labels && <small title={labels}>{labels}</small>}</Link></td>
              <td title={row.primaryFormula}>{row.primaryFormula || '—'}</td>
              <td aria-label={titles.method + ' · ' + (row.method || '—')}>{row.method || '—'}</td>
              <td data-state={row.status} aria-label={titles.activity + ' · ' + row.activity}><ResearchStatusIcon status={row.status} />{row.activity}</td>
              <td>{row.compute || '—'}</td>
              {time}
              <td><ProjectMenu title={t(`Actions for ${row.name}`, `Aksi untuk ${row.name}`)} trigger={<><MoreHorizontal size={14} /><ChevronRight className="p6-chevron" size={14} /></>}>
                <span>{row.name}</span>
                <button role="menuitem" onClick={() => shell.navigate('projects', row.href)}><FolderOpen />{t('Open project', 'Buka project')}</button>
                <button role="menuitem" onClick={() => onEdit(row)}><Pencil />{t('Edit project', 'Edit project')}</button>
                <button role="menuitem" onClick={() => pin(row.key, !pinned)}>{pinned ? <PinOff /> : <Pin />}{pinned ? t('Unpin', 'Lepas pin') : t('Pin to top', 'Sematkan')}</button>
                <button role="menuitem" onClick={() => onFiles(row)}><FolderTree />{t('Project files', 'File project')}</button>
                {row.local && !row.shared && <button role="menuitem" onClick={() => onDuplicate(row.local!)}><Copy />{t('Duplicate project', 'Duplikasi project')}</button>}
                <button role="menuitem" onClick={() => void copy([row])}><Link2 />{t('Copy link', 'Salin tautan')}</button>
                <button role="menuitem" onClick={() => onEdit(row, true)}><Palette />{t('Project color', 'Warna project')}
                  <span className="p6-color" style={{ background: color }} /></button>
                <hr /><button role="menuitem" className="p6-danger" onClick={() => onDelete(row)}><Trash2 />
                  {row.remoteId ? t('Delete permanently…', 'Hapus permanen…') : t('Move to Trash', 'Pindahkan ke Sampah')}</button>
              </ProjectMenu></td>
            </tr>;
          })}
        </tbody>
      </table>
      {projectReady && !teamProjects.offline && !rows.length && <p className="p6-message">{t('No matching projects.', 'Tidak ada project yang cocok.')}</p>}
    </>}
  </>;
}
