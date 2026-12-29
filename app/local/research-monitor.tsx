'use client';

import { useEffect, useState } from 'react';
import { ExternalLink, Monitor } from 'lucide-react';
import { SettingsRow } from '@/components/SettingsPage';
import { UiSelect } from '@/components/UiSelect';
import { localRequest } from '@/lib/local-api';
import { useLocale } from '../locale-provider';
import { notifySessionChange } from '../auth-client';
import type { Project } from './cloud-connection';

type Share = { workspace: string; projects: string[]; shareTargets?: boolean; error?: string; lastSentAt?: string; paused: boolean };
type MonitorStatus = { machineName: string; shares: Share[] };
type Review = { confirmation: string; workspaceName: string; projects: Project[]; shareTargets: boolean };

export function OpenResearch() {
  const { t } = useLocale();
  const [busy, setBusy] = useState(false);
  const [fallback, setFallback] = useState(false);
  async function open() {
    const tab = window.open('about:blank', '_blank');
    if (tab) tab.opener = null;
    setBusy(true);
    setFallback(false);
    try {
      const { origin } = await localRequest<{ origin: string }>('cloud/open-research', 'POST');
      if (!/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin)) throw new Error();
      const url = new URL('/account/account#cloud', origin).href;
      if (tab && !tab.closed) tab.location.replace(url);
      else window.location.assign(url);
    } catch {
      tab?.close();
      setFallback(true);
    } finally { setBusy(false); }
  }
  return <>
    <SettingsRow title={t('Research workspace', 'Workspace Research')} description={t(
      'Open a separate local workspace for Google sign-in. Your projects and solver installations stay here.',
      'Buka workspace lokal terpisah untuk login Google. Proyek dan instalasi solver Anda tetap di sini.',
    )}>
      <button className="lab-button lab-button-primary" disabled={busy} onClick={() => void open()}>
        {busy ? t('Opening…', 'Membuka…') : t('Open Research workspace', 'Buka workspace Research')}<ExternalLink size={14} />
      </button>
    </SettingsRow>
    {fallback && <p className="settings-group-content" role="alert">
      {t('Start a compatible version in a terminal.', 'Jalankan versi yang kompatibel di terminal.')} <code>phynite-lab --research</code>
    </p>}
  </>;
}

export function ResearchMonitor({ accountId, spaces, projects, busy, refreshSpaces }: {
  accountId: string; spaces: Project[]; projects: Project[]; busy: boolean; refreshSpaces: () => void;
}) {
  const { t } = useLocale();
  const [state, setState] = useState<MonitorStatus | null>(null);
  const [selectedSpace, setSpace] = useState('personal');
  const [selected, setSelected] = useState<string[] | null>(null);
  const [targetChoice, setTargetChoice] = useState<boolean | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const workspace = spaces.find(space => space.id === selectedSpace);
  const share = state?.shares.find(row => row.workspace === selectedSpace);
  const shareTargets = targetChoice ?? (share?.shareTargets === true);
  const ids = selected ?? share?.projects.filter(id => projects.some(project => project.id === id)) ?? [];
  const disabled = busy || saving || !state;
  useEffect(() => {
    const resume = () => {
      if (!document.hidden && !busy && !saving && !review) refreshSpaces();
    };
    document.addEventListener('visibilitychange', resume);
    return () => document.removeEventListener('visibilitychange', resume);
  }, [busy, saving, review, refreshSpaces]);
  useEffect(() => {
    if (saving) return;
    let active = true;
    let timer: number;
    const read = async () => {
      try {
        const result = await localRequest<MonitorStatus>('cloud/monitor');
        if (active) setState(result);
      } catch {
        if (active) notifySessionChange();
      }
      if (active) timer = window.setTimeout(read, 5000);
    };
    void read();
    return () => { active = false; window.clearTimeout(timer); };
  }, [saving]);
  async function update(action: 'review' | 'confirm' | 'stop') {
    setSaving(true);
    setError('');
    try {
      const payload = { accountId, workspace: selectedSpace, projects: ids,
        shareTargets: review ? review.shareTargets === true : shareTargets, confirmation: review?.confirmation };
      if (action === 'review') setReview(await localRequest<Review>('cloud/monitor/review', 'POST', payload));
      else {
        setState(await localRequest<MonitorStatus>('cloud/monitor/' + action, 'POST', payload));
        setSelected(null);
        setTargetChoice(null);
        setReview(null);
      }
    } catch (reason) {
      setReview(null);
      setError(reason instanceof Error ? reason.message : String(reason));
      notifySessionChange();
    } finally { setSaving(false); }
  }
  return <>
    <SettingsRow title={t('Live monitoring', 'Pemantauan langsung')} description={<>
      {state && <span className="local-monitor-device"><Monitor size={14} />{state.machineName}</span>}
      <a href="https://research.phynitelab.com/" target="_blank" rel="noopener noreferrer">{t('Open Research', 'Buka Research')}</a>
    </>}>
      <UiSelect compact ariaLabel={t('Workspace', 'Workspace')} value={selectedSpace}
          options={spaces.map(space => ({ value: space.id, label: space.name }))}
          disabled={disabled || !!review || !spaces.length}
          onChange={value => { setSpace(value); setSelected(null); setTargetChoice(null); setError(''); }} />
    </SettingsRow>
    {!workspace && <p className="settings-group-content" role="alert">{t('Select an available workspace.', 'Pilih workspace yang tersedia.')}</p>}
    {share && <SettingsRow title={share.paused ? t('Monitoring paused', 'Pemantauan dijeda')
      : !share.projects.length ? t('Removal pending', 'Menunggu penghapusan')
      : share.error ? t('Reconnecting…', 'Menghubungkan ulang…') : t('Monitoring enabled', 'Pemantauan aktif')}
      description={share.error ? t('Waiting for Research to confirm the change.', 'Menunggu konfirmasi perubahan dari Research.')
        : share.paused ? t('Review your selection to resume.', 'Tinjau pilihan untuk melanjutkan.')
        : share.shareTargets ? t('Compute targets are visible to members.', 'Anggota bisa melihat tujuan komputasi.')
        : t('Compute targets are private.', 'Tujuan komputasi bersifat privat.')}>
      {!!share.projects.length && <button className="lab-button" disabled={disabled || !!review} onClick={() => void update('stop')}>
        {t('Stop sharing', 'Berhenti berbagi')}
      </button>}
    </SettingsRow>}
    {!projects.length && <p className="settings-group-content">{t('Create a project locally to start monitoring.', 'Buat proyek lokal untuk mulai memantau.')}</p>}
    {projects.map(project => <SettingsRow key={project.id} title={project.name}>
      <label className="local-sync-choice"><input type="checkbox" checked={ids.includes(project.id)}
        disabled={disabled || !!review || !workspace} aria-label={t('Monitor ', 'Pantau ') + project.name}
        onChange={event => setSelected(event.currentTarget.checked ? [...ids, project.id] : ids.filter(id => id !== project.id))} />
        {t('Monitor', 'Pantau')}
      </label>
    </SettingsRow>)}
    {workspace && !!ids.length && !review && <>
      <SettingsRow title={t('Compute targets', 'Tujuan komputasi')} description={t(
        'Show members whether each run targets this computer, Slurm or OpenPBS.',
        'Tampilkan tujuan tiap simulasi kepada anggota, yaitu komputer ini, Slurm, atau OpenPBS.',
      )}>
        <label className="local-sync-choice"><input type="checkbox" checked={shareTargets}
          disabled={disabled} onChange={event => setTargetChoice(event.currentTarget.checked)} />
          {t('Share compute targets', 'Bagikan tujuan komputasi')}
        </label>
      </SettingsRow>
      <div className="settings-group-content local-settings-actions">
        <button className="lab-button lab-button-primary" disabled={disabled} onClick={() => void update('review')}>
          {t('Review monitoring', 'Tinjau pemantauan')} ({ids.length})
        </button>
      </div>
    </>}
    {review && <div className="local-settings-preview local-sync-review local-monitor-review" role="region" aria-label={t('Review monitoring', 'Tinjau pemantauan')}>
      <h3>{t('Share with ', 'Bagikan ke ')}{review.workspaceName}</h3>
      <p>{t('Members can see the selected project names, current and future run types, status, progress, timing and computer connection. Files, inputs, results and logs stay private.',
        'Anggota bisa melihat nama proyek pilihan, jenis simulasi saat ini dan berikutnya, status, progres, waktu dan koneksi komputer. File, input, hasil dan log tetap privat.')}</p>
      <p>{review.shareTargets
        ? t('Members can also see whether runs target this computer, Slurm or OpenPBS. Cluster names and SSH details stay private.',
          'Anggota juga bisa melihat apakah simulasi ditujukan ke komputer ini, Slurm, atau OpenPBS. Nama klaster dan detail SSH tetap privat.')
        : t('Compute targets stay private.', 'Tujuan komputasi tetap privat.')}</p>
      {review.projects.map(project => <strong key={project.id}>{project.name}</strong>)}
      {share && <p>{t('This replaces the previous selection in this workspace.', 'Pilihan ini mengganti pilihan sebelumnya di workspace ini.')}</p>}
      <div className="local-settings-actions">
        <button className="lab-button lab-button-primary" disabled={disabled} onClick={() => void update('confirm')}>{t('Enable monitoring', 'Aktifkan pemantauan')}</button>
        <button className="lab-button" disabled={disabled} onClick={() => setReview(null)}>{t('Back', 'Kembali')}</button>
      </div>
    </div>}
    {error && <p role="alert" className="settings-group-content local-settings-error">{error}</p>}
  </>;
}
