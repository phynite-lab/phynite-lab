'use client';

import { useLocale } from '@/app/locale-provider';
import { activityPhase, type Dispatch } from '@/lib/scheduler-reading';
import './scheduler-history.css';

export function statusLabel(status:string, t:(en:string,id:string)=>string) {
  const labels:Record<string,string> = {
    RUNNING:t('Running','Berjalan'), QUEUED:t('Queued','Dalam antrean'), PREPARING:t('Preparing','Menyiapkan'),
    FAILED:t('Failed','Gagal'), CANCELLED:t('Cancelled','Dibatalkan'), CANCEL_REQUESTED:t('Cancelling','Membatalkan'),
    COMPLETED:t('Completed','Selesai'), HELD:t('On hold','Ditahan'), AWAITING:t('Awaiting status','Menunggu status'),
    VERIFYING:t('Verifying','Memeriksa'), REVIEW:t('Check exit','Periksa hasil'), UNKNOWN:t('Unknown','Tidak diketahui'),
    STALE:t('Stale status','Status lama'), FINISHING:t('Finishing','Menyelesaikan'),
  };
  return labels[status] ?? status;
}

export function schedulerName(value:Dispatch['scheduler']) {
  return value === 'pbs' ? 'OpenPBS' : value === 'slurm' ? 'Slurm' : '';
}

export function SchedulerHistory({ run, asOf }: {run:Dispatch & {status:string}; asOf?:string}) {
  const {t,intlLocale} = useLocale();
  const current = run.schedulerStatus;
  if (!run.scheduler || !current) return null;
  const phase = activityPhase(run,asOf);
  const reason = current.reason;
  const explanation = {
    resources:t('Waiting for resources','Menunggu sumber daya'),
    priority:t('Waiting for priority','Menunggu prioritas'),
    dependency:t('Check dependencies','Periksa dependensi'),
    hold:t('Held by user or administrator','Ditahan pengguna atau admin'),
    reservation:t('Waiting for reservation','Menunggu reservasi'),
    'time-limit':t('Check wall-time limit','Periksa batas waktu'),
    'node-limit':t('Check node limit','Periksa batas node'),
    'partition-down':t('Partition unavailable','Partisi tidak tersedia'),
    'begin-time':t('Waiting for scheduled start','Menunggu jadwal mulai'),
    account:t('Check allocation account','Periksa akun alokasi'),
    policy:t('Check allocation limits','Periksa batas alokasi'),
  };
  const format = (date:string) => new Date(date).toLocaleString(intlLocale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',timeZone:'UTC',timeZoneName:'short'});
  return <section className="scheduler-history" aria-label={t('Scheduler history','Riwayat penjadwal')}>
    <div><strong>{schedulerName(run.scheduler)} · {current.jobId}</strong><span>{current.state}
      {current.exitCode && ' · exit ' + current.exitCode}</span></div>
    <small>{t('Last check','Terakhir diperiksa')} <time dateTime={current.observedAt}>{format(current.observedAt)}</time></small>
    {run.verification && <div>
      <span>{t('Files', 'Berkas')} · {run.verification === 'COLLECTING' ? t('Downloading','Mengunduh')
        : run.verification === 'TRANSFER_REVIEW' ? t('Check transfer','Periksa transfer') : t('Verified','Terverifikasi')}</span>
      <span>{t('Results','Hasil')} · {run.verification === 'VERIFIED' && run.status === 'COMPLETED'
        ? t('Verified','Terverifikasi') : run.verification === 'SCIENCE_REVIEW' ? t('Check output', 'Periksa output') : t('Unverified','Belum terverifikasi')}</span>
    </div>}
    {phase === 'STALE' || phase === 'UNKNOWN'
      ? <p>{t('Check the original job on the cluster before submitting again.', 'Cek job asli di kluster sebelum mengirim ulang.')}</p>
      : phase === 'VERIFYING' ? <p>{t('Waiting for artifact and convergence checks.', 'Menunggu verifikasi artefak dan konvergensi.')}</p>
      : reason && run.status === 'RUNNING' && <p>{explanation[reason]}</p>}
    {current.history.length > 1 && <details>
      <summary>{t('Recent transitions','Perubahan terakhir')} · {current.history.length}</summary>
      <ol>{current.history.map((event,index)=><li key={index}>
        <time dateTime={event.at}>{format(event.at)}</time>
        <span>{event.state}{event.reason && ' · ' + explanation[event.reason]}{event.exitCode && ' · exit ' + event.exitCode}</span>
      </li>)}</ol>
    </details>}
  </section>;
}
