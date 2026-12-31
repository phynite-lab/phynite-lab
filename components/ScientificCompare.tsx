'use client';

import { useEffect, useRef, useState } from 'react';
import type { StudyRecord } from './StudyAutomation';
import { publicationReport } from '@/lib/paper-evidence';
import { useProjectLedger } from './useProjectLedger';
import { ReplayPreflight } from './ReplayPreflight';
import { useCanvasWorkspace } from './CanvasWorkspace';
import { localRequest } from '@/lib/local-api';
import { useLocale } from '@/app/locale-provider';
import { diagnosticMessages, compareSamples, replicaEstimate, units, type Metric, type Sample, type Selection } from '@/lib/scientific-compare';
import { readSample, type RunCandidate } from '@/lib/study-samples';
import type { ProjectWorkflow, WorkflowAttempt } from '@/lib/project-workflow';

function download(filename:string, text:string, type:string) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}

function csv(value:unknown) {
  const text = String(value ?? '');
  return '"' + (typeof value === 'string' && /^[\s=+@-]/.test(text) ? "'" : '') + text.replaceAll('"', '""') + '"';
}

export function ScientificCompare({ graph, attempts, initialMd, initialStudy, plans }: { plans?:StudyRecord[]; graph: ProjectWorkflow; attempts:WorkflowAttempt[]; initialMd:boolean; initialStudy?:{ id:string; name:string } }) {
  const { t } = useLocale();
  const { projects, spaces } = useCanvasWorkspace();
  const assignment = projects.find(item => item.id === graph.projectId);
  const team = spaces.find(space => space.id === assignment?.workspace);
  const linked = initialStudy && plans?.find(plan=>plan.study===initialStudy.id && plan.replication);
  const [filter, setFilter] = useState(initialStudy);
  const [notice, setNotice] = useState<{ key:string; message:string }>();
  const [metric, setMetric] = useState<Metric>(linked?.spec.metric ?? (initialMd ? 'tempK' : 'energy'));
  const [start, setStart] = useState(String(linked?.spec.windowPs?.[0] ?? '')), [end, setEnd] = useState(String(linked?.spec.windowPs?.[1] ?? ''));
  const [tolerance, setTolerance] = useState(String(linked?.spec.tolerance ?? ''));
  const [selected, setSelected] = useState<string[]>([]);
  const [baseline, setBaseline] = useState('');
  const [result, setResult] = useState<{ key:string; rows:Sample[] }>();
  const [loading, setLoading] = useState(false);
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const qe = metric === 'energy';
  const nodes = new Map(graph.nodes.map(node => [node.id,node]));
  const candidates: RunCandidate[] = [];
  const seen = new Set<string>();
  for (const attempt of attempts) {
    if (filter && attempt.executedNode?.study?.id !== filter.id) continue;
    const node = attempt.executedNode ?? nodes.get(attempt.nodeId);
    if (!node || node.kind !== (qe ? 'scf' : 'md') || !attempt.jobId || seen.has(attempt.jobId)) continue;
    seen.add(attempt.jobId);
    // Older backends omit execution metadata. Do not infer a study axis from a mutable draft.
    const meta = attempt.executedNode?.study;
    candidates.push({ id:attempt.jobId, attempt, label:node.name, axis:meta?.parameter ?? '', studyId:meta?.id ?? 'manual' });
  }
  // A study follows the authored sweep, regardless of scheduler or node ID
  // order. Only the immutable attempt may supply it. Ties keep recency order.
  if (filter) candidates.sort((left, right) =>
    (left.attempt.executedNode?.study?.caseIndex ?? 32) - (right.attempt.executedNode?.study?.caseIndex ?? 32));
  // Include direct/older jobs even if their Canvas run is no longer on the
  // first page. They carry no study axis and must pass exact-input checks.
  const ledger = useProjectLedger(filter ? '' : graph.projectId,false);
  for (const run of ledger.data?.runs ?? []) {
    if (seen.has(run.id) || (qe ? run.kind !== 'CALCULATION' || run.calculationType !== 'Total energy'
      : run.kind !== 'MD_SIMULATION')) continue;
    const status = run.status.toLowerCase();
    if (status !== 'completed' && status !== 'failed' && status !== 'cancelled' && status !== 'blocked') continue;
    seen.add(run.id);
    candidates.push({id:run.id, label:run.name || run.calculationType || 'MD', axis:'',studyId:'manual',
      attempt:{jobId:run.id, jobKind:run.kind, status,error:run.failureReason ?? undefined}});
  }
  const completed = candidates.filter(row => row.attempt.status === 'completed' && !row.attempt.outdated).map(row => row.id);
  const allCompleted = selected.length === completed.length && completed.every(id=>selected.includes(id));
  const chosen = candidates.filter(row => selected.includes(row.id));
  const studyId = chosen.length && chosen.every(row => row.studyId === chosen[0].studyId && row.axis === chosen[0].axis) ? chosen[0].studyId : 'manual';
  const key = JSON.stringify([graph.projectId, metric, studyId, start, end, chosen.map(({ id, attempt, axis }) => [id,attempt.status,attempt.outdated,axis,attempt.executedNode?.study])]);
  const validWindow = qe || !!start && !!end && Number(start) >= 0 && Number(end) > Number(start) && Number.isFinite(Number(end));
  const valid = validWindow && chosen.length >= 2 && chosen.length <= 32 && chosen.some(row => row.id === baseline)
    && Number.isFinite(Number(tolerance)) && Number(tolerance) > 0;
  const samples = valid && result?.key === key ? result.rows : null;
  const selection:Selection = { projectId:graph.projectId, metric, tolerance:Number(tolerance), studyId, baselineId:baseline,
    ...(!qe && {windowPs:{from:Number(start),to:Number(end)}}) };
  const data = samples && compareSamples(selection, samples);
  const estimate = !qe && samples && replicaEstimate(samples);
  const studyAxis = studyId === 'manual' ? '' : chosen[0]?.axis;
  const max = Math.max(Number(tolerance), ...data?.runs.map(row => Math.abs(row.delta ?? 0)) ?? []);
  const measure = async () => {
    if (loading || !valid) return;
    const abort = new AbortController();
    controller.current = abort;
    setLoading(true);
    setNotice(undefined);
    setResult(undefined);
    try {
      const rows:Sample[] = [];
      // Read sequentially to bound memory for long MD trajectories.
      for (const candidate of chosen) {
        if (abort.signal.aborted) return;
        const axis = studyId === 'manual' ? '' : candidate.axis;
        rows.push(await readSample(graph, { ...candidate, axis }, metric, Number(start), Number(end), abort.signal));
      }
      if (abort.signal.aborted) return;
      setResult({ key, rows });
      // Only a deliberate Compare can add a tolerance or window mean.
      // Editing filters, replaying a study or typing a value never publishes.
      if (team) await recordComparison(compareSamples(selection, rows), rows, abort.signal);
    } finally { if (!abort.signal.aborted) setLoading(false); }
  };
  const shareKey = JSON.stringify([team?.id, key, baseline, tolerance]);
  async function recordComparison(report: ReturnType<typeof compareSamples>, rows:Sample[], signal:AbortSignal) {
    const eligible = report.runs.flatMap((row,i) => {
      const { inputSha256, manifestSha256, warnings } = rows[i];
      if (row.status !== 'completed' || row.diagnostic !== 'ready' || warnings?.length || !inputSha256 || !manifestSha256) return [];
      const windowPs = report.windowPs ? [report.windowPs.from,report.windowPs.to] : null;
      return [{ ...row, proof:{ inputSha256,manifestSha256,windowPs } }];
    });
    if (eligible.length < 2 || !eligible.some(row=>row.id === report.baselineId)) {
      setNotice({ key:shareKey, message:t(
        'Comparison kept local. Choose a verified baseline and a compatible run without solver warnings.',
        'Perbandingan disimpan lokal. Pilih acuan terverifikasi dan run yang kompatibel tanpa peringatan solver.') });
      return;
    }
    let queued = 0, delivered = 0, rejected = 0, full = 0, unknown = 0, skipped = 0, failed = 0;
    for (const row of eligible) {
      if (signal.aborted) return;
      try {
        const result = await localRequest<{
          eligible:boolean; queued:boolean; delivery?:'queued'|'delivered'|'rejected'|'full'|'unknown';
        }>('cloud/memory/metric', 'POST',
          { project:graph.projectId, jobId:row.id, proof:row.proof, metric:{ name:metric, unit:units[metric], value:row.value, tolerance:report.tolerance } }, signal);
        if (!result.eligible) skipped++;
        else if (result.queued || result.delivery === 'queued') queued++;
        else if (result.delivery === 'delivered') delivered++;
        else if (result.delivery === 'rejected') rejected++;
        else if (result.delivery === 'full') full++;
        else unknown++;
      } catch { failed++; }
    }
    if (signal.aborted) return;
    if (queued || delivered) window.dispatchEvent(new Event('phynite:team-memory'));
    setNotice({ key:shareKey, message:[
      rows.length !== eligible.length && t('Only eligible runs were included in the team comparison.', 'Run bermasalah tidak disertakan dalam perbandingan tim.'),
      queued && t(`${queued} queued locally. Check delivery in Research Memory.`,
        `${queued} dalam antrean lokal. Periksa pengiriman di Research Memory.`),
      delivered && t(`${delivered} delivered`, `${delivered} terkirim`),
      rejected && t(`${rejected} rejected. Check team access.`, `${rejected} ditolak. Periksa akses tim.`),
      full && t(`${full} could not be shared. The summary limit was reached.`,
        `${full} tidak dapat dibagikan. Batas ringkasan tercapai.`),
      unknown && t(`${unknown} previously requested, delivery unconfirmed`,
        `${unknown} pernah diminta, pengiriman belum dikonfirmasi`),
      skipped && t(`${skipped} outside this team project’s current history`, `${skipped} di luar riwayat aktif proyek tim`),
      failed && t(`${failed} failed. Try again.`, `${failed} gagal. Coba lagi.`),
    ].filter(Boolean).join(' · ') });
  }
  const reports = data && samples ? plans?.flatMap(plan=>publicationReport(data,samples,plan) ?? []) : undefined;
  const messages = diagnosticMessages(t);
  const unit = units[metric];
  return <section className="scientific-compare" aria-label="Scientific Compare">
    {filter && <div className="compare-controls"><strong>{filter.name}</strong>
      {completed.length >= 2 && completed.length <= 32 && <button type="button" className="v6-button"
        disabled={loading} onClick={()=>{
          setSelected(allCompleted ? [] : completed);
          setBaseline(allCompleted ? '' : completed.includes(baseline) ? baseline : completed[0]);
        }}>{allCompleted
          ? t('Clear selection','Hapus pilihan') : t('Select completed','Pilih yang selesai')}</button>}
      <button type="button" className="v6-button" disabled={loading}
        onClick={() => { setFilter(undefined); setSelected([]); setBaseline(''); }}>{t('Show all runs', 'Tampilkan semua run')}</button></div>}
    <div className="compare-controls">
      <label>{t('Observable','Besaran')}<select value={metric} disabled={loading} onChange={event => {
        if (qe !== (event.target.value === 'energy')) { setFilter(undefined); setSelected([]); setBaseline(''); }
        setMetric(event.target.value as Metric); setTolerance(''); setResult(undefined);
      }}>
        <option value="energy">QE {t('Energy','Energi')} (eV/atom)</option>
        <option value="tempK">MD {t('Temperature','Suhu')} (K)</option>
        <option value="pressureBar">MD {t('Pressure','Tekanan')} (bar)</option>
        <option value="potentialEnergyEv">MD {t('Potential energy','Energi potensial')} (eV)</option>
      </select></label>
      {!qe && <><label>{t('From','Mulai')} (ps)<input disabled={loading} type="number" min="0" step="any" value={start} onChange={e => setStart(e.target.value)}/></label>
        <label>{t('To','Hingga')} (ps)<input disabled={loading} type="number" min="0" step="any" value={end} onChange={e => setEnd(e.target.value)}/></label></>}
      <label>{t('Tolerance','Toleransi')} ({unit})<input type="number" min="0" step="any" disabled={loading} value={tolerance} onChange={e => setTolerance(e.target.value)}/></label>
      <button className="v6-button" type="button" disabled={!valid || loading} onClick={() => void measure()}>{loading ? t('Verifying…','Memverifikasi…') : t('Compare','Bandingkan')}</button>
    </div>
    <p>{qe ? t('Choose 2–32 SCF runs and a baseline. Only the declared study parameter may vary. We check the saved inputs, solver and pseudopotentials.',
      'Pilih 2–32 run SCF dan satu acuan. Hanya parameter studi yang boleh berubah. Input tersimpan, solver, dan pseudopotensial ikut diperiksa.')
      : t('Choose 2–32 MD runs and an equilibrated window in ps. Each run contributes one sample mean.', 'Pilih 2–32 run MD dan rentang setimbang dalam ps. Setiap run menyumbang satu rerata sampel.')}</p>
    {team && notice?.key !== shareKey && <p>{t(`Compare adds verified values and tolerance to ${team.name}’s Research Memory.`,
      `Bandingkan akan menyimpan nilai terverifikasi dan toleransi di Research Memory ${team.name}.`)}</p>}
    {!qe && studyAxis === 'target-temperature' && <p>{t('Only the constant NVT or NPT target can vary. Velocity seeds must match. Compare differences between cases. Replica statistics do not apply.', 'Hanya target konstan NVT atau NPT yang boleh bervariasi. Seed kecepatan harus sama. Kasus ini mendukung perbandingan selisih tanpa estimasi replika.')}</p>}
    {!qe && studyAxis === 'velocity-seed' && <p>{t('Use at least three completed runs with distinct seeds and identical sampling times for a replica estimate.', 'Gunakan setidaknya tiga run selesai dengan seed berbeda dan waktu sampling identik untuk estimasi replika.')}</p>}
    {!filter && ledger.failed && <button type="button" className="v6-button" onClick={ledger.retry}>{t('Retry run history','Coba lagi riwayat run')}</button>}
    {!candidates.length && !filter && ledger.loading ? <p role="status">{t('Loading history…','Memuat riwayat…')}</p> :
      !candidates.length ? <p role="status">{t('No matching runs in this project.', 'Belum ada run yang cocok di project ini.')}</p>
      : <div className="study-table-scroll"><table><thead><tr>
        <th>Run</th><th>{t('Baseline','Acuan')}</th><th>Status</th><th>{unit}</th><th>Δ ({unit})</th><th>{t('Evidence','Bukti')}</th>
      </tr></thead><tbody>{candidates.map(row => {
        const checked = selected.includes(row.id), sample = data?.runs.find(item => item.id === row.id);
        const delta = sample?.delta;
        const warned = samples?.some(r => (r.id === row.id || r.id === baseline) && r.warnings?.length);
        const evidence = warned && delta != null ? t('Review solver warnings','Periksa peringatan solver') : delta != null ? row.id === baseline ? t('Baseline','Acuan') : Math.abs(delta) <= Number(tolerance) ?
          t('Within tolerance','Dalam toleransi') : t('Outside tolerance','Di luar toleransi') : sample ? messages[sample.diagnostic] : '—';
        return <tr key={row.id}>
          <td><label title={row.id}><input type="checkbox" checked={checked} disabled={loading || !checked && selected.length >= 32}
            onChange={() => {
              const next = checked ? selected.filter(id => id !== row.id) : [...selected,row.id];
              setSelected(next);
              if (!next.includes(baseline)) setBaseline(next[0] ?? '');
            }}/><span>{row.label} · {row.id.slice(-7)}</span></label>
            <small className="compare-compact-status">{row.attempt.status}{sample && ' · ' + evidence}</small></td>
          <td><input type="radio" disabled={loading || !checked} name="comparison-baseline" aria-label={t('Baseline','Acuan') + ' ' + row.label + ' ' + row.id.slice(-7)}
            checked={baseline === row.id} onChange={() => setBaseline(row.id)}/></td>
          <td>{row.attempt.status}</td><td title={sample?.value != null ? String(sample.value) + ' ' + unit : undefined}>{sample?.value?.toPrecision(9) ?? '—'}</td>
          <td title={delta != null ? String(delta) + ' ' + unit : undefined}>{delta != null ? <>{delta.toPrecision(5)}<span className="compare-bar" aria-hidden>
            <i style={{ left:(delta < 0 ? 50 - Math.abs(delta) / max * 50 : 50) + '%', width:Math.abs(delta) / max * 50 + '%' }}/></span></> : '—'}</td>
          <td>{evidence}</td>
        </tr>;
      })}</tbody></table></div>}
    {ledger.data?.nextBefore && <button className="v6-button" type="button" disabled={ledger.loading || loading}
      onClick={()=>ledger.more('runs')}>{t('Older runs','Run sebelumnya')}</button>}
    {data && samples && <>
      {reports?.map(report=><details className="study-paper" key={report.plan} open>
        <summary>{t('Publication','Publikasi')} · {report.source.citation || report.source.sourceId.slice(0,10)}
          {report.source.page && ' · p. '+report.source.page} · {report.source.level}</summary>
        <p>{t('Reported','Dilaporkan')} {report.published.value} {report.published.unit} · {t('Check model and method compatibility.','Periksa kecocokan model dan metode.')}</p>
        <div className="study-table-scroll"><table><thead><tr><th>Run</th><th>{t('Measured','Terukur')}</th>
          <th>Δ · {report.published.unit}</th></tr></thead><tbody>
          {report.rows.map(row=><tr key={row.id}><td>{row.id.slice(-8)}</td><td>{row.measured ?? '—'}</td>
            <td>{row.difference===null?t('Unverified','Belum terverifikasi'):row.difference.toPrecision(7)}</td></tr>)}
        </tbody></table></div>
        <button className="v6-button" type="button" onClick={()=>download('replication.json',JSON.stringify(report,null,2),'application/json')}>
          {t('Export replication report','Ekspor laporan replikasi')}</button>
      </details>)}
      {linked?.replication?.result && filter && !reports?.length && <p role="status">{t('Match the publication observable and study time window to compare.',
        'Samakan besaran publikasi dan rentang waktu studi untuk membandingkan.')}</p>}
      {samples.some(sample => sample.warnings?.length) && <details className="compare-warnings">
        <summary>{t('Solver warnings', 'Peringatan solver')} · {samples.filter(row=>row.warnings?.length).length}/{samples.length}</summary>
        {samples.some(row=>row.warnings?.includes('floating-point')) && <p>{t(
          'QE reported floating-point exceptions. Inspect scf.out and repeat the case with an independent build before relying on small differences.',
          'QE melaporkan pengecualian floating-point. Periksa scf.out dan ulangi dengan build independen sebelum menarik kesimpulan dari selisih kecil.')}</p>}
        {samples.some(row=>row.warnings?.includes('charge-integral')) && <p>{t(
          'The integrated charge differed from the expected value. Test charge density cutoff and mesh convergence.',
          'Muatan terintegrasi berbeda dari nilai yang diharapkan. Uji cutoff kerapatan muatan dan konvergensi mesh.')}</p>}
        {samples.some(row=>row.warnings?.includes('diagonalization')) && <p>{t(
          'Some eigenvalues did not converge during diagonalization. Check the last electronic step.',
          'Sebagian nilai eigen tidak konvergen saat diagonalisasi. Periksa langkah elektronik terakhir.')}</p>}
        {samples.map(row => row.warnings?.length ? <p key={row.id}>{row.id.slice(-7)} · {row.warnings.join(', ')}</p> : null)}
      </details>}
      {studyAxis === 'charge' && <p>{t(
        'Charged periodic cells use a compensating background. Check finite-size corrections and the electron reference before interpreting these energies.',
        'Sel periodik bermuatan memakai latar penyeimbang. Periksa koreksi ukuran hingga dan referensi elektron sebelum menafsirkan energi.')}</p>}
      {studyAxis === 'smearing' && <p>{t(
        'Compare the reported energies at each smearing width. Check the k mesh separately before extrapolating.',
        'Bandingkan energi pada setiap lebar smearing. Periksa mesh k secara terpisah sebelum ekstrapolasi.')}</p>}
      {samples.some(sample => sample.repeatedSamples) && <p>{t(
        'Repeated outputs at the same step and time count once. The original measurement is retained.',
        'Output berulang pada langkah dan waktu yang sama dihitung sekali. Nilai pengukuran asli dipertahankan.')}</p>}
      {!qe && !estimate && studyAxis === 'velocity-seed' && <p role="status">{t('Replica estimate unavailable. Check for reused runs, repeated seeds and differences in the input or sampling times.', 'Estimasi replika tidak tersedia. Periksa penggunaan ulang run, pengulangan seed, serta perbedaan input atau waktu sampling.')}</p>}
      {estimate && <p>{t('Replica mean ± standard error','Rerata replika ± galat standar')} {estimate.mean.toPrecision(7)} ± {estimate.error.toPrecision(4)} {unit} · n = {samples.length}</p>}
      <p>{t('Agreement here does not establish physical validity, equilibration or numerical convergence.', 'Kesesuaian ini belum membuktikan validitas fisik, kesetimbangan, atau konvergensi numerik.')}</p>
      <div className="compare-controls">
        <button type="button" className="v6-button" onClick={() => {
          const lines = data.runs.map((row,i) => [row.id, row.status, data.metric, unit, row.value, row.delta, baseline, data.tolerance, row.diagnostic,
            samples[i].inputSha256, samples[i].count, samples[i].repeatedSamples, qe ? '' : start, qe ? '' : end, chosen[i].studyId, chosen[i].axis, chosen[i].attempt.executedNode?.study?.value, samples[i].warnings?.join(' ')].map(csv).join(','));
          download('comparison.csv', ['run,status,metric,unit,value,delta,baseline,tolerance,diagnostic,input_sha256,samples,repeated_samples,start_ps,end_ps,study_id,parameter,declared_value,warnings', ...lines].join('\r\n'), 'text/csv');
        }}>{t('Export CSV', 'Ekspor CSV')}</button>
        <button type="button" className="v6-button" onClick={() => download('phynite-evidence.json', JSON.stringify(data,null,2), 'application/json')}>
          {t('Download JSON for CLI','Unduh JSON untuk CLI')}</button>
      </div>
      {team && notice?.key === shareKey && <p role="status">{team.name} · {notice.message}</p>}
    </>}
    <ReplayPreflight/>
  </section>;
}
