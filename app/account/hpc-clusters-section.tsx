'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Server, Plus, Trash2, RefreshCw, CheckCircle2, XCircle, Pencil, Star, Terminal, X } from 'lucide-react';
import { useLocale } from '../locale-provider';
import { hpcProbeHasQe, type HpcAuthKind, type HpcClusterProfile, type HpcConnectionConfig, type HpcProbeResult as ProbeResult, type HpcScheduler } from '@/lib/hpc-profile';
import { localRequest } from '@/lib/local-api';

type SshHost = { alias: string; connection: HpcConnectionConfig };
type SshDiscovery = { hosts: SshHost[]; partial: boolean };

function ProbeDetails({ probe, scheduler, launcher }: { probe: ProbeResult; scheduler: HpcScheduler; launcher: string[] }) {
  const { t } = useLocale();
  if (!probe.ok) return (
    <div className="hpc-probe-result hpc-probe-fail" role="alert">
      <XCircle size={15} />
      <span>{t('Connection test failed', 'Uji koneksi gagal')} · {probe.error}</span>
    </div>
  );
  const missing = t('Missing', 'Tidak ditemukan');
  const qe = hpcProbeHasQe({ scheduler, runtime: { environmentModules: [], mpiLauncher: launcher } }, probe);
  const fields = [
    ['Slurm / OpenPBS', [probe.schedulers.slurm && 'Slurm', probe.schedulers.pbs && 'OpenPBS'].filter(Boolean).join(', ')],
    ['Quantum ESPRESSO', probe.solvers.qe],
    [t('LAMMPS (detection only)', 'LAMMPS (hanya deteksi)'), probe.solvers.lammps],
    ['MPI', [probe.mpi?.srun, probe.mpi?.mpirun, probe.mpi?.mpiexec].filter(Boolean).join(' · ')],
    ['Python', probe.python?.version && [probe.python.version, probe.python.packagesOk ? t('Packages available', 'Paket tersedia') : t('Check packages', 'Periksa paket')].join(' · ')],
    ['Scratch', probe.scratchWritable ? t('Writable', 'Bisa ditulisi') : t('Check path', 'Periksa path')],
  ];
  return <div className="hpc-cluster-card" role="status">
    <div className="hpc-probe-result hpc-probe-ok"><CheckCircle2 size={15} />
      <span>{t('SSH connected', 'SSH terhubung')} ({probe.latencyMs} ms) · {probe.system}</span>
    </div>
    <div className="hpc-cluster-details">
      {fields.map(([title, value]) => <div key={title} className="hpc-detail-item"><span>{title}</span><code>{value || missing}</code></div>)}
    </div>
    {!probe.schedulers[scheduler] && <p className="lab-caption">{t('Selected scheduler missing. Check modules or choose another scheduler.', 'Scheduler yang dipilih tidak ditemukan. Periksa modul atau pilih scheduler lain.')}</p>}
    <p className="lab-caption">{qe
      ? t('QE prerequisites detected on the login node. Compute nodes remain untested.', 'Prasyarat QE ditemukan di node login. Node komputasi belum diuji.')
      : t('QE prerequisites incomplete. Check the scheduler, launcher, solver, Python and scratch.', 'Prasyarat QE belum lengkap. Periksa scheduler, launcher, solver, Python, dan scratch.')}</p>
  </div>;
}

export function HpcClustersSection({ localMode = false }: { localMode?: boolean }) {
  const { t } = useLocale();
  const [clusters, setClusters] = useState<HpcClusterProfile[]>([]);
  const [discovery, setDiscovery] = useState<SshDiscovery | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [showModal, setShowModal] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const modalTitle = useId();
  useEffect(() => {
    if (!showModal) return;
    const dialog = modal.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog?.showModal();
    dialog?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    return () => { dialog?.close(); if (previous?.isConnected) previous.focus({ preventScroll: true }); };
  }, [showModal]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const editingIdRef = useRef(editingId);
  useEffect(() => { editingIdRef.current = editingId; }, [editingId]);
  const [probeResults, setProbeResults] = useState<Record<string, ProbeResult | null>>({});
  const [probing, setProbing] = useState<Record<string, boolean>>({});
  const [settingUpVenv, setSettingUpVenv] = useState<Record<string, boolean>>({});
  const [setupVenvStatus, setSetupVenvStatus] = useState<Record<string, { ok: boolean; message: string } | null>>({});

  // Form state
  const [name, setName] = useState('');
  const [scheduler, setScheduler] = useState<HpcScheduler>('slurm');
  const [host, setHost] = useState('');
  const [port, setPort] = useState('22');
  const [username, setUsername] = useState('');
  const [authKind, setAuthKind] = useState<HpcAuthKind>('key');
  const [privateKeyPath, setPrivateKeyPath] = useState('');
  const [bastionHost, setBastionHost] = useState('');
  const [bastionUser, setBastionUser] = useState('');
  const [bastionPort, setBastionPort] = useState('22');
  const [bastionIdentity, setBastionIdentity] = useState('');
  const [scratchRoot, setScratchRoot] = useState('');
  const [partition, setPartition] = useState('');
  const [nodes, setNodes] = useState('1');
  const [ranksPerNode, setRanksPerNode] = useState('32');
  const [wallHours, setWallHours] = useState('4');
  const [memoryMiB, setMemoryMiB] = useState('16384');
  const [modulesText, setModulesText] = useState('');
  const [mpiLauncherText, setMpiLauncherText] = useState('srun --mpi=pmix --ntasks={ranks}');
  const [launcherEdited, setLauncherEdited] = useState(false);
  const [pythonExecutable, setPythonExecutable] = useState('');
  const [saving, setSaving] = useState(false);
  const [testingDraft, setTestingDraft] = useState(false);
  const draftRequest = useRef(0);
  const [draftResult, setDraftResult] = useState<ProbeResult | null>(null);
  const [formError, setFormError] = useState('');

  const fetchClusters = useCallback(async () => {
    if (!localMode) { setLoading(false); return; }
    try {
      setLoading(true);
      setError('');
      const data = await localRequest<{ clusters: HpcClusterProfile[]; probes?: Record<string, ProbeResult> }>('hpc/clusters');
      setClusters(data.clusters);
      setProbeResults(Object.fromEntries(data.clusters.map(c => [c.id, data.probes?.[c.profileSha256 ?? ''] ?? null])));
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Failed to load clusters.', 'Gagal memuat kluster.'));
    } finally {
      setLoading(false);
    }
  }, [localMode, t]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void fetchClusters(); }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchClusters]);

  const discover = useCallback(async () => {
    if (!localMode) return;
    try {
      setDiscovery(await localRequest<SshDiscovery>('hpc/ssh-hosts'));
    } catch {
      setDiscovery({ hosts: [], partial: true });
    }
  }, [localMode]);

  useEffect(() => {
    const timer = window.setTimeout(() => { void discover(); }, 0);
    return () => window.clearTimeout(timer);
  }, [discover]);

  const handleTestProbe = async (id: string) => {
    setProbing(prev => ({ ...prev, [id]: true }));
    try {
      const data = await localRequest<{ probe?: ProbeResult }>(`hpc/clusters/${id}/probe`, 'POST');
      if (data.probe) setProbeResults(prev => ({ ...prev, [id]: data.probe! }));
    } catch {
      setProbeResults(prev => ({
        ...prev,
        [id]: { ok: false, latencyMs: 0, error: 'Connection test failed', schedulers: {}, solvers: {} },
      }));
    } finally {
      setProbing(prev => ({ ...prev, [id]: false }));
    }
  };

  const handleAutoSetupVenv = async (id: string) => {
    setSettingUpVenv(prev => ({ ...prev, [id]: true }));
    setSetupVenvStatus(prev => ({ ...prev, [id]: null }));
    try {
      const data = await localRequest<{
        ok: boolean;
        pythonExecutable?: string;
        probe?: ProbeResult;
        cluster?: HpcClusterProfile;
        error?: string;
        packages?: string[];
      }>(`hpc/clusters/${id}/setup-venv`, 'POST');
      if (data.ok && data.cluster) {
        if (data.probe) setProbeResults(prev => ({ ...prev, [id]: data.probe! }));
        setClusters(prev => prev.map(c => c.id === id ? data.cluster! : c));
        if (data.pythonExecutable && editingIdRef.current === id) {
          setPythonExecutable(data.pythonExecutable);
        }
        setSetupVenvStatus(prev => ({
          ...prev,
          [id]: {
            ok: true,
            message: t(`Python environment configured: ${data.pythonExecutable}`, `Environment Python siap: ${data.pythonExecutable}`),
          },
        }));
      } else {
        throw new Error(data.error || t('Venv setup failed.', 'Setup venv gagal.'));
      }
    } catch (err) {
      setSetupVenvStatus(prev => ({
        ...prev,
        [id]: {
          ok: false,
          message: err instanceof Error ? err.message : t('Venv setup failed.', 'Setup venv gagal.'),
        },
      }));
    } finally {
      setSettingUpVenv(prev => ({ ...prev, [id]: false }));
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm(t('Are you sure you want to remove this HPC cluster profile?', 'Yakin ingin menghapus profil kluster HPC ini?'))) return;
    try {
      await localRequest(`hpc/clusters/${id}`, 'DELETE');
      await fetchClusters();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Failed to delete cluster.');
    }
  };

  const buildConnectionPayload = (): HpcConnectionConfig => ({
    host, port: Number(port), username, authKind,
    ...(authKind === 'key'
      ? privateKeyPath.trim().startsWith('~/.ssh/')
        ? { identityFile: privateKeyPath.trim() }
        : { privateKeyPath: privateKeyPath.trim() }
      : {}),
    ...(bastionHost.trim() ? {
      bastionHost, bastionPort: Number(bastionPort), bastionUser: bastionUser.trim() || undefined,
      bastionIdentityFile: bastionIdentity.trim() || undefined,
    } : {}),
  });

  const handleDraftProbe = async () => {
    const requestId = ++draftRequest.current;
    setTestingDraft(true);
    setFormError('');
    setDraftResult(null);
    try {
      const { probe } = await localRequest<{ probe: ProbeResult }>('hpc/probe', 'POST', buildProfileDraft());
      if (requestId !== draftRequest.current) return;
      setDraftResult(probe);
      if (!scratchRoot.trim() && probe.scratchWritable && probe.suggestedScratchRoot) setScratchRoot(probe.suggestedScratchRoot);
    } catch (err) {
      if (requestId === draftRequest.current) {
        setFormError(err instanceof Error ? err.message : t('Connection test failed.', 'Uji koneksi gagal.'));
      }
    } finally {
      if (requestId === draftRequest.current) setTestingDraft(false);
    }
  };

  const applySuggestedScratch = async (cluster: HpcClusterProfile, suggested: string) => {
    try {
      setError('');
      await localRequest(`hpc/clusters/${encodeURIComponent(cluster.id)}`, 'PUT', {
        ...cluster,
        storage: { ...cluster.storage, scratchRoot: suggested },
      });
      await fetchClusters();
      await handleTestProbe(cluster.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not update scratch root.', 'Gagal memperbarui direktori scratch.'));
    }
  };

  const applyRecommendedRuntime = async (cluster: HpcClusterProfile, probe: ProbeResult) => {
    try {
      setError('');
      const nextRuntime = {
        ...cluster.runtime,
        ...(probe.suggestedMpiLauncher?.length ? { mpiLauncher: probe.suggestedMpiLauncher } : {}),
        ...(probe.suggestedPythonExecutable ? { pythonExecutable: probe.suggestedPythonExecutable } : {}),
      };
      await localRequest(`hpc/clusters/${encodeURIComponent(cluster.id)}`, 'PUT', {
        ...cluster,
        runtime: nextRuntime,
      });
      await fetchClusters();
      await handleTestProbe(cluster.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not update runtime settings.', 'Gagal memperbarui pengaturan runtime.'));
    }
  };

  const buildProfileDraft = () => {
    const rawModules = modulesText.split('\n').map(module => module.trim()).filter(Boolean);
    const existing = editingId ? clusters.find(cluster => cluster.id === editingId) : undefined;
    const launcherArgs = mpiLauncherText.trim()
      ? mpiLauncherText.trim().split(/\s+/)
      : (scheduler === 'slurm' ? ['srun', '--mpi=pmix', '--ntasks={ranks}'] : ['mpiexec', '-n', '{ranks}']);

    const trimmedScratch = scratchRoot.trim();
    return {
      name,
      scheduler,
      isDefault: editingId ? Boolean(clusters.find(cluster => cluster.id === editingId)?.isDefault) : clusters.length === 0,
      connection: buildConnectionPayload(),
      storage: {
        ...existing?.storage,
        scratchRoot: trimmedScratch,
        purgeWavefunctions: existing?.storage.purgeWavefunctions ?? true,
      },
      runtime: {
        environmentModules: rawModules,
        mpiLauncher: !launcherEdited && existing ? existing.runtime.mpiLauncher : launcherArgs,
        ...(pythonExecutable.trim() ? { pythonExecutable: pythonExecutable.trim() } : {}),
      },
      defaults: {
        ...existing?.defaults,
        nodes: Number(nodes) || 1,
        ranksPerNode: Number(ranksPerNode) || 32,
        wallSeconds: (Number(wallHours) || 4) * 3600,
        memoryMiBPerNode: Number(memoryMiB) || existing?.defaults.memoryMiBPerNode || 16384,
        queue: partition.trim() || undefined,
      },
    };
  };

  const handleSaveCluster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (testingDraft || saving) return;
    if (!scratchRoot.trim()) {
      setFormError(t('Enter a scratch path or test the connection first.', 'Masukkan path scratch atau uji koneksi terlebih dahulu.'));
      return;
    }
    setSaving(true);
    setFormError('');
    const payload = buildProfileDraft();
    try {
      await localRequest(editingId ? `hpc/clusters/${encodeURIComponent(editingId)}` : 'hpc/clusters', editingId ? 'PUT' : 'POST', payload);
      setShowModal(false);
      resetForm();
      await fetchClusters();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to save cluster.');
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    draftRequest.current += 1;
    setTestingDraft(false);
    setEditingId(null);
    setScheduler('slurm');
    setName('');
    setHost('');
    setPort('22');
    setUsername('');
    setAuthKind('key');
    setPrivateKeyPath('');
    setBastionHost('');
    setBastionUser('');
    setBastionPort('22');
    setBastionIdentity('');
    setScratchRoot('');
    setPartition('');
    setNodes('1');
    setRanksPerNode('32');
    setWallHours('4');
    setMemoryMiB('16384');
    setModulesText('');
    setMpiLauncherText('srun --mpi=pmix --ntasks={ranks}');
    setLauncherEdited(false);
    setPythonExecutable('');
    setDraftResult(null);
    setFormError('');
  };

  const fillConnection = (connection: HpcConnectionConfig) => {
    setHost(connection.host);
    setPort(String(connection.port));
    setUsername(connection.username);
    setAuthKind(connection.authKind);
    setPrivateKeyPath(connection.identityFile ?? connection.privateKeyPath ?? '');
    setBastionHost(connection.bastionHost ?? '');
    setBastionUser(connection.bastionUser ?? '');
    setBastionPort(String(connection.bastionPort ?? 22));
    setBastionIdentity(connection.bastionIdentityFile ?? '');
  };

  const importHost = (item: SshHost) => {
    resetForm();
    setName(item.alias.slice(0, 100));
    fillConnection(item.connection);
    setShowModal(true);
  };

  const editCluster = (cluster: HpcClusterProfile) => {
    setEditingId(cluster.id);
    setName(cluster.name);
    setScheduler(cluster.scheduler);
    fillConnection(cluster.connection);
    setScratchRoot(cluster.storage.scratchRoot);
    setPartition(cluster.defaults.queue ?? '');
    setNodes(String(cluster.defaults.nodes));
    setRanksPerNode(String(cluster.defaults.ranksPerNode));
    setWallHours(String(cluster.defaults.wallSeconds / 3600));
    setMemoryMiB(String(cluster.defaults.memoryMiBPerNode ?? 16384));
    setModulesText((cluster.runtime?.environmentModules ?? []).join('\n'));
    setMpiLauncherText((cluster.runtime?.mpiLauncher ?? []).join(' '));
    setLauncherEdited(false);
    setPythonExecutable(cluster.runtime?.pythonExecutable ?? '');
    setDraftResult(null);
    setFormError('');
    setShowModal(true);
  };

  const setDefaultCluster = async (cluster: HpcClusterProfile) => {
    try {
      await localRequest(`hpc/clusters/${encodeURIComponent(cluster.id)}`, 'PUT', { ...cluster, isDefault: true });
      await fetchClusters();
    } catch (err) {
      setError(err instanceof Error ? err.message : t('Could not set the default cluster.', 'Default kluster belum dapat diubah.'));
    }
  };

  return (
    <div className="hpc-clusters-section">
      <div className="hpc-section-header">
        {localMode && <div>
          <h4>{clusters.length ? t('Saved profiles', 'Profil tersimpan') : t('Connect a cluster', 'Hubungkan kluster')}</h4>
          <p className="lab-caption">{t('Slurm or OpenPBS over SSH. Profiles stay on this computer.', 'Slurm atau OpenPBS melalui SSH. Profil tersimpan di komputer ini.')}</p>
        </div>}
        {localMode && <button
          type="button"
          className="lab-button lab-button-primary"
          onClick={() => { resetForm(); setShowModal(true); }}
        >
          <Plus size={15} />
          {t('Add Cluster', 'Tambah Kluster')}
        </button>}
      </div>

      {localMode && <div className="hpc-cluster-card">
        <div className="hpc-cluster-card-header">
          <strong>{t('From SSH config', 'Dari konfigurasi SSH')}</strong>
          <button type="button" className="lab-button" onClick={() => void discover()}>
            <RefreshCw size={13} />{t('Refresh', 'Muat ulang')}
          </button>
        </div>
        <p className="lab-caption">{t('Import opens a local draft. Review each host and verify its host key before testing.', 'Impor membuka draf lokal. Periksa setiap host dan verifikasi kuncinya sebelum menguji.')}</p>
        {!discovery ? <p className="lab-caption">{t('Reading SSH aliases…', 'Membaca alias SSH…')}</p>
          : !discovery.hosts.length && <p className="lab-caption">{t('No supported aliases in ~/.ssh/config. Use Add Cluster for manual setup.', 'Tidak ada alias yang didukung di ~/.ssh/config. Gunakan Tambah Kluster untuk pengaturan manual.')}</p>}
        {discovery?.partial && <p className="lab-caption">{t('Some configuration was skipped. Only literal hosts, safe local includes and a single jump are supported.', 'Sebagian konfigurasi dilewati. Hanya host literal, berkas include lokal yang aman, dan satu perantara yang didukung.')}</p>}
        <div className="hpc-cluster-list" style={{ maxHeight: 280, overflowY: 'auto' }}>
          {discovery?.hosts.map(item => {
            const c = item.connection;
            return <div className="hpc-cluster-card-header" key={item.alias}>
              <div className="hpc-detail-item">
                <strong>{item.alias}</strong>
                <code>{c.username}@{c.host}:{c.port}{c.bastionHost && ` via ${c.bastionUser}@${c.bastionHost}:${c.bastionPort}`}</code>
              </div>
              <button type="button" className="lab-button" onClick={() => importHost(item)} aria-label={t(`Import ${item.alias}`, `Impor ${item.alias}`)}>{t('Import', 'Impor')}</button>
            </div>;
          })}
        </div>
      </div>}

      {loading && <p className="lab-caption">{t('Loading clusters…', 'Memuat daftar kluster…')}</p>}
      {error && <p className="settings-notice" role="alert">{error}</p>}

      {!localMode && <div className="hpc-empty-state"><Server size={32} /><p>{t('Open the local Phynite application to add and probe SSH cluster profiles. Hosted Phynite never stores private-key paths.', 'Buka aplikasi Phynite lokal untuk menambah dan menguji profil kluster SSH. Phynite hosted tidak pernah menyimpan path kunci privat.')}</p></div>}
      <div className="hpc-cluster-list">
        {clusters.map((c) => {
          const probe = probeResults[c.id];
          const isProbing = probing[c.id];
          const hasVenv = Boolean(c.runtime?.pythonExecutable?.includes('.phynite-venv'));
          return (
            <div key={c.id} className="hpc-cluster-card">
              <div className="hpc-cluster-card-header">
                <div>
                  <strong>{c.name}</strong>
                  <span className="hpc-tag">{c.scheduler.toUpperCase()}</span>
                  {c.isDefault && <span className="hpc-tag hpc-tag-default">{t('Default', 'Default')}</span>}
                </div>
                <div className="hpc-cluster-actions">
                  <button
                    type="button"
                    className="lab-button"
                    disabled={isProbing || settingUpVenv[c.id]}
                    onClick={() => void handleTestProbe(c.id)}
                  >
                    <RefreshCw size={13} className={isProbing ? 'animate-spin' : ''} />
                    {isProbing ? t('Testing…', 'Menguji…') : t('Test connection', 'Uji koneksi')}
                  </button>
                  <button
                    type="button"
                    className="lab-button"
                    disabled={isProbing || settingUpVenv[c.id]}
                    onClick={() => void handleAutoSetupVenv(c.id)}
                    title={hasVenv
                      ? t('Python virtualenv is configured. Click to reinstall or repair packages on cluster', 'Venv Python sudah terkonfigurasi. Klik untuk menginstall ulang atau memperbaiki paket di kluster')
                      : t('Set up isolated Python virtualenv with required scientific packages on cluster', 'Siapkan venv Python terisolasi dengan paket ilmiah yang diperlukan di kluster')}
                  >
                    <Terminal size={13} className={settingUpVenv[c.id] ? 'animate-spin' : ''} />
                    {settingUpVenv[c.id]
                      ? (hasVenv ? t('Reinstalling venv…', 'Menginstall ulang venv…') : t('Setting up venv…', 'Menyiapkan venv…'))
                      : (hasVenv ? t('Reinstall Venv', 'Install Ulang Venv') : t('Setup Venv', 'Setup Venv'))}
                  </button>
                  {!c.isDefault && <button
                    type="button"
                    className="lab-button"
                    onClick={() => void setDefaultCluster(c)}
                    aria-label={t('Set default cluster', 'Jadikan kluster default')}
                  >
                    <Star size={13} />
                  </button>}
                  <button
                    type="button"
                    className="lab-button"
                    disabled={isProbing || settingUpVenv[c.id]}
                    onClick={() => editCluster(c)}
                    aria-label={t('Edit cluster', 'Edit kluster')}
                  >
                    <Pencil size={13} />
                  </button>
                  <button
                    type="button"
                    className="lab-button lab-button-danger"
                    onClick={() => void handleDelete(c.id)}
                    aria-label={t('Delete cluster', 'Hapus kluster')}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="hpc-cluster-details">
                <div className="hpc-cluster-column">
                  <div className="hpc-detail-item">
                    <span className="hpc-detail-label">{t('Host', 'Host')}:</span>
                    <code>{c.connection.username}@{c.connection.host}:{c.connection.port}</code>
                    {c.connection.bastionHost && <code>via {c.connection.bastionUser || c.connection.username}@{c.connection.bastionHost}:{c.connection.bastionPort}</code>}
                  </div>
                  <div className="hpc-detail-item">
                    <span className="hpc-detail-label">{t('Scratch', 'Scratch')}:</span>
                    <code>{c.storage.scratchRoot}</code>
                  </div>
                  <div className="hpc-detail-item">
                    <span className="hpc-detail-label">{t('Allocation', 'Alokasi')}:</span>
                    <span className="hpc-detail-text">{c.defaults.nodes} node(s) · {c.defaults.ranksPerNode} ranks/node · {c.defaults.wallSeconds / 3600}h max</span>
                  </div>
                  {c.defaults.queue && (
                    <div className="hpc-detail-item">
                      <span className="hpc-detail-label">{t('Partition', 'Partisi')}:</span>
                      <code>{c.defaults.queue}</code>
                    </div>
                  )}
                </div>

                <div className="hpc-cluster-column">
                  {c.runtime.pythonExecutable && (
                    <div className="hpc-detail-item">
                      <span className="hpc-detail-label">{t('Python', 'Python')}:</span>
                      <code>{c.runtime.pythonExecutable}</code>
                    </div>
                  )}
                  {c.runtime.mpiLauncher.length > 0 && (
                    <div className="hpc-detail-item">
                      <span className="hpc-detail-label">{t('MPI Launcher', 'MPI Launcher')}:</span>
                      <code>{c.runtime.mpiLauncher.join(' ')}</code>
                    </div>
                  )}
                  {c.runtime.environmentModules.length > 0 && (
                    <div className="hpc-detail-item">
                      <span className="hpc-detail-label">{t('Environment Modules', 'Environment Modules')}:</span>
                      <code>{c.runtime.environmentModules.join(' · ')}</code>
                    </div>
                  )}
                  {c.profileSha256 && (
                    <div className="hpc-detail-item">
                      <span className="hpc-detail-label">{t('Profile checksum', 'Checksum profil')}:</span>
                      <code className="hpc-checksum">{c.profileSha256}</code>
                    </div>
                  )}
                </div>
              </div>

              {probe && (
                <>
                  <ProbeDetails probe={probe} scheduler={c.scheduler} launcher={c.runtime.mpiLauncher} />
                  {probe.ok && probe.runtimeWarnings && probe.runtimeWarnings.length > 0 && (
                    <div className="hpc-probe-result hpc-probe-fail" role="alert" style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                      <span>{probe.runtimeWarnings.join(' ')}</span>
                      {(probe.suggestedMpiLauncher?.length || probe.suggestedPythonExecutable) && (
                        <button type="button" className="lab-button" onClick={() => void applyRecommendedRuntime(c, probe)}>
                          {t('Apply and retest runtime', 'Terapkan dan uji ulang runtime')}
                        </button>
                      )}
                    </div>
                  )}
                  {probe.ok && probe.scratchWritable === false && (
                    <div className="hpc-probe-result hpc-probe-fail" role="alert" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                      <span>
                        {t(
                          `Scratch root '${c.storage.scratchRoot}' is not writable on this cluster.`,
                          `Direktori scratch '${c.storage.scratchRoot}' tidak bisa ditulisi di kluster ini.`,
                        )}
                        {probe.suggestedScratchRoot ? ` ${t('Detected:', 'Terdeteksi:')} ${probe.suggestedScratchRoot}` : ''}
                      </span>
                      {probe.suggestedScratchRoot && (
                        <button
                          type="button"
                          className="lab-button"
                          onClick={() => void applySuggestedScratch(c, probe.suggestedScratchRoot!)}
                        >
                          {t('Use path and retest', 'Gunakan path dan uji ulang')}
                        </button>
                      )}
                    </div>
                  )}
                  {setupVenvStatus[c.id] && (
                    <div className={`hpc-probe-result ${setupVenvStatus[c.id]!.ok ? 'hpc-probe-ok' : 'hpc-probe-fail'}`} role={setupVenvStatus[c.id]!.ok ? 'status' : 'alert'}>
                      {setupVenvStatus[c.id]!.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                      <span>{setupVenvStatus[c.id]!.message}</span>
                    </div>
                  )}
                </>
              )}
              {!probe && setupVenvStatus[c.id] && (
                <div className={`hpc-probe-result ${setupVenvStatus[c.id]!.ok ? 'hpc-probe-ok' : 'hpc-probe-fail'}`} role={setupVenvStatus[c.id]!.ok ? 'status' : 'alert'} style={{ marginTop: '8px' }}>
                  {setupVenvStatus[c.id]!.ok ? <CheckCircle2 size={15} /> : <XCircle size={15} />}
                  <span>{setupVenvStatus[c.id]!.message}</span>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {showModal && (
        <dialog ref={modal} className="lab-modal-overlay lab-modal-dialog" aria-labelledby={modalTitle}
          onCancel={event => { if (saving) event.preventDefault(); }}
          onClose={() => { resetForm(); setShowModal(false); }}
          onClick={event => { if (event.target === event.currentTarget && !saving) modal.current?.close(); }}
          onKeyDown={event => {
            if (event.key !== 'Tab') return;
            const items = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), a[href]')).filter(item => item.getClientRects().length);
            const first = items[0], last = items.at(-1);
            if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
            else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
          }}>
          <div className="lab-modal-content">
            <header className="lab-modal-header">
              <h3 id={modalTitle}>{editingId ? t('Edit HPC Cluster Profile', 'Edit Profil Kluster HPC') : t('Add HPC Cluster Profile', 'Tambah Profil Kluster HPC')}</h3>
              <button type="button" className="lab-button lab-button-quiet" disabled={saving} aria-label={t('Close HPC profile', 'Tutup profil HPC')} onClick={() => modal.current?.close()}><X size={16} aria-hidden="true" /></button>
            </header>
            <form onSubmit={handleSaveCluster} onChange={() => setDraftResult(null)} className="hpc-modal-form">
              <fieldset disabled={testingDraft || saving} className="hpc-modal-form" style={{ padding: 0, border: 0, minWidth: 0, margin: 0 }}>
              {formError && <p className="settings-notice" role="alert">{formError}</p>}
              <div className="lab-field-grid">
                <label>
                  <span>{t('Profile Name', 'Nama Profil')}</span>
                  <input type="text" required maxLength={100} placeholder="misal: BRIN Mahameru - DFT" value={name} onChange={e => setName(e.target.value)} />
                </label>
                <label>
                  <span>{t('Scheduler Type', 'Tipe Scheduler')}</span>
                  <select value={scheduler} onChange={e => {
                      const next = e.target.value as HpcScheduler;
                      setScheduler(next);
                      if (!launcherEdited) {
                        setMpiLauncherText(next === 'slurm' ? 'srun --mpi=pmix --ntasks={ranks}' : 'mpiexec -n {ranks}');
                        setLauncherEdited(true);
                      }
                    }}>
                    <option value="slurm">Slurm Workload Manager</option>
                    <option value="pbs">OpenPBS / PBS Pro</option>
                  </select>
                </label>
              </div>

              <div className="lab-field-grid">
                <label>
                  <span>{t('Login Host', 'Host Login Node')}</span>
                  <input type="text" required disabled={testingDraft || saving} placeholder="login2.hpc.brin.go.id" value={host} onChange={e => setHost(e.target.value)} />
                </label>
                <label>
                  <span>{t('Port', 'Port')}</span>
                  <input type="number" min="1" max="65535" required disabled={testingDraft || saving} value={port} onChange={e => setPort(e.target.value)} />
                </label>
              </div>

              <div className="lab-field-grid">
                <label>
                  <span>{t('SSH Username', 'Username SSH')}</span>
                  <input type="text" required disabled={testingDraft || saving} placeholder="user" value={username} onChange={e => setUsername(e.target.value)} />
                </label>
                <label>
                  <span>{t('Authentication', 'Autentikasi')}</span>
                  <select disabled={testingDraft || saving} value={authKind} onChange={e => setAuthKind(e.target.value as HpcAuthKind)}>
                    <option value="key">Private key</option>
                    <option value="agent">SSH agent</option>
                  </select>
                </label>
                <label>
                  <span>{t('Private Key Path (Local)', 'Path Kunci Privat (Lokal)')}</span>
                  <input type="text" disabled={authKind !== 'key' || testingDraft || saving} placeholder="~/.ssh/id_ed25519" required={authKind === 'key'} value={privateKeyPath} onChange={e => setPrivateKeyPath(e.target.value)} />
                </label>
              </div>

              <details open={Boolean(bastionHost)}>
                <summary className="lab-caption">{t('Jump host (optional)', 'Host perantara (opsional)')}</summary>
                <div className="lab-field-grid">
                  <label><span>{t('Jump host', 'Host perantara')}</span><input value={bastionHost} onChange={e => setBastionHost(e.target.value)} /></label>
                  <label><span>{t('Jump port', 'Port perantara')}</span><input type="number" min="1" max="65535" value={bastionPort} onChange={e => setBastionPort(e.target.value)} /></label>
                  <label><span>{t('Jump user', 'Pengguna perantara')}</span><input value={bastionUser} placeholder={username} onChange={e => setBastionUser(e.target.value)} /></label>
                  <label><span>{t('Jump identity (optional)', 'Identitas perantara (opsional)')}</span><input value={bastionIdentity} placeholder="SSH agent" onChange={e => setBastionIdentity(e.target.value)} /></label>
                </div>
              </details>
              <div className="lab-field-grid">
                <label style={{ gridColumn: '1 / -1' }}>
                  <span>{t('Remote Scratch Root', 'Direktori Scratch Remote')}</span>
                  <input type="text" required placeholder={t('Enter a path or test to detect', 'Masukkan path atau uji untuk mendeteksi')} value={scratchRoot} onChange={e => setScratchRoot(e.target.value)} />
                </label>
                <div className="hpc-cluster-actions" style={{ gridColumn: '1 / -1' }}>
                  <button type="button" className="lab-button" disabled={!name.trim() || !host.trim() || !username.trim() || (authKind === 'key' && !privateKeyPath.trim())} onClick={() => void handleDraftProbe()}>
                    {testingDraft ? t('Testing…', 'Menguji…') : t('Test connection', 'Uji koneksi')}
                  </button>
                  <small>{t('Checks the login node over SSH. No jobs are submitted.', 'Memeriksa node login lewat SSH. Tidak mengirim tugas.')}</small>
                </div>
                {draftResult && <div style={{ gridColumn: '1 / -1' }}>
                  <ProbeDetails probe={draftResult} scheduler={scheduler} launcher={buildProfileDraft().runtime.mpiLauncher} />
                  {draftResult.runtimeWarnings?.map(warning => <p className="lab-caption" key={warning}>{warning}</p>)}
                </div>}
                <label style={{ gridColumn: '1 / -1' }}>
                  <span>{t('Default Partition/Queue', 'Partisi / Antrean Default')}</span>
                  <input type="text" placeholder="misal: cpu, normal" value={partition} onChange={e => setPartition(e.target.value)} />
                </label>
              </div>

              <div className="lab-field-grid">
                <label>
                  <span>{t('Default Nodes', 'Jumlah Node Default')}</span>
                  <input type="number" min="1" max="4096" value={nodes} onChange={e => setNodes(e.target.value)} />
                </label>
                <label>
                  <span>{t('Ranks per Node', 'Ranks per Node')}</span>
                  <input type="number" min="1" max="1024" value={ranksPerNode} onChange={e => setRanksPerNode(e.target.value)} />
                </label>
                <label>
                  <span>{t('Max Walltime (Hours)', 'Max Walltime (Jam)')}</span>
                  <input type="number" min="1" max="720" value={wallHours} onChange={e => setWallHours(e.target.value)} />
                </label>
                <label>
                  <span>{t('Memory per Node (MiB)', 'Memori per Node (MiB)')}</span>
                  <input type="number" min="1024" max="16777216" value={memoryMiB} onChange={e => setMemoryMiB(e.target.value)} />
                </label>
              </div>

              <div className="lab-field-grid">
                <label style={{ gridColumn: '1 / -1' }}>
                  <span>{t('Environment Modules (one per line)', 'Environment Modules (satu per baris)')}</span>
                  <textarea
                    rows={4}
                    placeholder={'intel/2024.0\nimpi/2021.11.0\nmkl\nmaterials/qe/7.2-impi'}
                    value={modulesText}
                    onChange={event => setModulesText(event.target.value)}
                    aria-label={t('Environment Modules (one per line)', 'Environment Modules (satu per baris)')}
                  />
                  <small style={{ color: 'var(--muted, #666)', fontSize: '11px', marginTop: '2px' }}>
                    {t('Loaded before Quantum ESPRESSO. Enter module names only, one per line.', 'Di-load sebelum Quantum ESPRESSO. Masukkan nama modul saja, satu per baris.')}
                  </small>
                </label>
              </div>

              <div className="lab-field-grid">
                <label style={{ gridColumn: '1 / -1' }}>
                  <span>{t('MPI Launcher Command', 'Perintah MPI Launcher')}</span>
                  <input
                    type="text"
                    placeholder="srun --mpi=pmix --ntasks={ranks}"
                    value={mpiLauncherText}
                    onChange={event => { setLauncherEdited(true); setMpiLauncherText(event.target.value); }}
                    aria-label={t('MPI Launcher Command', 'Perintah MPI Launcher')}
                  />
                  <small style={{ color: 'var(--muted, #666)', fontSize: '11px', marginTop: '2px' }}>
                    {t('Use {ranks} for total MPI ranks. Use mpirun -np {ranks} on Slurm clusters without PMIx.', 'Gunakan {ranks} untuk jumlah total MPI rank. Gunakan mpirun -np {ranks} pada kluster Slurm tanpa PMIx.')}
                  </small>
                </label>
                <label style={{ gridColumn: '1 / -1' }}>
                  <span>{t('Python Executable (optional)', 'Python Executable (opsional)')}</span>
                  <input
                    type="text"
                    placeholder="/path/to/conda/envs/science/bin/python3"
                    value={pythonExecutable}
                    onChange={event => setPythonExecutable(event.target.value)}
                    aria-label={t('Python Executable (optional)', 'Python Executable (opsional)')}
                  />
                  <small style={{ color: 'var(--muted, #666)', fontSize: '11px', marginTop: '2px' }}>
                    {t('Requires Python 3.10+ with numpy, scipy, matplotlib, seekpath, and spglib. Leave empty to auto-detect from modules or Conda.', 'Memerlukan Python 3.10+ dengan numpy, scipy, matplotlib, seekpath, dan spglib. Kosongkan untuk deteksi otomatis dari modul atau Conda.')}
                  </small>
                  {editingId && (() => {
                    const editingCluster = clusters.find(c => c.id === editingId);
                    const hasEditingVenv = Boolean(pythonExecutable?.includes('.phynite-venv') || editingCluster?.runtime?.pythonExecutable?.includes('.phynite-venv'));
                    return (
                      <div style={{ marginTop: '8px' }}>
                        <button
                          type="button"
                          className="lab-button"
                          disabled={settingUpVenv[editingId]}
                          onClick={() => void handleAutoSetupVenv(editingId)}
                          title={hasEditingVenv
                            ? t('Python virtualenv is configured. Click to reinstall or repair packages on cluster', 'Venv Python sudah terkonfigurasi. Klik untuk menginstall ulang atau memperbaiki paket di kluster')
                            : t('Set up isolated Python virtualenv with required scientific packages on cluster', 'Siapkan venv Python terisolasi dengan paket ilmiah yang diperlukan di kluster')}
                        >
                          <Terminal size={13} className={settingUpVenv[editingId] ? 'animate-spin' : ''} />
                          {settingUpVenv[editingId]
                            ? (hasEditingVenv ? t('Reinstalling environment on cluster…', 'Menginstall ulang environment di kluster…') : t('Configuring environment on cluster…', 'Menyiapkan environment di kluster…'))
                            : (hasEditingVenv ? t('Reinstall Python environment', 'Install ulang environment Python') : t('Setup Python environment', 'Siapkan environment Python'))}
                        </button>
                        {setupVenvStatus[editingId] && (
                          <p
                            style={{
                              fontSize: '12px',
                              color: setupVenvStatus[editingId]!.ok ? 'var(--accent, #10b981)' : 'var(--danger, #ef4444)',
                              marginTop: '4px',
                            }}
                            role={setupVenvStatus[editingId]!.ok ? 'status' : 'alert'}
                          >
                            {setupVenvStatus[editingId]!.message}
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </label>
              </div>

              </fieldset>
              <div className="lab-modal-footer">
                <button type="button" className="lab-button" disabled={saving} onClick={() => modal.current?.close()}>{t('Cancel', 'Batal')}</button>
                <button type="submit" className="lab-button lab-button-primary" disabled={saving || testingDraft || Boolean(editingId && settingUpVenv[editingId])}>
                  {saving
                    ? t('Saving…', 'Menyimpan…')
                    : editingId
                      ? t('Update Cluster Profile', 'Perbarui Profil Kluster')
                      : t('Save Cluster Profile', 'Simpan Profil Kluster')}
                </button>
              </div>
            </form>
          </div>
        </dialog>
      )}
    </div>
  );
}
