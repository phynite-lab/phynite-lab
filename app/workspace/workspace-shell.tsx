'use client';
import { WorkspaceLoading } from '@/components/WorkspaceLoading';

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { ArchiveRestore, ArrowRight, Clock3, Trash2, X } from 'lucide-react';
import { useCalculationWorkspace } from '../use-calculation-workspace';
import { useInitialAnchor } from '../use-initial-anchor';
import { useSession } from '../use-session';
import { useWorkspaceCloudSync } from '../use-workspace-cloud-sync';
import { ProjectCategoryDialog, ProjectOrganization, useProjectCategories } from '@/components/ProjectOrganization';
import { assignProjectCategories, type ProjectCategory } from '@/lib/project-categories';
import { normalizeProjectColor, projectColor, projectColors, setProjectColor } from '@/lib/project-list';
import { WorkspaceHome, type WorkspaceProjectEntry } from '@/components/WorkspaceHome';
import { useCanvasWorkspace, workspaceProjects } from '@/components/CanvasWorkspace';
import { useResearchShell } from '@/components/ResearchShellContext';
import { useSearchParams } from 'next/navigation';
import { useLocale } from '../locale-provider';
import { deleteWorkspaceProject, duplicateWorkspaceProject, emptyCalculationWorkspaceSummary, forceDeleteWorkspaceProject, purgeExpiredWorkspaceProjects, removeDeletedCloudProject, restoreWorkspaceProject, updateWorkspaceProject, type CalculationProjectSummary, type CalculationTrashProjectSummary } from '@/lib/workspace-storage';
import { phyniteProjects, type PhyniteProject } from '@/lib/phynite-api';
import { listMdTrajectories, mdLastActiveKey, removeMdTrajectory } from '@/lib/md-workspace';
import { mergeStudioProjects, projectCreateRequest } from '@/lib/project-navigation';
import { ProjectFilesExplorer, type ProjectFilesTarget } from '@/components/ProjectFilesExplorer';
import { WorkspaceResources } from '@/components/WorkspaceResources';
import './projects.css';

export function WorkspaceShell() {
  const shell = useResearchShell();
  const canvas = useCanvasWorkspace();
  const combined = canvas.selected === 'all';
  const [destination, setDestination] = useState('');
  const target = combined ? destination : canvas.selected;
  const team = canvas.spaces.find(space => space.id === target);
  const validTarget = target === 'personal' || !!team;
  const search = useSearchParams().toString();
  const { session, ready } = useSession();
  const cloud = useWorkspaceCloudSync(session?.user.id);
  const { t, intlLocale } = useLocale();
  const storedWorkspace = useCalculationWorkspace();
  const workspace = cloud.ready ? storedWorkspace : emptyCalculationWorkspaceSummary;
  useInitialAnchor(Boolean(session && ready && cloud.status === 'synced'));
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [createError, setCreateError] = useState('');
  const [draftWorkspace, setDraftWorkspace] = useState('');
  const { key: categoryKey, categories, saveCategories } = useProjectCategories(session?.user.id ?? '', canvas.account);
  const scope = JSON.stringify([categoryKey, canvas.selected]);
  const workspaceChanged = Boolean(draftWorkspace && draftWorkspace !== scope);
  const [color, setColor] = useState(projectColors[0]);
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [categoryDialog, setCategoryDialog] = useState<{ scope: string; initial?: ProjectCategory; inline?: boolean }>();
  const [creating, setCreating] = useState(false);
  const createAttempt = useRef<{ key: string; id: string } | null>(null);
  const [createdId, setCreatedId] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const editDialog = useRef<HTMLDialogElement>(null);
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const remoteDeleteDialog = useRef<HTMLDialogElement>(null);
  const trashDialog = useRef<HTMLDialogElement>(null);
  const permanentDeleteDialog = useRef<HTMLDialogElement>(null);
  const [editingProject, setEditingProject] = useState<WorkspaceProjectEntry | null>(null);
  const [savingDetails, setSavingDetails] = useState(false);
  const [deletingProject, setDeletingProject] = useState<CalculationProjectSummary | null>(null);
  const [deletingRemoteProject, setDeletingRemoteProject] = useState<WorkspaceProjectEntry | null>(null);
  const [remoteDeleteBusy, setRemoteDeleteBusy] = useState(false);
  const remoteDeleting = useRef(false);
  const [permanentDeleteBusy, setPermanentDeleteBusy] = useState(false);
  const permanentDeleting = useRef(false);
  const permanentDeletionApplied = useRef(false);
  const [permanentlyDeletingProject, setPermanentlyDeletingProject] = useState<CalculationTrashProjectSummary | null>(null);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [projectActionError, setProjectActionError] = useState('');
  const [filesProject, setFilesProject] = useState<ProjectFilesTarget | null>(null);
  const [resourcesOpen, setResourcesOpen] = useState(false);
  const [remoteProjects, setRemoteProjects] = useState<PhyniteProject[]>([]);
  useEffect(() => {
    if (shell || !session || !cloud.ready) return;
    let cancelled = false;
    phyniteProjects.list().then(({ projects }) => { if (!cancelled) setRemoteProjects(projects); }).catch(() => { if (!cancelled) setRemoteProjects([]); });
    return () => { cancelled = true; };
  }, [shell, session, cloud.ready]);
  const allProjectRows = useMemo<WorkspaceProjectEntry[]>(() => {
    const byId = new Map(workspace.projects.map(project => [project.id, project]));
    return (shell?.projects ?? mergeStudioProjects(workspace.projects, remoteProjects, workspace.trashProjects))
      .map(project => ({ ...project, local: project.kind === 'dft' ? byId.get(project.id) : undefined }));
  }, [shell?.projects, workspace.projects, remoteProjects, workspace.trashProjects]);
  useEffect(() => { if (ready && !session) window.location.replace('/login?returnTo=/workspace'); }, [ready, session]);
  useEffect(() => {
    if (!session || cloud.status !== 'synced') return;
    try { purgeExpiredWorkspaceProjects(session.user.id); }
    catch { /* Cleanup retries after the next successful workspace synchronization. */ }
  }, [cloud.status, session]);
  const openCreate = useCallback((category?: string) => {
    createAttempt.current = null;
    setDraftWorkspace(scope); setDestination('');
    setCreateError(''); setName(''); setDescription('');
    setColor(projectColors[allProjectRows.length % projectColors.length]);
    setSelectedCategories(category ? [category] : []);
    if (!dialog.current?.open) dialog.current?.showModal();
  }, [allProjectRows.length, scope]);
  useEffect(() => {
    if (cloud.status !== 'synced' || !canvas.ready) return;
    const request = projectCreateRequest(window.location.href);
    if (!request.requested) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      openCreate();
      window.history.replaceState(window.history.state, '', request.nextHref);
    });
    return () => { cancelled = true; };
  }, [canvas.ready, cloud.status, openCreate, search]);
  const openProjectFiles = (project: WorkspaceProjectEntry) => {
    setFilesProject({ id: project.id, remoteId: project.remoteId, name: project.name, href: project.href, tags: project.tags, updatedAt: project.updatedAt });
  };
  const saveOrganization = (owner: string, id: string) => {
    const next = assignProjectCategories(categories, id, selectedCategories);
    if (next.some((item, index) => item !== categories[index])) saveCategories(next);
    if (color !== projectColor(owner, id)) setProjectColor(owner, id, color);
  };
  const create = async (event: FormEvent) => {
    event.preventDefault();
    if (!session || cloud.status !== 'synced' || !canvas.ready || workspaceChanged || !validTarget || !normalizeProjectColor(color) || creating) return;
    setCreating(true); setCreateError('');
    try {
      // Reuse one operation for an unchanged draft if the response was lost.
      // The draft and operation ID never go into browser storage.
      const key = JSON.stringify([canvas.account, team?.id, name, description]);
      if (team && createAttempt.current?.key !== key) createAttempt.current = { key, id: crypto.randomUUID() };
      const { project } = await phyniteProjects.create({
        name, description, tags: [], ...(team && { canvasWorkspace: team.id, canvasCreateId: createAttempt.current?.id }),
      });
      if (team) await canvas.refresh();
      setRemoteProjects(items => [project, ...items.filter(item => item.id !== project.id)]);
      shell?.refreshProjects();
      dialog.current?.close();
      try { saveOrganization(session.user.id, project.id); }
      catch {
        setProjectActionError(t('Project created. Some color or category preferences could not be saved in this browser.',
          'Project dibuat. Sebagian preferensi warna atau kategori gagal disimpan di browser ini.'));
        return;
      }
      if (shell) shell.navigate('projects', `/projects/${encodeURIComponent(project.id)}`);
      else window.location.assign(`/projects/${encodeURIComponent(project.id)}`);
    } catch {
      setCreateError(team ? t(`Could not create a project in ${team.name}. Check your connection and team access.`,
        `Project gagal dibuat di ${team.name}. Periksa koneksi dan akses tim Anda.`) :
        t('Project could not be created. Check the connection and device storage before trying again.', 'Project belum dapat dibuat. Periksa koneksi dan penyimpanan perangkat sebelum mencoba lagi.'));
    }
    finally { setCreating(false); }
  };
  const openEdit = (project: WorkspaceProjectEntry, focusColor = false) => {
    if (!session) return;
    const id = project.remoteId ?? project.id;
    setDraftWorkspace(scope);
    setColor(projectColor(session.user.id, id));
    setSelectedCategories(categories.filter(item => item.projectIds.includes(id)).map(item => item.id));
    setProjectActionError(''); setEditingProject(project); setEditName(project.name); setEditDescription(project.description);
    window.requestAnimationFrame(() => {
      editDialog.current?.showModal();
      if (focusColor) editDialog.current?.querySelector<HTMLInputElement>('input[type=color]')?.focus();
    });
  };
  const saveProjectDetails = async (event: FormEvent) => {
    event.preventDefault();
    if (!session || !editingProject || workspaceChanged || !canvas.ready || !normalizeProjectColor(color) || savingDetails) return;
    setSavingDetails(true); setProjectActionError('');
    try {
      const values = { name: editName.trim(), description: editDescription };
      if (editName !== editingProject.name || editDescription !== editingProject.description) {
        const shared = canvas.projects.some(item => item.id === editingProject.remoteId);
        if (editingProject.remoteId && (shared || !editingProject.local)) await phyniteProjects.update(editingProject.remoteId, values);
        if (editingProject.local) updateWorkspaceProject(session.user.id, editingProject.local.id, values);
        shell?.refreshProjects();
      }
      try { saveOrganization(session.user.id, editingProject.remoteId ?? editingProject.id); }
      catch {
        setProjectActionError(t('Could not save color or categories. Check browser storage and try again.',
          'Warna atau kategori gagal disimpan. Periksa penyimpanan browser dan coba lagi.'));
        return;
      }
      editDialog.current?.close(); setEditingProject(null);
    } catch { setProjectActionError(t('Project details could not be saved.', 'Detail project belum dapat disimpan.')); }
    finally { setSavingDetails(false); }
  };
  const duplicateProject = (project: CalculationProjectSummary) => {
    if (!session) return;
    setProjectActionError('');
    try { setCreatedId(duplicateWorkspaceProject(session.user.id, project.id)); }
    catch { setProjectActionError(t('Project could not be duplicated.', 'Project belum dapat diduplikasi.')); }
  };
  const openDelete = (project: CalculationProjectSummary) => {
    setProjectActionError('');
    if (project.runningCount) { setProjectActionError(t('Finish or cancel running calculations before deleting this project.', 'Selesaikan atau batalkan kalkulasi yang berjalan sebelum menghapus project ini.')); return; }
    setDeletingProject(project); window.requestAnimationFrame(() => deleteDialog.current?.showModal());
  };
  const confirmDeleteProject = () => {
    if (!session || !deletingProject) return;
    try { deleteWorkspaceProject(session.user.id, deletingProject.id); deleteDialog.current?.close(); setDeletingProject(null); }
    catch (failure) { setProjectActionError(failure instanceof Error ? failure.message : t('Project could not be moved to Trash.', 'Project belum dapat dipindahkan ke Trash.')); }
  };
  const openRemoteDelete = (project: WorkspaceProjectEntry) => {
    if (!project.remoteId) return;
    setProjectActionError(''); setDeletingRemoteProject(project);
    window.requestAnimationFrame(() => remoteDeleteDialog.current?.showModal());
  };
  const confirmRemoteDelete = async () => {
    if (!session || !deletingRemoteProject?.remoteId || remoteDeleting.current) return;
    remoteDeleting.current = true;
    const projectId = deletingRemoteProject.remoteId;
    setRemoteDeleteBusy(true); setProjectActionError('');
    try {
      try { await phyniteProjects.delete(projectId); }
      catch (failure) { if (!(failure && typeof failure === 'object' && 'status' in failure && failure.status === 404 && 'code' in failure && failure.code === 'PROJECT_NOT_FOUND')) throw failure; }
      if (deletingRemoteProject.local) {
        removeDeletedCloudProject(session.user.id, projectId, [deletingRemoteProject.local.id]);
        await cloud.flush();
      }
      shell?.refreshProjects();
      setRemoteProjects(items => items.filter(item => item.id !== projectId));
      if (filesProject?.remoteId === projectId) setFilesProject(null);
      let cacheCleanupFailed = false;
      try {
        const cached = (await listMdTrajectories(session.user.id)).filter(record => record.cloud?.projectId === projectId);
        const removals = await Promise.allSettled(cached.map(record => removeMdTrajectory(session.user.id, record.id)));
        cacheCleanupFailed = removals.some(result => result.status === 'rejected');
        const cachedIds = new Set(cached.map(record => record.id));
        const lastActive = localStorage.getItem(mdLastActiveKey(session.user.id));
        if (lastActive && cachedIds.has(lastActive)) localStorage.removeItem(mdLastActiveKey(session.user.id));
      } catch { cacheCleanupFailed = true; }
      remoteDeleteDialog.current?.close(); setDeletingRemoteProject(null);
      if (cacheCleanupFailed) setProjectActionError(t('The cloud project was deleted, but some cached device files could not be removed.', 'Project cloud sudah dihapus, tetapi beberapa file cache di perangkat belum dapat dibersihkan.'));
    } catch (failure) {
      setProjectActionError(failure instanceof Error ? failure.message : t('The MD project could not be deleted.', 'Project MD belum dapat dihapus.'));
    } finally { remoteDeleting.current = false; setRemoteDeleteBusy(false); }
  };
  const restoreProject = (project: CalculationTrashProjectSummary) => {
    if (!session) return;
    try { restoreWorkspaceProject(session.user.id, project.id); }
    catch (failure) { setProjectActionError(failure instanceof Error ? failure.message : t('Project could not be restored.', 'Project belum dapat dipulihkan.')); }
  };
  const openPermanentDelete = (project: CalculationTrashProjectSummary) => {
    trashDialog.current?.close(); permanentDeletionApplied.current = false; setProjectActionError(''); setPermanentlyDeletingProject(project);
    window.requestAnimationFrame(() => permanentDeleteDialog.current?.showModal());
  };
  const confirmPermanentDelete = async () => {
    if (!session || !permanentlyDeletingProject || permanentDeleting.current) return;
    permanentDeleting.current = true; setPermanentDeleteBusy(true); setProjectActionError('');
    try {
      if (!permanentDeletionApplied.current) {
        const { projects } = await phyniteProjects.list();
        const remoteId = permanentlyDeletingProject.remoteId ?? projects.find(project => project.legacyId === permanentlyDeletingProject.id)?.id;
        if (remoteId) {
          try { await phyniteProjects.delete(remoteId); }
          catch (failure) { if (!(failure && typeof failure === 'object' && 'status' in failure && failure.status === 404 && 'code' in failure && failure.code === 'PROJECT_NOT_FOUND')) throw failure; }
          setRemoteProjects(items => items.filter(item => item.id !== remoteId));
          shell?.refreshProjects();
        }
        forceDeleteWorkspaceProject(session.user.id, permanentlyDeletingProject.id);
        permanentDeletionApplied.current = true;
      }
      await cloud.flush();
      permanentDeleteDialog.current?.close(); setPermanentlyDeletingProject(null);
    } catch (failure) { setProjectActionError(failure instanceof Error ? failure.message : t('Project could not be permanently deleted.', 'Project belum dapat dihapus permanen.')); }
    finally { permanentDeleting.current = false; setPermanentDeleteBusy(false); }
  };
  if (!ready || !session) return <WorkspaceLoading label={t('Opening workspace…', 'Membuka workspace…')} />;
  const visibleProjects = workspaceProjects(allProjectRows, canvas);
  const organization = (disabled: boolean) => <ProjectOrganization color={color} onColor={setColor}
    categories={categories} selected={selectedCategories} onSelect={setSelectedCategories}
    disabled={disabled || workspaceChanged} onAdd={() => setCategoryDialog({ scope, inline: true })} />;
  const scopeError = t('Workspace access changed. Close this form and select a workspace again.', 'Akses workspace berubah. Tutup formulir ini dan pilih kembali workspace.');
  return <main className="v6-projects" id="studio-content">
    <WorkspaceResources open={resourcesOpen} onOpen={() => setResourcesOpen(true)} onClose={() => setResourcesOpen(false)} owner={session.user.id} scope="workspace" jobs={[]} />
    <WorkspaceHome key={scope} owner={session.user.id} projects={visibleProjects}
      categories={categories} onCategory={initial => setCategoryDialog({ scope, initial })} canCreate={canvas.ready && cloud.status === 'synced'} onCreate={openCreate}
      onEdit={openEdit} onFiles={openProjectFiles} onDuplicate={duplicateProject} onTrash={() => { setProjectActionError(''); trashDialog.current?.showModal(); }}
      onDelete={project => project.remoteId ? openRemoteDelete(project) : project.local && openDelete(project.local)}
      trashCount={workspace.trashCount}>
      {cloud.status === 'error' && <div className="lab-notice" role="alert"><span>{t('Workspace synchronization is unavailable. Keep your browser data and reload to reconnect.', 'Sinkronisasi Workspace belum tersedia. Pertahankan data browser dan muat ulang untuk menyambungkan kembali.')}</span><button onClick={() => window.location.reload()}>{t('Reload', 'Muat ulang')}</button></div>}
      {projectActionError && <div className="lab-notice" role="alert"><span>{projectActionError}</span><button type="button" onClick={() => setProjectActionError('')}>{t('Dismiss', 'Tutup')}</button></div>}
      {createdId && <div className="studio-created" role="status"><span>{t('Project duplicated. Calculation history was left with the source project.', 'Project diduplikasi. Riwayat kalkulasi tetap berada di project sumber.')}</span><a href={`/calculation?project=${encodeURIComponent(createdId)}`}>{t('Open project', 'Buka project')}<ArrowRight size={15} /></a><button aria-label={t('Dismiss', 'Tutup')} onClick={() => setCreatedId('')}><X size={15} /></button></div>}
    </WorkspaceHome>
    {categoryDialog?.scope === scope && <ProjectCategoryDialog categories={categories} initial={categoryDialog.initial}
      projects={categoryDialog.inline ? [] : visibleProjects} onClose={() => setCategoryDialog(undefined)}
      onSave={(next, id) => {
        saveCategories(next);
        if (id && categoryDialog.inline) setSelectedCategories(current => [...current, id]);
      }} />}
    <dialog ref={dialog} className="studio-dialog" aria-labelledby="create-project-title" onCancel={event => { if (creating) event.preventDefault(); }}>
      <form onSubmit={event => void create(event)}>
        <h2 id="create-project-title">{t('New project', 'Project baru')}</h2>
        <p>{team ? t(`${team.name} members can see the project name and live cursors, and edit the layout. Monitoring is optional.`,
          `Anggota ${team.name} bisa melihat nama project dan kursor langsung, serta mengedit tata letak. Pemantauan bersifat opsional.`)
          : combined && !destination ? t('Choose where to create this project.', 'Pilih tempat untuk membuat project ini.')
          : t('Choose a name for your local project.', 'Pilih nama untuk project lokal Anda.')}</p>
        {combined && <select aria-label={t('Workspace', 'Workspace')} required value={destination} disabled={creating}
          onChange={event => setDestination(event.target.value)}>
          <option value="" disabled>{t('Choose a workspace', 'Pilih workspace')}</option>
          <option value="personal">{t('Personal', 'Pribadi')}</option>
          {canvas.spaces.map(space => <option key={space.id} value={space.id}>{space.name}</option>)}
        </select>}
        <input aria-label={t('Project name', 'Nama project')} autoFocus required disabled={creating} maxLength={100} value={name} onChange={event => setName(event.target.value)} placeholder={t('Project name', 'Nama project')} />
        <details><summary>{t('Description (optional)', 'Deskripsi (opsional)')}</summary>
          <textarea aria-label={t('Description', 'Deskripsi')} maxLength={500} rows={3} disabled={creating} value={description} onChange={event => setDescription(event.target.value)} />
        </details>
        {organization(creating)}
        {(workspaceChanged || createError) && <p role="alert" className="lab-notice">{workspaceChanged ? scopeError : createError}</p>}
        <footer>
          <button type="button" className="v6-button" disabled={creating} onClick={() => dialog.current?.close()}>{t('Cancel', 'Batal')}</button>
          <button className="v6-button" disabled={!name.trim() || !validTarget || !normalizeProjectColor(color) || !canvas.ready || workspaceChanged || cloud.status !== 'synced' || creating}>{creating ? t('Creating…', 'Membuat…') : t('Create project', 'Buat project')}</button>
        </footer>
      </form>
    </dialog>
    <dialog ref={editDialog} className="studio-dialog" aria-labelledby="edit-project-title" onCancel={event => { if (savingDetails) event.preventDefault(); }} onClose={() => setEditingProject(null)}>
      <form onSubmit={saveProjectDetails}>
        <h2 id="edit-project-title">{t('Edit project', 'Edit project')}</h2>
        <label>{t('Project name', 'Nama project')}
          <input autoFocus required disabled={savingDetails} maxLength={editingProject?.local ? 100 : 120} value={editName} onChange={event => setEditName(event.target.value)} />
        </label>
        <label>{t('Description', 'Deskripsi')}<span>{t('Optional', 'Opsional')}</span>
          <textarea disabled={savingDetails} maxLength={editingProject?.local ? 500 : 1000} rows={2} value={editDescription}
            onChange={event => setEditDescription(event.target.value)} placeholder={t('Material, variable, method, or hypothesis', 'Material, variabel, metode, atau hipotesis')} />
        </label>
        {organization(savingDetails)}
        {(workspaceChanged || projectActionError) && <p role="alert" className="lab-notice">{workspaceChanged ? scopeError : projectActionError}</p>}
        <footer>
          <button type="button" className="v6-button" disabled={savingDetails} onClick={() => editDialog.current?.close()}>{t('Cancel', 'Batal')}</button>
          <button className="v6-button" disabled={!canvas.ready || workspaceChanged || savingDetails || !editName.trim() || !normalizeProjectColor(color)}>
            {t('Save changes', 'Simpan perubahan')}
          </button>
        </footer>
      </form>
    </dialog>
    <dialog ref={deleteDialog} className="studio-dialog studio-project-delete-dialog" aria-labelledby="delete-project-title" onClose={() => setDeletingProject(null)}><form method="dialog" onSubmit={(event) => event.preventDefault()}><header><Trash2 size={22} /><button type="button" className="lab-button lab-button-quiet" aria-label={t('Close', 'Tutup')} onClick={() => deleteDialog.current?.close()}><X size={18} /></button></header><h2 id="delete-project-title">{t('Move project to Trash?', 'Pindahkan project ke Trash?')}</h2><p>{deletingProject ? t(`${deletingProject.name} will leave your project list. You can restore its ${deletingProject.structureCount} structures and ${deletingProject.runCount} run records from Trash for 15 days.`, `${deletingProject.name} akan keluar dari daftar project. ${deletingProject.structureCount} struktur dan ${deletingProject.runCount} catatan eksekusinya dapat dipulihkan dari Trash selama 15 hari.`) : ''}</p>{projectActionError && <p role="alert" className="lab-notice">{projectActionError}</p>}<footer><button type="button" className="lab-button" onClick={() => deleteDialog.current?.close()}>{t('Keep project', 'Pertahankan project')}</button><button type="button" className="lab-button lab-button-danger" onClick={confirmDeleteProject}><Trash2 size={15} />{t('Move to Trash', 'Pindahkan ke Trash')}</button></footer></form></dialog>
    <dialog ref={remoteDeleteDialog} className="studio-dialog studio-project-delete-dialog" aria-labelledby="delete-md-project-title" onCancel={event => { if (remoteDeleteBusy) event.preventDefault(); }} onClose={() => { if (!remoteDeleteBusy) setDeletingRemoteProject(null); }}><form method="dialog" onSubmit={(event) => event.preventDefault()}><header><Trash2 size={22} /><button type="button" className="lab-button lab-button-quiet" disabled={remoteDeleteBusy} aria-label={t('Close', 'Tutup')} onClick={() => remoteDeleteDialog.current?.close()}><X size={18} /></button></header><h2 id="delete-md-project-title">{t('Delete project?', 'Hapus project?')}</h2><p>{deletingRemoteProject ? t(`${deletingRemoteProject.name} and its workflow and saved assets will be permanently deleted. This action cannot be undone.`, `${deletingRemoteProject.name} beserta workflow dan aset tersimpannya akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.`) : ''}</p>{projectActionError && <p role="alert" className="lab-notice">{projectActionError}</p>}<footer><button type="button" className="lab-button" disabled={remoteDeleteBusy} onClick={() => remoteDeleteDialog.current?.close()}>{t('Keep project', 'Pertahankan project')}</button><button type="button" className="lab-button lab-button-danger" disabled={remoteDeleteBusy} onClick={() => void confirmRemoteDelete()}><Trash2 size={15} />{remoteDeleteBusy ? t('Deleting...', 'Menghapus...') : t('Delete permanently', 'Hapus permanen')}</button></footer></form></dialog>
    <dialog ref={trashDialog} className="studio-dialog studio-trash-dialog" aria-labelledby="trash-title"><div><header><div><Trash2 size={21} /><span><h2 id="trash-title">Trash</h2><p>{t('Projects are permanently deleted after 15 days.', 'Project dihapus permanen setelah 15 hari.')}</p></span></div><button type="button" className="lab-button lab-button-quiet" aria-label={t('Close Trash', 'Tutup Trash')} onClick={() => trashDialog.current?.close()}><X size={18} /></button></header>{projectActionError && <p role="alert" className="lab-notice">{projectActionError}</p>}{workspace.trashProjects.length ? <div className="studio-trash-list">{workspace.trashProjects.map(project => <article key={project.id}><div className="studio-trash-project"><strong>{project.name}</strong><p>{project.description || `${project.structureCount} ${t('structures', 'struktur')} · ${project.runCount} ${t('runs', 'eksekusi')}`}</p><small><Clock3 size={12} />{project.daysRemaining === 1 ? t('Last day to restore', 'Hari terakhir untuk memulihkan') : t(`${project.daysRemaining} days left`, `${project.daysRemaining} hari tersisa`)}</small></div><div className="studio-trash-actions"><button type="button" className="lab-button" onClick={() => restoreProject(project)}><ArchiveRestore size={14} />{t('Restore', 'Pulihkan')}</button><button type="button" className="lab-button lab-button-quiet is-danger" onClick={() => openPermanentDelete(project)}><Trash2 size={14} />{t('Delete permanently', 'Hapus permanen')}</button></div></article>)}</div> : <div className="studio-trash-empty"><Trash2 size={25} /><strong>{t('Trash is empty', 'Trash kosong')}</strong><p>{t('Projects moved here remain recoverable for 15 days.', 'Project yang dipindahkan ke sini dapat dipulihkan selama 15 hari.')}</p></div>}</div></dialog>
    <dialog ref={permanentDeleteDialog} className="studio-dialog studio-project-delete-dialog" aria-labelledby="permanent-delete-title" onCancel={event => { if (permanentDeleteBusy) event.preventDefault(); }} onClose={() => setPermanentlyDeletingProject(null)}><form method="dialog" onSubmit={(event) => event.preventDefault()}><header><Trash2 size={22} /><button type="button" className="lab-button lab-button-quiet" aria-label={t('Close', 'Tutup')} disabled={permanentDeleteBusy} onClick={() => permanentDeleteDialog.current?.close()}><X size={18} /></button></header><h2 id="permanent-delete-title">{t('Delete permanently?', 'Hapus permanen?')}</h2><p>{permanentlyDeletingProject ? t(`${permanentlyDeletingProject.name} cannot be restored after this action.`, `${permanentlyDeletingProject.name} tidak dapat dipulihkan setelah tindakan ini.`) : ''}</p>{projectActionError && <p role="alert" className="lab-notice">{projectActionError}</p>}<footer><button type="button" className="lab-button" disabled={permanentDeleteBusy} onClick={() => permanentDeleteDialog.current?.close()}>{t('Cancel', 'Batal')}</button><button type="button" className="lab-button lab-button-danger" disabled={permanentDeleteBusy} onClick={() => void confirmPermanentDelete()}><Trash2 size={15} />{t('Delete permanently', 'Hapus permanen')}</button></footer></form></dialog>
    <ProjectFilesExplorer key={filesProject?.id ?? 'closed-project-files'} project={filesProject} onClose={() => setFilesProject(null)} t={t} intlLocale={intlLocale} />
  </main>;
}
