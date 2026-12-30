'use client';

import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { browserEnvironment, coalescedBrowserRead, startBrowserPoll } from '@/lib/browser-poll';
import { localRequest } from '@/lib/local-api';
import { installingTool } from '@/lib/runtime-progress';
import type { ComputeSelection } from '@/lib/compute-selection';
import { availableNodeKinds, disabledModules, verifiedQeSelection, type ClusterInventory, type ModuleRuntimeState, type ResearchModule } from '@/lib/research-modules';

const changed = 'phynite:module-preferences';
function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(changed, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(changed, listener);
  };
}

function preference(key?: string) {
  try { return key ? localStorage.getItem(key) : null; } catch { return null; }
}

export function useResearchModules(local: boolean, interval = 30_000, selection?: ComputeSelection) {
  const [snapshot, setSnapshot] = useState<ModuleRuntimeState | null>(null);
  const [error, setError] = useState('');
  const [inventory, setInventory] = useState<ClusterInventory | null>(null);
  const watchClusters = local && !!selection;
  const pollInterval = installingTool(snapshot?.runtime.progress) ? 1000 : interval;
  useEffect(() => {
    if (!watchClusters) return;
    let active = true;
    const stop = startBrowserPoll(async () => {
      try {
        const next = await coalescedBrowserRead('hpc-clusters', () => localRequest<ClusterInventory>('hpc/clusters'));
        if (active) setInventory(next);
      } catch {
        if (active) setInventory(null);
      }
    }, interval, { ...browserEnvironment, active: () => !document.hidden });
    return () => { active = false; stop(); };
  }, [watchClusters, interval]);
  useEffect(() => {
    if (!local) return;
    let active = true;
    const stop = startBrowserPoll(async () => {
      try {
        const next = await coalescedBrowserRead('local-runtime', () => localRequest<ModuleRuntimeState>('runtime'));
        if (active) { setSnapshot(next); setError(''); }
      } catch (reason) {
        if (active) { setSnapshot(null); setError((reason as Error).message); }
        throw reason;
      }
    }, pollInterval, { ...browserEnvironment, active: () => !document.hidden });
    return () => { active = false; stop(); };
  }, [local, pollInterval]);

  const state = local ? snapshot : null;
  const scope = state?.identity?.workspaceId;
  const key = scope ? 'phynite:disabled-modules:' + scope : undefined;
  const saved = useSyncExternalStore(subscribe, () => preference(key), () => null);
  const disabled = useMemo(() => disabledModules(saved), [saved]);
  const remoteQe = useMemo(() => watchClusters && selection && state &&
    (selection.computeTarget === 'hpc' || !state.capabilities?.solver?.includes('qe'))
    ? verifiedQeSelection(inventory, selection) : undefined, [watchClusters, selection, state, inventory]);
  const availableKinds = useMemo(() => availableNodeKinds(state, disabled, !!remoteQe), [state, disabled, remoteQe]);
  function setEnabled(id: ResearchModule, enabled: boolean) {
    if (!key || id === 'phynite') return false;
    const next = disabledModules(preference(key));
    if (enabled) next.delete(id);
    else next.add(id);
    try {
      localStorage.setItem(key, Array.from(next).join(','));
      window.dispatchEvent(new Event(changed));
      return true;
    } catch { return false; }
  }
  return { state, availableKinds, remoteQe, disabled, setEnabled, error };
}
