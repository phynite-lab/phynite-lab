'use client';

import { useEffect, useState } from 'react';
import { ArrowUpRight, ExternalLink, ChevronRight } from 'lucide-react';
import { SettingsRow } from '@/components/SettingsPage';
import { UiSelect } from '@/components/UiSelect';
import { localRequest } from '@/lib/local-api';
import { useLocale } from '../locale-provider';
import { notifySessionChange } from '../auth-client';
import type { Project } from './cloud-connection';
import './research-sharing.css';

type Share = { workspace: string; projects: string[]; shareTargets?: boolean; sharePrompts?: boolean; revoked?: boolean; error?: string; lastSentAt?: string; paused: boolean };
type MonitorStatus = { machineName: string; shares: Share[] };
type Review = { confirmation: string; workspaceName: string; projects: Project[]; shareTargets: boolean; sharePrompts: boolean };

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
      const url = new URL('/workspace', origin).href;
      if (tab && !tab.closed) tab.location.replace(url);
      else window.location.assign(url);
    } catch {
      tab?.close();
      setFallback(true);
    } finally { setBusy(false); }
  }
  return <>
    <SettingsRow title={t('Research workspace', 'Workspace Research')} description={t(
      'Open a separate workspace and approve this computer in your browser. Your projects and solver installations stay here.',
      'Buka workspace terpisah dan setujui komputer ini di browser. Proyek dan instalasi solver Anda tetap di sini.',
    )}>
      <button className="lab-button lab-button-primary" disabled={busy} onClick={() => void open()}>
        {busy ? t('Opening…', 'Membuka…') : t('Open Research workspace', 'Buka workspace Research')}<ExternalLink size={14} />
      </button>
    </SettingsRow>
    {fallback && <p className="settings-group-content" role="alert">
      {t('Start a compatible version in a terminal.', 'Jalankan versi yang kompatibel di terminal.')} <code>phynite-lab</code>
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
  const [promptChoice, setPromptChoice] = useState<boolean | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const workspace = spaces.find(space => space.id === selectedSpace);
  const share = state?.shares.find(row => row.workspace === selectedSpace);
  const shareTargets = targetChoice ?? (share?.shareTargets === true);
  const ids = selected ?? share?.projects.filter(id => projects.some(project => project.id === id)) ?? [];
  const conflict = state?.shares.find(row => row.workspace !== selectedSpace && row.sharePrompts
    && row.projects.some(id => ids.includes(id)));
  const otherSpace = spaces.find(space => space.id === conflict?.workspace)?.name;
  const sharePrompts = share?.sharePrompts === true && !conflict && promptChoice !== false;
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
        shareTargets: review ? review.shareTargets === true : shareTargets,
        sharePrompts: review ? review.sharePrompts === true : sharePrompts, confirmation: review?.confirmation };
      if (action === 'review') setReview(await localRequest<Review>('cloud/monitor/review', 'POST', payload));
      else {
        setState(await localRequest<MonitorStatus>('cloud/monitor/' + action, 'POST', payload));
        setSelected(null);
        setTargetChoice(null);
        setPromptChoice(null);
        setReview(null);
      }
    } catch (reason) {
      setReview(null);
      setError(reason instanceof Error ? reason.message : String(reason));
      notifySessionChange();
    } finally { setSaving(false); }
  }
  return <>
    <SettingsRow title={state?.machineName ?? t('This computer', 'Komputer ini')} description={
      <a href="https://research.phynitelab.com/" target="_blank" rel="noopener noreferrer">{t('Open Research', 'Buka Research')} <ArrowUpRight size={13} aria-hidden="true" /></a>
    }>
      <UiSelect compact ariaLabel={t('Workspace', 'Workspace')} value={selectedSpace}
          options={spaces.map(space => ({ value: space.id, label: space.name }))}
          disabled={disabled || (!!review && !share?.revoked) || !spaces.length}
          onChange={value => { setReview(null); setSpace(value); setSelected(null); setTargetChoice(null); setPromptChoice(null); setError(''); }} />
    </SettingsRow>
    {!workspace && <p className="settings-group-content" role="alert">{t('Select an available workspace.', 'Pilih workspace yang tersedia.')}</p>}
    {share && <SettingsRow title={share.revoked ? t('Access revoked', 'Akses dicabut')
      : share.paused ? t('Monitoring paused', 'Pemantauan dijeda')
      : !share.projects.length ? t('Removal pending', 'Menunggu penghapusan')
      : share.error ? t('Reconnecting…', 'Menghubungkan ulang…') : t('Monitoring enabled', 'Pemantauan aktif')}
      description={share.revoked ? t('Sign out, then sign in again to review monitoring.', 'Keluar dan masuk lagi untuk meninjau pemantauan.')
        : share.error ? t('Waiting for Research to confirm the change.', 'Menunggu konfirmasi perubahan dari Research.')
        : share.paused ? t('Review your selection to resume.', 'Tinjau pilihan untuk melanjutkan.')
        : share.sharePrompts ? t('Legacy project chat sharing is enabled.', 'Berbagi chat proyek lama masih aktif.')
        : share.shareTargets ? t('Members can see compute targets. Prompts stay private.', 'Anggota bisa melihat tujuan komputasi. Prompt tetap privat.')
        : t('Compute targets and prompts stay private.', 'Tujuan komputasi dan prompt tetap privat.')}>
      {!!share.projects.length && !share.revoked && <button className="lab-button" disabled={disabled || !!review} onClick={() => void update('stop')}>
        {t('Stop sharing', 'Berhenti berbagi')}
      </button>}
    </SettingsRow>}
    {!projects.length && <p className="settings-group-content">{t('Create a project locally to start monitoring.', 'Buat proyek lokal untuk mulai memantau.')}</p>}
    {!!projects.length && <details className="monitor-projects" key={selectedSpace}>
      <summary>{t('Projects', 'Proyek')}<span>{t(`${ids.length} of ${projects.length} selected`, `${ids.length} dari ${projects.length} dipilih`)}<ChevronRight size={14} aria-hidden="true" /></span></summary>
      {projects.map(project => <SettingsRow key={project.id} title={project.name}>
      <label className="local-sync-choice local-monitor-choice"><input type="checkbox" checked={ids.includes(project.id)}
        disabled={disabled || !!review || !workspace || share?.revoked} aria-label={t('Monitor ', 'Pantau ') + project.name}
        onChange={event => setSelected(event.currentTarget.checked ? [...ids, project.id] : ids.filter(id => id !== project.id))} />
        {t('Monitor', 'Pantau')}
      </label>
      </SettingsRow>)}
    </details>}
    {workspace && !!ids.length && !review && !share?.revoked && <>
      <SettingsRow title={t('Compute targets', 'Tujuan komputasi')} description={t(
        'Show members whether each run targets this computer, Slurm or OpenPBS.',
        'Tampilkan tujuan tiap simulasi kepada anggota, yaitu komputer ini, Slurm, atau OpenPBS.',
      )}>
        <label className="local-sync-choice local-monitor-choice"><input type="checkbox" checked={shareTargets}
          disabled={disabled} onChange={event => setTargetChoice(event.currentTarget.checked)} />
          {t('Share compute targets', 'Bagikan tujuan komputasi')}
        </label>
      </SettingsRow>
      {share?.sharePrompts && <SettingsRow title={t('Legacy project sessions', 'Sesi proyek lama')} description={conflict
        ? t(`Turn off prompt sharing in ${otherSpace || 'the other workspace'} before switching.`,
          `Matikan berbagi prompt di ${otherSpace || 'workspace lain'} sebelum beralih.`)
        : t('Clear this permission to remove shared prompts after confirmation. Conversations with external agents stay outside Phynite Lab.',
          'Hapus izin ini untuk menghapus prompt bersama setelah konfirmasi. Percakapan dengan agen eksternal tetap di luar Phynite Lab.')}>
        <label className="local-sync-choice local-monitor-choice"><input type="checkbox" checked={sharePrompts}
          disabled={disabled || !!conflict} onChange={event => setPromptChoice(event.currentTarget.checked)} />
          {t('Share new prompts', 'Bagikan prompt baru')}
        </label>
      </SettingsRow>}
      <div className="settings-group-content local-settings-actions">
        <button className="lab-button lab-button-primary" disabled={disabled} onClick={() => void update('review')}>
          {t('Review monitoring', 'Tinjau pemantauan')} ({ids.length})
        </button>
      </div>
    </>}
    {review && !share?.revoked && <div className="local-settings-preview local-sync-review local-monitor-review" role="region" aria-label={t('Review monitoring', 'Tinjau pemantauan')}>
      <h3>{t('Share with ', 'Bagikan ke ')}{review.workspaceName}</h3>
      {review.projects.map(project => <strong key={project.id}>{project.name}</strong>)}
      <p>{t('Research shows project names, run types, status, progress, timing and computer connection.',
        'Research menampilkan nama proyek, jenis simulasi, status, progres, waktu dan koneksi komputer.')}</p>
      {selectedSpace !== 'personal' && <p>{t(
        'For projects in this team, Research Memory retains new final statuses and failure categories after monitoring stops. Share numbers separately in Scientific Compare.',
        'Untuk proyek tim ini, Research Memory menyimpan status akhir baru dan kategori kegagalan meski pemantauan dihentikan. Bagikan angka secara terpisah di Scientific Compare.',
      )}</p>}
      <p>{review.shareTargets
        ? t('Runs show their target computer or scheduler. Cluster names and SSH details stay private.',
          'Simulasi menampilkan komputer atau penjadwal tujuan. Nama klaster dan detail SSH tetap privat.')
        : t('Compute targets stay private.', 'Tujuan komputasi tetap privat.')}</p>
      {share?.sharePrompts && <p>{review.sharePrompts
        ? <><strong>{t('Legacy project chat sharing is enabled.', 'Berbagi chat proyek lama masih aktif.')}</strong>{' '}
          {selectedSpace === 'personal'
            ? t('Only you can read them in Personal.', 'Hanya Anda yang bisa membacanya di Personal.')
            : t('Current and future members can read recent prompts. Leave out private details.',
              'Anggota sekarang dan mendatang bisa membaca prompt terbaru. Jangan tulis informasi privat.')}</>
        : share?.sharePrompts
          ? t('Research will remove shared prompts when it receives this update.', 'Research akan menghapus prompt bersama saat menerima pembaruan ini.')
          : t('Prompts stay private.', 'Prompt tetap privat.')}</p>}
      <p>{t('Files, inputs, results and logs stay local.', 'File, input, hasil dan log tetap lokal.')}</p>
      {share && <p>{t('This replaces the previous selection in this workspace.', 'Pilihan ini mengganti pilihan sebelumnya di workspace ini.')}</p>}
      <div className="local-settings-actions">
        <button className="lab-button lab-button-primary" disabled={disabled} onClick={() => void update('confirm')}>{t('Enable monitoring', 'Aktifkan pemantauan')}</button>
        <button className="lab-button" disabled={disabled} onClick={() => setReview(null)}>{t('Back', 'Kembali')}</button>
      </div>
    </div>}
    {error && <p role="alert" className="settings-group-content local-settings-error">{error}</p>}
  </>;
}
