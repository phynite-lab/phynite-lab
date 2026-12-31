'use client';

import { useEffect, useRef, useState } from 'react';
import { ReplayPreflight } from './ReplayPreflight';
import { useCanvasWorkspace } from './CanvasWorkspace';
import { localRequest } from '@/lib/local-api';
import { useLocale } from '@/app/locale-provider';
import { compareSamples, replicaEstimate, units, type Metric, type Sample } from '@/lib/scientific-compare';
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

export function ScientificCompare({ graph, attempts, initialMd, initialStudy }: { graph: ProjectWorkflow; attempts:WorkflowAttempt[]; initialMd:boolean; initialStudy?:{ id:string; name:string } }) {
  const { t } = useLocale();
  const { projects, spaces } = useCanvasWorkspace();
  const assignment = projects.find(item => item.id === graph.projectId);
  const team = spaces.find(space => space.id === assignment?.workspace);
  const [filter, setFilter] = useState(initialStudy);
  const [sharing, setSharing] = useState(false);
  const [notice, setNotice] = useState<{ key:string; message:string }>();
  const [metric, setMetric] = useState<Metric>(initialMd ? 'tempK' : 'energy');
  const [start, setStart] = useState(''), [end, setEnd] = useState('');
  const [tolerance, setTolerance] = useState('');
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
  const chosen = candidates.filter(row => selected.includes(row.id));
  const studyId = chosen.length && chosen.every(row => row.studyId === chosen[0].studyId && row.axis === chosen[0].axis) ? chosen[0].studyId : 'manual';
  const key = JSON.stringify([graph.projectId, metric, studyId, start, end, chosen.map(({ id, attempt, axis }) => [id,attempt.status,attempt.outdated,axis,attempt.executedNode?.study?.value])]);
  const validWindow = qe || !!start && !!end && Number(start) >= 0 && Number(end) > Number(start) && Number.isFinite(Number(end));
  const valid = validWindow && chosen.length >= 2 && chosen.length <= 32 && chosen.some(row => row.id === baseline)
    && Number.isFinite(Number(tolerance)) && Number(tolerance) > 0;
  const samples = valid && result?.key === key ? result.rows : null;
  const data = samples && compareSamples({ projectId:graph.projectId, metric, tolerance:Number(tolerance), studyId, baselineId:baseline }, samples);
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
        rows.push(await readSample(graph.projectId, { ...candidate, axis }, metric, Number(start), Number(end), abort.signal));
      }
      if (abort.signal.aborted) return;
      setResult({ key, rows });
    } finally { if (!abort.signal.aborted) setLoading(false); }
  };
  const shareKey = JSON.stringify([team?.id, key, baseline, tolerance]);
  const eligible = data?.runs.filter(row => row.status === 'completed' && row.diagnostic === 'ready') ?? [];
  const share = async () => {
    if (sharing || !team || !data || !eligible.length) return;
    const abort = new AbortController();
    controller.current = abort;
    setSharing(true);
    setNotice(undefined);
    let queued = 0, delivered = 0, rejected = 0, full = 0, unknown = 0, skipped = 0, failed = 0;
    for (const row of eligible) {
      if (abort.signal.aborted) return;
      try {
        const result = await localRequest<{
          eligible:boolean; queued:boolean; delivery?:'queued'|'delivered'|'rejected'|'full'|'unknown';
        }>('cloud/memory/metric', 'POST',
          { project:graph.projectId, jobId:row.id, metric:{ name:metric, unit:units[metric], value:row.value, tolerance:data.tolerance } });
        if (!result.eligible) skipped++;
        else if (result.queued || result.delivery === 'queued') queued++;
        else if (result.delivery === 'delivered') delivered++;
        else if (result.delivery === 'rejected') rejected++;
        else if (result.delivery === 'full') full++;
        else unknown++;
      } catch { failed++; }
    }
    if (abort.signal.aborted) return;
    setSharing(false);
    setNotice({ key:shareKey, message:[
      queued && t(`${queued} queued locally. Check delivery in Research Memory.`,
        `${queued} dalam antrean lokal. Periksa pengiriman di Research Memory.`),
      delivered && t(`${delivered} delivered`, `${delivered} terkirim`),
      rejected && t(`${rejected} rejected. Check team access.`, `${rejected} ditolak. Periksa akses tim.`),
      full && t(`${full} could not be shared. The summary limit was reached.`,
        `${full} tidak dapat dibagikan. Batas ringkasan tercapai.`),
      unknown && t(`${unknown} previously requested, delivery unconfirmed`,
        `${unknown} pernah diminta, pengiriman belum dikonfirmasi`),
      skipped && t(`${skipped} outside active monitoring`, `${skipped} di luar pemantauan aktif`),
      failed && t(`${failed} failed. Try again.`, `${failed} gagal. Coba lagi.`),
    ].filter(Boolean).join(' · ') });
  };
  const messages = {
    'missing-model': t('Verify the potential files and checksums.', 'Periksa berkas potensial dan checksum.'),
    'not-converged': t('SCF did not converge. Inspect the residual.', 'SCF belum konvergen. Periksa residu.'),
    'not-completed': t('Check run status and the last solver step.', 'Periksa status dan langkah solver terakhir.'),
    'missing-evidence': t('Check the time window and retained artifacts.', 'Periksa rentang waktu dan artefak.'),
    'unverified': t('Check the input, provenance and baseline.', 'Periksa input, asal data, dan acuan.'),
    'incompatible': t('Inputs, sampling times, models or solver versions differ.', 'Input, waktu sampling, model, atau versi solver berbeda.'),
    'memory':t('Inspect the memory limit.', 'Periksa batas memori.'),
    'scheduler':t('Check the scheduler and queue.', 'Periksa penjadwal dan antrean.'),
    'walltime':t('Check the time limit.', 'Periksa batas waktu.'),
    'isolation':t('Check isolation in Tools.', 'Periksa isolasi di Alat.'),
    'stale':t('Check the executed input against the recorded study setting.', 'Periksa input eksekusi terhadap pengaturan studi tersimpan.'),
    ready:t('Verified', 'Terverifikasi'),
  };
  const unit = units[metric];
  return <section className="scientific-compare" aria-label="Scientific Compare">
    {filter && <div className="compare-controls"><p>{filter.name}</p>
      <button type="button" className="v6-button" disabled={sharing || loading}
        onClick={() => { setFilter(undefined); setSelected([]); setBaseline(''); }}>{t('Show all runs', 'Tampilkan semua run')}</button></div>}
    <div className="compare-controls">
      <label>{t('Observable','Besaran')}<select value={metric} disabled={sharing || loading} onChange={event => {
        if (qe !== (event.target.value === 'energy')) { setFilter(undefined); setSelected([]); setBaseline(''); }
        setMetric(event.target.value as Metric); setTolerance(''); setResult(undefined);
      }}>
        <option value="energy">QE · {t('Energy','Energi')} (eV/atom)</option>
        <option value="tempK">MD · {t('Temperature','Suhu')} (K)</option>
        <option value="pressureBar">MD · {t('Pressure','Tekanan')} (bar)</option>
        <option value="potentialEnergyEv">MD · {t('Potential energy','Energi potensial')} (eV)</option>
      </select></label>
      {!qe && <><label>{t('From','Mulai')} (ps)<input disabled={sharing || loading} type="number" min="0" step="any" value={start} onChange={e => setStart(e.target.value)}/></label>
        <label>{t('To','Hingga')} (ps)<input disabled={sharing || loading} type="number" min="0" step="any" value={end} onChange={e => setEnd(e.target.value)}/></label></>}
      <label>{t('Tolerance','Toleransi')} ({unit})<input type="number" min="0" step="any" disabled={sharing || loading} value={tolerance} onChange={e => setTolerance(e.target.value)}/></label>
      <button className="v6-button" type="button" disabled={!valid || loading || sharing} onClick={() => void measure()}>{loading ? t('Verifying…','Memverifikasi…') : t('Compare','Bandingkan')}</button>
    </div>
    <p>{qe ? t('Select 2–32 SCF runs and a baseline. Only a declared cutoff or k-grid variation is excluded from the input check.',
      'Pilih 2–32 run SCF dan satu acuan. Hanya variasi cutoff atau k-grid yang dideklarasikan dikecualikan dari pemeriksaan input.')
      : t('Choose 2–32 MD runs and an equilibrated window in ps. Each run contributes one sample mean.', 'Pilih 2–32 run MD dan rentang setimbang dalam ps. Setiap run menyumbang satu rerata sampel.')}</p>
    {!qe && studyAxis === 'target-temperature' && <p>{t('Only the constant NVT or NPT target can vary. Velocity seeds must match. Compare differences between cases. Replica statistics do not apply.', 'Hanya target konstan NVT atau NPT yang boleh bervariasi. Seed kecepatan harus sama. Kasus ini mendukung perbandingan selisih tanpa estimasi replika.')}</p>}
    {!qe && studyAxis === 'velocity-seed' && <p>{t('Use at least three completed runs with distinct seeds and identical sampling times for a replica estimate.', 'Gunakan setidaknya tiga run selesai dengan seed berbeda dan waktu sampling identik untuk estimasi replika.')}</p>}
    {!candidates.length ? <p role="status">{t('No matching runs in this project.', 'Belum ada run yang cocok di project ini.')}</p>
      : <div className="study-table-scroll"><table><thead><tr>
        <th>Run</th><th>{t('Baseline','Acuan')}</th><th>Status</th><th>{unit}</th><th>Δ ({unit})</th><th>{t('Evidence','Bukti')}</th>
      </tr></thead><tbody>{candidates.map(row => {
        const checked = selected.includes(row.id), sample = data?.runs.find(item => item.id === row.id);
        const delta = sample?.delta;
        const evidence = delta != null ? row.id === baseline ? t('Baseline','Acuan') : Math.abs(delta) <= Number(tolerance) ?
          t('Within tolerance','Dalam toleransi') : t('Outside tolerance','Di luar toleransi') : sample ? messages[sample.diagnostic] : '—';
        return <tr key={row.id}>
          <td><label title={row.id}><input type="checkbox" checked={checked} disabled={sharing || loading || !checked && selected.length >= 32}
            onChange={() => {
              const next = checked ? selected.filter(id => id !== row.id) : [...selected,row.id];
              setSelected(next);
              if (!next.includes(baseline)) setBaseline(next[0] ?? '');
            }}/><span>{row.label} · {row.id.slice(-7)}</span></label>
            <small className="compare-compact-status">{row.attempt.status}{sample && ' · ' + evidence}</small></td>
          <td><input type="radio" disabled={sharing || loading || !checked} name="comparison-baseline" aria-label={t('Baseline','Acuan') + ' ' + row.label + ' ' + row.id.slice(-7)}
            checked={baseline === row.id} onChange={() => setBaseline(row.id)}/></td>
          <td>{row.attempt.status}</td><td>{sample?.value?.toPrecision(9) ?? '—'}</td>
          <td>{delta != null ? <>{delta.toPrecision(5)}<span className="compare-bar" aria-hidden>
            <i style={{ left:(delta < 0 ? 50 - Math.abs(delta) / max * 50 : 50) + '%', width:Math.abs(delta) / max * 50 + '%' }}/></span></> : '—'}</td>
          <td>{evidence}</td>
        </tr>;
      })}</tbody></table></div>}
    {data && samples && <>
      {!qe && !estimate && studyAxis === 'velocity-seed' && <p role="status">{t('Replica estimate unavailable. Check for reused runs, repeated seeds and differences in the input or sampling times.', 'Estimasi replika tidak tersedia. Periksa penggunaan ulang run, pengulangan seed, serta perbedaan input atau waktu sampling.')}</p>}
      {estimate && <p>{t('Replica mean ± standard error','Rerata replika ± galat standar')} {estimate.mean.toPrecision(7)} ± {estimate.error.toPrecision(4)} {unit} · n = {samples.length}</p>}
      <p>{t('Agreement here does not establish physical validity, equilibration or numerical convergence.', 'Kesesuaian ini belum membuktikan validitas fisik, kesetimbangan, atau konvergensi numerik.')}</p>
      <div className="compare-controls">
        <button type="button" className="v6-button" onClick={() => {
          const lines = data.runs.map((row,i) => [row.id, row.status, data.metric, unit, row.value, row.delta, baseline, data.tolerance, row.diagnostic,
            samples[i].inputSha256, samples[i].count, qe ? '' : start, qe ? '' : end, chosen[i].studyId, chosen[i].axis, chosen[i].attempt.executedNode?.study?.value].map(csv).join(','));
          download('comparison.csv', ['run,status,metric,unit,value,delta,baseline,tolerance,diagnostic,input_sha256,samples,start_ps,end_ps,study_id,parameter,declared_value', ...lines].join('\r\n'), 'text/csv');
        }}>{t('Export CSV', 'Ekspor CSV')}</button>
        <button type="button" className="v6-button" onClick={() => download('phynite-evidence.json', JSON.stringify(data,null,2), 'application/json')}>
          {t('Download JSON for CLI','Unduh JSON untuk CLI')}</button>
      </div>
      {team && !!eligible.length && <details>
        <summary>{t('Share measurements', 'Bagikan pengukuran')}</summary>
        <p>{t(`Members of ${team.name} can see these values, units and tolerance in Research Memory. Only new runs completed during active team monitoring qualify. Shared values remain after monitoring stops.`,
          `Anggota ${team.name} bisa melihat nilai, satuan dan toleransi ini di Research Memory. Hanya run baru yang selesai saat pemantauan tim aktif yang bisa dibagikan. Nilai yang dibagikan tetap tersimpan sesudah pemantauan berhenti.`)}</p>
        <button className="v6-button" type="button" disabled={sharing || loading} onClick={() => void share()}>
          {sharing ? t('Queuing…','Memasukkan ke antrean…') : t('Share with ', 'Bagikan ke ') + team.name}
        </button>
        {notice?.key === shareKey && <p role="status">{notice.message}</p>}
      </details>}
    </>}
    <ReplayPreflight/>
  </section>;
}
