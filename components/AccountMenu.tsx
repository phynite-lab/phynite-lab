'use client';

import '@/app/lab-ui.css';
import '@/app/navigation-ui.css';
import '@/app/workspace-utilities.css';

import { useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Bell, BookOpen, Bot, Check, ChevronRight, CircleHelp, ChevronUp, ChevronsUpDown, Cpu, CreditCard, Gauge, HardDrive, LogOut, Monitor, Moon, Palette, Settings, SlidersHorizontal, Sun, Tags } from 'lucide-react';
import { useSiteTheme } from '@/app/use-site-theme';
import { applySiteTheme } from '@/lib/site-theme';
import { useResearchShell } from './ResearchShellContext';
import { hasUserProfile, signOut, type PhyniteSession } from '@/app/auth-client';
import { confirmUnsavedSettings } from '@/app/use-unsaved-settings';
import { useAccountSettings } from '@/app/use-account-settings';
import { useLocale } from '@/app/locale-provider';
import { useInboxUnread } from '@/app/use-inbox-unread';

export function ProfileAvatar({ photo, name, large = false }: { photo?: string; name: string; large?: boolean }) {
  return <span className={`lab-avatar${large ? ' lab-avatar-large' : ''}`}>{photo
    // Profile photos are validated, resized data URLs; no remote image request is needed.
    // eslint-disable-next-line @next/next/no-img-element
    ? <img src={photo} alt="" /> : name.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}</span>;
}

const localShortcuts = [
  ['/account', 'Settings', 'Pengaturan', Settings],
  ['/account/ai-agents', 'AI agents', 'Agen AI', Bot],
  ['/account/compute', 'Compute', 'Komputasi', Cpu],
  ['/account/usage', 'Usage', 'Pemakaian', Gauge],
] as const;

function AccountTheme({ onSelect }: { onSelect: () => void }) {
  const { preference } = useSiteTheme();
  const { t } = useLocale();
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const delay = useRef<number | undefined>(undefined);
  const [expanded, setExpanded] = useState(false);
  const modes = [
    ['light', t('Light', 'Terang'), Sun],
    ['dark', t('Dark', 'Gelap'), Moon],
    ['system', t('System', 'Sistem'), Monitor],
  ] as const;
  useEffect(() => () => window.clearTimeout(delay.current), []);
  const reveal = (focus = false) => {
    window.clearTimeout(delay.current);
    setExpanded(true);
    if (focus) requestAnimationFrame(() => panel.current?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus());
  };
  const label = t('Theme', 'Tema');
  return <div className="lab-account-theme" role="none"
    onPointerEnter={event => { if (event.pointerType === 'mouse') reveal(); }}
    onPointerLeave={event => {
      if (event.pointerType !== 'mouse') return;
      window.clearTimeout(delay.current);
      delay.current = window.setTimeout(() => {
        if (!panel.current?.contains(document.activeElement)) setExpanded(false);
      }, 130);
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false); }}
    onKeyDown={event => {
      if (event.key === 'ArrowRight') {
        event.preventDefault(); event.stopPropagation(); reveal(true);
      } else if (expanded && (event.key === 'Escape' || event.key === 'ArrowLeft')) {
        event.preventDefault(); event.stopPropagation(); setExpanded(false); trigger.current?.focus();
      }
    }}>
    <button type="button" role="menuitem" ref={trigger} aria-haspopup="menu" aria-expanded={expanded} aria-controls={id}
      onClick={event => {
        if (expanded && event.detail && !window.matchMedia('(hover:hover)').matches) setExpanded(false);
        else reveal(event.detail === 0);
      }}>
      <Palette size={16} aria-hidden="true" />{label}<ChevronRight size={16} aria-hidden="true" />
    </button>
    {expanded && <div id={id} ref={panel} role="menu" aria-label={label} onKeyDown={event => {
      if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault(); event.stopPropagation();
      const options = Array.from(event.currentTarget.querySelectorAll('button'));
      const index = options.indexOf(document.activeElement as HTMLButtonElement);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : index + (event.key === 'ArrowUp' ? -1 : 1);
      options[(next + options.length) % options.length]?.focus();
    }}>
      {modes.map(([value, name, Icon]) => <button key={value} type="button" role="menuitemradio"
        aria-checked={value === preference} onClick={() => { applySiteTheme(value); onSelect(); }}>
        <Icon size={16} aria-hidden="true" />{name}{preference === value && <Check size={16} aria-hidden="true" />}
      </button>)}
    </div>}
  </div>;
}

export function AccountMenu({ session, variant = 'header', onNavigate }: { session: PhyniteSession; variant?: 'header' | 'sidebar' | 'rail' | 'mobile'; onNavigate?: () => void }) {
  const shell = useResearchShell();
  const { settings } = useAccountSettings(session.user.email, session.user.id);
  const { t } = useLocale();
  const local = session.mode === 'local';
  const cloudConnected = session.cloud?.authenticated === true;
  const [open, setOpen] = useState(false);
  const standaloneUnread = useInboxUnread(!local && !shell && !session.user.isDeveloper ? session.user.id : undefined);
  const hasUnread = shell ? Boolean(shell.inboxUnread) : standaloneUnread;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const container = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  const focusMenu = useRef<'first' | 'last' | null>(null);
  const address = local ? session.cloud?.account || t('Phynite Lab connected', 'Phynite Lab terhubung') : session.user.email;
  const menuGroups = [
    [{ id: 'inbox', href: '/inbox', en: 'Inbox', idn: 'Kotak masuk', Icon: Bell }, { id: 'account', href: '/account', en: 'Settings', idn: 'Pengaturan', Icon: SlidersHorizontal }, { id: 'usage', href: '/account/usage', en: 'Usage', idn: 'Pemakaian', Icon: HardDrive }, { id: 'billing', href: '/billing', en: 'Billing', idn: 'Tagihan', Icon: CreditCard }],
    [{ id: 'pricing', href: '/pricing', en: 'Pricing', idn: 'Harga', Icon: Tags }, { id: 'guide', href: '/guide#account', en: 'Help', idn: 'Bantuan', Icon: BookOpen }],
  ] as const;
  useEffect(() => {
    if (!open) return;
    if (focusMenu.current) {
      const items = container.current?.querySelectorAll<HTMLElement>('[role="menuitem"]');
      items?.[focusMenu.current === 'last' ? items.length - 1 : 0]?.focus();
      focusMenu.current = null;
    }
    const outside = (event: PointerEvent) => { if (!container.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  const close = () => { setOpen(false); onNavigate?.(); };
  const localConnections = <div className={`lab-local-connection-actions${variant === 'rail' ? ' lab-local-connection-actions--rail' : ''}`} data-account-variant={variant} aria-label={t('Workspace settings', 'Pengaturan workspace')}>
    <Link href="/account/appearance" aria-label={t('Settings', 'Pengaturan')} title={t('Settings', 'Pengaturan')} onClick={onNavigate}><Settings size={16} aria-hidden="true" /><span className="lab-local-action-label">{t('Settings', 'Pengaturan')}</span></Link>
  </div>;
  if (shell && variant === 'header') return local && !hasUserProfile(session) ? localConnections : null;
  // Local workspaces always expose device settings, including without a
  // Cloud profile. Cloud connections remain available inside Settings.
  if (!hasUserProfile(session)) return local ? localConnections : null;
  return <div data-local={local || undefined} className={`lab-account-menu${variant === 'sidebar' ? ' lab-account-menu--sidebar' : variant === 'rail' ? ' lab-account-menu--rail' : variant === 'mobile' ? ' lab-account-menu--mobile' : ''}`} ref={container} onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }} onKeyDown={event => {
    if (event.key === 'Escape' && open) { event.preventDefault(); setOpen(false); toggle.current?.focus(); return; }
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        focusMenu.current = event.key === 'ArrowUp' ? 'last' : 'first';
        setOpen(true);
      }
      return;
    }
    if (event.key === ' ' && event.target instanceof HTMLAnchorElement) {
      event.preventDefault(); event.target.click(); return;
    }
    const items = Array.from(container.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? index + 1 : index <= 0 ? items.length - 1 : index - 1;
      items[event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : next % items.length]?.focus();
    }
  }}>
    <button ref={toggle} className="lab-account-toggle" type="button" aria-label={t('Account menu', 'Menu akun')} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <ProfileAvatar photo={settings.avatarDataUrl} name={settings.displayName} />
      {hasUnread && <span className="lab-account-unread-dot" aria-label={t('Unread messages', 'Pesan belum dibaca')} />}
      {variant === 'sidebar' && <>
        <span className="lab-account-sidebar-copy"><strong>{settings.displayName}</strong>{local && <small title={address}>{address}</small>}</span>
        {local ? <ChevronsUpDown className="lab-account-sidebar-chevron" size={14} aria-hidden="true" /> : <ChevronUp className="lab-account-sidebar-chevron" size={14} aria-hidden="true" />}
      </>}
    </button>
    {open && (
      <div className="lab-account-popover" role="menu" aria-label={t('Account settings', 'Pengaturan akun')}>
        {(!local || variant !== 'sidebar') && <a className="lab-account-identity" role="menuitem" href="/profile" onClick={event => {
          if (shell && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); shell.navigate('profile', '/profile'); }
          close();
        }}>
          {local && <ProfileAvatar photo={settings.avatarDataUrl} name={settings.displayName} />}
          <div className="lab-account-identity-text">
            <strong title={settings.displayName}>{settings.displayName}</strong>
            <span title={address}>{address}</span>
          </div>
        </a>}
        {local && <>
          <div className="lab-account-menu-group" role="group">
            {localShortcuts.map(([href, en, idn, Icon]) => <Link key={href} role="menuitem" href={href} onClick={event => {
              if (shell && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
                event.preventDefault(); shell.navigate('account', href);
              }
              close();
            }}><Icon size={16} aria-hidden="true" />{t(en, idn)}</Link>)}
            {session.cloud?.research && <a role="menuitem" href="https://research.phynitelab.com/#personal/billing" target="_blank" rel="noopener noreferrer" onClick={close}>
              <CreditCard size={16} aria-hidden="true" />{t('Billing', 'Tagihan')}<ArrowUpRight className="lab-account-outbound" size={13} aria-hidden="true" />
            </a>}
          </div>
          <AccountTheme onSelect={() => { setOpen(false); toggle.current?.focus(); }} />
          <div className="lab-account-menu-group" role="group">
            <a role="menuitem" href="/guide#account" target="_blank" rel="noopener noreferrer" onClick={close}>
              <CircleHelp size={16} aria-hidden="true" />{t('Help', 'Bantuan')}<ArrowUpRight className="lab-account-outbound" size={13} aria-hidden="true" />
            </a>
            <a role="menuitem" href="https://phynitelab.com/contact" target="_blank" rel="noopener noreferrer" onClick={close}>
              <ArrowUpRight size={16} aria-hidden="true" />{t('Talk to us', 'Hubungi kami')}
            </a>
          </div>
        </>}
        {!local && !session.user.isDeveloper && menuGroups.map((items, index) => <div className="lab-account-menu-group" role="group" key={index}>{items.map(item => <a role="menuitem" href={item.href} key={item.id} onClick={event => {
          if (shell && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) { event.preventDefault(); shell.navigate(item.id === 'inbox' ? 'inbox' : item.id === 'guide' || item.id === 'pricing' ? 'home' : item.id === 'billing' ? 'billing' : 'account', item.href); }
          close();
        }}><item.Icon size={16} /><span>{t(item.en, item.idn)}</span>{item.id === 'inbox' && hasUnread && <span className="lab-account-inbox-dot" aria-label={t('Unread messages', 'Pesan belum dibaca')} />}</a>)}</div>)}
        <div className="lab-account-logout">
          {local ? cloudConnected ? <button role="menuitem" aria-disabled={busy} onClick={async () => {
            if (busy || !confirmUnsavedSettings()) return;
            setBusy(true);
            setError('');
            try {
              await signOut({ mode: 'local', accountId: session.cloud?.accountId });
              setOpen(false);
              onNavigate?.();
            } catch {
              setError(t('Could not disconnect Phynite Cloud. Try again.', 'Phynite Cloud belum dapat diputus. Coba lagi.'));
            } finally {
              setBusy(false);
            }
          }}><LogOut size={16} />{session.cloud?.research ? (busy ? t('Signing out…', 'Sedang keluar…') : t('Sign out', 'Keluar')) : busy ? t('Disconnecting cloud…', 'Memutus cloud…') : t('Sign out of Phynite Cloud', 'Keluar dari Phynite Cloud')}</button> : <Link role="menuitem" href="/account/account#cloud" onClick={close}><SlidersHorizontal size={16} /><span>{t('Connect Phynite Cloud', 'Hubungkan Phynite Cloud')}</span></Link> : <button role="menuitem" aria-disabled={busy} onClick={async () => {
            // Keep focus in the menu so a failed request leaves its error visible.
            if (busy || !confirmUnsavedSettings()) return;
            setBusy(true);
            setError('');
            try {
              await signOut();
              window.location.assign('/login');
            } catch {
              setError(t('Could not log out. Try again.', 'Belum dapat keluar. Coba lagi.'));
              setBusy(false);
            }
          }}><LogOut size={16} />{busy ? t('Logging out...', 'Keluar...') : t('Log out', 'Keluar')}</button>}
        </div>
        {error && <p role="alert">{error}</p>}
      </div>
    )}
  </div>;
}
