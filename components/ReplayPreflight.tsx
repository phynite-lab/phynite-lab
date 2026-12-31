'use client';

import { useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import { downloadBlob } from '@/lib/plot-download';
import { units, type Metric } from '@/lib/scientific-compare';
import { compareReplay, preflightReplay, type ReplayReport } from '@/lib/replay-preflight';

type Study = { file: File; report: ReplayReport };
type Receipt = ReturnType<typeof compareReplay>;

export function ReplayPreflight() {
  const { t } = useLocale();
  const [reference, setReference] = useState<Study>();
  const [rerun, setRerun] = useState<Study>();
  const [tolerance, setTolerance] = useState('');
  const [metric, setMetric] = useState<Exclude<Metric, 'energy'>>('tempK');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [receipt, setReceipt] = useState<Receipt>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const md = reference?.report.domain === 'md';
  const unit = units[md ? metric : 'energy'];

  function clear() { setError(''); setReceipt(undefined); }

  async function inspect(file: File | undefined, second: boolean, models?: File[]) {
    clear();
    if (!models) {
      setRerun(undefined);
      if (!second) { setReference(undefined); setTolerance(''); setStart(''); setEnd(''); }
    }
    if (!file) return;
    setBusy(true);
    try {
      const report = await preflightReplay(file, models);
      (second ? setRerun : setReference)({ file, report });
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t('Unable to check this ZIP.', 'ZIP ini tidak dapat diperiksa.'));
    } finally { setBusy(false); }
  }

  function compare() {
    if (!reference || !rerun) return;
    clear();
    try {
      setReceipt(compareReplay(reference.report, rerun.report, Number(tolerance),
        md ? { metric, fromPs: Number(start), toPs: Number(end) } : undefined));
    } catch (reason) { setError((reason as Error).message); }
  }

  function study(second: boolean, item?: Study) {
    const report = item?.report;
    const label = second ? t('Rerun ZIP', 'ZIP hasil ulang') : t('Study ZIP', 'ZIP studi');
    return <div className="replay-study">
      <label>{label}
        <input type="file" accept=".zip" disabled={busy} onChange={e => void inspect(e.target.files?.[0], second)} />
      </label>
      {report && <>
        <strong>{report.runId} · {report.domain.toUpperCase()} · {report.version}</strong>
        <span>{report.files} {t('file checksums matched', 'checksum berkas sesuai')} · {report.issues.length
          ? t('Review required', 'Perlu ditinjau') : t('Preflight checks passed', 'Pemeriksaan awal lulus')}</span>
        {report.issues.map(issue => <p key={issue}>{issue}</p>)}
        {report.energy && <span>{report.energy.value.toPrecision(9)} eV/atom</span>}
        {report.md && <span>{report.md.firstPs} – {report.md.lastPs} ps</span>}
        {report.domain === 'md' && !report.md && !report.issues.length && <span>
          {t('No thermodynamic samples for comparison.', 'Tidak ada sampel termodinamika untuk dibandingkan.')}</span>}
        {!!report.dependencies.length && <details>
          <summary>{t('Model checksums', 'Checksum model')}</summary>
          {report.dependencies.map(dep => <div key={dep.name}>
            {dep.name} · {dep.included ? t('Included', 'Tersedia') : dep.matched ? t('Verified locally', 'Terverifikasi lokal') : t('Missing', 'Tidak tersedia')}
            {' · '}<code>{dep.sha256}</code>
          </div>)}
        </details>}
        {report.dependencies.some(dep => !dep.included && !dep.matched) && <label>
          {t('Select all missing model files', 'Pilih semua berkas model yang belum ada')}
          <input type="file" multiple disabled={busy} aria-label={label + ' · ' + t('Local models', 'Model lokal')}
            onChange={e => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = '';
              if (files.length) void inspect(item?.file, second, files);
            }} />
        </label>}
      </>}
    </div>;
  }

  return <details className="replay-preflight">
    <summary>{t('Replay preflight', 'Verifikasi hasil ulang')}</summary>
    <p>{t('Check a study ZIP or compare it with a separate rerun. Files stay in this browser. No solver runs.',
      'Periksa ZIP studi atau bandingkan dengan hasil ulang. Berkas tetap di peramban. Solver tidak dijalankan.')}</p>
    <div className="replay-studies">
      {study(false, reference)}
      {(reference?.report.energy || reference?.report.md) && study(true, rerun)}
    </div>
    {busy && <p role="status">{t('Checking files and checksums…', 'Memeriksa berkas dan checksum…')}</p>}
    {rerun && !rerun.report.issues.length && (md ? !rerun.report.md : !rerun.report.energy)
      ? <p role="alert">{t('Choose a rerun with the same type of evidence.', 'Pilih hasil ulang dengan jenis bukti yang sama.')}</p>
      : rerun && !rerun.report.issues.length && <div className="compare-controls" onChange={clear}>
        {md && <>
          <label>{t('Sample mean', 'Rerata sampel')}
            <select value={metric} onChange={e => { setMetric(e.target.value as typeof metric); setTolerance(''); }}>
              <option value="tempK">{t('Temperature', 'Suhu')} (K)</option>
              <option value="pressureBar">{t('Pressure', 'Tekanan')} (bar)</option>
              <option value="potentialEnergyEv">{t('Potential energy', 'Energi potensial')} (eV)</option>
            </select>
          </label>
          <label>{t('From', 'Dari')} (ps)<input type="number" min="0" step="any" value={start} onChange={e => setStart(e.target.value)}/></label>
          <label>{t('To', 'Hingga')} (ps)<input type="number" min="0" step="any" value={end} onChange={e => setEnd(e.target.value)}/></label>
        </>}
        <label>{t('Tolerance', 'Toleransi')} ({unit})
          <input type="number" min="0" step="any" value={tolerance} onChange={e => setTolerance(e.target.value)} />
        </label>
        <button type="button" className="v6-button" disabled={busy || !tolerance || (md && (!start || !end))} onClick={compare}>
          {t('Compare rerun', 'Bandingkan hasil ulang')}</button>
      </div>}
    {error && <p role="alert">{error}</p>}
    {receipt && <div className="compare-controls">
      <span role="status">{receipt.reference.value.toPrecision(7)} → {receipt.rerun.value.toPrecision(7)} {receipt.unit}
        {' · '}Δ {receipt.delta.toPrecision(7)} {receipt.unit} · {receipt.withinTolerance
          ? t('Within tolerance', 'Dalam toleransi') : t('Outside tolerance', 'Di luar toleransi')}</span>
      <button type="button" className="v6-button" onClick={() => downloadBlob(
        new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' }), 'phynite-replay.json')}>
        {t('Save report', 'Simpan laporan')}</button>
    </div>}
    {reference && <p>{t('These checks establish internal consistency only. Authorship, equilibration and physical validity remain unverified.',
      'Pemeriksaan ini hanya menilai konsistensi internal. Kepengarangan, kesetimbangan dan validitas fisik belum diverifikasi.')}</p>}
  </details>;
}
