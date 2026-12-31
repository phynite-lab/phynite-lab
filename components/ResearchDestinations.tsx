'use client';

import { useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, Check, ChevronDown, CircleHelp, Cpu, Database, FlaskConical, Folder, GraduationCap, Keyboard, Monitor, NotebookText, PanelLeft, Layers, Plus, Search, UsersRound } from 'lucide-react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import { useLocale } from '@/app/locale-provider';
import { useSession } from '@/app/use-session';
import { useAccountSettings } from '@/app/use-account-settings';
import { useCanvasWorkspace, workspaceProjects } from './CanvasWorkspace';
import { ProfileAvatar } from './AccountMenu';
import { useResearchShell } from './ResearchShellContext';

export function MobileWorkspaceName() {
  const { t } = useLocale();
  const { account, selected, spaces } = useCanvasWorkspace();
  if (!account) return t('Local workspace', 'Workspace lokal');
  if (selected === 'all') return t('All workspaces', 'Semua workspace');
  return spaces.find(space => space.id === selected)?.name ?? t('Personal','Pribadi');
}

export function WorkspaceSwitch() {
  const { session } = useSession();
  const { settings, photo } = useAccountSettings(session);
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const shell = useResearchShell();
  const { spaces, selected, select, renewAccess, account } = useCanvasWorkspace();
  const [query, setQuery] = useState('');
  const localLabel = t('Local workspace', 'Workspace lokal');
  const choices = [
    { id: 'all', name: t('All workspaces', 'Semua workspace') },
    { id: 'personal', name: t('Personal workspace', 'Workspace pribadi') },
    ...spaces,
  ];
  const current = choices.find(space => space.id === selected) ?? choices[1];
  const shortName = current.id === 'personal' ? t('Personal','Pribadi') : current.name;
  const matches = choices.filter(space => space.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const icon = (id: string) => id === 'all' ? <Layers size={16} /> : id === 'personal'
    ? <ProfileAvatar photo={photo} name={settings.displayName} /> : <UsersRound size={16} />;
  const choose = (workspace: string) => {
    select(workspace);
    setOpen(false);
    trigger.current?.focus();
    shell?.navigate('home', '/workspace');
  };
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
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus();
    }
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    const options = [...event.currentTarget.querySelectorAll<HTMLElement>('.v6-switch-menu :is(button,a,input)')];
    if (!options.length) return;
    event.preventDefault();
    const index = options.indexOf(event.target as HTMLElement);
    options[(Math.max(0, index) + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length].focus();
  }}>
    <button type="button" ref={trigger} aria-expanded={open} onClick={() => {
      if (!open) { setQuery(''); renewAccess(); }
      setOpen(!open);
    }}>
      {account ? icon(current.id) : <Monitor size={14} />}
      <span>{account ? shortName : localLabel}</span><ChevronDown size={14} />
    </button>
    {open && <div className="v6-switch-menu">
      {account ? <>
        <label><Search size={15}/><input autoFocus type="search" autoComplete="off"
          aria-label={t('Find a workspace', 'Cari workspace')} placeholder={t('Search workspaces…', 'Cari workspace…')}
          value={query} onChange={event => setQuery(event.target.value)} onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing && matches.length) {
              event.preventDefault(); event.stopPropagation(); choose(matches[0].id);
            }
          }}/></label>
        {matches.map(space => <button key={space.id} type="button" title={space.name}
          aria-pressed={space.id === selected} onClick={() => choose(space.id)}>
          {icon(space.id)}<span>{space.name}</span>{space.id === selected && <Check size={14}/>}
        </button>)}
        {!matches.length && <p role="status">{t('No matching workspaces', 'Workspace tidak ditemukan')}</p>}
        <hr/>
        <a href="https://research.phynitelab.com/#personal/workspaces?detail=create" target="_blank" rel="noopener noreferrer"
          onClick={() => { setOpen(false); window.addEventListener('focus', () => renewAccess(true), { once: true }); }}>
          <Plus size={16}/>{t('New workspace', 'Workspace baru')}
        </a>
      </> : <>
        <div>{localLabel}<Check size={14}/></div>
        <Link href="/account#cloud" onClick={() => setOpen(false)}>{t('Open Research workspace', 'Buka workspace Research')}</Link>
      </>}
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
    return <Link key={id} href={href} prefetch={false} data-tour={id} aria-current={!project && view === id ? 'page' : undefined} onClick={event => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault(); shell.navigate('home', href);
    }}>{!compact && <Icon size={14} />}{label}</Link>;
  });
  if (compact) return <nav className="v6-phone-tabs" aria-label={t('Monitoring','Pemantauan')}>{links}</nav>;
  const command = (name: string) => { shell.closeMobileNavigation(); window.dispatchEvent(new Event(name)); };
  return <nav className="v6-destinations" aria-label={t('Workspace features', 'Fitur workspace')}>
    {project && <button onClick={() => command('phynite:open-project-runs')}><Activity size={14}/>{t('Runs','Eksekusi')}</button>}
    {links}
    <div className="v6-help">
      {project ? <button onClick={() => command('phynite:open-canvas-shortcuts')}><Keyboard size={14}/>{t('Keyboard shortcuts','Pintasan keyboard')}</button> :
        <a href="/guide" target="_blank" rel="noopener noreferrer"><CircleHelp size={14}/>{t('Help & guides','Bantuan & panduan')}</a>}
      <button title={t('Replay product tour','Ulangi tur aplikasi')} aria-label={t('Replay product tour','Ulangi tur aplikasi')} onClick={project ? () => command('phynite:open-canvas-tour') : replay}><GraduationCap size={14}/></button>
    </div>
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
    }}>
    <PanelLeft size={15} aria-hidden="true">
      <rect className="v6-expand-pane" x="4" y="4" width="5" height="16" rx="1" fill="currentColor" stroke="none" />
    </PanelLeft>
  </button>;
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
    <Link key={item.key} href={item.href} prefetch={false} title={item.name}><span>{item.name}</span></Link>)}</div>;
}
