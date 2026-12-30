'use client';

import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, Check, ChevronDown, CircleHelp, Cpu, Database, FlaskConical, Folder, GraduationCap, Keyboard, Monitor, NotebookText, PanelLeft, RefreshCw, Search, UsersRound } from 'lucide-react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useLocale } from '@/app/locale-provider';
import { useSession } from '@/app/use-session';
import { useAccountSettings } from '@/app/use-account-settings';
import { useCanvasWorkspace, workspaceProjects } from './CanvasWorkspace';
import { ProfileAvatar } from './AccountMenu';
import { useResearchShell } from './ResearchShellContext';

export function WorkspaceSwitch() {
  const { session } = useSession();
  const { settings } = useAccountSettings(session?.user.email ?? '', session?.user.id);
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const shell = useResearchShell();
  const { spaces, selected, select, refresh, failed, account } = useCanvasWorkspace();
  const [renewing, setRenewing] = useState(false);
  const team = spaces.find(space => space.id === selected);
  const research = session?.cloud?.research;
  const choose = (workspace: string) => {
    select(workspace);
    setOpen(false);
    trigger.current?.focus();
    shell?.navigate('home', '/workspace');
  };
  const label = research ? t('Personal', 'Pribadi') : t('Local workspace', 'Workspace lokal');
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);
  return <div className="v6-switch" ref={root} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (open && event.key === 'Escape') { event.stopPropagation(); setOpen(false); trigger.current?.focus(); }
  }}>
    <button type="button" ref={trigger} aria-expanded={open} onClick={() => setOpen(!open)}>
      {team ? <UsersRound size={15} /> : research ? <ProfileAvatar photo={settings.avatarDataUrl} name={settings.displayName || session?.cloud?.account || label} /> : <Monitor size={14} />}
      <span>{team?.name ?? label}</span><ChevronDown size={14} />
    </button>
    {open && <div className="v6-switch-menu">
      {account ? <>
        {[{ id: 'personal', name: label }, ...spaces].map(space => <button key={space.id} type="button"
          aria-pressed={space.id === selected} onClick={() => choose(space.id)}>
          {space.id === 'personal' ? <ProfileAvatar photo={settings.avatarDataUrl} name={settings.displayName || session?.cloud?.account || label} /> : <UsersRound size={15} />}
          <span>{space.name}</span>{space.id === selected && <Check size={14}/>}
        </button>)}
        <button type="button" aria-disabled={renewing} onClick={() => {
          if (renewing) return;
          setRenewing(true);
          void refresh(true).finally(() => setRenewing(false));
        }}><RefreshCw size={14}/><span>{renewing ? t('Refreshing…', 'Memperbarui…') : failed ? t('Retry access', 'Coba lagi') : t('Refresh access', 'Perbarui akses')}</span></button>
      </> : <div>{label}<Check size={14}/></div>}
      <Link href="/account/account#cloud" onClick={() => setOpen(false)}>{research ? t('Manage monitoring', 'Kelola pemantauan') : t('Open Research workspace', 'Buka workspace Research')}</Link>
      {research && <a href="https://research.phynitelab.com/" target="_blank" rel="noopener noreferrer" onClick={() => setOpen(false)}>{t('Team workspaces', 'Workspace tim')}</a>}
    </div>}
  </div>;
}

export function ResearchDestinations({ project, replay, compact = false }: { project: boolean; replay: () => void; compact?: boolean }) {
  const shell = useResearchShell()!;
  const { t } = useLocale();
  const view = new URLSearchParams(shell.location.split('?')[1]).get('view') ?? 'projects';
  const destinations = [
    ['projects', t('Projects','Proyek'), Folder],
    ['runs', t('Runs','Eksekusi'), Activity],
    ['compute', t('Compute','Komputasi'), Cpu],
    ['labbook', 'Labbook', NotebookText],
    ['materials', t('Materials','Material'), Database],
    ['modules', t('Tools','Alat'), FlaskConical],
  ] as const;
  const primary = destinations.slice(0, 3);
  if (compact && !primary.some(([id]) => id === view)) return null;
  const links = (compact ? primary : destinations).filter(([id]) => !project || id === 'modules').map(([id, label, Icon]) => {
    const href = id === 'projects' ? '/workspace' : '/workspace?view=' + id;
    return <Link key={id} href={href} aria-current={!project && view === id ? 'page' : undefined} onClick={event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); shell.navigate('home', href);
    }}>{!compact && <Icon size={14} />}{label}</Link>;
  });
  if (compact) return <nav className="v6-phone-tabs" aria-label={t('Monitoring','Pemantauan')}>{links}</nav>;
  const command = (name: string) => { shell.closeMobileNavigation(); window.dispatchEvent(new Event(name)); };
  return <nav className="v6-destinations" aria-label={t('Workspace features', 'Fitur workspace')}>
    {project && <button onClick={() => command('phynite:open-project-runs')}><Activity size={14}/>{t('Runs','Eksekusi')}</button>}
    {links}
    {project ? <button onClick={() => command('phynite:open-canvas-shortcuts')}><Keyboard size={14}/>{t('Keyboard shortcuts','Pintasan keyboard')}</button> :
    <div className="v6-help">
      <a href="/guide" target="_blank" rel="noopener noreferrer"><CircleHelp size={14}/>{t('Help & guides','Bantuan & panduan')}</a>
      <button title={t('Replay product tour','Ulangi tur aplikasi')} aria-label={t('Replay product tour','Ulangi tur aplikasi')} onClick={replay}><GraduationCap size={14}/></button>
    </div>}
  </nav>;
}

export function SidebarExpand() {
  const shell = useResearchShell();
  const { t } = useLocale();
  if (!shell || shell.preferences.sidebarDocked) return null;
  const label = t('Expand navigation sidebar', 'Buka navigasi');
  return <button type="button" className="v6-expand" aria-label={label} title={label} aria-keyshortcuts="["
    aria-controls="research-navigation" aria-expanded={shell.sidebarOpen} onClick={event => {
      shell.toggleSidebar(event.currentTarget);
      if (event.detail === 0) requestAnimationFrame(() => document.querySelector<HTMLElement>('#research-navigation :is(a[href],button:not(:disabled))')?.focus());
    }}><PanelLeft size={15} aria-hidden="true" /></button>;
}

export function SidebarHeading({ project, search }: { project: boolean; search?: React.ReactNode }) {
  const shell = useResearchShell()!;
  const { t } = useLocale();
  return <header className="research-sidebar-heading">
    {project ? <Link href="/workspace" className="v6-projects-back" onClick={event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); shell.navigate('home', '/workspace');
    }}><ArrowLeft size={14}/>{t('Projects','Proyek')}</Link> : <WorkspaceSwitch />}
    {search}
  </header>;
}

const TeamProjectSearch = dynamic(() => import('./TeamProjectSearch').then(module => module.TeamProjectSearch));

export function ProjectSearch() {
  const shell = useResearchShell()!;
  const { t } = useLocale();
  const workspace = useCanvasWorkspace();
  if (!shell.projectSearchOpen) return null;
  const browse = new URLSearchParams(shell.location.split('?')[1]).get('view');
  const showMatches = browse && browse !== 'projects';
  const team = showMatches && workspace.selected !== 'personal';
  const matches = showMatches && !team ? workspaceProjects(shell.projects, workspace)
    .filter(item => item.name.toLocaleLowerCase().includes(shell.projectQuery.trim().toLocaleLowerCase())) : [];
  return <div className="v6-quick-search"><label id="research-project-search" className="research-sidebar-search">
    <Search size={14} /><input autoFocus type="search" aria-label={t('Search projects', 'Cari proyek')} placeholder={t('Search projects', 'Cari proyek')} value={shell.projectQuery} onChange={event => shell.setProjectQuery(event.target.value)} onKeyDown={event => {
      if (event.key === 'Escape') { event.stopPropagation(); shell.setProjectQuery(''); shell.closeSidebarSearch(); }
      if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
        event.currentTarget.closest('.v6-quick-search')?.querySelector<HTMLElement>('a,button')?.click();
      }
    }} />
  </label>{team ? <TeamProjectSearch key={workspace.selected} /> : matches.slice(0,6).map(item =>
    <Link key={item.key} href={item.href} title={item.name}><span>{item.name}</span></Link>)}</div>;
}
