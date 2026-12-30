'use client';

import { useEffect, useState } from 'react';
import { Cloud, ExternalLink } from 'lucide-react';
import { SettingsRow } from '@/components/SettingsPage';
import { localRequest } from '@/lib/local-api';
import { useLocale } from '../locale-provider';
import { notifySessionChange } from '../auth-client';

type Handoff = { userCode: string; verificationUrl: string };
type LoginStatus = { status: 'pending' | 'cancelled' | 'expired' | 'setup-required' | 'approved' };
export type Connection = {
  authenticated?: boolean; configured?: boolean; account?: string; accountId?: string;
  persistent?: boolean; reconnectRequired?: boolean; provider?: string | null; research?: boolean; user?: { pilotAccess?: boolean; spaces?: Project[] };
};
export type Project = { id: string; name: string };
type SyncProject = { project: string; enabled: boolean; state: string; message?: string; revision: number };
export type SyncInventory = {
  accountId: string; error?: string; projects: SyncProject[];
  cloudProjects: Array<{ projectId: string; revision: number; deleted?: boolean }>;
};
type Review = {
  accountId: string; totalBytes: number;
  projects: Array<{ projectId: string; snapshotSha256: string; unchanged: boolean; transferBytes: number; metadataBytes: number; missingAssets: unknown[] }>;
  cloudStorage: { limitBytes?: number; availableBytes?: number };
};

function bytes(value: number, locale: string) {
  const index = value < 1024 ? 0 : value < 1024 ** 2 ? 1 : value < 1024 ** 3 ? 2 : 3;
  return (value / 1024 ** index).toLocaleString(locale, { maximumFractionDigits: 2 }) + ' ' + ['B', 'KiB', 'MiB', 'GiB'][index];
}

export function DeviceConnection({ configured, reconnect, welcome = false }: { configured: boolean; reconnect?: boolean; welcome?: boolean }) {
  const { t } = useLocale();
  const [flow, setFlow] = useState<Handoff | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [setup, setSetup] = useState(false);
  const start = async () => {
    setBusy(true); setError(''); setSetup(false);
    const tab = window.open('about:blank', '_blank');
    try {
      if (tab) tab.opener = null;
      const next = await localRequest<Handoff>('cloud/google/start', 'POST');
      if (!/^https:\/\/phynitelab\.com\/auth\/device\?request=[A-Za-z0-9_-]{43}$/.test(next.verificationUrl) || !/^[A-Z0-9]{8}$/.test(next.userCode)) {
        throw new Error(t('Invalid verification link.', 'Tautan verifikasi tidak valid.'));
      }
      setFlow(next);
      if (tab && !tab.closed) tab.location.replace(next.verificationUrl);
    } catch (reason) {
      tab?.close();
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setBusy(false); }
  };
  const cancel = async () => {
    setBusy(true); setError('');
    try {
      await localRequest('cloud/google/cancel', 'POST', { userCode: flow?.userCode });
      setFlow(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      notifySessionChange();
    } finally { setBusy(false); }
  };
  useEffect(() => {
    if (!flow || busy) return;
    let active = true;
    let timer: number;
    const poll = async () => {
      try {
        const { status } = await localRequest<LoginStatus>('cloud/google/status', 'POST', { userCode: flow.userCode });
        if (!active) return;
        if (status === 'pending') { timer = window.setTimeout(poll, 3000); return; }
        setFlow(null);
        if (status === 'approved') notifySessionChange();
        else if (status === 'setup-required') setSetup(true);
        else if (status === 'expired') setError(t('The code expired. Connect again to get a new code.', 'Kode kedaluwarsa. Hubungkan lagi untuk mendapatkan kode baru.'));
      } catch (reason) {
        if (!active) return;
        setFlow(null);
        setError(reason instanceof Error ? reason.message : String(reason));
        notifySessionChange();
      }
    };
    timer = window.setTimeout(poll, 3000);
    return () => { active = false; window.clearTimeout(timer); };
  }, [flow, busy, t]);

  return <div className="local-cloud-login-card">
    {welcome && !flow && <p>{reconnect
      ? t('Approve this computer with your original account.', 'Setujui komputer ini dengan akun semula.')
      : t('Approve this computer in your browser.', 'Setujui komputer ini di browser.')}</p>}
    {!welcome && <header>
      <span className="local-cloud-login-mark"><Cloud size={18} aria-hidden="true" /></span>
      <div>
        <h3>{reconnect ? t('Reconnect this computer', 'Hubungkan ulang komputer ini') : t('Connect this computer', 'Hubungkan komputer ini')}</h3>
        <p>{reconnect ? t('Approve this computer with the same account, then review your monitoring choices.', 'Setujui komputer ini dengan akun yang sama, lalu tinjau pilihan pemantauan Anda.') : t('Approve this computer in your browser. Your files stay here.', 'Setujui komputer ini di browser. Berkas tetap di komputer Anda.')}</p>
      </div>
    </header>}
    <div className="local-settings-actions local-cloud-login-form">
      {flow ? <>
        <div className="local-device-code" role="status">
          <p>{t('Enter this code on phynitelab.com to approve this computer.', 'Masukkan kode ini di phynitelab.com untuk menyetujui komputer ini.')}</p>
          <code>{flow.userCode}</code>
          <p>{t('Waiting for approval… Keep this tab open.', 'Menunggu persetujuan… Biarkan tab ini terbuka.')}</p>
        </div>
        <a href={flow.verificationUrl} className="lab-button" target="_blank" rel="noopener noreferrer">{t('Open verification page', 'Buka halaman verifikasi')}<ExternalLink size={14} aria-hidden="true" /></a>
        <button className="lab-button" disabled={busy} onClick={() => void cancel()}>{t('Cancel', 'Batal')}</button>
      </> : <button className="lab-button lab-button-primary" disabled={busy || !configured} onClick={() => void start()}>
        {busy ? t('Connecting…', 'Menghubungkan…') : reconnect
          ? t('Reconnect to Phynite Lab', 'Hubungkan ulang ke Phynite Lab')
          : t('Connect to Phynite Lab', 'Hubungkan ke Phynite Lab')}
        {!busy && <ExternalLink size={14} aria-hidden="true" />}
      </button>}
    </div>
    {setup && <p role="status" className="local-cloud-login-note">
      <a href="https://research.phynitelab.com/" target="_blank" rel="noopener noreferrer">{t('Finish account setup in Phynite Lab', 'Selesaikan pengaturan akun di Phynite Lab')}</a>
      {t(' and reconnect here.', ' lalu hubungkan kembali di sini.')}
    </p>}
    {error && <p className="local-settings-error" role="alert">{error}</p>}
  </div>;
}

export function CloudSync({ accountId, account, projects, sync, busy, refresh, act }: {
  accountId: string; account: string; projects: Project[]; sync: SyncInventory; busy: boolean;
  refresh: () => Promise<void>; act: (path: string, method: string, body: unknown) => Promise<void>;
}) {
  const { t, intlLocale } = useLocale();
  const [selected, setSelected] = useState<string[]>([]);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const disabled = busy || saving;
  const states: Record<string, string> = {
    pending: t('Queued', 'Dalam antrean'), syncing: t('Syncing', 'Menyinkronkan'), synced: t('Synced', 'Tersinkron'),
    offline: t('Offline', 'Luring'), quota: t('Storage full', 'Penyimpanan penuh'), error: t('Sync failed', 'Sinkronisasi gagal'),
    conflict: t('Conflict', 'Konflik'), trashed: t('In Trash', 'Dalam sampah'),
  };
  const choices = projects.filter(project => selected.includes(project.id) && !sync.projects.some(row => row.project === project.id && row.enabled));
  const available = review?.cloudStorage.availableBytes;
  const overQuota = review !== null && available != null && review.totalBytes > available;
  const submit = async () => {
    setSaving(true); setError('');
    try {
      if (!review) {
        const next = await localRequest<Review>('sync/review', 'POST', { accountId, projects: choices.map(project => ({ projectId: project.id })) });
        if (next.accountId !== accountId) throw new Error(t('Account changed. Refresh and try again.', 'Akun berubah. Muat ulang dan coba lagi.'));
        setReview(next);
      } else {
        await localRequest('sync/confirm', 'POST', {
          accountId: review.accountId,
          projects: review.projects.map(({ projectId, snapshotSha256 }) => ({ projectId, confirmSha256: snapshotSha256 })),
        });
        setSelected([]); setReview(null);
        await refresh();
      }
    } catch (reason) {
      setReview(null);
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally { setSaving(false); }
  };
  const action = (project: string, path: string, choice?: string) => act('sync/' + encodeURIComponent(project) + '/' + path, 'POST', { accountId, choice });

  return <>
    {sync.error && <p role="alert" className="settings-group-content">{sync.error}</p>}
    {projects.map(project => {
      const state = sync.projects.find(item => item.project === project.id && item.enabled);
      const description = state
        ? [states[state.state] ?? state.state, t('Revision ', 'Revisi ') + state.revision, state.message].filter(Boolean).join(' · ')
        : t('Local only', 'Hanya lokal');
      return <SettingsRow key={project.id} title={project.name} description={description}>
        {state ? <div className="local-settings-actions">
          {state.state === 'conflict' && (['local', 'cloud', 'copy'] as const).map(choice =>
            <button key={choice} className="lab-button" disabled={disabled} onClick={() => void action(project.id, 'resolve', choice)}>
              {choice === 'local' ? t('Use local', 'Pakai lokal') : choice === 'cloud' ? t('Use cloud', 'Pakai cloud') : t('Keep a copy', 'Simpan salinan')}
            </button>)}
          <button className="lab-button" disabled={disabled} onClick={() => void action(project.id, 'disable')}>{t('Disable sync', 'Matikan sinkronisasi')}</button>
        </div> : <label className="local-sync-choice">
          <input type="checkbox" disabled={disabled || !!review} checked={selected.includes(project.id)}
            aria-label={t('Select ', 'Pilih ') + project.name}
            onChange={event => setSelected(event.currentTarget.checked ? [...selected, project.id] : selected.filter(id => id !== project.id))} />
          {t('Select', 'Pilih')}
        </label>}
      </SettingsRow>;
    })}
    {choices.length > 0 && !review && <div className="settings-group-content local-settings-actions">
      <button className="lab-button lab-button-primary" disabled={disabled} onClick={() => void submit()}>
        {saving ? t('Preparing…', 'Menyiapkan…') : t('Review selection', 'Tinjau pilihan') + ' (' + choices.length + ')'}
      </button>
      <button className="lab-button" disabled={disabled} onClick={() => setSelected([])}>{t('Clear selection', 'Batalkan pilihan')}</button>
    </div>}
    {review && <div className="local-settings-preview local-sync-review" role="region" aria-label={t('Review cloud upload', 'Tinjau unggahan cloud')}>
      <h3>{t('Sync to ', 'Sinkronkan ke ')}{account}</h3>
      <p>{t('Sync covers project settings, inputs, conversations and completed results. Future edits sync automatically. Local copies stay on this computer.', 'Sinkronisasi mencakup pengaturan proyek, input, percakapan, dan hasil yang selesai. Perubahan berikutnya disinkronkan otomatis. Salinan lokal tetap ada di komputer ini.')}</p>
      {review.projects.map(item => <div key={item.projectId}>
        <strong>{projects.find(project => project.id === item.projectId)?.name ?? item.projectId}</strong>
        {' · '}{item.unchanged ? t('Unchanged, no upload needed', 'Tidak berubah, tidak perlu diunggah') : bytes(item.transferBytes + item.metadataBytes, intlLocale)}
        {item.missingAssets.length > 0 && <p>{t('Restricted assets are excluded. Select them again on other devices.', 'Aset terbatas tidak diunggah. Pilih ulang pada perangkat lain.')}</p>}
      </div>)}
      {review.projects.length > 1 && <p>{t('Shared data counts once, under the first project that needs it.', 'Data bersama dihitung sekali pada proyek pertama yang membutuhkannya.')}</p>}
      <p>{t('Maximum upload ', 'Unggahan maksimum ')}{bytes(review.totalBytes, intlLocale)}{' · '}
        {available != null ? t('Available ', 'Tersedia ') + bytes(available, intlLocale) : t('Storage limit unavailable', 'Batas penyimpanan tidak tersedia')}
        {review.cloudStorage.limitBytes != null && t(' of ', ' dari ') + bytes(review.cloudStorage.limitBytes, intlLocale)}</p>
      {overQuota && <p role="alert">{t('Select fewer projects or free up cloud storage.', 'Pilih lebih sedikit proyek atau kosongkan ruang di cloud.')}</p>}
      <div className="local-settings-actions">
        <button className="lab-button lab-button-primary" disabled={disabled || overQuota} onClick={() => void submit()}>
          {saving ? t('Saving…', 'Menyimpan…') : review.totalBytes === 0 ? t('Resume sync', 'Lanjutkan sinkronisasi') : t('Enable sync and upload', 'Aktifkan sinkronisasi dan unggah')}
        </button>
        <button className="lab-button" disabled={disabled} onClick={() => setReview(null)}>{t('Back', 'Kembali')}</button>
      </div>
    </div>}
    {error && <p role="alert" className="settings-group-content local-settings-error">{error}</p>}
    {sync.cloudProjects.filter(project => project.deleted || !projects.some(local => local.id === project.projectId)).map(project =>
      <SettingsRow key={project.projectId} title={project.projectId} description={project.deleted ? t('In cloud Trash for up to 15 days.', 'Di sampah cloud hingga 15 hari.') : t('Cloud revision ', 'Revisi cloud ') + project.revision}>
        <button className="lab-button" disabled={disabled} onClick={() => void action(project.projectId, project.deleted ? 'restore' : 'download')}>
          {project.deleted ? t('Restore and sync', 'Pulihkan dan sinkronkan') : t('Download and sync', 'Unduh dan sinkronkan')}
        </button>
      </SettingsRow>)}
  </>;
}
