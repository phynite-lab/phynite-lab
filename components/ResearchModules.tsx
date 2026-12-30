'use client';

import { SidebarExpand } from './ResearchDestinations';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Blocks, Check, ChevronDown, ChevronRight, CircleCheck, Cpu, Ellipsis, ListFilter, Plus, RefreshCw, Search, ShieldCheck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import { useResearchModules } from '@/app/use-research-modules';
import { useSession } from '@/app/use-session';
import { useSiteTheme } from '@/app/use-site-theme';
import { LocalPseudopotentials } from './LocalPseudopotentials';
import { MlipSetup } from './MlipSetup';
import { localRequest } from '@/lib/local-api';
import { workflowAllowedInputs, workflowModules } from '@/lib/project-workflow';
import { installableComponent, installedModule, moduleIds, moduleNodes, moduleReadiness, moduleTitles as titles, runtimeComponent, runtimeModules, type ResearchModule } from '@/lib/research-modules';
import { runtimeProgressDisplay } from '@/lib/runtime-progress';
import { WorkflowModuleIcon } from './WorkflowStartTab';
import './research-modules.css';

type Tab = 'browse' | 'installed' | 'runtimes';
const packages = { dft: titles.qe, md: 'LAMMPS + OVITO' };
const catalog = '/workspace?view=modules';
type Review = { id: ResearchModule; action: 'install' | 'reinstall' };

function moduleUrl(tab: Tab, detail?: ResearchModule) {
  return catalog + (tab !== 'browse' ? '&tab=' + tab : '') + (detail ? '&module=' + detail : '');
}

function moduleVersion(item: unknown) {
  return item && typeof item === 'object' && 'version' in item && typeof item.version === 'string' ? item.version : '';
}

function Mark({ id }: { id: ResearchModule }) {
  const { theme } = useSiteTheme();
  const backgroundImage = id === 'phynite' ? 'var(--phynite-logo-image)' : 'url(/brand/modules/mark-' + id + '-' + theme + '.png)';
  return <span aria-hidden="true" className="rm-mark" style={{ backgroundImage }} />;
}

export function ResearchModules() {
  const { session } = useSession();
  const { t, intlLocale } = useLocale();
  const { state, availableKinds, error, disabled, setEnabled } = useResearchModules(session?.mode === 'local', 5000);
  const router = useRouter();
  const params = useSearchParams();
  const filter = params.get('tab');
  const tab = filter === 'installed' || filter === 'runtimes' ? filter : 'browse';
  const detail = moduleIds.find(id => id === params.get('module'));
  const [query, setQuery] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [request, setRequest] = useState<Review | null>(null);
  const [showMace, setShowMace] = useState(false);
  const [posting, setPosting] = useState(false);
  const [message, setMessage] = useState('');
  const [problem, setProblem] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const modal = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const listTrigger = useRef<ResearchModule | null>(null);
  const runtime = state?.runtime;
  const hasDft = Boolean(runtime?.installed.dft);
  const loaded = Boolean(runtime);

  useEffect(() => {
    if (!detail) {
      if (listTrigger.current) {
        document.getElementById('rm-' + listTrigger.current)?.focus();
        listTrigger.current = null;
      }
      return;
    }
    if (!window.location.hash) heading.current?.focus();
  }, [detail]);
  useEffect(() => {
    if (!detail || !loaded) return;
    let frame = 0;
    const reveal = () => {
      const hash = window.location.hash;
      if (!((detail === 'qe' && ['#pseudopotentials', '#mlip'].includes(hash)) ||
        (detail === 'lammps' && hash === '#isolation'))) return;
      const section = document.getElementById(hash.slice(1));
      if (!section) return;
      if (section instanceof HTMLDetailsElement) section.open = true;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        section.scrollIntoView({ block: 'nearest' });
        (section.querySelector('summary') ?? section).focus({ preventScroll: true });
      });
    };
    reveal();
    window.addEventListener('hashchange', reveal);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('hashchange', reveal); };
  }, [detail, loaded, hasDft]);

  const descriptions = {
    qe: t('Electronic structure and phonons', 'Struktur elektronik dan fonon'),
    btp: t('Electronic transport from QE bands', 'Transport elektronik dari pita QE'),
    lammps: t('Molecular dynamics simulations', 'Simulasi dinamika molekuler'),
    ovito: t('Trajectory analysis and frame extraction', 'Analisis trajectory dan ekstraksi frame'),
    phynite: t('Structure, trajectory import and figures', 'Struktur, impor trajectory dan gambar'),
  };
  const sections = [
    { title: t('Electronic structure', 'Struktur elektronik'), keys: ['qe', 'btp'] },
    { title: t('Molecular dynamics', 'Dinamika molekuler'), keys: ['lammps', 'ovito'] },
    { title: t('Built in', 'Bawaan'), keys: ['phynite'] },
  ] as const;
  const tabs = [
    ['browse', t('Browse', 'Jelajahi'), Blocks],
    ['installed', t('Installed', 'Terpasang'), CircleCheck],
    ['runtimes', 'Runtimes', Cpu],
  ] as const;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || modal.current?.open) return;
      if (event.key === '/' && !(event.target as HTMLElement)?.closest('input, textarea, [contenteditable]') && search.current) {
        event.preventDefault(); search.current.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  function refresh() {
    window.dispatchEvent(new Event('phynite:compute-target-change'));
  }
  function selectTab(next: Tab) {
    setAvailableOnly(false); setQuery(''); setProblem(''); setMessage('');
    listTrigger.current = null;
    router.push(moduleUrl(next));
  }
  function open(id: ResearchModule) {
    listTrigger.current = id; setProblem(''); setMessage(''); setShowMace(false);
    router.push(moduleUrl(tab, id));
  }
  function back() {
    setMessage(''); setProblem(''); setShowMace(false);
    router.push(moduleUrl(tab));
  }

  const nodeName = (kind: keyof typeof workflowModules) => t(workflowModules[kind].en, workflowModules[kind].id);
  const matches = (id: ResearchModule) => {
    if (tab === 'installed' && !installedModule(id, state)) return false;
    if (tab === 'browse' && availableOnly && !canInstall(id)) return false;
    const terms = [titles[id], descriptions[id], id, ...moduleNodes[id].map(nodeName)].join(' ').toLocaleLowerCase();
    return query.toLocaleLowerCase().trim().split(/\s+/).every(word => terms.includes(word));
  };
  const canInstall = (id: ResearchModule) => !!installableComponent(id, state);
  const review = request && runtimeComponent(request.id);
  const canConfirm = !!request && !!installableComponent(request.id, state, request.action);
  const progress = runtime?.progress;
  const installing = !!progress?.state && !['idle', 'failed', 'complete'].includes(progress.state);
  const failed = progress?.state === 'failed';
  const job = progress?.component;
  const jobTitle = job === 'dft' || job === 'md' ? packages[job] : job === 'analysis' ? titles.ovito : t('Runtime', 'Runtime');
  const target = detail && runtimeComponent(detail);
  const managed = target && runtime?.installed[target];
  const installed = runtimeModules(state);
  const version = moduleVersion(managed || (detail === 'ovito' && runtime?.installed.analysis));
  const reason = target && runtime?.requirements?.[target]?.reason;
  const isolation = runtime?.isolation;
  function progressText() {
    const { stage, downloadPercent } = runtimeProgressDisplay(progress ?? {});
    if (downloadPercent !== undefined) return t('Downloading ', 'Mengunduh ') + downloadPercent + '%';
    return stage === 'unpacking' || stage === 'extracting' ? t('Unpacking…', 'Mengekstrak…') : t('Installing…', 'Memasang…');
  }

  function status(id: ResearchModule) {
    if (disabled.has(id)) return t('Disabled', 'Nonaktif');
    const value = moduleReadiness(id, state);
    switch (value.status) {
      case 'builtin': return t('Built in', 'Bawaan');
      case 'checking': return error ? t('Check failed', 'Gagal memeriksa') : t('Checking…', 'Memeriksa…');
      case 'ready': return id === 'btp' && disabled.has('qe') ? t('Enable QE first', 'Aktifkan QE dulu') : t('Ready', 'Siap');
      case 'dependency': return t('Requires QE', 'Memerlukan QE');
      case 'failed': return t('Installation failed', 'Pemasangan gagal');
      case 'starting': return t('Waiting for worker', 'Menunggu worker');
      case 'installing': return progressText();
      case 'missing': return t('Not installed', 'Belum terpasang');
      case 'unavailable': return t('Unavailable', 'Tidak tersedia');
    }
  }
  const size = (bytes?: number) => typeof bytes === 'number'
    ? (bytes / 1024 ** 3).toLocaleString(intlLocale, { maximumFractionDigits: 2 }) + ' GiB' : t('Unknown', 'Tidak diketahui');
  const requirement = review ? runtime?.requirements?.[review] : null;

  function openReview(id: ResearchModule, action: Review['action'] = 'install') {
    if (!installableComponent(id, state, action)) return;
    setRequest({ id, action }); setProblem(''); setMessage(''); modal.current?.showModal();
  }
  async function install() {
    if (!review || !canConfirm || posting) return;
    setPosting(true); setProblem('');
    try {
      await localRequest('runtime/install', 'POST', { component: review });
      modal.current?.close(); selectTab('runtimes');
      setMessage(t('Installation requested for ', 'Permintaan pemasangan untuk ') + packages[review] + '.');
      refresh();
    } catch (reason) { setProblem((reason as Error).message); }
    finally { setPosting(false); }
  }

  const enabled = (id: ResearchModule) => moduleNodes[id].some(kind => availableKinds.has(kind));
  const action = (id: ResearchModule) => {
    if (id === 'phynite') return <span className="rm-status"><Check size={14}/>{status(id)}</span>;
    if (canInstall(id)) return <button className="v6-button" disabled={posting || installing} onClick={() => openReview(id)}><Plus size={14}/>{t('Install', 'Pasang')}</button>;
    if (installableComponent(id, state, 'reinstall')) return <button className="v6-button" disabled={posting} onClick={() => openReview(id, 'reinstall')}>{t('Reinstall runtime', 'Pasang ulang runtime')}</button>;
    if (installing && job === runtimeComponent(id)) return null;
    return id === 'btp' && !installedModule('qe', state)
      ? <button className="v6-button" onClick={() => open('qe')}>{t('Open QE', 'Buka QE')}</button>
      : <span className="rm-status">{status(id)}</span>;
  };
  const title = t('Modules', 'Modul');
  const installLabel = t('Available to install', 'Tersedia untuk dipasang');
  const checkLabel = t('Recheck host', 'Periksa ulang komputer');
  const visible = moduleIds.filter(matches);

  const installationStatus = (installing || failed) &&
    <div className="rm-install" role={failed ? 'alert' : 'status'}>
      <strong>{jobTitle}</strong>
      {failed ? <span>{progress?.error || t('Installation failed', 'Pemasangan gagal')}</span> : <span>{progressText()}</span>}
      {!detail && failed && <button className="v6-button" onClick={() => job === 'dft' ? open('qe') : job === 'md' ? open('lammps') : selectTab('browse')}>{t('Review', 'Tinjau')}</button>}
    </div>;

  return <section className="research-modules" aria-label={title}>
    <div className="rm-page" key={detail ?? tab}>
      {!detail && <>
        <div className="rm-row rm-heading">
          <SidebarExpand />
          <h1>{title}</h1>
          {tab !== 'runtimes' && <label className="rm-search"><Search size={14}/><input type="search" ref={search} value={query}
            aria-label={t('Search modules', 'Cari modul')} placeholder={t('Search modules', 'Cari modul')} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setQuery(''); } }} /></label>}
          <button className="rm-icon" title={checkLabel} aria-label={checkLabel} onClick={refresh}><RefreshCw size={14}/></button>
          <details className="rm-add" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
            onKeyDown={e => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); } }}>
            <summary className="v6-button">{t('Add', 'Tambah')}<ChevronDown size={13}/></summary>
            <div>{(['qe', 'lammps', 'btp'] as const).map(id => <button key={id} onClick={e => {
              e.currentTarget.closest('details')!.open = false;
              if (canInstall(id)) openReview(id); else open(id);
            }}>{id === 'lammps' ? packages.md : titles[id]}<ChevronRight size={13}/></button>)}</div>
          </details>
        </div>
        <nav className="rm-row rm-tabs" aria-label={title}>
          {tabs.map(([key, label, Icon]) => <button key={key} className="v6-button" aria-pressed={tab === key} onClick={() => selectTab(key)}><Icon size={14}/>{label}</button>)}
          {tab === 'browse' && <button className="rm-icon" aria-pressed={availableOnly} title={installLabel} aria-label={installLabel} onClick={() => setAvailableOnly(!availableOnly)}><ListFilter size={15}/></button>}
        </nav>
        {tab !== 'runtimes' && <p className="rm-caption">{tab === 'browse' && availableOnly ? installLabel : t('Published by Phynite Lab', 'Diterbitkan oleh Phynite Lab')}</p>}
      </>}
      {error && <p role="alert">{error} <button className="v6-button" onClick={refresh}>{t('Retry', 'Coba lagi')}</button></p>}
      {runtime?.error && <p role="alert">{runtime.error}</p>}
      {problem && !review && <p role="alert">{problem}</p>}
      {message && !installing && progress?.state !== 'failed' && progress?.state !== 'complete' && <p role="status">{message}</p>}
      {detail ? <>
        <div className="rm-row"><SidebarExpand /><button className="v6-button" onClick={back}><ArrowLeft size={14}/>{title}</button></div>
        <div className="rm-row rm-detail">
          <Mark id={detail}/><div><h1 tabIndex={-1} ref={heading}>{titles[detail]}</h1><p>{descriptions[detail]}</p></div>
          {action(detail)}
        </div>
        {(target === job || (detail === 'ovito' && job === 'analysis')) && installationStatus}
        {reason && <p role="status">{reason}</p>}
        {runtime && target && !runtime.downloadAvailable && !runtime.error && !reason && !installedModule(detail, state) &&
          <p>{t('There is no installer for this platform. A compatible local solver can still be detected.', 'Pemasang belum tersedia untuk platform ini. Solver lokal yang kompatibel tetap bisa terdeteksi.')}</p>}
        {detail === 'qe' && <div className="rm-tools">
          <details id="pseudopotentials">
            <summary><ChevronRight size={14}/>{t('DFT pseudopotentials', 'Pseudopotential DFT')}<small>SSSP PBE</small></summary>
            {state && <LocalPseudopotentials state={state.pseudopotentials ?? null}/>}
          </details>
          {hasDft ? <details id="mlip" onToggle={event => setShowMace(event.currentTarget.open)}>
            <summary><ChevronRight size={14}/>{t('Machine learning potential', 'Potensial machine learning')}<small>MACE</small></summary>
            {showMace && <MlipSetup disabled={posting || installing}/>}
          </details> : <p id="mlip" tabIndex={-1} className="rm-dependency">{t('MACE setup requires the installed DFT runtime.', 'Pemasangan MACE memerlukan runtime DFT terpasang.')}</p>}
        </div>}
        {detail === 'lammps' && runtime && <section id="isolation" tabIndex={-1} className="rm-isolation">
          <div className="rm-row"><strong>{t('Manual LAMMPS isolation', 'Isolasi LAMMPS manual')}</strong>
            <span>{isolation?.available ? t('Verified', 'Terverifikasi') : t('Not available', 'Belum tersedia')}</span>
            <button className="v6-button" onClick={refresh}>{t('Refresh status', 'Perbarui status')}</button></div>
          {isolation?.reason && <p role="status">{isolation.reason}</p>}
          {!isolation?.available && <p>{t('Manual jobs require a successful isolation check. After fixing the host, allow up to a minute for the next probe.', 'Job manual memerlukan pemeriksaan isolasi yang berhasil. Setelah memperbaiki komputer, tunggu hingga satu menit untuk pemeriksaan berikutnya.')}</p>}
        </section>}
        <div className="rm-feature" data-module={detail}>
          {moduleNodes[detail].slice(0, 3).map(kind => <div key={kind}><WorkflowModuleIcon kind={kind} size={15}/>{nodeName(kind)}<span>{workflowModules[kind].output}</span></div>)}
        </div>
        <h2>{t('Canvas nodes', 'Node kanvas')} <small>{moduleNodes[detail].length}</small></h2>
        <ul className="rm-node-list">{moduleNodes[detail].map(kind => <li key={kind}>
          <WorkflowModuleIcon kind={kind} size={15}/>{nodeName(kind)}
          <span>{workflowAllowedInputs(kind).join(' / ') || t('No input', 'Tanpa input')} → {workflowModules[kind].output}</span>
        </li>)}</ul>
        <div className="rm-row rm-info"><h2>{t('Information', 'Informasi')}</h2>
          {detail !== 'phynite' && installedModule(detail, state) && <button className="v6-button" onClick={() => {
            setProblem(setEnabled(detail, disabled.has(detail)) ? '' : t('Could not save the module preference.', 'Preferensi modul gagal disimpan.'));
          }}>{disabled.has(detail) ? t('Enable module', 'Aktifkan modul') : t('Disable module', 'Nonaktifkan modul')}</button>}
        </div>
        <dl>
          <dt>{t('Publisher', 'Penerbit')}</dt><dd>Phynite Lab</dd>
          <dt>{t('Requires', 'Memerlukan')}</dt><dd>{detail === 'btp' ? 'Quantum ESPRESSO + BoltzTraP2' : detail === 'phynite' ? 'Phynite Lab' : packages[runtimeComponent(detail)!]}</dd>
          <dt>Status</dt><dd>{status(detail)}</dd>
          {version && <><dt>{t('Runtime version', 'Versi runtime')}</dt><dd>{version}</dd></>}
          <dt>{t('Canvas', 'Kanvas')}</dt><dd>{enabled(detail) ? t('Available in Add node', 'Tersedia di Tambah node') : t('Hidden from Add node', 'Disembunyikan dari Tambah node')}</dd>
        </dl>
        {detail === 'btp' && !installedModule(detail, state) && <p>{t('This build has no separate installer for BoltzTraP2. Transport requires the Python package in the DFT runtime.', 'Build ini belum menyediakan pemasang BoltzTraP2 terpisah. Transport memerlukan paket Python di runtime DFT.')}</p>}
      </> : tab === 'runtimes' ? <>
        <div className="rm-row rm-info"><h2>{t('Scientific runtimes', 'Runtime ilmiah')}</h2><span>{runtime?.platform}</span></div>
        {installationStatus}
        {!runtime && !error && <p role="status">{t('Checking installed runtimes…', 'Memeriksa runtime terpasang…')}</p>}
        {runtime && !runtime.error && !installed.length && !installing && !failed && !message &&
          <div className="rm-empty">
            <p role="status">{t('No scientific runtimes installed on this computer.', 'Belum ada runtime ilmiah terpasang di komputer ini.')}</p>
            <button className="v6-button" onClick={() => selectTab('browse')}>{t('Browse modules', 'Jelajahi modul')}</button>
          </div>}
        {!!installed.length && <div className="rm-runtime-list">{installed.map(id => <button key={id} id={'rm-' + id} className="rm-row" onClick={() => open(id)}>
          <Mark id={id}/><strong>{titles[id]}</strong><span data-enabled={enabled(id)}>{status(id)}</span><ChevronRight size={14}/>
        </button>)}</div>}
      </> : <>
        {sections.map(section => {
          const keys = section.keys.filter(id => visible.includes(id));
          return keys.length > 0 && <section key={section.title} className="rm-section">
            <h2>{section.title}</h2><div className="rm-grid">{keys.map(id => {
              const add = canInstall(id);
              const label = (add ? t('Install ', 'Pasang ') : t('Manage ', 'Kelola ')) + titles[id];
              return <div key={id} className="rm-row rm-entry">
                <button id={'rm-' + id} className="rm-tile" onClick={() => open(id)}><Mark id={id}/>
                  <span><strong>{titles[id]}</strong><small>{disabled.has(id) ? status(id) : descriptions[id]}</small></span>
                </button>
                <button className="rm-icon" title={label} aria-label={label} onClick={() => add ? openReview(id) : open(id)}>
                  {add ? <Plus size={16}/> : installedModule(id, state) && id !== 'phynite' ? <Ellipsis size={16}/> : <ChevronRight size={15}/>}
                </button>
              </div>;
            })}</div>
          </section>;
        })}
        {!visible.length && <p role="status">{t('No matching modules.', 'Tidak ada modul yang cocok.')}</p>}
      </>}
    </div>
    <dialog ref={modal} className="rm-review" aria-labelledby="rm-review-title" onCancel={event => { if (posting) event.preventDefault(); }} onClose={() => { setRequest(null); setProblem(''); }}>
      {review && <>
        <h2 id="rm-review-title">{request?.action === 'reinstall' ? t('Reinstall ', 'Pasang ulang ') : t('Install ', 'Pasang ')}{packages[review]}</h2>
        <dl>
          <dt>{t('Target', 'Tujuan')}</dt><dd>{runtime?.platform}</dd>
          <dt>{t('Download', 'Unduhan')}</dt><dd>{size(requirement?.downloadBytes)}</dd>
          <dt>{t('Disk budget', 'Anggaran disk')}</dt><dd>{size(requirement?.maxInstalledBytes)}</dd>
        </dl>
        {runtime?.qualification?.[review] === 'not-tested-on-target' && <p role="status">{t('This runtime has not been tested on the selected platform.', 'Runtime ini belum diuji di platform yang dipilih.')}</p>}
        <p className="rm-row"><ShieldCheck size={16}/>{t('Only verified packages from the local manifest will be installed. This does not start a run.', 'Hanya paket terverifikasi dari manifes lokal yang akan dipasang. Tidak ada simulasi yang dijalankan.')}</p>
        {problem && <p role="alert">{problem}</p>}
        <footer className="rm-row">
          <button className="v6-button" disabled={posting} onClick={() => modal.current?.close()}>{t('Cancel', 'Batal')}</button>
          <button className="v6-button" disabled={posting || !canConfirm} onClick={install}>{request?.action === 'reinstall' ? t('Reinstall runtime', 'Pasang ulang runtime') : t('Install runtime', 'Pasang runtime')}</button>
        </footer>
      </>}
    </dialog>
  </section>;
}
