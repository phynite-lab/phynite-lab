'use client';

import { useMemo, useSyncExternalStore } from 'react';
import { useSession } from '@/app/use-session';
import { canOpenLocalWorkspace } from '@/lib/research-access';
import { changeLocalTools, localToolStorageKey, parseLocalTools, type LocalToolChange } from '@/lib/tools-sdk-registry';

const changeEvent = 'phynite:local-tools-change';

function subscribe(listener: () => void) {
  window.addEventListener('storage', listener);
  window.addEventListener(changeEvent, listener);
  return () => {
    window.removeEventListener('storage', listener);
    window.removeEventListener(changeEvent, listener);
  };
}

export function useLocalTools() {
  const { session, ready } = useSession();
  const key = session?.mode === 'local' && canOpenLocalWorkspace(session.cloud)
    ? localToolStorageKey(session.user.id, session.cloud?.accountId ?? '') : null;
  const snapshot = useSyncExternalStore(subscribe, () => {
    try { return key ? localStorage.getItem(key) : null; } catch { return undefined; }
  }, () => null);
  const tools = useMemo(() => snapshot === undefined ? null : parseLocalTools(snapshot), [snapshot]);
  function change(action: LocalToolChange) {
    if (!key || snapshot === undefined || localStorage.getItem(key) !== snapshot) throw Error('Tool library changed.');
    localStorage.setItem(key, changeLocalTools(snapshot, action));
    window.dispatchEvent(new Event(changeEvent));
  }
  return { key, ready, tools, change };
}

export type ToolLibrary = ReturnType<typeof useLocalTools>;

export async function readToolFile(file: File, limit: number) {
  if (file.size > limit) throw Error('size');
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(await file.arrayBuffer());
}

export function downloadToolJson(source: string, name: string) {
  const url = URL.createObjectURL(new Blob([source], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name + '.json';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
