import { notFound, redirect } from 'next/navigation';
import { AccountExperience } from '../account-experience';
import type { AccountSection } from '../../account-navigation';
import { ResearchAccessGate } from '../../research-access-gate';
import { AccountLegacyRedirect } from '../legacy-redirect';

export default async function AccountSectionPage({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  if (process.env.PHYNITE_BUILD_TARGET === 'local' && (section === 'account' || section === 'profile')) {
    return <AccountLegacyRedirect section={section} />;
  }
  if (section === 'ai-providers') redirect('/account/ai-agents#external-skills');
  if (section === 'admin') redirect('/developer/overview');
  if (section === 'computer' || section === 'preferences') return <AccountLegacyRedirect section={section} />;
  if (!['compute', 'usage', 'storage', 'appearance', 'keyboard', 'notifications', 'account', 'privacy', 'ai-agents', 'skills'].includes(section)) notFound();
  return <ResearchAccessGate><AccountExperience section={section as AccountSection} /></ResearchAccessGate>;
}
