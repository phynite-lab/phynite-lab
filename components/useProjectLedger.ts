'use client';

import { useEffect, useState } from 'react';
import { phyniteApi } from '@/lib/phynite-api';
import type { Ledger, ResearchEvent } from '@/lib/experiment-ledger';

export function useProjectLedger(project:string, live:boolean) {
  const [data,setData] = useState<Ledger>();
  const [failed,setFailed] = useState(false);
  const [loading,setLoading] = useState(true);
  const [revision,refresh] = useState(0);
  const [count,request] = useState({runs:1,events:1});
  useEffect(() => {
    if (!project) return;
    const root = '/v1/projects/' + encodeURIComponent(project);
    const controller = new AbortController();
    const { signal } = controller;
    let timer:number, pending=false;
    const load = async () => {
      if (pending || signal.aborted) return;
      clearTimeout(timer);
      pending = true;
      let delay = 15000;
      try {
        setLoading(true);
        const { context } = await phyniteApi<{context:Ledger}>(root + '/research-context',{signal});
        if (context.project.id !== project) throw Error('Project changed.');
        for (let i=1; i<count.runs && context.nextBefore; i++) {
          const {context:older} = await phyniteApi<{context:Ledger}>(root + '/research-context?before=' + encodeURIComponent(context.nextBefore),{signal});
          if (older.project.id !== project || older.nextBefore === context.nextBefore) throw Error('Run page changed.');
          context.runs.push(...older.runs);
          context.nextBefore = older.nextBefore;
        }
        for (let i=1; i<count.events && context.events.length < context.totalEvents; i++) {
          const last = context.events.at(-1);
          if (!last) break;
          const {events} = await phyniteApi<{events:ResearchEvent[]}>(root + '/research-events?before=' + encodeURIComponent(last.createdAt+'#'+last.id),{signal});
          if (!events.length) break;
          context.events.push(...events);
        }
        if (context.runs.some(row=>['PREPARING','QUEUED','RUNNING','CANCEL_REQUESTED'].includes(row.status.toUpperCase()))) delay=3000;
        if (!signal.aborted) { setData(context); setFailed(false); }
      } catch {
        if (!signal.aborted) { setFailed(true); setData(undefined); }
      } finally {
        pending=false;
        if (!signal.aborted) {
          setLoading(false);
          if (live && !document.hidden) timer=window.setTimeout(load,delay);
        }
      }
    };
    const visible = () => { if (document.hidden) clearTimeout(timer); else void load(); };
    document.addEventListener('visibilitychange',visible);
    window.addEventListener('focus',visible);
    queueMicrotask(visible);
    return () => {
      controller.abort(); clearTimeout(timer);
      document.removeEventListener('visibilitychange',visible);
      window.removeEventListener('focus',visible);
    };
  },[project,revision,count,live]);
  return { data:data?.project.id === project ? data : undefined, failed, loading,
    retry:()=>refresh(n=>n+1), more:(key:'runs'|'events')=>request(n=>({...n,[key]:n[key]+1})) };
}
