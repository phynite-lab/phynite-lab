"use client";

import { createContext, useContext, useCallback, useEffect, useRef, useState } from "react";
import { SESSION_EVENT, subscribeToSession, type PhyniteSession } from "./auth-client";
import { bindAccountSettingsToUser } from '@/lib/account-settings';
import { canOpenLocalWorkspace } from '@/lib/research-access';
import { requestSession } from '@/lib/session-request';

export const ResearchSessionContext = createContext<{ session: PhyniteSession | null; ready: boolean; refresh: () => Promise<void> } | null>(null);

export function useSession() {
  const shared = useContext(ResearchSessionContext);
  const [session, setSession] = useState<PhyniteSession | null>(null);
  const [ready, setReady] = useState(false);
  const generation = useRef<symbol | null>(null);

  const refresh = useCallback(async () => {
    const active = Symbol();
    generation.current = active;
    try {
      const response = await requestSession();
      if (active !== generation.current) return;
      if (!response.ok) {
        setSession(null);
        return;
      }
      const payload = await response.json() as {
        user: PhyniteSession["user"];
        expiresAt?: string;
        mode?: 'local';
        cloud?: PhyniteSession['cloud'];
      };
      if (active !== generation.current) return;
      if (!payload.user?.id || (process.env.PHYNITE_BUILD_TARGET === 'local'
        && (payload.mode !== 'local' || typeof payload.cloud?.research !== 'boolean'))) {
        setSession(null);
        return;
      }
      if (payload.mode !== 'local') {
        const { ensureResearchReset } = await import('@/lib/research-reset');
        await ensureResearchReset();
      }
      if (active !== generation.current) return;
      // Bind preferences before authenticated children can read or change them.
      if (payload.mode !== 'local' || canOpenLocalWorkspace(payload.cloud)) {
        try { bindAccountSettingsToUser(payload.user.id); } catch { /* A disabled cache must not prevent sign-in. */ }
      }
      const next = { user: payload.user, expiresAt: payload.expiresAt, mode: payload.mode, cloud: payload.cloud };
      setSession(current => JSON.stringify(current) === JSON.stringify(next) ? current : next);
    } catch {
      if (active === generation.current) setSession(null);
    } finally {
      if (active === generation.current) setReady(true);
    }
  }, []);

  useEffect(() => {
    if (shared) return;
    let mounted = true;
    queueMicrotask(() => { if (mounted) void refresh(); });
    const unsubscribe = subscribeToSession(() => void refresh());
    return () => {
      mounted = false;
      generation.current = null;
      unsubscribe();
    };
  }, [refresh, shared]);

  const research = !shared && session?.mode === 'local' && session.cloud?.research;
  const restoring = session?.cloud?.restoring;
  useEffect(() => {
    if (!research) return;
    const resume = () => { if (!document.hidden) void refresh(); };
    const changed = () => window.dispatchEvent(new Event(SESSION_EVENT));
    let channel: BroadcastChannel | undefined;
    try {
      channel = new BroadcastChannel(SESSION_EVENT);
      channel.onmessage = changed;
    } catch { /* Revalidate on focus even when channels are unavailable. */ }
    const timer = window.setInterval(resume, restoring ? 1000 : 30000);
    window.addEventListener('focus', resume);
    window.addEventListener('pageshow', resume);
    document.addEventListener('visibilitychange', resume);
    return () => {
      channel?.close();
      window.clearInterval(timer);
      window.removeEventListener('focus', resume);
      window.removeEventListener('pageshow', resume);
      document.removeEventListener('visibilitychange', resume);
    };
  }, [refresh, research, restoring]);

  return shared ?? { session, ready, refresh };
}
