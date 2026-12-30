'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, BookOpen, Bot, Bell, FlaskConical, CircleUserRound, Cpu, CreditCard, HardDrive, Search, ShieldCheck, Palette, UserRound, Gauge, Keyboard, X } from 'lucide-react';
import { searchSettingsSections, searchSettingsControls } from '@/app/account-navigation';
import { useLocale } from '@/app/locale-provider';
import { useResearchShell } from './ResearchShellContext';
import { useSession } from '@/app/use-session';
import { hasUserProfile } from '@/app/auth-client';
import '@/app/account/settings.css';

const icons = { skills: BookOpen, tools: FlaskConical, 'ai-agents': Bot, profile: UserRound, appearance: Palette, keyboard: Keyboard, notifications: Bell, compute: Cpu, account: CircleUserRound, usage: Gauge, storage: HardDrive, billing: CreditCard, privacy: ShieldCheck };
const groups = [{ id: 'personal', en: 'Your profile', idn: 'Profil Anda' }, { id: 'connections', en: 'Connections', idn: 'Koneksi' }, { id: 'research', en: 'Research', idn: 'Riset' }, { id: 'device', en: 'Preferences', idn: 'Preferensi' }, { id: 'account', en: 'Security & billing', idn: 'Keamanan & tagihan' }] as const;

export function SettingsNavigation({ onNavigate, className = '' }: { onNavigate?: () => void; className?: string }) {
  const { t } = useLocale();
  const pathname = usePathname();
  const shell = useResearchShell();
  const { session } = useSession();
  const mode = session?.mode === 'local' ? 'local' : 'hosted';
  const hideProfile = mode === 'local' && !hasUserProfile(session);
  const [query, setQuery] = useState('');
  const search = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const find = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey || event.key.toLowerCase() !== 'f') return;
      const field = search.current;
      if (!field?.getClientRects().length || getComputedStyle(field).visibility !== 'visible') return;
      event.preventDefault();
      field.focus();
      field.select();
    };
    document.addEventListener('keydown', find);
    return () => document.removeEventListener('keydown', find);
  }, []);
  const sections = searchSettingsSections(query, mode);
  const controls = searchSettingsControls(query, mode).filter(control => {
    if (hideProfile && control.section === 'profile') return false;
    if (control.anchor === 'monitoring' && (hideProfile || !session?.cloud?.research)) return false;
    if (control.section === 'ai-agents' || (mode === 'local' && control.anchor === 'account-identity')) {
      return !sections.some(section => section.id === control.section);
    }
    return true;
  });
  const visit = (event: React.MouseEvent<HTMLAnchorElement>, href: string, billing: boolean) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const url = new URL(href, window.location.href);
    if (url.pathname === window.location.pathname && url.search === window.location.search) {
      event.preventDefault(); window.history.pushState(window.history.state, '', href); shell?.closeMobileNavigation();
      window.dispatchEvent(new Event('phynite:settings-anchor'));
    } else if (shell) { event.preventDefault(); shell.navigate(url.pathname === '/workspace' ? 'home' : billing ? 'billing' : 'account', href); }
    onNavigate?.();
  };
  return <nav className={`settings-navigation ${className}`} aria-label={t('Settings sections', 'Bagian pengaturan')}>
    <Link className="settings-back" href="/workspace" onClick={event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (shell) { event.preventDefault(); shell.navigate('home', '/workspace'); }
      onNavigate?.();
    }}><ArrowLeft size={14} />{t('Back to workspace', 'Kembali ke workspace')}</Link>
    <h2>{t('Settings', 'Pengaturan')}</h2>
    <label className="settings-search"><Search size={14} aria-hidden="true" /><input type="search" ref={search} aria-keyshortcuts="Control+f Meta+f" value={query} onChange={event => setQuery(event.target.value)} placeholder={t('Search settings', 'Cari pengaturan')} aria-label={t('Search settings', 'Cari pengaturan')} />{query && <button type="button" onClick={() => setQuery('')} aria-label={t('Clear settings search', 'Kosongkan pencarian pengaturan')}><X size={14} /></button>}</label>
    <div className="settings-navigation-scroll" data-searching={!!query.trim()}>{groups.map(group => {
      const items = sections.filter(section => section.group === group.id);
      const heading = mode === 'local' && group.id === 'personal' ? t('Personal', 'Pribadi')
        : mode === 'local' && group.id === 'account' ? t('Security', 'Keamanan') : t(group.en, group.idn);
      return items.length > 0 && <section className="settings-nav-group" key={group.id} aria-labelledby={`settings-group-${group.id}`}><h3 id={`settings-group-${group.id}`}>{heading}</h3>{items.map(item => {
        const Icon = icons[item.id];
        return <Link key={item.id} href={item.href} aria-current={pathname === item.href || item.id === 'billing' && pathname.startsWith('/billing/') ? 'page' : undefined} onClick={event => visit(event, item.href, item.id === 'billing')}><Icon size={14} /><span>{t(item.en, item.idn)}</span></Link>;
      })}</section>;
    })}
    {controls.length > 0 && <section className="settings-nav-group settings-search-results" aria-label={t('Matching settings', 'Pengaturan yang cocok')}><h3>{t('Settings', 'Pengaturan')}</h3>{controls.map(item => <Link key={item.href} href={item.href} onClick={event => visit(event, item.href, item.section === 'billing')}><Search size={15} /><span>{t(item.en, item.idn)}</span></Link>)}</section>}
    {sections.length === 0 && controls.length === 0 && <p className="settings-search-empty" role="status">{t('No matching settings. Try “compute”, “storage”, or “email”.', 'Pengaturan tidak ditemukan. Coba “komputasi”, “penyimpanan”, atau “email”.')}</p>}</div>
  </nav>;
}
