'use client';

import { ChevronDown, HardDrive, Timer } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { formatBytes, formatHours, type AccountComputeUsage, type AccountUsage } from '@/lib/account-api';
import { measuredStorageCapacity } from '@/lib/resource-usage-store';
import { displayDuration, recordedCpuSeconds } from '@/lib/usage-display';
import './resource-summary.css';

export function ComputeSummary({ usage }: { usage: AccountComputeUsage }) {
  const { intlLocale, t } = useLocale();
  const { compute } = usage;
  if (!compute.totalRuns) return <p className="resource-empty">
    <Timer aria-hidden size={16} />{t('No runs recorded yet.', 'Belum ada run yang tercatat.')}
  </p>;
  const cpu = recordedCpuSeconds(compute);
  const partialCpu = !!compute.unmeasuredCpuRuns;
  const partialSolver = (compute.reportedSolverRuns ?? 0) < compute.measuredRuns + compute.unmeasuredRuns;
  const partialWall = compute.unmeasuredRuns > 0;
  const metrics = [
    [t('Run time', 'Waktu run'), compute.measuredRuns ? displayDuration(compute.wallSeconds, intlLocale) : '—', partialWall],
    [t('CPU-hours', 'Jam CPU'), cpu === null ? '—' : formatHours(cpu, intlLocale), partialCpu],
    [t('Solver / analysis', 'Solver / analisis'), compute.reportedSolverRuns ? displayDuration(compute.reportedSolverSeconds, intlLocale) : '—', partialSolver],
    [t('Active jobs', 'Job aktif'), compute.activeRuns.toLocaleString(intlLocale), false],
  ] as const;

  return <div className="resource-compute">
    <dl className="resource-totals">{metrics.map(([label, value, partial]) => <div key={label}>
      <dt>{label}</dt><dd>{partial && value !== '—' && '≥ '}{value}</dd>
    </div>)}</dl>
    {(partialWall || partialCpu || partialSolver) && <p className="resource-note">
      {t('Some timing or CPU records are missing. Totals include measured jobs only.', 'Sebagian waktu atau alokasi CPU tidak tercatat. Total hanya mencakup job terukur.')}
    </p>}
    <details className="resource-disclosure">
      <summary>{t('How usage is measured', 'Cara pemakaian diukur')}<ChevronDown size={13} /></summary>
      <p>{t('Run time includes setup and uploads. CPU-hours multiply recorded time by allocated CPUs. Solvers report their own timing. See job receipts for Quanta charges.', 'Waktu run mencakup persiapan dan unggahan. Jam CPU mengalikan waktu tercatat dengan jumlah CPU yang dialokasikan. Solver melaporkan waktunya sendiri. Lihat biaya Quanta di rincian job.')}</p>
    </details>
  </div>;
}

export function StorageSummary({ usage, local, currentQuota, stale = false }: {
  usage: AccountUsage; local: boolean; currentQuota?: number; stale?: boolean;
}) {
  const { intlLocale, t } = useLocale();
  const { storage } = usage;
  const { quota, free } = measuredStorageCapacity(usage, currentQuota);
  const bytes = (value: number) => formatBytes(value, intlLocale);
  const project = storage.scope.startsWith('project');
  const reserved = storage.uploadReservedBytes;
  const labels = new Map([
    ['calculations', t('Calculation artifacts', 'Artefak kalkulasi')],
    ['trajectories', t('MD trajectories', 'Trajectory MD')],
    ['structures', t('Structures', 'Struktur')],
    ['research', t('Figures & datasets', 'Figur & dataset')],
    ['workspace', t('Workspace files', 'File workspace')],
    ['other', t('Other files', 'File lainnya')],
  ]);
  const categories = Object.entries(storage.categories).filter(([, value]) => value > 0);
  const partitioned = storage.bytes > 0 && categories.reduce((total, [, value]) => total + value, 0) === storage.bytes;
  const parts = categories.map(([key, value]) => {
    const name = labels.get(key) ?? key;
    const share = partitioned ? value / storage.bytes : 0;
    const percent = share && share < 0.001 ? '<0.1%' : share.toLocaleString(intlLocale, { style: 'percent', maximumFractionDigits: 1 });
    return { key, name, value, share, hint: [name, bytes(value), ...(partitioned ? [percent] : [])].join('  ') };
  });
  const empty = storage.complete && !storage.bytes && !storage.objects && !categories.length;
  const count = storage.objects.toLocaleString(intlLocale);
  const total = storage.complete ? bytes(storage.bytes) : storage.bytes ? '≥ ' + bytes(storage.bytes) : '—';
  const files = storage.complete ? count : storage.objects ? '≥ ' + count : '—';
  return <div className="resource-storage">
    {empty ? <p className="resource-empty"><HardDrive aria-hidden size={16} />{t('No project files yet.', 'Belum ada file proyek.')}</p> :
      <div className="resource-storage-heading"><strong>{total}</strong>
        <span>{files} {t(storage.objects === 1 ? 'file' : 'files', 'file')}</span>
      </div>}
    {!storage.complete && <p className="resource-note" role="status">
      {t('Partial inventory. Only measured files are included.', 'Inventaris parsial. Hanya file terukur yang dihitung.')}
    </p>}
    {partitioned && <div className="resource-segments" role="group" aria-label={t('Share of measured bytes', 'Porsi byte terukur')}>
      {parts.map(({ key, share, hint }) => <span key={key} data-category={key} style={{ width: share * 100 + '%' }}
        role="img" tabIndex={0} aria-label={hint} data-hint={hint} />)}
    </div>}
    {parts.length > 0 && <ul className="resource-breakdown">
      {parts.map(({ key, name, value, hint }) => <li key={key} data-category={key} data-hint={hint}>
        <i aria-hidden="true" /><span>{name}</span><strong>{bytes(value)}</strong>
      </li>)}
    </ul>}
    {!local && <dl className="resource-capacity">
      <div><dt>{t('Account quota', 'Kuota akun')}</dt><dd>{quota === undefined ? '—' : bytes(quota)}</dd></div>
      <div><dt>{t('Reserved uploads', 'Reservasi upload')}</dt><dd>{reserved === undefined ? '—' : bytes(reserved)}</dd></div>
      {!project && <div><dt>{t('Available capacity', 'Kapasitas tersedia')}</dt><dd>{stale || free === null ? '—' : bytes(free)}</dd></div>}
    </dl>}
    <details className="resource-disclosure">
      <summary>{t('Measurement details', 'Detail pengukuran')}<ChevronDown size={13} /></summary>
      <p>{local
        ? t('Includes saved project files only. Solver installations, logs and database metadata are excluded.', 'Hanya file proyek tersimpan yang dihitung. Instalasi solver, log, dan metadata basis data dikecualikan.')
        : t('Cloud usage excludes local files and database metadata. The quota is shared across projects.', 'Pemakaian cloud tidak mencakup file lokal dan metadata basis data. Kuota digunakan bersama oleh semua proyek.')}</p>
      <dl className="resource-capacity">
        <div><dt>{t('Files measured', 'File terukur')}</dt><dd>{count}</dd></div>
        <div><dt>{t('Inventory', 'Inventaris')}</dt><dd>{storage.complete ? t('Complete', 'Lengkap') : t('Partial', 'Parsial')}</dd></div>
        {!local && <div><dt>{t('Retained by Figure Lab', 'Disimpan oleh Figure Lab')}</dt><dd>{bytes(storage.researchRetainedBytes)}</dd></div>}
      </dl>
    </details>
  </div>;
}
