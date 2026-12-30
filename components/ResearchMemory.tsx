'use client';

import { useEffect, useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import { localRequest } from '@/lib/local-api';
import { useCanvasWorkspace } from './CanvasWorkspace';

type Summary = {
  id: string; kind: string; state: string; finishedAt: string; diagnostic?: string;
  metric?: { name:string; value:number; unit:string; tolerance:number };
};

export function ResearchMemory({ workspace, code }: { workspace:string; code:string }) {
  const { t, intlLocale } = useLocale();
  const { account, ready, spaces } = useCanvasWorkspace();
  const [open, setOpen] = useState(false);
  const [snapshot, setSnapshot] = useState<{ scope:string; records?:Summary[] }>();
  const scope = ready && open && account && spaces.some(space => space.id === workspace) ? JSON.stringify([account,workspace,code]) : '';
  useEffect(() => {
    if (!scope) return;
    let active = true;
    let timer:number;
    const load = async () => {
      if (!document.hidden) {
        try {
          const result = await localRequest<{ records:Summary[] }>('cloud/memory', 'POST', { workspace,code });
          if (active) setSnapshot({ scope, records:result.records });
        } catch { if (active) setSnapshot({ scope }); }
      }
      if (active) timer = window.setTimeout(load, 30000);
    };
    void load();
    return () => { active = false; clearTimeout(timer); };
  }, [scope,workspace,code]);
  return <details className="team-memory" onToggle={event => {
    setOpen(event.currentTarget.open);
    if (!event.currentTarget.open) setSnapshot(undefined);
  }}>
    <summary>Research Memory</summary>
    <div>
      <p>{t('New team runs and comparison summaries. Local files and logs stay private.', 'Run tim baru dan ringkasan perbandingan. Berkas lokal dan log tetap privat.')}</p>
      {!scope || snapshot?.scope !== scope ? <p role="status">{t('Loading…','Memuat…')}</p>
        : !snapshot.records ? <p role="status">{t('Team history unavailable.', 'Riwayat tim belum tersedia.')}</p>
        : !snapshot.records.length ? <p>{t('No new records.', 'Belum ada catatan baru.')}</p>
        : snapshot.records.map(row => <article key={row.id}>
          <strong>{row.kind.toUpperCase()} · {row.metric ? t('Comparison','Perbandingan') : row.state.toLowerCase()}</strong>
          <time dateTime={row.finishedAt}>{new Date(row.finishedAt).toLocaleString(intlLocale)}</time>
          {row.diagnostic && <span>{row.diagnostic.replaceAll('-', ' ')}</span>}
          {row.metric && <span>{row.metric.name} · {row.metric.value.toPrecision(7)} {row.metric.unit}
            {' · '}{t('Tolerance','Toleransi')} {row.metric.tolerance} {row.metric.unit}</span>}
        </article>)}
    </div>
  </details>;
}
