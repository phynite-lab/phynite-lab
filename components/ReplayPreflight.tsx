'use client';

import { useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import { compareReplay, preflightReplay, type ReplayReport } from '@/lib/replay-preflight';

export function ReplayPreflight() {
  const { t } = useLocale();
  const [reference, setReference] = useState<ReplayReport>();
  const [rerun, setRerun] = useState<ReplayReport>();
  const [tolerance, setTolerance] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function inspect(file: File | undefined, second: boolean) {
    setError('');
    setRerun(undefined);
    if (!second) { setReference(undefined); setTolerance(''); }
    if (!file) return;
    setBusy(true);
    try {
      const report = await preflightReplay(file);
      if (second) setRerun(report);
      else setReference(report);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Unable to check this ZIP.', 'ZIP ini tidak dapat diperiksa.'));
    } finally { setBusy(false); }
  }

  function agreement() {
    if (!reference || !rerun || !tolerance) return null;
    try {
      const result = compareReplay(reference, rerun, Number(tolerance));
      return <p role="status">Δ {result.delta.toPrecision(7)} {result.unit} · {result.withinTolerance
        ? t('Within tolerance', 'Dalam toleransi') : t('Outside tolerance', 'Di luar toleransi')}</p>;
    } catch (reason) { return <p role="alert">{(reason as Error).message}</p>; }
  }

  return <details className="mt-4 border-t border-[var(--v6-line)] pt-3">
    <summary className="cursor-pointer font-medium">{t('Replay preflight', 'Pemeriksaan sebelum pemutaran ulang')}</summary>
    <p className="my-2">{t('Check a downloaded study ZIP in this browser. Files stay local. No solver runs or files are written.',
      'Periksa ZIP studi di peramban ini. Berkas tetap lokal. Solver tidak dijalankan dan berkas tidak ditulis.')}</p>
    <div className="flex flex-wrap gap-3">
      <label className="grid gap-1">{t('Study ZIP', 'ZIP studi')}
        <input className="max-w-full text-xs" type="file" accept=".zip" disabled={busy} onChange={e => void inspect(e.target.files?.[0], false)} />
      </label>
      {reference?.energy && <label className="grid gap-1">{t('Rerun ZIP (optional)', 'ZIP hasil ulang (opsional)')}
        <input className="max-w-full text-xs" type="file" accept=".zip" disabled={busy} onChange={e => void inspect(e.target.files?.[0], true)} />
      </label>}
    </div>
    {busy && <p role="status">{t('Checking files and checksums…', 'Memeriksa berkas dan checksum…')}</p>}
    {error && <p role="alert">{error}</p>}
    {[reference, rerun].map((report, i) => report && <div className="my-3 grid gap-1 break-words" key={i}>
      <strong>{report.runId} · {report.domain.toUpperCase()} · {report.version}</strong>
      <span>{report.files} {t('file checksums matched', 'checksum berkas sesuai')} · {report.issues.length
        ? t('Review required', 'Perlu ditinjau') : t('Preflight checks passed', 'Pemeriksaan awal lulus')}</span>
      {report.issues.map(issue => <p key={issue}>{issue}</p>)}
      {report.energy && <span>{report.energy.value.toPrecision(9)} eV/atom</span>}
      {!!report.dependencies.length && <details>
        <summary>{t('Model checksums', 'Checksum model')}</summary>
        {report.dependencies.map(dep => <div className="break-all" key={dep.name}>
          {dep.name} · {dep.included ? t('Included', 'Tersedia') : t('Missing', 'Tidak tersedia')} · <code>{dep.sha256}</code>
        </div>)}
      </details>}
    </div>)}
    {rerun?.energy && <div className="compare-controls"><label>{t('Tolerance', 'Toleransi')} (eV/atom)
      <input type="number" min="0" step="any" value={tolerance} onChange={e => setTolerance(e.target.value)} />
    </label>{agreement()}</div>}
    {reference && <p>{t('These checks establish internal consistency only. Authorship and physical validity remain unverified.',
      'Pemeriksaan ini hanya menilai konsistensi internal. Kepengarangan dan validitas fisik belum diverifikasi.')}</p>}
  </details>;
}
