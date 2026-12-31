'use client';

import { useEffect, useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import { groupMeasurements } from '@/lib/memory-entries';
import { localRequest } from '@/lib/local-api';
import { useCanvasWorkspace } from './CanvasWorkspace';

type Delivery = { active:false } | {
  active:true; queued:number; delivered:number; rejected:number; capacityRejected:number;
};

type HistoryPage = {direction: 'older'|'newer'; cursor:string};
type PageInfo = {older:string; newer:string; bytes:number; total:number};
const latest:HistoryPage = {direction:'older',cursor:''};

type Summary = {
  progress?: {studyId:string; measured:number; limit:number; reason:string;
    measurement?:{name:'energy'|'tempK'|'pressureBar'|'potentialEnergyEv'; value:number; unit:string; standardError?:number}};
  claim?: {text:string; citation:string; level:string};
  id: string; sourceId?: string; kind: string; state: string; finishedAt: string; diagnostic?: string;
  result?: { energyEvPerAtom: number } | { timePs: number; tempK: number; pressureBar: number; potentialEnergyEv: number };
  metric?: { name:'energy'|'tempK'|'pressureBar'|'potentialEnergyEv'; value:number; unit:string; tolerance:number };
};

function Reading({ label, value, unit }: { label: string; value: number; unit: string }) {
  return <span className="memory-reading">{label} <strong>{value} {unit}</strong></span>;
}

export function ResearchMemory({ workspace, code }: { workspace:string; code:string }) {
  const { account, ready, spaces } = useCanvasWorkspace();
  const [open, setOpen] = useState(false);
  return <details className="team-memory" onToggle={event => setOpen(event.currentTarget.open)}>
    <summary>Research Memory</summary>
    {open && ready && account && spaces.some(space => space.id === workspace)
      && <History key={JSON.stringify([account, workspace, code])} workspace={workspace} code={code} />}
  </details>;
}

function History({ workspace, code }: { workspace:string; code:string }) {
  const { t, intlLocale } = useLocale();
  const [snapshot, setSnapshot] = useState<{ records?:Summary[]; delivery?:Delivery; pageInfo?:PageInfo }>();
  const [page, setPage] = useState<HistoryPage>(latest);
  function navigate(next: HistoryPage) {
    setSnapshot(undefined);
    setPage(next);
  }
  const [refresh, setRefresh] = useState(0);
  const [search, filter] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let timer: number, pending = false, loading = false;
    function queue(delay = 100) {
      window.clearTimeout(timer);
      if (controller.signal.aborted || document.hidden) return;
      if (loading) { pending = true; return; }
      timer = window.setTimeout(load, delay);
    }
    function changed() { queue(); }
    function connected(event: Event) {
      if (!(event instanceof CustomEvent) || event.detail?.workspace !== workspace || event.detail.code !== code) return;
      // A topology change closes the old socket too. Reauthorize after the
      // replacement socket is ready, without restoring a cached snapshot.
      if (controller.signal.aborted) {
        setSnapshot(undefined);
        setRefresh(value => value + 1);
      } else queue();
    }
    function revoked(event: Event) {
      if (!(event instanceof CustomEvent) || event.detail?.workspace !== workspace || event.detail.code !== code) return;
      controller.abort();
      window.clearTimeout(timer);
      setSnapshot({});
    }
    async function load() {
      loading = true;
      const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
      const [local, team] = await Promise.allSettled([
        localRequest<Delivery>('cloud/memory/status', 'POST', { workspace, code }, signal),
        localRequest<{ records:Summary[]; pageInfo?:PageInfo }>('cloud/memory', 'POST', { workspace, code, page }, signal),
      ]);
      if (controller.signal.aborted) return;
      setSnapshot(team.status === 'fulfilled' ? {
        delivery: local.status === 'fulfilled' ? local.value : undefined, records: team.value.records, pageInfo: team.value.pageInfo,
      } : {});
      loading = false;
      queue(pending ? 150 : 30000);
      pending = false;
    }
    queue(0);
    window.addEventListener('phynite:team-memory', changed);
    window.addEventListener('phynite:memory-revoked', revoked);
    window.addEventListener('phynite:memory-connected', connected);
    window.addEventListener('focus', changed);
    document.addEventListener('visibilitychange', changed);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      window.removeEventListener('phynite:team-memory', changed);
      window.removeEventListener('phynite:memory-revoked', revoked);
      window.removeEventListener('phynite:memory-connected', connected);
      window.removeEventListener('focus', changed);
      document.removeEventListener('visibilitychange', changed);
    };
  }, [workspace, code, refresh, page]);
  const info = snapshot?.pageInfo;
  const delivery = snapshot?.delivery;
  const records = snapshot?.records;
  const metrics = {
    energy: t('Energy', 'Energi'), tempK: t('Temperature', 'Suhu'),
    pressureBar: t('Pressure', 'Tekanan'), potentialEnergyEv: t('Potential energy', 'Energi potensial'),
  };
  const query = search.trim().toLowerCase();
  const entries = groupMeasurements(records ?? []);
  const rows = entries.filter(({ row, comparisons }) => [row.kind, row.state, row.claim?.text, row.claim?.level,
    row.claim?.citation, row.progress?.reason.replaceAll('-', ' '), row.progress?.studyId, row.progress?.measurement?.value, row.diagnostic?.replaceAll('-', ' '), row.id,
    row.metric && metrics[row.metric.name], row.metric?.name, row.metric?.unit, row.metric?.value, row.metric?.tolerance,
    row.metric && t('Tolerance','Toleransi'),
    row.result && ('timePs' in row.result
      ? [t('Final sample','Sampel terakhir'), metrics.tempK, metrics.pressureBar, metrics.potentialEnergyEv, 'K bar eV ps'].join(' ')
      : metrics.energy + ' eV/atom'), ...Object.values(row.result ?? {}),
    ...comparisons.flatMap(item => [item.id, item.metric?.value, item.metric?.tolerance, t('Tolerance','Toleransi'),
      item.metric && item.metric.name !== 'energy' && t('Mean', 'Rerata') + ' ' + metrics[item.metric.name]])].join(' ').toLowerCase().includes(query));
  const utc = new Intl.DateTimeFormat(intlLocale, { timeZone:'UTC', dateStyle:'medium', timeStyle:'medium' });
  return <div>
      <p>{t('Team runs and verified results appear automatically.', 'Run tim dan hasil terverifikasi muncul otomatis.')}</p>
      {records && records.length > 0 && <>
        <input type="search" placeholder={t('Filter records', 'Cari catatan')} aria-label={t('Filter records', 'Cari catatan')}
          value={search} onChange={event => filter(event.currentTarget.value)} />
        <div className="memory-count">{t(`${rows?.length} of ${entries.length} records`, `${rows?.length} dari ${entries.length} catatan`)} · UTC</div>
      </>}
      {delivery?.active && <p role="status">
        {t('From this device', 'Dari perangkat ini')}<br/>
        {t(`${delivery.queued} queued · ${delivery.delivered} delivered · ${delivery.rejected} rejected`,
          `${delivery.queued} dalam antrean · ${delivery.delivered} terkirim · ${delivery.rejected} ditolak`)}
        {delivery.capacityRejected > 0 && <><br/>{t(
          `${delivery.capacityRejected} rejected because team history was full.`,
          `${delivery.capacityRejected} ditolak karena riwayat tim penuh.`)}</>}
      </p>}
      {info && <div className="memory-pages">
        <span>{info.total.toLocaleString(intlLocale)} {t('in total','total')} · {(info.bytes / 1024).toLocaleString(intlLocale, {maximumFractionDigits:1})} KiB</span>
        {info.older && <button className="v6-button" type="button" onClick={() => navigate({direction:'older',cursor:info.older})}>{t('Older','Lebih lama')}</button>}
        {info.newer && <button className="v6-button" type="button" onClick={() => navigate({direction:'newer',cursor:info.newer})}>{t('Newer','Lebih baru')}</button>}
      </div>}
      {page.cursor && <button type="button" className="v6-button" onClick={() => navigate(latest)}>{t('Latest','Terbaru')}</button>}
      {!snapshot ? <p role="status">{t('Loading…','Memuat…')}</p>
        : !records ? <p role="alert">{t('Team history unavailable.', 'Riwayat tim belum tersedia.')} <button type="button"
            className="v6-button" onClick={() => { setSnapshot(undefined); setRefresh(value => value + 1); }}>
              {t('Retry','Coba lagi')}</button></p>
        : !records.length ? <p>{t('No runs yet.', 'Belum ada run.')}</p>
        : !rows?.length ? <p>{t('No matching records.', 'Tidak ada catatan yang cocok.')}</p>
        : rows.map(({ row, comparisons }) => <article key={row.id}>
          <strong>{row.kind.toUpperCase()} · {row.metric ? t('Measurement','Pengukuran') : row.state[0] + row.state.slice(1).toLowerCase()}</strong>
          <time dateTime={row.finishedAt} title={row.finishedAt}>{utc.format(Date.parse(row.finishedAt))}</time>
          {row.claim && <><strong>{row.claim.text}</strong><span>{row.claim.citation} · {row.claim.level}</span></>}
          {row.progress && <>
            <span>{row.progress.studyId.slice(0,7)} · {row.progress.measured}/{row.progress.limit} · {row.progress.reason.replaceAll('-', ' ')}</span>
            {row.progress.measurement && <>
              <Reading label={metrics[row.progress.measurement.name]} unit={row.progress.measurement.unit} value={row.progress.measurement.value}/>
              {row.progress.measurement.standardError !== undefined && <Reading label={t('Standard error','Galat baku')}
                value={row.progress.measurement.standardError} unit={row.progress.measurement.unit}/>}
            </>}
          </>}
          {row.diagnostic && <span>{row.diagnostic === 'solver-warning'
            ? t('Solver warning · Review the source log before interpreting the energy.', 'Peringatan solver · Periksa log sumber sebelum menafsirkan energi.')
            : row.diagnostic.replaceAll('-', ' ')}</span>}
          {row.result && ('energyEvPerAtom' in row.result
            ? <Reading label={metrics.energy} value={row.result.energyEvPerAtom} unit="eV/atom" />
            : <div>{t('Final sample', 'Sampel terakhir')} · {row.result.timePs} ps
              <Reading label={metrics.tempK} value={row.result.tempK} unit="K" />
              <Reading label={metrics.pressureBar} value={row.result.pressureBar} unit="bar" />
              <Reading label={metrics.potentialEnergyEv} value={row.result.potentialEnergyEv} unit="eV" />
            </div>)}
          {row.metric && <div>
            <Reading label={metrics[row.metric.name]} value={row.metric.value} unit={row.metric.unit} />
            <Reading label={t('Tolerance', 'Toleransi')} value={row.metric.tolerance} unit={row.metric.unit} />
          </div>}
          {comparisons.map(item => item.metric && <div key={item.id}>
            {item.metric.name !== 'energy' && <Reading label={t('Mean', 'Rerata') + ' ' + metrics[item.metric.name].toLowerCase()}
              value={item.metric.value} unit={item.metric.unit} />}
            <Reading label={t('Tolerance', 'Toleransi')} value={item.metric.tolerance} unit={item.metric.unit} />
          </div>)}
          <details><summary>{t('Record ID', 'ID catatan')} · {row.id.slice(0, 7)}</summary><code>{row.id}</code>
            {comparisons.map(item => <div key={item.id}>Compare · <code>{item.id}</code></div>)}
          </details>
        </article>)}
    </div>;
}
