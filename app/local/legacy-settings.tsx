'use client';
import { useEffect } from 'react';
import { WorkspaceLoading } from '@/components/WorkspaceLoading';
import { localSetupDestination } from '../account-navigation';
import { useLocale } from '../locale-provider';
export function LegacyLocalSettings() {
  const { t } = useLocale();
  useEffect(() => {
    const hash = window.location.hash;
    const target = hash === '#ai' ? '/account/ai-agents#external-skills' : hash === '#cloud' ? '/account/account#cloud' : hash === '#storage' ? '/account/storage#storage' : localSetupDestination(hash) ?? '/account/compute';
    window.location.replace(target);
  }, []);
  return <WorkspaceLoading layout="page" label={t('Opening settings…', 'Membuka pengaturan…')} />;
}
