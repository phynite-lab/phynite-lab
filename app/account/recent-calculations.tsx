'use client';
import { WorkspaceLoading } from '@/components/WorkspaceLoading';

import { useEffect, useId, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { accountRequest, type AccountUsage, type AccountUsageRun } from '@/lib/account-api';
import { displayDuration, displayQuanta, measuredComputeSeconds, recordedRunSeconds } from '@/lib/usage-display';
import { computeCapacityLabel } from '@/lib/compute-selection';
import { useLocale } from '../locale-provider';

export type CalculationPage = { runs: AccountUsage['recentRuns']; total: number; nextCursor: string | null };

function Receipt({ run }: { run: AccountUsageRun }) {
  const { t, intlLocale } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const timestamp = run.createdAt;
  const date = timestamp && Number.isFinite(Date.parse(timestamp)) ? new Date(timestamp) : null;
  const requested = [
    run.vcpus && Number.isFinite(run.vcpus) && run.vcpus > 0 ? run.vcpus.toLocaleString(intlLocale) + ' vCPU' : '',
    run.memoryMiB && Number.isFinite(run.memoryMiB) && run.memoryMiB > 0 ? (run.memoryMiB / 1024).toLocaleString(intlLocale) + ' GiB RAM' : '',
  ].filter(Boolean).join(' / ') || '—';
  const target = run.computeTarget === 'personal' ? t('Your computer', 'Komputer Anda')
    : run.computeTarget === 'shared' ? 'Phynite Cloud' : run.computeTarget === 'hpc' ? 'HPC' : '—';
  const elapsed = displayDuration(recordedRunSeconds(run), intlLocale);
  const details = [
    [t('Type', 'Jenis'), run.calculationType],
    [t('Created', 'Dibuat'), date?.toLocaleString(intlLocale, { dateStyle: 'medium', timeStyle: 'long' }) ?? '—'],
    [t('Target', 'Tujuan'), target],
    [t('Requested', 'Diminta'), requested],
    [t('Worker', 'Worker'), computeCapacityLabel({ vcpus: run.effectiveVcpus, memoryMiB: run.effectiveMemoryMiB }, intlLocale) ?? '—'],
    [t('Run time', 'Waktu run'), elapsed],
    [t('Compute time', 'Waktu compute'), displayDuration(measuredComputeSeconds(run), intlLocale)],
    [t('Net charge', 'Biaya neto'), displayQuanta(run.chargedQuanta, intlLocale)],
    [t('Refund', 'Refund'), displayQuanta(run.refundedQuanta, intlLocale)],
    ...(run.cloudMode ? [[t('Funding', 'Pendanaan'), run.cloudMode === 'paid' ? 'Quanta' : run.cloudMode === 'pilot' ? t('Pilot grant', 'Grant pilot') : run.cloudMode]] : []),
  ];
  return <>
    <tr className="receipt-entry">
      <th scope="row"><button type="button" aria-expanded={expanded} aria-controls={id} onClick={() => setExpanded(!expanded)}>
        <ChevronDown size={13} aria-hidden /><span title={run.name}>{run.name}</span>
      </button></th>
      <td className="receipt-date">{date ? <time dateTime={timestamp}>{date.toLocaleDateString(intlLocale, { dateStyle: 'medium' })}</time> : '—'}</td>
      <td>{run.status.toLowerCase().replaceAll('_', ' ')}</td>
      <td className="receipt-time">{elapsed}</td>
      <td>{displayQuanta(run.chargedQuanta, intlLocale)}</td>
    </tr>
    <tr id={id} hidden={!expanded}><td colSpan={5}>
      <dl className="receipt-detail">{details.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
    </td></tr>
  </>;
}

export function RecentCalculations({ measuredAt }: { measuredAt: string }) {
  const { t } = useLocale();
  const [cursors, setCursors] = useState(['']);
  const [page, setPage] = useState<CalculationPage | null>(null);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [retry, setRetry] = useState(0);
  const cursor = cursors[cursors.length - 1];
  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled) { setLoading(true); setError(false); } });
    void accountRequest<CalculationPage>(`/calculations?limit=6&cursor=${encodeURIComponent(cursor)}`).then(result => { if (!cancelled) setPage(result); }).catch(() => { if (!cancelled) setError(true); }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [cursor, measuredAt, retry]);
  return <div aria-busy={loading}>{error ? <div className="lab-notice" role="alert">{t('Calculation records could not be loaded.', 'Catatan kalkulasi belum dapat dimuat.')}<button className="lab-button" onClick={() => setRetry(value => value + 1)}>{t('Retry', 'Coba lagi')}</button></div> : loading ? <WorkspaceLoading layout="list" label={t('Loading calculations…', 'Memuat kalkulasi…')} /> : page?.runs.length ? <>
    <table className="receipt-table" aria-label={t('Job usage records', 'Catatan pemakaian job')}>
      <thead><tr>
        <th scope="col">{t('Job', 'Job')}</th>
        <th scope="col" className="receipt-date">{t('Created', 'Dibuat')}</th>
        <th scope="col">Status</th>
        <th scope="col" className="receipt-time">{t('Run time', 'Waktu run')}</th>
        <th scope="col">{t('Net charge', 'Biaya neto')}</th>
      </tr></thead>
      <tbody>{page.runs.map(run => <Receipt key={run.id} run={run} />)}</tbody>
    </table>
    {(page.nextCursor || cursors.length > 1) && <div className="account-pagination">
      <span>{(cursors.length - 1) * 6 + 1}–{(cursors.length - 1) * 6 + page.runs.length} {t('of', 'dari')} {page.total}</span>
      <div>
        <button className="lab-button" disabled={cursors.length === 1} onClick={() => setCursors(current => current.slice(0, -1))}>
          <ChevronLeft size={15} />{t('Previous', 'Sebelumnya')}
        </button>
        <button className="lab-button" disabled={!page.nextCursor} onClick={() => { if (page.nextCursor) setCursors(current => [...current, page.nextCursor!]); }}>
          {t('Next', 'Berikutnya')}<ChevronRight size={15} />
        </button>
      </div>
    </div>}
  </> : <div className="settings-group-content">{t('No receipts yet.', 'Belum ada rincian biaya.')}</div>}</div>;
}
