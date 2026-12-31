'use client';

import Link from 'next/link';
import { useLocale } from '../locale-provider';
import { SettingsSection } from '@/components/SettingsPage';
import type { AccountComputeUsage } from '@/lib/account-api';
import { displayDuration, recordedRunSeconds } from '@/lib/usage-display';

export function ComputeMetrics({ usage }: { usage: AccountComputeUsage }) {
  const { t, intlLocale } = useLocale();
  const compute = usage.compute;
  const wall = compute.measuredRuns > 0 || compute.totalRuns === 0 ? displayDuration(compute.wallSeconds, intlLocale) : '—';
  const metrics = [
    [t('Saved jobs', 'Job tersimpan'), compute.totalRuns.toLocaleString(intlLocale)],
    [t('Completed', 'Selesai'), compute.completedRuns.toLocaleString(intlLocale)],
    [t('Active at measurement', 'Aktif saat pengukuran'), compute.activeRuns.toLocaleString(intlLocale)],
    [t('Recorded run time', 'Waktu run tercatat'), wall],
  ];
  return <><dl className="settings-metrics">{metrics.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {compute.unmeasuredRuns > 0 && <p className="lab-caption">{compute.unmeasuredRuns.toLocaleString(intlLocale)} {t('jobs have incomplete timing and are excluded from recorded run time.', 'job memiliki catatan waktu tidak lengkap dan tidak dihitung dalam waktu run tercatat.')}</p>}
  </>;
}

export function ProfileRecentRuns({ usage }: { usage: AccountComputeUsage }) {
  const { t, intlLocale } = useLocale();
  return <SettingsSection title={t('Recent jobs', 'Job terbaru')} description={t('Your five most recent saved jobs.', 'Lima job tersimpan terbaru Anda.')} actions={<Link className="lab-text-link" href="/account/usage">{t('View usage', 'Lihat pemakaian')} →</Link>}>
    {usage.recentRuns.length ? <ul className="settings-recent-runs">{usage.recentRuns.slice(0, 5).map(run => <li key={run.id}><div><strong>{run.name}</strong><span>{run.calculationType} · {run.createdAt ? new Date(run.createdAt).toLocaleDateString(intlLocale) : '—'}</span></div><div><span className="lab-tag">{run.status.toLowerCase().replaceAll('_', ' ')}</span><small>{displayDuration(recordedRunSeconds(run), intlLocale)}</small></div></li>)}</ul> : <p className="settings-empty">{t('No saved jobs yet. Your research runs will appear here.', 'Belum ada job tersimpan. Run riset Anda akan tampil di sini.')}</p>}
  </SettingsSection>;
}
