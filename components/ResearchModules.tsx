'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, Check, ChevronRight, CircleCheck, Download, FlaskConical, Funnel, Search } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import { useResearchModules } from '@/app/use-research-modules';
import { useSession } from '@/app/use-session';
import { LocalTools } from './LocalTools';
import { InstallationRing } from './InstallationRing';
import { LocalPseudopotentials } from './LocalPseudopotentials';
import { MlipSetup } from './MlipSetup';
import { localRequest } from '@/lib/local-api';
import { workflowAllowedInputs, workflowModules } from '@/lib/project-workflow';
import { installableComponent, installedModule, isolationBlocksSetup, macePrerequisite, missingLibraries, moduleIds, moduleNodes, moduleReadiness, moduleTitles as titles, runtimeComponent, type ResearchModule } from '@/lib/research-modules';
import { installingTool, runtimeProgressDisplay, type RuntimeInstallProgress } from '@/lib/runtime-progress';
import { WorkflowModuleIcon } from './WorkflowStartTab';
import './research-modules.css';

type Tab = 'browse' | 'installed';
const packages = { dft: titles.qe, transport: titles.btp, md: 'LAMMPS + OVITO' };
const catalog = '/workspace?view=modules';

function moduleUrl(tab: Tab, detail?: ResearchModule) {
  return catalog + (tab !== 'browse' ? '&tab=' + tab : '') + (detail ? '&module=' + detail : '');
}

function moduleVersion(item: unknown) {
  return item && typeof item === 'object' && 'version' in item && typeof item.version === 'string' ? item.version : '';
}

function Mark({ id }: { id: ResearchModule }) {
  return <span aria-hidden="true" className="rm-mark" data-module={id} />;
}

export function ResearchModules() {
  const { session } = useSession();
  const { t, intlLocale } = useLocale();
  const { state, availableKinds, error, disabled, setEnabled, acceptProgress } = useResearchModules(session?.mode === 'local', 5000);
  const router = useRouter();
  const params = useSearchParams();
  const filter = params.get('tab');
  const tab = filter === 'installed' ? filter : 'browse';
  const detail = moduleIds.find(id => id === params.get('module'));
  const [query, setQuery] = useState('');
  const [availableOnly, setAvailableOnly] = useState(false);
  const [showMace, setShowMace] = useState(false);
  const [posting, setPosting] = useState<ResearchModule | null>(null);
  const [stopping, setStopping] = useState(false);
  const [problem, setProblem] = useState('');
  const search = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const listTrigger = useRef<ResearchModule | null>(null);
  const runtime = state?.runtime;
  const mace = macePrerequisite(state);
  const hasDft = mace === 'managed';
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
    ['browse', t('Browse', 'Jelajahi'), FlaskConical],
    ['installed', t('Installed', 'Terpasang'), CircleCheck],
  ] as const;

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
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
    setAvailableOnly(false); setQuery(''); setProblem('');
    listTrigger.current = null;
    router.push(moduleUrl(next));
  }
  function open(id: ResearchModule) {
    listTrigger.current = id; setProblem(''); setShowMace(false);
    router.push(moduleUrl(tab, id));
  }
  function back() {
    setProblem(''); setShowMace(false);
    router.push(moduleUrl(tab));
  }

  const nodeName = (kind: keyof typeof workflowModules) => t(workflowModules[kind].en, workflowModules[kind].id);
  const matches = (id: ResearchModule) => {
    if (activeTool === id) return true;
    if (tab === 'installed' && !installedModule(id, state)) return false;
    if (tab === 'browse' && availableOnly && !canInstall(id)) return false;
    const terms = [titles[id], descriptions[id], id, ...moduleNodes[id].map(nodeName)].join(' ').toLocaleLowerCase();
    return query.toLocaleLowerCase().trim().split(/\s+/).every(word => terms.includes(word));
  };
  const progress = posting ? { state: 'checking', component: runtimeComponent(posting) ?? undefined } : runtime?.progress;
  const installing = installingTool(progress);
  const failed = progress?.state === 'failed';
  const job = progress?.component;
  const jobTool = posting ?? progress?.tool ?? (job === 'dft' ? 'qe' : job === 'md' ? 'lammps' : job === 'analysis' ? 'ovito' : undefined);
  const activeTool = installing ? jobTool : undefined;
  // Keep the catalogue stable while the single native installer is reserved.
  const catalogState = installing && state ? { ...state, runtime: { ...state.runtime, progress: undefined },
    pseudopotentials: state.pseudopotentials && { ...state.pseudopotentials, progress: { ...state.pseudopotentials.progress, state: 'idle' } } } : state;
  const canInstall = (id: ResearchModule) => !!installableComponent(id, catalogState);
  const sharedDownload = (id: ResearchModule) => installing && activeTool !== id && (job === runtimeComponent(id)
    || (activeTool === 'btp' && id === 'qe' && !installedModule('qe', state)));
  const { stage, downloadPercent } = runtimeProgressDisplay(progress ?? {});
  const library = progress?.library === 'precision' ? 'SSSP PBE Precision' : progress?.library === 'efficiency' ? 'SSSP PBE Efficiency' : '';
  const target = detail && runtimeComponent(detail);
  const managed = target && runtime?.installed[target];
  const version = moduleVersion(managed || (detail === 'ovito' && runtime?.installed.analysis));
  const requirement = target ? runtime?.requirements?.[target] : undefined;
  const reason = detail === 'btp' && runtime?.transportAvailable ? undefined : requirement?.reason;
  const isolation = runtime?.isolation;
  const isolationMessage = t('Installing this tool requires verified OS isolation.', 'Pemasangan alat ini memerlukan isolasi sistem operasi yang terverifikasi.') +
    ' ' + (isolation?.reason || t('Check the sandbox settings on this computer.', 'Periksa pengaturan sandbox di komputer ini.'));
  const maceMessage = {
    checking: t('Checking MACE prerequisites…', 'Memeriksa prasyarat MACE…'),
    'system-qe': t('MACE setup is unavailable with system Quantum ESPRESSO. It requires the Python environment bundled with the Phynite installation of QE.',
      'Pemasangan MACE tidak tersedia dengan Quantum ESPRESSO sistem. MACE memerlukan lingkungan Python yang disertakan dalam instalasi QE dari Phynite.'),
    'missing-python': t('MACE setup is unavailable because this QE installation lacks the managed Python interpreter.',
      'Pemasangan MACE tidak tersedia karena instalasi QE ini tidak memiliki interpreter Python yang dikelola Phynite.'),
    'missing-qe': t('MACE requires the Python environment included with Quantum ESPRESSO from Tools.',
      'MACE memerlukan lingkungan Python yang disertakan dengan Quantum ESPRESSO dari Alat.'),
    managed: '',
  }[mace];
  function progressText() {
    switch (stage) {
      case 'cancelling': return t('Stopping…', 'Menghentikan…');
      case 'checking': return t('Checking files…', 'Memeriksa berkas…');
      case 'unpacking': case 'extracting': return t('Unpacking…', 'Mengekstrak…');
      case 'verifying': return t('Verifying…', 'Memverifikasi…');
      case 'downloading': return t('Downloading', 'Mengunduh') + (downloadPercent === undefined ? '…' : ' ' + downloadPercent + '%');
      default: return t('Installing…', 'Memasang…');
    }
  }

  function status(id: ResearchModule) {
    if (job === runtimeComponent(id) && installing) return progressText();
    if (id === 'qe' && installedModule(id, state) && missingLibraries(state).length) return t('Setup incomplete', 'Pemasangan belum lengkap');
    if (isolationBlocksSetup(id, state)) return t('Requires OS isolation', 'Memerlukan isolasi sistem operasi');
    if (disabled.has(id)) return t('Disabled', 'Nonaktif');
    const value = moduleReadiness(id, state);
    switch (value.status) {
      case 'builtin': return t('Built in', 'Bawaan');
      case 'checking': return error ? t('Check failed', 'Gagal memeriksa') : t('Checking…', 'Memeriksa…');
      case 'ready': return id === 'btp' && disabled.has('qe') ? t('Enable QE first', 'Aktifkan QE dulu') : t('Ready', 'Siap');
      case 'dependency': return t('Requires QE', 'Memerlukan QE');
      case 'failed': return t('Installation failed', 'Pemasangan gagal');
      case 'starting': return t('Checking installation…', 'Memeriksa pemasangan…');
      case 'installing': return progressText();
      case 'missing': return t('Not installed', 'Belum terpasang');
      case 'unavailable': return id === 'btp' ? t('Check compatibility', 'Periksa kompatibilitas') : t('Unavailable', 'Tidak tersedia');
    }
  }
  const size = (bytes: number) => (bytes / 1e6).toLocaleString(intlLocale, { maximumFractionDigits: 1 }) + ' MB';
  function downloadSize(id: ResearchModule) {
    const component = runtimeComponent(id);
    if (!component) return;
    const bytes = installedModule(id, state) ? 0 : runtime?.requirements?.[component]?.downloadBytes;
    if (bytes === undefined) return;
    const qeBytes = id === 'btp' && !installedModule('qe', state) ? runtime?.requirements?.dft?.downloadBytes ?? 0 : 0;
    const extra = id === 'qe' || id === 'btp' ? missingLibraries(state).reduce((total, name) =>
      total + (state?.pseudopotentials?.libraries[name].downloadBytes ?? 0), 0) : 0;
    return size(bytes + qeBytes + extra);
  }

  async function install(id: ResearchModule) {
    if (!installableComponent(id, state) || installing) return;
    setPosting(id); setProblem('');
    try {
      const result = await localRequest<{ progress: RuntimeInstallProgress }>('runtime/tools/install', 'POST', { tool: id });
      if (result.progress) acceptProgress(result.progress);
    } catch (reason) { setProblem((reason as Error).message); }
    finally { refresh(); setPosting(null); }
  }

  async function cancel() {
    if (stopping || !progress?.installationId || stage !== 'downloading') return;
    setStopping(true); setProblem('');
    try {
      const result = await localRequest<{ progress: RuntimeInstallProgress }>('runtime/tools/cancel', 'POST', { installationId: progress.installationId });
      if (result.progress) acceptProgress(result.progress);
    }
    catch (reason) { setProblem((reason as Error).message); }
    finally { refresh(); setStopping(false); }
  }

  const enabled = (id: ResearchModule) => moduleNodes[id].some(kind => availableKinds.has(kind));
  const action = (id: ResearchModule) => {
    if (activeTool === id || detail && sharedDownload(id)) {
      return <InstallationRing percent={downloadPercent === undefined ? undefined : Number(downloadPercent)}
        stage={progressText()} stop={stage === 'downloading' && progress?.installationId && !stopping ? cancel : undefined} />;
    }
    if (sharedDownload(id)) return <span className="rm-status">{t('Included', 'Disertakan')}</span>;
    if (canInstall(id)) {
      const label = failed && id === jobTool ? t('Retry', 'Coba lagi')
        : installedModule(id, state) ? t('Finish setup', 'Lengkapi') : t('Install', 'Pasang');
      return <button type="button" className="v6-button rm-download" disabled={installing}
        aria-label={label + ' ' + titles[id]} onClick={() => void install(id)}><Download size={14}/>{label}</button>;
    }
    if (id === 'btp' && runtime?.transportAvailable && !installedModule('qe', state)) {
      return <button className="v6-button" onClick={() => open('qe')}>{t('Open QE', 'Buka QE')}</button>;
    }
    const ready = id === 'phynite' || enabled(id);
    if (!detail && !ready) return <button className="rm-icon" aria-label={t('Open ', 'Buka ') + titles[id]} onClick={() => open(id)}><ChevronRight size={14}/></button>;
    return <span className="rm-status">{ready && <Check size={14}/>}{status(id)}</span>;
  };
  const installDetails = (id: ResearchModule) => {
    const component = runtimeComponent(id);
    if (id === activeTool || detail && sharedDownload(id)) {
      return <small className="rm-size rm-transfer">
        <span>{progressText()}</span>
        {downloadPercent !== undefined && progress?.totalBytes && <span>{size(progress.downloadedBytes ?? 0)} / {size(progress.totalBytes)}</span>}
        {library && <span>{library}</span>}
      </small>;
    }
    if (jobTool === id && failed) return <small className="rm-size" role="alert">{progress?.error || t('Installation failed', 'Pemasangan gagal')}</small>;
    if (!component || !canInstall(id) || sharedDownload(id)) return null;
    const download = downloadSize(id);
    return <small className="rm-size">
      {jobTool === id && stage === 'cancelled' && <span role="status">{t('Stopped', 'Dihentikan')}</span>}
      {download && <span>{download}</span>}
      {id === 'btp' && !installedModule('qe', state) && <span>+ Quantum ESPRESSO</span>}
      {id === 'qe' || id === 'btp' && missingLibraries(state).length > 0 ? <a href="https://archive.materialscloud.org/records/rcyfm-68h65" target="_blank" rel="noreferrer">
        SSSP PBE Precision + Efficiency · {t('Licenses', 'Lisensi')} ↗
      </a> : id !== 'btp' && <span>LAMMPS + OVITO</span>}
      {!installedModule(id, state) && runtime?.qualification?.[component] === 'not-tested-on-target' &&
        <span>{t('Untested on this platform', 'Belum diuji di platform ini')}</span>}
    </small>;
  };
  const title = t('Tools', 'Alat');
  const installLabel = t('Available to install', 'Tersedia untuk dipasang');
  const visible = moduleIds.filter(matches);

  return <section className="research-modules" aria-label={title}>
    <div className="rm-page" key={detail ?? tab}>
      {!detail && <>
        <div className="rm-row rm-heading">
          <h1>{title}</h1>
          <label className="rm-search"><Search size={14}/><input type="search" ref={search} value={query}
            aria-label={t('Search tools', 'Cari alat')} placeholder={t('Search tools', 'Cari alat')} onChange={e => setQuery(e.target.value)}
            onKeyDown={e => { if (e.key === 'Escape') { e.stopPropagation(); setQuery(''); } }} /></label>
        </div>
        <nav className="rm-row rm-tabs" aria-label={title}>
          {tabs.map(([key, label, Icon]) => <button key={key} className="v6-button" aria-pressed={tab === key} onClick={() => selectTab(key)}><Icon size={14}/>{label}</button>)}
          {tab === 'installed' && <LocalTools />}
          {tab === 'browse' && <button className="rm-icon" aria-pressed={availableOnly} title={installLabel} aria-label={installLabel} onClick={() => setAvailableOnly(!availableOnly)}><Funnel size={14}/></button>}
        </nav>
        <p className="rm-caption">{tab === 'browse' && availableOnly ? installLabel : t('Published by Phynite Lab', 'Diterbitkan oleh Phynite Lab')}</p>
      </>}
      {error && <p role="alert">{error} <button className="v6-button" onClick={refresh}>{t('Retry', 'Coba lagi')}</button></p>}
      {runtime?.error && <p role="alert">{runtime.error}</p>}
      {problem && <p role="alert">{problem}</p>}
      {detail ? <>
        <div className="rm-row"><button className="v6-button" onClick={back}><ArrowLeft size={14}/>{title}</button></div>
        <div className="rm-row rm-detail">
          <Mark id={detail}/><div><h1 tabIndex={-1} ref={heading}>{titles[detail]}</h1><p>{descriptions[detail]}</p></div>
          {action(detail)}
        </div>
        {installDetails(detail)}
        {target && !installedModule(detail, state) && requirement?.maxInstalledBytes !== undefined &&
          <p>{runtime?.platform} · {t('Solver disk budget', 'Batas ruang disk solver')} {size(requirement.maxInstalledBytes)}</p>}
        {reason && <p role="status">{reason}</p>}
        {isolationBlocksSetup(detail, state) && <p role="status">{isolationMessage}</p>}
        {runtime && target && !runtime.downloadAvailable && !runtime.error && !reason && !installedModule(detail, state) &&
          <p>{t('There is no installer for this platform. A compatible local solver can still be detected.', 'Pemasang belum tersedia untuk platform ini. Solver lokal yang kompatibel tetap bisa terdeteksi.')}</p>}
        {detail === 'qe' && <div className="rm-tools">
          <details id="pseudopotentials">
            <summary><ChevronRight size={14}/>{t('DFT pseudopotentials', 'Pseudopotential DFT')}<small>SSSP PBE</small></summary>
            {state && <LocalPseudopotentials state={state.pseudopotentials ?? null}/>}
          </details>
          {hasDft ? <details id="mlip" onToggle={event => setShowMace(event.currentTarget.open)}>
            <summary><ChevronRight size={14}/>{t('Machine learning potential', 'Potensial machine learning')}<small>MACE</small></summary>
            {isolation?.available === false && <p role="status">{isolationMessage}</p>}
            {showMace && <MlipSetup disabled={installing || isolation?.available === false}/>}
          </details> : <p id="mlip" tabIndex={-1} className="rm-dependency">{maceMessage}</p>}
        </div>}
        {detail === 'lammps' && runtime && <section id="isolation" tabIndex={-1} className="rm-isolation">
          <div className="rm-row"><strong>{t('Manual LAMMPS isolation', 'Isolasi LAMMPS manual')}</strong>
            <span>{isolation?.available ? t('Verified', 'Terverifikasi') : t('Not available', 'Belum tersedia')}</span>
          </div>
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
            setProblem(setEnabled(detail, disabled.has(detail)) ? '' : t('Could not save the tool preference.', 'Preferensi alat gagal disimpan.'));
          }}>{disabled.has(detail) ? t('Enable tool', 'Aktifkan alat') : t('Disable tool', 'Nonaktifkan alat')}</button>}
        </div>
        <dl>
          <dt>{t('Publisher', 'Penerbit')}</dt><dd>Phynite Lab</dd>
          <dt>{t('Requires', 'Memerlukan')}</dt><dd>{detail === 'btp' ? 'Quantum ESPRESSO + BoltzTraP2' : detail === 'phynite' ? 'Phynite Lab' : packages[runtimeComponent(detail)!]}</dd>
          <dt>Status</dt><dd>{status(detail)}</dd>
          {version && <><dt>{t('Version', 'Versi')}</dt><dd>{version}</dd></>}
          <dt>{t('Canvas', 'Kanvas')}</dt><dd>{enabled(detail) ? t('Available in Add node', 'Tersedia di Tambah node') : t('Hidden from Add node', 'Disembunyikan dari Tambah node')}</dd>
        </dl>
        {detail === 'btp' && !installedModule(detail, state) && !reason && <p>{t(
          'Adds electronic transport analysis. Missing Quantum ESPRESSO and SSSP dependencies are installed automatically.',
          'Menambahkan analisis transport elektronik. Quantum ESPRESSO dan pustaka SSSP yang belum tersedia dipasang otomatis.')}</p>}
      </> : <>
        {sections.map(section => {
          const keys = section.keys.filter(id => visible.includes(id));
          return keys.length > 0 && <section key={section.title} className="rm-section">
            <h2>{section.title}</h2><div className="rm-grid">{keys.map(id => {
              const showStatus = disabled.has(id) || activeTool !== id && !sharedDownload(id) && (!canInstall(id) && !enabled(id) && id !== 'phynite');
              return <div key={id} className="rm-entry">
                <div className="rm-row">
                  <button id={'rm-' + id} className="rm-tile" onClick={() => open(id)}><Mark id={id}/>
                    <span><strong>{titles[id]}</strong><small>{showStatus ? status(id) : descriptions[id]}</small></span>
                  </button>
                  {action(id)}
                </div>
                {installDetails(id)}
              </div>;
            })}</div>
          </section>;
        })}
        {!visible.length && !installing && <p role="status">{t('No matching Phynite Lab tools.', 'Tidak ada alat Phynite Lab yang cocok.')}</p>}
      </>}
    </div>
  </section>;
}
