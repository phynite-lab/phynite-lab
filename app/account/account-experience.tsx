'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDownToLine, LogOut, RefreshCw } from 'lucide-react';
import { WorkspaceLoading } from '@/components/WorkspaceLoading';
import { SettingsPage, SettingsRow, SettingsSection } from '@/components/SettingsPage';
import { NotificationPreferencesPanel } from '@/components/NotificationPreferencesPanel';
import { hasUserProfile, signOut } from '../auth-client';
import { useAccountSettings } from '../use-account-settings';
import { confirmUnsavedSettings } from '../use-unsaved-settings';
import { useSession } from '../use-session';
import { useLabAccount } from '../use-lab-account';
import { useAccountUsage } from '../use-account-usage';
import { useAccountComputeUsage } from '../use-account-compute-usage';
import { useSettingsAnchor } from '../use-settings-anchor';
import { useLocale } from '../locale-provider';
import { accountLinks, localSetupDestination, legacyAccountDestination, type AccountSection } from '../account-navigation';
import { accountRequest, type AccountResponse } from '@/lib/account-api';
import { ANALYTICS_PREFERENCES_EVENT } from '@/lib/analytics-client';
import { ComputerSetup } from './computer-setup';
import { HpcClustersSection } from './hpc-clusters-section';
import { RecentCalculations } from './recent-calculations';
import { AppearanceForm, ProfileForm, SignInForm } from './profile-forms';
import { ComputeDefaults } from './compute-defaults';
import { ComputeSummary, StorageSummary } from '@/components/ResourceSummary';
import './usage.css';
import './identity.css';
import { SkillLibrary } from './skill-library';
import { ExternalSkills } from '@/components/ExternalSkills';
import { LocalSettings } from '../local/settings';
import { LocalNotificationPreferences } from '@/components/LocalNotificationPreferences';
import { KeyboardPreferencesPanel } from '@/components/KeyboardPreferencesPanel';
import { LocalComputeBudget } from '../local/compute-budget';

export function AccountExperience({ section: requested = 'profile' }: { section?: AccountSection }) {
  const { session, ready } = useSession();
  const local = session?.mode === 'local';
  const section = local && requested === 'profile' ? 'account' : requested;
  const { account, profile, setAccount, setProfile, loading, error, refresh } = useLabAccount(session?.user.id);
  const { settings, photo, email, photoOwner } = useAccountSettings(session, profile);
  const { t, intlLocale } = useLocale();
  const inventory = useAccountUsage(session?.user.id, section === 'storage');
  const compute = useAccountComputeUsage(session?.user.id, section === 'usage');
  const measurement = section === 'usage' ? compute : inventory;
  const showProfile = hasUserProfile(session) && (section === 'profile' || local && section === 'account');
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false), [confirmation, setConfirmation] = useState(false);
  const [signOutBusy, setSignOutBusy] = useState(false), [signOutError, setSignOutError] = useState('');
  useSettingsAnchor(Boolean(ready && session && (account || !showProfile)));
  useEffect(() => {
    if (section === 'privacy' && session?.mode === 'local') {
      const followLegacyLink = () => {
        const target = legacyAccountDestination(section, window.location.hash);
        if (target) window.location.replace(target.pathname + target.hash);
      };
      followLegacyLink();
      window.addEventListener('hashchange', followLegacyLink);
      return () => window.removeEventListener('hashchange', followLegacyLink);
    }
    if (requested !== 'profile' || !ready || !session) return;
    const legacy = window.location.hash.slice(1), alias = legacyAccountDestination(legacy, '', local ? 'local' : 'hosted');
    const target = alias ? alias.pathname + alias.hash : accountLinks.find(item => item.id === legacy)?.href;
    if (target && target !== '/account') window.location.replace(target);
  }, [section, requested, local, ready, session]);
  useEffect(() => {
    if (section !== 'compute' || session?.mode !== 'local') return;
    const redirectSetup = () => {
      const next = localSetupDestination(window.location.hash);
      if (next) window.location.replace(next);
    };
    redirectSetup();
    window.addEventListener('hashchange', redirectSetup);
    return () => window.removeEventListener('hashchange', redirectSetup);
  }, [section, session?.mode]);
  const revoke = async () => {
    setBusy(true); setConfirmation(false);
    try { setAccount((await accountRequest<AccountResponse>('/computer', 'DELETE')).account); setNotice(t('Computer disconnected. Its old credential no longer works.', 'Komputer diputus. Kredensial lamanya tidak berlaku lagi.')); }
    catch (failure) { setNotice(failure instanceof Error ? failure.message : t('Computer could not be disconnected.', 'Komputer belum dapat diputus.')); }
    finally { setBusy(false); }
  };
  const logout = async () => {
    if (!confirmUnsavedSettings()) return;
    setSignOutBusy(true); setSignOutError('');
    try { await signOut(); window.location.assign('/login'); }
    catch { setSignOutError(t('Could not log out. Try again.', 'Belum dapat keluar. Coba lagi.')); setSignOutBusy(false); }
  };
  const downloadUsage = () => {
    if (!compute.usage) return;
    const document = { reportType: 'usage-record-not-an-invoice', generatedAt: new Date().toISOString(), usage: compute.usage };
    const url = URL.createObjectURL(new Blob([JSON.stringify(document, null, 2)], { type: 'application/json' }));
    const anchor = window.document.createElement('a'); anchor.href = url; anchor.download = `phynite-usage-${compute.usage.measuredAt.slice(0, 10)}.json`; anchor.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  if (!ready || !session) return <WorkspaceLoading layout="page" label={t('Opening settings…', 'Membuka pengaturan…')} />;
  const sectionLink = accountLinks.find(item => item.id === section) ?? accountLinks[0];
  const descriptions: Record<AccountSection, [string, string]> = {
    profile: ['Your research identity and sign-in details.', 'Identitas riset dan informasi login Anda.'],
    compute: ['Set defaults for new jobs and connect your research hardware.', 'Atur default untuk job baru dan hubungkan perangkat riset Anda.'],
    usage: ['Review recorded run time, allocated CPU-hours, and job charges.', 'Periksa waktu run tercatat, jam CPU teralokasi, dan biaya job.'],
    storage: ['Track research files, capacity, and pending uploads.', 'Pantau file riset, kapasitas, dan upload tertunda.'],
    appearance: ['Customize this browser. Appearance and language stay on this device.', 'Sesuaikan browser ini. Tampilan dan bahasa hanya disimpan di perangkat ini.'],
    notifications: ['Choose which research updates you receive.', 'Pilih pembaruan riset yang Anda terima.'],
    keyboard: ['Customize shortcuts on this device. Changes stay in this browser.', 'Sesuaikan pintasan di perangkat ini. Perubahan hanya tersimpan di browser ini.'],
    skills: ['Manage skills in the local app.', 'Kelola skill di aplikasi lokal.'],
    'ai-agents': ['Manage these skills in the local app.', 'Kelola skill ini di aplikasi lokal.'],
    account: ['Manage the optional Phynite Cloud account connected to this workspace.', 'Kelola akun Phynite Cloud opsional yang terhubung ke workspace ini.'],
    privacy: ['Manage browser privacy and your current sign-in session.', 'Kelola privasi browser dan sesi login Anda saat ini.'],
  };
  const isUsage = section === 'usage' || section === 'storage';
  const compact = local && ['profile', 'account', 'ai-agents', 'skills', 'privacy'].includes(section);
  const layout = isUsage ? 'settings-page--resources' : compact ? 'settings-page--identity' : section === 'appearance' ? 'settings-page--appearance'
    : section === 'compute' && local ? 'settings-page--hardware' : undefined;
  return <SettingsPage className={layout} session={session}
    title={t(sectionLink.en, sectionLink.idn)}
    description={compact || isUsage ? '' : t(...descriptions[section])}
    actions={isUsage ? <div className="lab-actions">
      {section === 'usage' && <button type="button" className="lab-button" onClick={downloadUsage} disabled={!compute.usage}>
        <ArrowDownToLine size={14} />{t('Export usage', 'Ekspor pemakaian')}
      </button>}
      <button type="button" className="lab-button" disabled={measurement.loading} onClick={() => void measurement.refresh().catch(() => undefined)}>
        <RefreshCw size={14} />{measurement.loading ? t('Measuring…', 'Mengukur…') : measurement.error ? t('Retry', 'Coba lagi') : t('Refresh', 'Perbarui')}
      </button>
    </div> : section === 'profile' ? <Link className="lab-button" href="/profile">{t('View profile', 'Lihat profil')}</Link> : undefined}>
    {notice && <div className="settings-notice" role="status"><span>{notice}</span><button type="button" aria-label={t('Dismiss notification', 'Tutup pemberitahuan')} onClick={() => setNotice('')}>{t('Dismiss', 'Tutup')}</button></div>}
    {error && (showProfile || session.mode !== 'local' && section === 'compute') && <div className="settings-notice" role="alert"><span>{error}</span><button type="button" onClick={() => void refresh().catch(() => undefined)}>{t('Retry account', 'Muat ulang akun')}</button></div>}
    {showProfile && (account ? <>
      <ProfileForm key={photoOwner || session.user.id} settings={settings} exists={Boolean(profile)} localMode={local}
        connectedAccount={local ? email : undefined} research={session.cloud?.research ? { photo, owner: photoOwner } : undefined} onSaved={setProfile} onNotice={setNotice} />
      {!local && <SignInForm key={`login:${session.user.id}`} email={session.user.email} username={account.username ?? ''} onSaved={setAccount} />}
    </> : !error && <WorkspaceLoading label={t('Loading profile…', 'Memuat profil…')} />)}
    {section === 'appearance' && <AppearanceForm />}
    {section === 'notifications' && (session.mode === 'local' ? <LocalNotificationPreferences /> : <div id="notifications" tabIndex={-1} className="settings-panel-adapter settings-notifications"><NotificationPreferencesPanel /></div>)}
    {section === 'keyboard' && <KeyboardPreferencesPanel />}
    {section === 'account' && <>
      {local && <LocalSettings section="account" />}
      {(!local || !session.cloud?.research) && <AccountOverview session={session} />}
    </>}
    {isUsage && measurement.usage && <p className="usage-stamp">
      {t('Measured', 'Diukur')} <time dateTime={measurement.usage.measuredAt}>{new Date(measurement.usage.measuredAt).toLocaleString(intlLocale)}</time>
      {measurement.stale && !measurement.error && <span>{t('May have changed', 'Mungkin telah berubah')}</span>}
    </p>}
    {isUsage && measurement.error && <p className="settings-notice" role="alert">{measurement.usage
      ? t('Refresh failed. The last successful measurement remains visible.', 'Pembaruan gagal. Pengukuran terakhir masih ditampilkan.')
      : measurement.error}</p>}
    {isUsage && !measurement.usage && !measurement.error && <WorkspaceLoading label={t('Measuring usage…', 'Mengukur pemakaian…')} />}
    {section === 'storage' && <>
      {inventory.usage && <SettingsSection id={local ? 'local-storage' : 'cloud-storage'}
        title={local ? t('On this computer', 'Di komputer ini') : t('Cloud storage', 'Penyimpanan cloud')}
        actions={!local && <Link className="lab-button" href="/billing#payments">{t('Manage capacity', 'Kelola kapasitas')}</Link>}>
        <div className="settings-group-content">
          <StorageSummary usage={inventory.usage} local={local} currentQuota={account?.limits.researchBytes} stale={inventory.stale} />
        </div>
      </SettingsSection>}
      {local && <LocalSettings section="storage" />}
    </>}
    {section === 'usage' && compute.usage && <>
      <SettingsSection id="recorded-compute" title={local ? t('All local projects', 'Semua proyek lokal') : t('All projects', 'Semua proyek')}
        actions={<Link className="lab-button" href="/account/compute">{t('Compute settings', 'Pengaturan compute')}</Link>}>
        <div className="settings-group-content">
          {!compute.usage.compute.totalRuns && <span id="job-receipts" />}
          <ComputeSummary usage={compute.usage} />
        </div>
      </SettingsSection>
      {compute.usage.compute.totalRuns > 0 && <SettingsSection id="job-receipts" title={t('Jobs & receipts', 'Job & rincian biaya')}
        actions={!local && <Link className="lab-button" href="/billing">{t('Quanta & payments', 'Quanta & pembayaran')}</Link>}>
        <RecentCalculations key={session.user.id} measuredAt={compute.usage.measuredAt} />
      </SettingsSection>}
    </>}
    {section === 'compute' && session.mode === 'local' && <LocalComputeBudget />}
    {section === 'compute' && session.mode !== 'local' && <>
      {account ? <ComputeDefaults key={session.user.id} account={account} onSaved={setAccount} onNotice={setNotice} /> : !error && <WorkspaceLoading label={t('Loading compute…', 'Memuat compute…')} />}
      <SettingsSection id="your-computer" title={t('Your computer', 'Komputer Anda')} description={t('Connect your worker to run simulations on your own hardware.', 'Hubungkan worker untuk menjalankan simulasi pada perangkat Anda.')} actions={<span className="lab-tag" data-status={account?.computer.status}>{!account ? t('Loading', 'Memuat') : account.computer.status === 'connected' ? t('Connected', 'Terhubung') : account.computer.status === 'offline' ? 'Offline' : t('Not connected', 'Belum terhubung')}</span>}><div className="settings-group-content">
            <ComputerSetup enabled={Boolean(account?.computer.enabled)} available={Boolean(account?.localComputeAvailable)} connected={account?.computer.status === 'connected'} onApproved={refresh} />
            <div className="lab-actions"><button type="button" className="lab-button" disabled={loading} onClick={() => void refresh()}><RefreshCw size={14} />{t('Refresh connection', 'Perbarui koneksi')}</button></div>
            {account?.computer.lastSeenAt && <p className="lab-caption">{t('Last seen', 'Terakhir terlihat')} {new Date(account.computer.lastSeenAt).toLocaleString(intlLocale)}.</p>}
            {account?.computer.enabled && <div className="lab-computer-footer"><p>{t('Disconnecting revokes this worker credential. Queued jobs remain in your account.', 'Memutus koneksi mencabut kredensial worker ini. Job dalam antrean tetap ada di akun Anda.')}</p><button type="button" className="lab-button lab-button-danger" disabled={busy} onClick={() => setConfirmation(true)}>{t('Disconnect computer', 'Putuskan komputer')}</button></div>}
            {confirmation && <div className="lab-confirmation" role="alertdialog" aria-modal="false" aria-labelledby="computer-confirm-title"><h3 id="computer-confirm-title">{t('Disconnect this computer?', 'Putuskan komputer ini?')}</h3><p>{t('Finish or cancel active jobs first. Your saved projects and results remain in your account.', 'Selesaikan atau batalkan job aktif terlebih dahulu. Project dan hasil tersimpan tetap ada di akun Anda.')}</p><div className="lab-actions"><button autoFocus type="button" className="lab-button" onClick={() => setConfirmation(false)}>{t('Keep connection', 'Pertahankan koneksi')}</button><button type="button" className="lab-button lab-button-danger" onClick={() => void revoke()}>{t('Disconnect', 'Putuskan')}</button></div></div>}      </div></SettingsSection>
    </>}
    {section === 'compute' && <SettingsSection id="hpc-clusters" title={t('Remote hosts', 'Host jarak jauh')} description={session.mode === 'local' ? undefined : t('Hosted Phynite does not store SSH profiles. Open the local application to use HPC clusters.', 'Phynite hosted tidak menyimpan profil SSH. Buka aplikasi lokal untuk memakai kluster HPC.')}><div className="settings-group-content"><HpcClustersSection localMode={session.mode === 'local'} /></div></SettingsSection>}
    {section === 'ai-agents' && local && <ExternalSkills />}
    {section === 'skills' && local && <SkillLibrary />}
    {section === 'privacy' && <>
      {session.mode === 'local' ? <SettingsSection id="privacy" title={t('Local privacy', 'Privasi lokal')} description={t('Local analytics are disabled. You choose what to share with Phynite Cloud.', 'Analitik lokal dinonaktifkan. Anda memilih apa yang dibagikan ke Phynite Cloud.')}><SettingsRow title="Analytics"><span>{t('Disabled', 'Dinonaktifkan')}</span></SettingsRow></SettingsSection> : <SettingsSection id="privacy" title={t('Browser privacy', 'Privasi browser')} description={t('These choices apply immediately to this browser, including the workspace.', 'Pilihan ini langsung berlaku pada browser ini, termasuk workspace.')}><SettingsRow title={t('Cookies & analytics', 'Cookie & analytics')} description={t('Review or change your consent.', 'Periksa atau ubah persetujuan Anda.')}><button type="button" className="lab-button" data-cookie-preferences onClick={() => window.dispatchEvent(new Event(ANALYTICS_PREFERENCES_EVENT))}>{t('Manage preferences', 'Kelola preferensi')}</button></SettingsRow></SettingsSection>}
      {local ? <SettingsSection id="current-session" title={t('Session', 'Sesi')}>
        <SettingsRow title={session.cloud?.research ? t('Connected computer', 'Komputer terhubung') : t('Local workspace', 'Workspace lokal')}
          description={session.cloud?.research ? t('Signing out locks this workspace and pauses monitoring.', 'Keluar akan mengunci workspace dan menjeda pemantauan.') : t('Local work is available offline.', 'Anda dapat bekerja secara luring.')}>
          <Link className="lab-button" href="/account">{t('Open account', 'Buka akun')}</Link>
        </SettingsRow>
      </SettingsSection> : <SettingsSection id="current-session" title={t('Current session', 'Sesi saat ini')} description={`${t('Signed in as', 'Masuk sebagai')} ${session.user.email}`}><SettingsRow title={t('Sign out of this browser', 'Keluar dari browser ini')} description={t('Saved projects and completed results remain in your account.', 'Project tersimpan dan hasil yang selesai tetap ada di akun Anda.')}><button type="button" className="lab-button" disabled={signOutBusy} onClick={() => void logout()}><LogOut size={14} />{signOutBusy ? t('Signing out…', 'Keluar…') : t('Sign out', 'Keluar')}</button></SettingsRow></SettingsSection>}
      {signOutError && session.mode !== 'local' && <p className="settings-notice" role="alert">{signOutError}</p>}
    </>}
  </SettingsPage>;
}

function AccountOverview({ session }: { session: NonNullable<ReturnType<typeof useSession>['session']> }) {
  const { t } = useLocale();
  const local = session.mode === 'local';
  return <>
    {!local && <SettingsSection id="account-identity" title={t('Phynite account', 'Akun Phynite')}>
      <SettingsRow title={t('Signed-in account', 'Akun yang sedang masuk')} description={session.user.email}>
        <Link className="lab-button" href="/account/privacy#current-session">{t('Security & session', 'Keamanan & sesi')}</Link>
      </SettingsRow>
    </SettingsSection>}
    <SettingsSection id="account-billing" title={t('Billing', 'Tagihan')}>
      <SettingsRow title={t('Quanta and storage', 'Quanta dan penyimpanan')}>
        <a className="lab-button" href={local ? 'https://phynitelab.com/billing' : '/billing'} target="_blank" rel="noreferrer">
          {t('Open billing', 'Buka tagihan')}
        </a>
      </SettingsRow>
    </SettingsSection>
  </>;
}
