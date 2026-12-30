'use client';

import { useSyncExternalStore } from 'react';
import { SESSION_EVENT } from '@/app/auth-client';
import type { Connection, Project } from '@/app/local/cloud-connection';
import { useSession } from '@/app/use-session';
import { localRequest } from '@/lib/local-api';
import type { StudioProjectItem } from '@/lib/project-navigation';

type Assignment = { id: string; workspace: string; code: string };
type Snapshot = { spaces: Project[]; projects: Assignment[]; selected: string; ready: boolean; failed: boolean };
const empty: Snapshot = { spaces: [], projects: [], selected: 'personal', ready: false, failed: false };
const local = { ...empty, ready: true };
const stores = new Map<string, ReturnType<typeof createStore>>();

// Share one inventory between the switcher, project list and editors. Only the
// workspace choice is tab-local. Never persist codes or broadcast project data.
function createStore(account: string) {
  const key = 'phynite:canvas-workspace:' + account;
  const listeners = new Set<() => void>();
  let state = account ? empty : local;
  let version = 0;
  let generation = 0;
  let channel: BroadcastChannel | undefined;
  const publish = (next: Snapshot) => {
    state = next;
    listeners.forEach(listener => listener());
  };
  const select = (workspace: string) => {
    if (workspace !== 'personal' && !state.spaces.some(space => space.id === workspace)) return;
    try { sessionStorage.setItem(key, workspace); } catch { /* Keep the choice in memory. */ }
    if (state.selected !== workspace) publish({ ...state, selected: workspace });
  };
  const refresh = async (renew = false) => {
    if (!account || !listeners.size) return;
    const request = ++version;
    try {
      const result = renew ? await localRequest<Connection>('cloud/google/access', 'POST', { accountId: account })
        : await localRequest<Connection>('cloud');
      if (request !== version) return;
      if (!result.authenticated || !result.research || result.accountId !== account) throw Error();
      const spaces = (result.user?.spaces ?? []).filter(team => team.id !== 'personal' && team.id !== 'all');
      const { projects } = await localRequest<{ projects: Assignment[] }>('canvas-workspaces');
      if (request !== version) return;
      let selected = state.selected;
      if (!state.ready) {
        try { selected = sessionStorage.getItem(key) || selected; } catch { /* Storage is optional. */ }
      }
      if (!spaces.some(team => team.id === selected)) selected = 'personal';
      publish({ spaces, projects, selected, ready: true, failed: false });
    } catch {
      if (request === version) publish({ ...empty, failed: true });
    }
  };
  const revalidate = () => { void refresh(); };
  const invalidate = () => {
    generation++;
    publish(empty);
    revalidate();
  };
  const assign = async (id: string, workspace: string) => {
    if (!account || !listeners.size || !state.ready ||
      (workspace !== 'personal' && !state.spaces.some(team => team.id === workspace))) throw Error();
    const initial = generation;
    try {
      const { projects } = await localRequest<{ projects: Assignment[] }>('canvas-workspaces', 'POST', { id, workspace });
      if (generation !== initial || !state.ready) throw Error();
      version++;
      publish({ ...state, projects });
      channel?.postMessage('refresh');
    } catch (error) {
      revalidate();
      throw error;
    }
  };
  const deleted = (event: Event) => {
    if ((event as CustomEvent).detail?.removedProjectId) {
      revalidate();
      channel?.postMessage('refresh');
    }
  };
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    if (listeners.size === 1 && account) {
      try {
        channel = new BroadcastChannel('phynite:canvas-workspaces');
        channel.onmessage = revalidate;
      } catch { /* Revalidate on focus when channels are unavailable. */ }
      window.addEventListener('focus', revalidate);
      window.addEventListener(SESSION_EVENT, invalidate);
      window.addEventListener('phynite:project-inventory-change', deleted);
      revalidate();
    }
    return () => {
      listeners.delete(listener);
      if (listeners.size || !account) return;
      channel?.close();
      channel = undefined;
      window.removeEventListener('focus', revalidate);
      window.removeEventListener(SESSION_EVENT, invalidate);
      window.removeEventListener('phynite:project-inventory-change', deleted);
      version++;
      generation++;
      state = empty;
    };
  };
  return { subscribe, getSnapshot: () => state, assign, select, refresh };
}

export function useCanvasWorkspace() {
  const { session } = useSession();
  const account = session?.cloud?.authenticated && session.cloud.research ? session.cloud.accountId ?? '' : '';
  let store = stores.get(account);
  if (!store) {
    store = createStore(account);
    stores.set(account, store);
  }
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { account, ...snapshot, assign: store.assign, select: store.select, refresh: store.refresh };
}

export function workspaceProjects<T extends StudioProjectItem>(items: T[], { projects, selected, ready }: Snapshot): T[] {
  if (!ready) return [];
  const byProject = new Map(projects.map(row => [row.id, row.workspace]));
  return items.filter(item => (item.remoteId ? byProject.get(item.remoteId) ?? 'personal' : 'personal') === selected);
}
