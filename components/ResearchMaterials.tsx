'use client';

import { WorkspaceEmpty } from './WorkspaceEmpty';
import { useCanvasWorkspace, workspaceProjects } from './CanvasWorkspace';
import { WorkspaceLoading } from './WorkspaceLoading';

import { SidebarExpand } from './ResearchDestinations';
import dynamic from 'next/dynamic';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowDown, ArrowLeft, ArrowUp, Bookmark, Box, Database, FileUp, Plus, RotateCcw, Save, Search, Workflow } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSession } from '@/app/use-session';
import { useLocale } from '@/app/locale-provider';
import { useSiteTheme } from '@/app/use-site-theme';
import { crystalDatabaseInput } from '@/lib/crystal-database-input';
import { MaterialsProjectSettings } from './MaterialsProjectSettings';
import { confirmUnsavedSettings } from '@/lib/settings-navigation';
import { phyniteStructures } from '@/lib/phynite-api';
import { projectWorkflowApi } from '@/lib/project-workflow-api';
import { STRUCTURE_FILE_ACCEPT, type ParsedStructure } from '@/lib/structure-parsers';
import { attachMaterial, hasMaterialNode, readMaterialFile, sortedMaterials, unpackMaterial, type MaterialProject, type MaterialSort, type SavedMaterial } from '@/lib/research-materials';
import { useResearchShell } from './ResearchShellContext';
import { WorkflowPanelBoundary } from './WorkflowPanelBoundary';
import './research-materials.css';

const CrystalEditorViewport = dynamic(() => import('./CrystalEditorViewport').then(module => module.CrystalEditorViewport), { ssr: false });
const MaterialsProjectBrowser = dynamic(() => import('./MaterialsProjectBrowser').then(module => module.MaterialsProjectBrowser), { ssr: false });
const axes = ['X', 'Y', 'Z'];
const unitCell: [number, number, number] = [1, 1, 1];
type MaterialInput = ReturnType<typeof unpackMaterial>;
type FileReview = Awaited<ReturnType<typeof readMaterialFile>>;

function CellMetrics({ lattice }: Pick<ParsedStructure, 'lattice'>) {
  const { t } = useLocale();
  const { a, b, c, alpha, beta, gamma, periodic } = lattice;
  const label = (n: number) => Number(n.toFixed(6));
  return <dl className="mat-metrics">
    <div><dt>{t('Cell lengths', 'Panjang sel')}</dt><dd>{a === b && b === c ? 'a = b = c = ' + label(a) : [a,b,c].map(label).join(' × ')} Å</dd></div>
    <div><dt>{t('Cell angles', 'Sudut sel')}</dt><dd>{alpha === beta && beta === gamma ? 'α = β = γ = ' + label(alpha) + '°' : [alpha,beta,gamma].map(value => label(value) + '°').join(', ')}</dd></div>
    <div><dt>{t('Periodic axes', 'Sumbu periodik')}</dt><dd>{periodic ? axes.filter((_,i) => periodic[i]).join(', ') || t('None', 'Tidak ada') : t('Unspecified', 'Tidak dinyatakan')}</dd></div>
  </dl>;
}

function MaterialDetail({ row, owner }: { row: SavedMaterial; owner: string }) {
  const { t } = useLocale(), { theme } = useSiteTheme(), router = useRouter();
  const [input,setInput] = useState<MaterialInput | null>(null);
  const [linked,setLinked] = useState<boolean | null>(null);
  const [error,setError] = useState(''), [busy,setBusy] = useState(false), [fit,setFit] = useState(0);
  const { id, projectId, sha256 } = row;
  useEffect(() => {
    let active = true;
    void projectWorkflowApi.input(projectId, id).then(value => {
      if (active) setInput(unpackMaterial(value, sha256));
    }).catch(failure => { if (active) setError(failure.message); });
    void projectWorkflowApi.get(projectId).then(({ workflow }) => {
      if (active) setLinked(hasMaterialNode(workflow, id));
    }).catch(failure => { if (active) setError(failure.message); });
    return () => { active = false; };
  }, [id, projectId, sha256]);
  const add = async () => {
    if (!input || busy || linked !== false) return;
    setBusy(true); setError('');
    try {
      const { workflow, revision } = await projectWorkflowApi.get(projectId);
      const draft = localStorage.getItem('phynite:workflow:v1:' + owner + ':' + projectId);
      if (draft && JSON.parse(draft)?.dirty) throw new Error(t('Save your Canvas draft before adding a structure.', 'Simpan draf Kanvas sebelum menambahkan struktur.'));
      const updated = attachMaterial(workflow, row, input.inputSha);
      if (updated !== workflow) await projectWorkflowApi.save(projectId, updated, revision);
      setLinked(true);
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  };
  const open = () => router.push(row.project.href);
  return <section className="mat-detail">
    <header><div><h2>{row.name}</h2><p>{[row.formula, row.atomCount + t(' atoms',' atom'), row.project.name].filter(Boolean).join('   ·   ')}</p></div>
      {linked === false ? <button className="v6-button" disabled={busy || !input} onClick={add}><Plus />{t('Add to Canvas','Tambah ke Kanvas')}</button>
        : <Link className="v6-button" href={row.project.href}><Workflow />{t('Open on Canvas','Buka di Kanvas')}</Link>}
    </header>
    {error && <p role="alert">{error}</p>}
    {input ? <>
      <div className="mat-scene">
        <WorkflowPanelBoundary label={row.name} onCanvas={open}>
          <CrystalEditorViewport atoms={input.atoms} lattice={input.lattice} supercell={unitCell} selectedAtomId={null} onSelectAtom={() => undefined} focusRequest={0} fitKey={id + ':' + fit} theme={theme === 'light' ? 'light' : 'dark'} />
        </WorkflowPanelBoundary>
        <button className="v6-button" aria-label={t('Reset view','Atur ulang tampilan')} title={t('Reset view','Atur ulang tampilan')} onClick={() => setFit(value => value + 1)}><RotateCcw /></button>
      </div>
      <CellMetrics lattice={input.lattice} />
      <details className="mat-source"><summary><span>{t('Source file','File sumber')}</span><strong>{input.source.filename}</strong><span className="v6-button">{t('View source','Lihat sumber')}</span></summary><pre>{input.source.content}</pre></details>
      <div className="mat-hash"><span>SHA-256</span><code>{input.source.sha256}</code></div>
    </> : !error && <p role="status">{t('Loading structure…','Memuat struktur…')}</p>}
  </section>;
}

function MaterialImport({ projects, onSaved, back }: { projects: MaterialProject[]; onSaved: (row: SavedMaterial) => void; back: () => void }) {
  const { t } = useLocale();
  const [review,setReview] = useState<FileReview | null>(null);
  const [error,setError] = useState(''), [busy,setBusy] = useState(false), [target,setTarget] = useState(projects[0]?.id ?? '');
  const project = projects.find(item => item.id === target);
  const picker = useRef<HTMLInputElement>(null);
  const read = async (file: File) => {
    setBusy(true); setError(''); setReview(null);
    try { setReview(await readMaterialFile(file)); }
    catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (!project || !review || busy) return;
    setBusy(true); setError('');
    try {
      const { structure } = await phyniteStructures.create(project.id, review.payload);
      onSaved({ ...structure, project });
    } catch (failure) { setError((failure as Error).message); }
    finally { setBusy(false); }
  };
  return <section className="mat-import">
    <button className="mat-back" disabled={busy} onClick={back}><ArrowLeft size={14} />{t('Saved materials','Material tersimpan')}</button>
    <h2>{review ? t('Review structure','Tinjau struktur') : t('Import a structure','Impor struktur')}</h2>
    <p>{review ? review.source.filename : t('Review a file from this computer before saving it to a project.', 'Tinjau file dari komputer ini sebelum menyimpannya ke proyek.')}</p>
    {review && <>
      <h3>{review.payload.formula} · {review.payload.atoms.length} {t('atoms','atom')}</h3>
      <CellMetrics lattice={review.payload.lattice} />
      <div className="mat-hash"><span>SHA-256</span><code>{review.source.sha256}</code></div>
      <ProjectPicker projects={projects} value={target} onChange={setTarget} disabled={busy} />
    </>}
    {error && <p role="alert">{error}</p>}
    <div className="mat-actions">
      {review && <button className="v6-button" disabled={busy || !project} onClick={save}><Save />{t('Save to project','Simpan ke proyek')}</button>}
      <button className="v6-button" disabled={busy} onClick={() => picker.current?.click()}><FileUp />{review ? t('Choose another file','Pilih file lain') : t('Choose file','Pilih file')}</button>
      <input hidden ref={picker} type="file" accept={STRUCTURE_FILE_ACCEPT} onChange={event => {
        const file = event.target.files?.[0]; event.target.value = ''; if (file) void read(file);
      }} />
    </div>
  </section>;
}

function ProjectPicker({ projects, value, onChange, disabled }: { projects: MaterialProject[]; value: string; onChange: (value: string) => void; disabled: boolean }) {
  const { t } = useLocale();
  return <label className="mat-target">{t('Project','Proyek')}
    <select disabled={disabled} value={value} onChange={event => onChange(event.target.value)}>
      {!projects.some(project => project.id === value) && <option value="">{t('Choose a project','Pilih proyek')}</option>}
      {projects.map(project => <option key={project.id} value={project.id}>{project.name}</option>)}
    </select>
  </label>;
}

function ProjectDatabase({ projects, onSaved }: { projects: MaterialProject[]; onSaved: (row: SavedMaterial) => void }) {
  const { t } = useLocale();
  const [configured, setConfigured] = useState(false);
  const [open, setOpen] = useState(false), [target, setTarget] = useState<string>();
  const project = target === undefined ? projects[0] : projects.find(item => item.id === target);
  return <section className="mat-connect">
    <MaterialsProjectSettings onConfigured={setConfigured} />
    {configured && (projects.length ? <div className="mat-actions">
      <ProjectPicker projects={projects} value={project?.id ?? ''} onChange={setTarget} disabled={open} />
      <button className="v6-button" disabled={!project} onClick={() => setOpen(true)}><Search />{t('Search Materials Project','Cari di Materials Project')}</button>
    </div> : <EmptyProjects />)}
    {open && project && <MaterialsProjectBrowser open databaseName={project.name} target="material" onClose={() => setOpen(false)} onImport={async ([material]) => {
      const input = crystalDatabaseInput(material);
      const { structure } = await phyniteStructures.create(project.id, { ...input, periodic: input.lattice.periodic, spaceGroup: material.spaceGroupSymbol });
      onSaved({ ...structure, project });
    }} />}
  </section>;
}

function EmptyProjects() {
  const { t } = useLocale();
  return <WorkspaceEmpty icon={Box} title={t('No structures yet', 'Belum ada struktur')}
    description={t('Create a project to import or build your first structure.', 'Buat project untuk mengimpor atau menyusun struktur pertama Anda.')}>
    <Link className="v6-button" href="/workspace?create=1"><Plus size={14} />{t('New project', 'Project baru')}</Link>
  </WorkspaceEmpty>;
}

function useMaterialList(projects: MaterialProject[], revision: number) {
  const [result,setResult] = useState<{ projects: MaterialProject[]; rows: SavedMaterial[]; failed: string[]; revision: number } | null>(null);
  useEffect(() => {
    let active = true;
    const queue = [...projects], rows: SavedMaterial[] = [], failed: string[] = [];
    const load = async () => {
      while (active && queue.length) {
        const project = queue.shift()!;
        try {
          const { structures } = await phyniteStructures.list(project.id);
          for (const row of structures) if (row.projectId === project.id && row.status === 'READY') rows.push({ ...row, project });
        } catch { failed.push(project.name); }
      }
    };
    void Promise.all(Array.from({ length: Math.min(4, queue.length) }, load)).then(() => {
      if (active) setResult({ projects, rows, failed, revision });
    });
    return () => { active = false; };
  }, [projects, revision]);
  return result?.projects === projects && result.revision === revision ? result : null;
}

export function ResearchMaterials() {
  const shell = useResearchShell(), { session } = useSession(), { t, intlLocale } = useLocale();
  const params = useSearchParams();
  const router = useRouter();
  const tab = params.get('tab');
  const page = tab === 'materials-project' ? 'database' : tab === 'import' ? 'import' : 'saved';
  function setPage(next: 'database' | 'saved' | 'import') {
    if (page === next || !confirmUnsavedSettings()) return;
    const path = '/workspace?view=materials';
    router.replace(next === 'saved' ? path : path + '&tab=' + (next === 'database' ? 'materials-project' : 'import'), { scroll: false });
  }
  const [query,setQuery] = useState(''), [choice,setChoice] = useState(''), [revision,setRevision] = useState(0);
  const [sort,setSort] = useState<MaterialSort>({ key: 'updatedAt', descending: true });
  const workspace = useCanvasWorkspace();
  const inventory = JSON.stringify(session?.mode === 'local' ? workspaceProjects(shell?.projects ?? [], workspace).flatMap(p => p.remoteId ? [{ id: p.remoteId, href: p.href, name: p.name, updatedAt: p.updatedAt }] : []) : []);
  const projects = useMemo<MaterialProject[]>(() => JSON.parse(inventory), [inventory]);
  const result = useMaterialList(projects, revision);
  const rows = useMemo(() => sortedMaterials(result?.rows ?? [], query, sort), [query,result,sort]);
  const selected = rows.find(row => row.id === choice) ?? rows[0];
  const date = new Intl.DateTimeFormat(intlLocale, { month: 'short', day: 'numeric', year: 'numeric' });
  const ready = workspace.ready && shell?.projectsReady && result;
  const empty = ready && !shell?.projectsError && !result.rows.length && !result.failed.length;
  const columns: Record<MaterialSort['key'], string> = { name: t('Material','Material'), atomCount: t('Atoms','Atom'), project: t('Project','Proyek'), updatedAt: t('Updated','Diubah') };
  const saved = (row: SavedMaterial) => {
    setQuery(''); setChoice(row.id); setPage('saved'); setRevision(value => value + 1);
    shell?.refreshProjects();
  };
  const placeholder = t('Search by material, formula or project', 'Cari material, rumus atau proyek');
  const local = session?.mode === 'local';
  return <main className="research-materials">
    <header><SidebarExpand /><h1>{t('Materials','Material')}</h1>
      {page !== 'import' && projects.length > 0 && (page === 'database' || !!result?.rows.length) && <button className="v6-button"  onClick={() => setPage('import')}><Plus />{t('Import','Impor')}</button>}
    </header>
    {!local ? <p>{t('Open Materials in the local app.', 'Buka Material di aplikasi lokal.')}</p> :
      workspace.failed ? <p role="alert">{t('Could not load workspaces.', 'Workspace gagal dimuat.')} <button className="v6-button" onClick={() => void workspace.refresh()}>{t('Retry', 'Coba lagi')}</button></p> :
      empty && !projects.length && page !== 'database' ? <EmptyProjects /> :
      page === 'import' ? <MaterialImport projects={projects} onSaved={saved} back={() => setPage('saved')} /> :
      <div className="mat-split" data-preview={Boolean(selected && page === 'saved')}>
        <section className="mat-library">
          <div className="mat-tabs">
            <button className="v6-button" aria-pressed={page === 'saved'} onClick={() => setPage('saved')}><Bookmark />{t('Saved','Tersimpan')}</button>
            <button className="v6-button" aria-pressed={page === 'database'} onClick={() => setPage('database')}><Database />Materials Project</button>
          </div>
          {page === 'database' ? <ProjectDatabase projects={projects} onSaved={saved} /> : <>
            {!!result?.rows.length && <label className="mat-search"><Search size={14} /><input type="search" aria-label={placeholder} placeholder={placeholder} value={query} onChange={event => setQuery(event.target.value)} /></label>}
            {shell?.projectsError && <p role="alert">{shell.projectsError}</p>}
            {Boolean(result?.failed.length) && <p role="alert">{t('Could not load','Gagal memuat')} {result?.failed.join(', ')} <button className="v6-button" onClick={() => setRevision(value => value + 1)}>{t('Retry','Coba lagi')}</button></p>}
            {!ready ? !shell?.projectsError && <WorkspaceLoading layout="list" label={t('Loading materials…','Memuat material…')} /> : empty ? <WorkspaceEmpty icon={Box}
              title={t('No structures yet', 'Belum ada struktur')}
              description={t('Import a structure file or choose one from Materials Project.', 'Impor berkas struktur atau pilih dari Materials Project.')}>
              <button className="v6-button" onClick={() => setPage('import')}><FileUp size={14} />{t('Import structure', 'Impor struktur')}</button>
            </WorkspaceEmpty> : result.rows.length > 0 && <>
              <div className="mat-columns">{(Object.keys(columns) as MaterialSort['key'][]).map(key =>
                <button key={key} aria-pressed={sort.key === key} onClick={() => setSort({ key, descending: sort.key === key ? !sort.descending : key === 'updatedAt' })}>
                  {columns[key]}{key === sort.key && (sort.descending ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
                </button>)}
              </div>
              <div className="mat-list">{rows.map(row => <button key={row.id} className="mat-row" aria-pressed={row.id === selected?.id} onClick={() => setChoice(row.id)}>
                <span title={row.name}><strong>{row.name}</strong><code>{row.formula}</code></span>
                <span>{row.atomCount ?? '—'}</span><span title={row.project.name}>{row.project.name}</span>
                <time dateTime={row.updatedAt} title={row.updatedAt}>{Number.isFinite(Date.parse(row.updatedAt)) ? date.format(new Date(row.updatedAt)) : '—'}</time>
              </button>)}</div>
              {!rows.length && <p role="status">{t('No matching materials.','Tidak ada material yang cocok.')}</p>}
            </>}
          </>}
        </section>
        {page === 'saved' && selected && <MaterialDetail key={selected.id + selected.sha256} owner={session.user.id} row={selected} />}
      </div>}
  </main>;
}
