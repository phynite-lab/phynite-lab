'use client';
import { WorkspaceLoading } from '@/components/WorkspaceLoading';

import { useEffect, type ReactNode } from 'react';
import { ResearchSessionContext, useSession } from './use-session';
import { useLocale } from './locale-provider';

export function ResearchAccessGate({ children }: { children: ReactNode }) {
  const state = useSession();
  const { session, ready } = state;
  const { t } = useLocale();
  useEffect(() => {
    if (!ready) return;
    if (session?.user.isDeveloper) {
      window.location.replace('/developer/overview');
    } else if (!session && process.env.PHYNITE_BUILD_TARGET !== 'local') {
      window.location.replace(`/login?returnTo=${encodeURIComponent(window.location.pathname + window.location.search + window.location.hash)}`);
    }
  }, [ready, session]);
  if (ready && !session && process.env.PHYNITE_BUILD_TARGET === 'local') {
    return <main className="v6-welcome">
      <p role="alert">{t('Could not verify your session. Check that Phynite Lab is running.', 'Sesi tidak dapat diverifikasi. Pastikan Phynite Lab sedang berjalan.')}</p>
      <button className="v6-button" onClick={() => void state.refresh()}>{t('Try again', 'Coba lagi')}</button>
    </main>;
  }
  if (!ready || !session || session.user.isDeveloper || session.cloud?.restoring) {
    return <WorkspaceLoading layout="access" label={t('Opening your account…', 'Membuka akun…')} />;
  }
  return <ResearchSessionContext.Provider value={state}>{children}</ResearchSessionContext.Provider>;
}
