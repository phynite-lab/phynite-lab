'use client';

import { useEffect, useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import { localRequest } from '@/lib/local-api';
import { useCanvasWorkspace } from './CanvasWorkspace';

type Delivery = { active:false } | {
  active:true; queued:number; delivered:number; rejected:number; capacityRejected:number;
};

type Summary = {
  id: string; kind: string; state: string; finishedAt: string; diagnostic?: string;
  metric?: { name:string; value:number; unit:string; tolerance:number };
};

export function ResearchMemory({ workspace, code }: { workspace:string; code:string }) {
  const { t, intlLocale } = useLocale();
  const { account, ready, spaces } = useCanvasWorkspace();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<{ scope:string; records?:Summary[]; delivery?:Delivery }>();
  const [refresh, setRefresh] = useState(0);
  const scope = ready && open && account && spaces.some(space => space.id === workspace) ? JSON.stringify([account,workspace,code]) : '';
  useEffect(() => {
    if (!scope) return;
    let active = true;
    let timer:number;
    const load = async () => {
      if (!document.hidden) {
        const [local, team] = await Promise.allSettled([
          localRequest<Delivery>('cloud/memory/status', 'POST', { workspace,code }),
          localRequest<{ records:Summary[] }>('cloud/memory', 'POST', { workspace,code }),
        ]);
        if (active) setSnapshot({
          scope,
          delivery: local.status === 'fulfilled' ? local.value : undefined,
          records: team.status === 'fulfilled' ? team.value.records : undefined,
        });
      }
      if (active) timer = window.setTimeout(load, 30000);
    };
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [scope,workspace,code,refresh]);
  const current = scope && snapshot?.scope === scope ? snapshot : undefined;
  const delivery = current?.delivery;
  const records = current?.records;
  return <details className="team-memory" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (!event.currentTarget.open) setSnapshot(undefined);
  }}>
    <summary>Research Memory</summary>
    <div>
      <p>{t('New team runs and comparison summaries. Local files and logs stay private.', 'Run tim baru dan ringkasan perbandingan. Berkas lokal dan log tetap privat.')}</p>
      {current && <button type="button" className="v6-button" onClick={() => {
        setSnapshot(undefined);
        setRefresh(value => value + 1);
      }}>{t('Refresh', 'Muat ulang')}</button>}
      {delivery?.active && <p role="status">
        {t('This device during active monitoring', 'Perangkat ini selama pemantauan aktif')}<br/>
        {t(`${delivery.queued} queued · ${delivery.delivered} delivered · ${delivery.rejected} rejected`,
          `${delivery.queued} dalam antrean · ${delivery.delivered} terkirim · ${delivery.rejected} ditolak`)}
        {delivery.capacityRejected > 0 && <><br/>{t(
          `${delivery.capacityRejected} rejected because team history was full.`,
          `${delivery.capacityRejected} ditolak karena riwayat tim penuh.`)}</>}
      </p>}
      {records && records.length >= 128 && <p role="status">{t(
        'Team history is full (128 summaries). Keep new evidence locally.',
        'Riwayat tim penuh (128 ringkasan). Simpan bukti baru secara lokal.')}</p>}
      {!current ? <p role="status">{t('Loading…','Memuat…')}</p>
        : !records ? <p role="status">{t('Team history unavailable.', 'Riwayat tim belum tersedia.')}</p>
        : !records.length ? <p>{t('No new records.', 'Belum ada catatan baru.')}</p>
        : records.map(row => <article key={row.id}>
          <strong>{row.kind.toUpperCase()} · {row.metric ? t('Comparison','Perbandingan') : row.state.toLowerCase()}</strong>
          <time dateTime={row.finishedAt}>{new Date(row.finishedAt).toLocaleString(intlLocale)}</time>
          {row.diagnostic && <span>{row.diagnostic.replaceAll('-', ' ')}</span>}
          {row.metric && <span>{row.metric.name} · {row.metric.value.toPrecision(7)} {row.metric.unit}
            {' · '}{t('Tolerance','Toleransi')} {row.metric.tolerance} {row.metric.unit}</span>}
        </article>)}
    </div>
  </details>;
}
