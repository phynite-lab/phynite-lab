'use client';

import { MobileWorkspaceName, ProjectSearch, ResearchDestinations, SidebarExpand, SidebarHeading } from './ResearchDestinations';
import { useGuidedTour } from './GuidedTour';
import { ResearchWelcome, ResearchTour } from './ResearchWelcome';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from 'react';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bell, FolderOpen, Menu, Monitor, Search, X } from 'lucide-react';
import { useSession } from '@/app/use-session';
import { canOpenLocalWorkspace } from '@/lib/research-access';
import { hasUserProfile } from '@/app/auth-client';
import { useLabAccount } from '@/app/use-lab-account';
import { ResearchAccessGate } from '@/app/research-access-gate';
import { useLocale } from '@/app/locale-provider';
import { useNavigationPreferences } from '@/app/use-navigation-preferences';
import { useCalculationWorkspace } from '@/app/use-calculation-workspace';
import { useWorkspaceCloudSync, WorkspaceCloudSyncContext } from '@/app/use-workspace-cloud-sync';
import { useInboxUnread } from '@/app/use-inbox-unread';
import { useSiteTheme } from '@/app/use-site-theme';
import { SettingsNavigation } from './SettingsNavigation';
import { CalculationIcon, FiguresIcon, MdLabIcon } from '@/app/tool-icons';
import { navigationSection, researchShellRoute, type NavigationAction, type NavigationSection } from '@/lib/navigation-preferences';
import { mergeStudioProjects } from '@/lib/project-navigation';
import { phyniteProjects, type PhyniteProject } from '@/lib/phynite-api';
import { AccountMenu } from './AccountMenu';

import { LocalNotificationObserver } from './LocalNotificationObserver';
import { LocalUpdateNotice } from './LocalUpdateNotice';

import { ResearchShellContext, type ResearchShellState, type SidebarSearch } from './ResearchShellContext';
import { matchesShortcut } from '@/lib/keyboard-preferences';
import { observeBrowserNavigation } from '@/lib/browser-navigation';
import '@/app/research-shell.css';
import '@/app/workspace-motion.css';
import '@/app/research-v6.css';

export const researchFeatures = {
  projects: { href: '/workspace', en: 'Projects', id: 'Project', Icon: FolderOpen },
  dft: { href: '/calculation', en: 'DFT Lab', id: 'DFT Lab', Icon: CalculationIcon },
  md: { href: '/md', en: 'MD Lab', id: 'MD Lab', Icon: MdLabIcon },
  figures: { href: '/calculation?view=figures', en: 'Figure Lab', id: 'Figure Lab', Icon: FiguresIcon },
  inbox: { href: '/inbox', en: 'Inbox', id: 'Kotak masuk', Icon: Bell },
  computer: { href: '/account/compute#your-computer', en: 'Your computer', id: 'Komputer Anda', Icon: Monitor },
} as const;


const subscribeLocation = (listener: () => void) => {
  window.addEventListener('popstate', listener);
  window.addEventListener('phynite:navigation-change', listener);
  return () => { window.removeEventListener('popstate', listener); window.removeEventListener('phynite:navigation-change', listener); };
};
const locationSnapshot = () => `${window.location.pathname}${window.location.search}`;

export function ResearchShellBoundary({ children }: { children: ReactNode }) {
  const path = usePathname();
  if (!researchShellRoute(path)) return <>{children}</>;
  return <ResearchAccessGate><ResearchShellOwner>{children}</ResearchShellOwner></ResearchAccessGate>;
}
function ResearchShellOwner({ children }: { children: ReactNode }) {
  const { session } = useSession();
  if (!session) return null;
  if (session.mode === 'local' && !canOpenLocalWorkspace(session.cloud)) {
    return <ResearchWelcome cloud={session.cloud ?? { authenticated: false }} />;
  }
  return <ResearchApplicationShell key={session.user.id}>{children}</ResearchApplicationShell>;
}

function ResearchApplicationShell({ children }: { children: ReactNode }) {
  const { session } = useSession();
  const owner = session!.user.id;
  useLabAccount(owner);
  const { t } = useLocale();
  const { theme } = useSiteTheme();
  const router = useRouter();
  const path = usePathname();
  const search = useSearchParams().toString();
  const currentLocation = useSyncExternalStore(subscribeLocation, locationSnapshot, () => `${path}?${search}`);
  const section = navigationSection(path, currentLocation.split('?')[1] ?? search);
  const projectWorkspace = path.startsWith('/projects/');
  const prefs = useNavigationPreferences(owner);
  const changePreferences = (action: NavigationAction) => {
    try { prefs.change(action); }
    catch { setNavigationError(t('You can pin up to 256 projects. Unpin a project before adding another.', 'Anda dapat mengepin hingga 256 project. Lepas satu pin sebelum menambahkan project lain.')); }
  };
  const cloud = useWorkspaceCloudSync(owner, section === 'ai');
  const local = useCalculationWorkspace();
  const [remote, setRemote] = useState<PhyniteProject[]>([]);
  const [remoteReady, setRemoteReady] = useState(false);
  const [inventoryError, setInventoryError] = useState('');
  const [navigationError, setNavigationError] = useState('');
  const [historyAvailability, setHistoryAvailability] = useState({ back: false, forward: false });
  const browserNavigation = useRef<ReturnType<typeof observeBrowserNavigation> | null>(null);
  const traversingHistory = useRef(false);
  useEffect(() => {
    const controller = observeBrowserNavigation(window, setHistoryAvailability);
    browserNavigation.current = controller;
    return () => { browserNavigation.current = null; controller.dispose(); };
  }, []);
  useEffect(() => { browserNavigation.current?.sync(); }, [currentLocation]);
  const [sidebarHost, setSidebarHost] = useState<HTMLDivElement | null>(null);
  const [sidebarHeaderHost, setSidebarHeaderHost] = useState<HTMLDivElement | null>(null);
  const [sidebarStatusHost, setSidebarStatusHost] = useState<HTMLDivElement | null>(null);
  const [workspaceResourcesHost, setWorkspaceResourcesHost] = useState<HTMLDivElement | null>(null);
  const [workspaceHeaderHost, setWorkspaceHeaderHost] = useState<HTMLDivElement | null>(null);
  const [slotSections, setSlotSections] = useState<Record<string, NavigationSection>>({});
  const [preview, setPreview] = useState<NavigationSection | null>(null);
  const tour = useGuidedTour('phynite:tour:v6:' + (session!.cloud?.accountId ?? owner), path === '/workspace', true);
  const guiding = tour.index !== null && tour.index >= 0;
  const showTourRail = guiding && (tour.index !== 2 || !currentLocation.startsWith('/workspace') || Boolean(search));
  const expandButton = () => document.querySelector<HTMLButtonElement>('.research-v6 .v6-expand');
  const [mobileOpen, setMobileOpen] = useState(false);
  const [mobileLayout, setMobileLayout] = useState(false);
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem('phynite:research-sidebar-width'));
      if (saved >= 208 && saved <= 400) return saved;
    } catch { /* Storage may be unavailable. */ }
    return 220;
  });
  const [contentWidth, setContentWidth] = useState(0);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const searchTrigger = useRef<HTMLButtonElement>(null);
  const closeSidebarSearch = useCallback(() => {
    setSearchOpen(false);
    searchTrigger.current?.focus({ preventScroll: true });
  }, []);
  const [sidebarSearch, setSidebarSearch] = useState<(SidebarSearch & { id: string }) | null>(null);
  const registerSidebarSearch = useCallback((id: string, metadata: SidebarSearch) => {
    setSidebarSearch({ id, ...metadata });
    return () => setSidebarSearch(current => current?.id === id ? null : current);
  }, []);
  const content = useRef<HTMLDivElement>(null);
  const navigation = useRef<HTMLDivElement>(null);
  const mobileTrigger = useRef<HTMLButtonElement>(null);
  const mobileOpener = useRef<HTMLElement | null>(null);
  const compactControlFocus = useRef<'account' | 'resources' | null>(null);
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const keyboardFocus = useRef(false);
  const resizeCleanup = useRef<(() => void) | null>(null);
  const handlers = useRef(new Map<NavigationSection, Set<(target: NavigationSection, href: string) => boolean | Promise<boolean>>>());
  const request = useRef(0);
  const unread = useInboxUnread(session?.mode === 'local' ? undefined : owner);
  const refreshProjects = useCallback((event?: unknown) => {
    const removedId = event instanceof CustomEvent ? event.detail?.removedProjectId : undefined;
    if (typeof removedId === 'string') setRemote(items => items.filter(item => item.id !== removedId));
    const token = ++request.current;
    void phyniteProjects.list().then(result => {
      if (request.current === token) { setRemote(result.projects); setRemoteReady(true); setInventoryError(''); }
    }).catch(() => { if (request.current === token) setInventoryError(t('Projects could not be loaded.', 'Project belum dapat dimuat.')); });
  }, [t, setRemote, setRemoteReady, setInventoryError]);
  useEffect(() => {
    queueMicrotask(() => refreshProjects());
    window.addEventListener('phynite:project-inventory-change', refreshProjects);
    window.addEventListener('focus', refreshProjects);
    return () => { window.removeEventListener('phynite:project-inventory-change', refreshProjects); window.removeEventListener('focus', refreshProjects); };
  }, [refreshProjects, path]);
  useEffect(() => {
    const target = content.current;
    if (!target) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const width = target.clientWidth;
        // Keep observer delivery passive when CSS/layout did not actually
        // change the available content width.
        setContentWidth(previous => previous === width ? previous : width);
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(target);
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, []);
  useEffect(() => {
    // CSS can hide the old host before matchMedia fires, leaving activeElement
    // at body. Remember the last intentional focus/pointer target until it moves.
    const remember = (event: Event) => {
      const target = event.target;
      if (!(target instanceof Element) || event.type === 'focusin' && target === document.body) return;
      compactControlFocus.current = target.closest('.lab-account-menu, .lab-local-connection-actions') ? 'account' : target.closest('.workspace-resources-meter') ? 'resources' : null;
    };
    const clear = () => { compactControlFocus.current = null; };
    document.addEventListener('focusin', remember, true);
    document.addEventListener('pointerdown', remember, true);
    window.addEventListener('blur', clear);
    return () => { document.removeEventListener('focusin', remember, true); document.removeEventListener('pointerdown', remember, true); window.removeEventListener('blur', clear); };
  }, []);
  useEffect(() => { compactControlFocus.current = null; }, [path]);
  useEffect(() => {

    const media = matchMedia('(max-width: 960px)');
    queueMicrotask(() => setMobileLayout(media.matches));
    const change = () => {
      const accountFocused = compactControlFocus.current === 'account';
      const resourceFocused = compactControlFocus.current === 'resources';
      const navigationFocused = navigation.current?.contains(document.activeElement);
      resizeCleanup.current?.();
      setMobileLayout(media.matches); setMobileOpen(false); setPreview(null);
      requestAnimationFrame(() => {
        if (resourceFocused) document.querySelector<HTMLElement>('.workspace-resources-meter')?.focus({ preventScroll: true });
        else if (accountFocused) {
          const target = media.matches
            ? document.querySelector<HTMLElement>('.lab-account-menu--mobile .lab-account-toggle') ?? mobileTrigger.current
            : expandButton() ?? navigation.current?.querySelector<HTMLElement>('.lab-account-toggle, .lab-local-connection-actions a');
          target?.focus({ preventScroll: true });
        }
        else if (navigationFocused) (media.matches ? document.querySelector<HTMLElement>('.workflow-history-controls button[aria-controls="research-navigation"]') ?? mobileTrigger.current : expandButton() ?? navigation.current?.querySelector<HTMLElement>('a,button'))?.focus({ preventScroll: true });
      });
    };
    media.addEventListener('change', change);
    return () => { media.removeEventListener('change', change); resizeCleanup.current?.(); if (closeTimer.current) clearTimeout(closeTimer.current); };
  }, [setPreview]);
  useEffect(() => {
    if (!mobileOpen) return;
    const previous = document.body.style.overflow;
    const trigger = mobileOpener.current ?? mobileTrigger.current;
    document.body.style.overflow = 'hidden';
    Array.from(navigation.current?.querySelectorAll<HTMLElement>('a[href],button:not(:disabled),input:not(:disabled)') ?? []).find(element => element.getClientRects().length > 0)?.focus();
    return () => { document.body.style.overflow = previous; if (trigger?.isConnected && trigger.getClientRects().length) trigger.focus(); };
  }, [mobileOpen]);
  // Only expose the device snapshot after its owner has been verified. Keep
  // those local projects even when a linked ID is absent from the inventory;
  // stale remote metadata must not hide the preserved research project.
  const projects = useMemo(() => mergeStudioProjects(cloud.ready ? local.projects : [], remote, cloud.ready ? local.trashProjects : []), [cloud.ready, local.projects, local.trashProjects, remote]);
  const registerSlot = useCallback((id: string, value: NavigationSection) => {
    setSlotSections(current => ({ ...current, [id]: value }));
    return () => setSlotSections(current => { const next = { ...current }; delete next[id]; return next; });
  }, []);
  const registerNavigation = useCallback((value: NavigationSection, handler: (target: NavigationSection, href: string) => boolean | Promise<boolean>) => {
    const registered = handlers.current.get(value) ?? new Set();
    registered.add(handler); handlers.current.set(value, registered);
    return () => { registered.delete(handler); if (!registered.size) handlers.current.delete(value); };
  }, []);
  const openSidebar = useCallback(() => {
    // An explicit open must outlive a hover-exit timer from the previous panel.
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
    if (matchMedia('(max-width: 960px)').matches) { mobileOpener.current = document.activeElement as HTMLElement; setMobileOpen(true); } else setPreview(section);
  }, [section, setPreview]);
  const settingsSidebar = section === 'account' || section === 'billing';
  const docked = prefs.preferences.sidebarDocked;
  const sidebarOpen = showTourRail || (mobileLayout ? mobileOpen : docked || Boolean(preview));
  const toggleSidebar = useCallback((trigger?: HTMLElement) => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
    setPreview(null);
    if (matchMedia('(max-width: 960px)').matches) {
      if (!mobileOpen) mobileOpener.current = trigger ?? document.activeElement as HTMLElement;
      setMobileOpen(!mobileOpen);
    } else {
      prefs.change({ type: 'dock', docked: !docked });
    }
  }, [mobileOpen, prefs, docked]);
  const closeMobileNavigation = useCallback(() => setMobileOpen(false), []);
  const focusKeepsPreview = useCallback(() => {
    const focused = document.activeElement;
    return navigation.current?.contains(focused) && (keyboardFocus.current || focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement);
  }, []);
  const navigate = useCallback((target: NavigationSection, href: string) => {
    void (async () => {
      try {
        setNavigationError('');
        let handled = false;
        for (const callback of [...(handlers.current.get(section) ?? [])]) if (await callback(target, href)) handled = true;
        if (!handled) {
          if (cloud.ready && cloud.status === 'syncing') await cloud.flush();
          if (new URL(href, window.location.href).pathname === window.location.pathname && (section === 'dft' || section === 'figures' || section === 'md')) {
            window.history.pushState(window.history.state, '', href);
            window.dispatchEvent(new PopStateEvent('popstate'));
          } else router.push(href);
        }
        const focused = document.activeElement;
        const keepFocus = navigation.current?.contains(focused) && (keyboardFocus.current || focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement);
        const keepPreview = !docked && !matchMedia('(max-width: 960px)').matches && (navigation.current?.matches(':hover') || keepFocus);
        setMobileOpen(false); setPreview(keepPreview ? target : null); setQuery(''); setSearchOpen(false);
      } catch { setNavigationError(t('Your changes could not be saved. Retry before leaving this workspace.', 'Perubahan belum dapat disimpan. Coba lagi sebelum meninggalkan workspace ini.')); }
    })();
  }, [section, cloud, router, t, docked]);
  const traverseHistory = (direction: -1 | 1) => {
    if (traversingHistory.current || !(direction === -1 ? historyAvailability.back : historyAvailability.forward)) return;
    traversingHistory.current = true;
    void (async () => {
      try {
        setNavigationError('');
        if (!('navigation' in window) && document.querySelector('[data-settings-dirty="true"]') && !window.confirm(t('Discard unsaved settings changes?', 'Abaikan perubahan pengaturan yang belum disimpan?'))) return;
        const href = browserNavigation.current?.target(direction) ?? window.location.href;
        const url = new URL(href, window.location.href), target = navigationSection(url.pathname, url.search.slice(1));
        for (const callback of [...(handlers.current.get(section) ?? [])]) await callback(target, href);
        if (cloud.ready && cloud.status === 'syncing') await cloud.flush();
        setMobileOpen(false); setPreview(null);
        window.history.go(direction);
      } catch { setNavigationError(t('Your changes could not be saved. Retry before leaving this workspace.', 'Perubahan belum dapat disimpan. Coba lagi sebelum meninggalkan workspace ini.')); }
      finally { traversingHistory.current = false; }
    })();
  };
  const value: ResearchShellState = { section, location: currentLocation, sidebarHost, sidebarHeaderHost, sidebarStatusHost, workspaceResourcesHost, inboxUnread: unread, workspaceHeaderHost, contentWidth, projects, projectsReady: remoteReady && (cloud.ready || cloud.status === 'error'), projectsError: inventoryError, projectSearchOpen: searchOpen, closeSidebarSearch, projectQuery: query, setProjectQuery: setQuery,
    preferences: prefs.preferences, preferencesStatus: prefs.status, changePreferences, openSidebar, sidebarOpen, toggleSidebar, canGoBack: historyAvailability.back, canGoForward: historyAvailability.forward, traverseHistory, closeMobileNavigation, navigate, refreshProjects, registerSlot, registerSidebarSearch, registerNavigation };
  const hasSlot = Object.values(slotSections).includes(section);
  const workflowSidebar = projectWorkspace;
  const canBrowse = !hasSlot && !workflowSidebar && !settingsSidebar;
  const label = (id: NavigationSection) => id === 'home' ? session?.cloud?.research ? t('Personal','Pribadi') : t('Local workspace','Workspace lokal') : id === 'profile' ? t('Profile', 'Profil') : id === 'account' ? t('Settings', 'Pengaturan') : id === 'billing' ? t('Billing', 'Tagihan') : id === 'ai' ? 'Phynite AI' : t(researchFeatures[id].en, researchFeatures[id].id);
  const leave = useCallback(() => { if (!docked && !mobileOpen) { if (closeTimer.current) clearTimeout(closeTimer.current); closeTimer.current = setTimeout(() => { if (!resizeCleanup.current && !navigation.current?.matches(':hover') && !focusKeepsPreview() && !document.querySelector('[data-research-sidebar-interaction]')) setPreview(null); }, 180); } }, [docked, mobileOpen, focusKeepsPreview, setPreview]);
  useEffect(() => {
    const element = navigation.current;
    if (!element) return;
    // Native DOM events include lab portals, whose React ancestry stays in the editor.
    const enterPanel = () => { keyboardFocus.current = false; if (closeTimer.current) clearTimeout(closeTimer.current);  };
    const pointerDown = () => { keyboardFocus.current = false; };
    const focusIn = (event: FocusEvent) => { if (event.target instanceof Element && event.target.matches(':focus-visible')) keyboardFocus.current = true; };
    const focusOut = (event: FocusEvent) => { if (!(event.relatedTarget instanceof Node) || !element.contains(event.relatedTarget)) leave(); };
    const keyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      const inside = element.contains(document.activeElement);
      if (inside) keyboardFocus.current = true;
      if (!inside && document.activeElement instanceof Element && document.activeElement.closest('dialog[open],[role="dialog"][aria-modal="true"],[data-research-sidebar-interaction]')) return;
      if (event.key === 'Escape' && (inside || !docked && preview || mobileOpen)) {
        event.preventDefault(); setPreview(null); setMobileOpen(false);
        // Return focus outside the hidden panel without reopening a rail hover preview.
        requestAnimationFrame(() => (mobileLayout ? mobileTrigger.current : expandButton())?.focus());
      }
      if (mobileOpen && event.key === 'Tab') {
        const items = Array.from(element.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input, [tabindex="0"]')).filter(item => item.getClientRects().length);
        const first = items[0], last = items.at(-1);
        // Opening the drawer and its first key event can precede initial focus.
        if (!inside || event.shiftKey && document.activeElement === first || !event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          (event.shiftKey ? last : first)?.focus();
        }
      }
    };
    element.addEventListener('pointerenter', enterPanel);
    element.addEventListener('pointerleave', leave);
    element.addEventListener('pointerdown', pointerDown);
    element.addEventListener('focusin', focusIn);
    element.addEventListener('focusout', focusOut);
    window.addEventListener('keydown', keyDown);
    return () => { element.removeEventListener('pointerenter', enterPanel); element.removeEventListener('pointerleave', leave); element.removeEventListener('pointerdown', pointerDown); element.removeEventListener('focusin', focusIn); element.removeEventListener('focusout', focusOut); window.removeEventListener('keydown', keyDown); };
  }, [leave, docked, mobileOpen, preview, section, mobileLayout]);
  useEffect(() => {
    const shortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || (event.target instanceof Element && event.target.closest('dialog[open],[role="dialog"],input,select,[contenteditable="true"]'))) return;
      if (!(event.target instanceof HTMLTextAreaElement) && matchesShortcut(event, 'open-settings')) { event.preventDefault(); navigate('account', '/account/appearance'); }
      else if (!(event.target instanceof HTMLTextAreaElement) && (matchesShortcut(event, 'toggle-sidebar') || event.key === '[' && !event.ctrlKey && !event.metaKey && !event.altKey)) {
        event.preventDefault();
        toggleSidebar();
      }
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, [navigate, toggleSidebar]);
  const setSidebarWidth = (value: number) => {
    const next = Math.min(400, Math.max(208, Math.round(value)));
    setWidth(next);
    try { localStorage.setItem('phynite:research-sidebar-width', String(next)); } catch { /* session only */ }
  };
  const replayTour = () => { setMobileOpen(false); setPreview(null); tour.start(); };
  const searchButton = (canBrowse || workflowSidebar) && <button type="button" ref={searchTrigger} data-sidebar-search data-hint={t('Search', 'Cari')}
    aria-label={workflowSidebar ? sidebarSearch?.label ?? t('Search nodes','Cari node') : t('Search projects','Cari proyek')}
    aria-expanded={searchOpen} aria-controls={workflowSidebar ? sidebarSearch?.controls ?? 'workflow-project-search' : 'research-project-search'}
    onClick={() => { if (searchOpen) setQuery(''); setSearchOpen(!searchOpen); }}><Search size={14}/></button>;
  return <ResearchShellContext.Provider value={value}><WorkspaceCloudSyncContext.Provider value={{ owner, state: cloud }}>
    <div className="research-app-shell research-v6" data-project-header={projectWorkspace} data-section={section} data-research-theme={theme} data-docked={docked} data-settings={settingsSidebar} data-preview={Boolean(preview) || showTourRail && !docked} data-mobile-open={mobileOpen || showTourRail} style={{ '--research-sidebar-width': `${width}px` } as CSSProperties}>
      {session?.mode === 'local' && <><LocalNotificationObserver owner={owner} /><LocalUpdateNotice inert={mobileOpen} /></>}
      <div ref={setWorkspaceHeaderHost} className="research-workspace-header" hidden={!projectWorkspace} inert={mobileOpen} />
      <header className="research-mobile-header" inert={mobileOpen}>
        <button ref={mobileTrigger} type="button" aria-label={t('Open navigation', 'Buka navigasi')} aria-expanded={mobileOpen} aria-controls="research-navigation" onClick={() => { mobileOpener.current = mobileTrigger.current; setPreview(null); setMobileOpen(true); }}><Menu size={18} /></button>
        <strong>{mobileLayout && section === 'home' ? <MobileWorkspaceName /> : label(section)}</strong>
        {mobileLayout && !settingsSidebar && <div className="research-home-account-actions"><div ref={setWorkspaceResourcesHost} className="research-resources-host" /><AccountMenu session={session!} variant="mobile" /></div>}
      </header>
      {mobileLayout && path === '/workspace' && !mobileOpen &&
        <ResearchDestinations project={false} replay={replayTour} compact />}
      {!mobileLayout && <SidebarExpand />}
      {!docked && !mobileLayout && <div className="v6-edge"
        onPointerEnter={event => { if (event.pointerType !== 'touch' && !event.buttons) openSidebar(); }}
        onPointerLeave={leave} onPointerDown={openSidebar} />}
      {mobileOpen && <button className="research-mobile-backdrop" aria-label={t('Close navigation', 'Tutup navigasi')} onClick={() => setMobileOpen(false)} />}
      <div ref={navigation} id="research-navigation" className="research-navigation" inert={mobileLayout && !mobileOpen && !showTourRail} role={mobileOpen ? 'dialog' : undefined} aria-modal={mobileOpen || undefined} aria-label={t('Research navigation', 'Navigasi riset')}>
        <aside className="research-context-sidebar" aria-label={`${label(section)} sidebar`} inert={!sidebarOpen} aria-hidden={!sidebarOpen}>
          {!settingsSidebar && <SidebarHeading project={projectWorkspace} search={searchButton} />}
          <div ref={setSidebarHeaderHost} className="research-sidebar-lab-header" />
          {canBrowse && <ProjectSearch />}
          <div ref={setSidebarHost} className="research-sidebar-host" hidden={!hasSlot} />
          {!hasSlot && settingsSidebar && <SettingsNavigation onNavigate={closeMobileNavigation} />}
          {(canBrowse || projectWorkspace) && <ResearchDestinations project={projectWorkspace} replay={replayTour}/>}
          <div ref={setSidebarStatusHost} className="research-sidebar-lab-status" />
          {prefs.status === 'pending' && <div className="research-preference-notice" role="status"><span>{prefs.preferences.pinnedProjectKeys.length > 256 ? t('Unpin a project to sync.', 'Lepas satu pin untuk sinkronisasi.') : t('Sync pending', 'Menunggu sinkronisasi')}</span><button type="button" onClick={prefs.retry}>{t('Retry', 'Coba lagi')}</button></div>}
          {(!settingsSidebar || hasUserProfile(session)) && <footer className="v6-account">
            {!mobileLayout && <div ref={setWorkspaceResourcesHost} className="research-resources-host" />}
            <AccountMenu session={session!} variant="sidebar" onNavigate={closeMobileNavigation} />
          </footer>}
          {!mobileLayout && <div role="separator" aria-label={t('Resize sidebar', 'Ubah lebar sidebar')} aria-controls="research-navigation" data-hint={t('Drag to resize', 'Seret untuk mengubah lebar')}
            data-hint-action={docked ? t('Click to collapse', 'Klik untuk menutup') : t('Click to keep open', 'Klik agar tetap terbuka')}
            aria-keyshortcuts="[" data-hint-side="right" aria-orientation="vertical" aria-valuemin={208} aria-valuemax={400} aria-valuenow={width} tabIndex={0} className="research-sidebar-resizer" onKeyDown={event => {
            const step = event.shiftKey ? 32 : 8;
            if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggleSidebar(); if (docked) requestAnimationFrame(() => expandButton()?.focus()); return; }
            const next = ({ ArrowLeft: width - step, ArrowRight: width + step, Home: 208, End: 400 } as Record<string, number>)[event.key];
            if (next !== undefined) { event.preventDefault(); if (!docked) toggleSidebar(); setSidebarWidth(next); }
          }} onPointerDown={event => {
            if (event.button !== 0 || !event.isPrimary) return;
            event.preventDefault();
            const start = event.clientX, initial = width, id = event.pointerId;
            let dragging = false;
            const move = (pointer: PointerEvent) => {
              if (pointer.pointerId !== id) return;
              const delta = pointer.clientX - start;
              if (!dragging && Math.abs(delta) > 3) {
                dragging = true;
                if (!docked) toggleSidebar();
              }
              if (dragging) setSidebarWidth(initial + delta);
            };
            const stop = () => {
              window.removeEventListener('pointermove', move); window.removeEventListener('pointerup', finish);
              window.removeEventListener('pointercancel', stop); window.removeEventListener('blur', stop); resizeCleanup.current = null;
            };
            const finish = (pointer: PointerEvent) => {
              if (pointer.pointerId !== id) return;
              move(pointer); stop(); if (!dragging) toggleSidebar();
            };
            resizeCleanup.current?.(); resizeCleanup.current = stop;
            window.addEventListener('pointermove', move); window.addEventListener('pointerup', finish);
            window.addEventListener('pointercancel', stop); window.addEventListener('blur', stop);
          }} />}
        </aside>
      </div>
      <div ref={content} className="research-app-content" inert={mobileOpen}>{navigationError && <div className="research-navigation-error" role="alert">{navigationError}<button onClick={() => setNavigationError('')} aria-label={t('Dismiss', 'Tutup')}><X size={16} /></button></div>}{children}</div>
      {tour.index !== null && <ResearchTour tour={tour} connected={!!session?.cloud?.authenticated} />}
    </div>
  </WorkspaceCloudSyncContext.Provider></ResearchShellContext.Provider>;
}
