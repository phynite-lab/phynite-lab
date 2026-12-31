'use client';

import { LoadingRows } from './WorkspaceLoading';

import { ResearchStatusIcon } from './ResearchStatusIcon';
import Link from 'next/link';
import { Activity, ArrowDown, ArrowLeft, ArrowUp, ArrowUpRight, Check, ChevronRight, Clock3, Cloud, Cpu, FlaskConical, List, Monitor, Server, Settings } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocale } from '@/app/locale-provider';
import { useSession } from '@/app/use-session';
import { useAccountComputeUsage } from '@/app/use-account-compute-usage';
import { useSearchParams } from 'next/navigation';
import { LocalSettings } from '@/app/local/settings';
import { moduleTitles, readyModules, runtimeModules } from '@/lib/research-modules';
import { useResearchModules } from '@/app/use-research-modules';
import { browserEnvironment, coalescedBrowserRead, startBrowserPoll } from '@/lib/browser-poll';
import { localRequest } from '@/lib/local-api';
import { projectColor } from '@/lib/project-list';
import { activityRuns, type ActivityRun } from '@/lib/research-activity';
import { activityPhase } from '@/lib/scheduler-reading';
import { schedulerName, SchedulerHistory, statusLabel } from './SchedulerHistory';
import { hpcProbeHasQe, qualifiedForMd, type MdClusterCheck, type HpcProbeResult, type HpcClusterProfile } from '@/lib/hpc-profile';
import { useResearchShell } from './ResearchShellContext';
import './research-activity.css';

const localEnvironment = { ...browserEnvironment, active: () => !document.hidden };
const settings = '/account/compute';
const computerSettings = '/workspace?view=modules';
const clusterSettings = settings + '#hpc-clusters';
const cloudSettings = '/workspace?view=compute&source=cloud';

function RunStatus({ status }: { status: string }) {
  const { t } = useLocale();
  return <span className="ra-status" data-status={status}><ResearchStatusIcon status={status} />{statusLabel(status,t)}</span>;
}

type Target = ActivityRun['computer'];
function useTarget() {
  const { t } = useLocale();
  return (computer: Target) => computer === 'personal' ? t('This computer', 'Komputer ini')
    : computer === 'hpc' ? t('HPC cluster', 'Kluster HPC') : computer === 'cloud' ? 'Phynite Cloud' : '—';
}

function RunDetails({ run, close, asOf }: { run: ActivityRun; asOf?:string; close: () => void }) {
  const { t, intlLocale } = useLocale();
  const target = useTarget();
  const name = run.name || run.calculationType;
  const events = [[t('Created', 'Dibuat'), run.createdAt], [run.scheduler ? t('Dispatcher claimed job', 'Dispatcher mengambil tugas') : t('Started', 'Dimulai'), run.startedAt], [t('Finished', 'Berakhir'), run.completedAt]];
  const memory = run.effectiveMemoryMiB ?? run.memoryMiB;
  const cores = run.effectiveVcpus ?? run.vcpus;
  return <>
    <header><button className="ra-back" onClick={close}>{t('Runs', 'Eksekusi')}</button>
      {run.project && <> / <Link href={run.project.href}>{run.project.name}</Link></>} / <h1>{name}</h1>
      {run.project && <Link className="v6-button" href={run.project.href}><ArrowUpRight />{t('Canvas', 'Kanvas')}</Link>}
    </header>
    <div className="ra-detail">
      <div>
        <div className="ra-title"><h2>{name}</h2><RunStatus status={activityPhase(run,asOf)} /></div>
        <p>{[run.project?.name, run.project?.primaryFormula].filter(Boolean).join(' · ')}</p>
        <h3>{t('Run activity', 'Aktivitas eksekusi')}</h3>
        {events.map(([label, date]) => date && <div className="ra-event" key={label}><Check size={14} />
          <div>{label}<time dateTime={date}>{new Date(date).toLocaleString(intlLocale)}</time></div></div>)}
        <SchedulerHistory run={run} asOf={asOf}/>
        {!run.scheduler && run.computePhase && <p>{run.computePhase}</p>}
      </div>
      <aside>
        <h3>{t('Execution', 'Eksekusi')}</h3>
        <dl>
          <dt>{t('Computer', 'Komputer')}</dt><dd>{schedulerName(run.scheduler) || target(run.computer)}</dd>
          <dt>{t('Method', 'Metode')}</dt><dd>{run.calculationType}</dd>
          {cores != null && <><dt>{run.effectiveVcpus == null ? t('Requested vCPU','Permintaan vCPU') : 'vCPU'}</dt><dd>{cores}</dd></>}
          {memory != null && <><dt>{run.effectiveMemoryMiB == null ? t('Requested memory','Permintaan memori') : t('Memory', 'Memori')}</dt><dd>{memory} MiB</dd></>}
          {run.computeSeconds != null && <><dt>{t('Compute time', 'Waktu komputasi')}</dt><dd>{run.computeSeconds} s</dd></>}
          <dt>ID</dt><dd>{run.id}</dd>
        </dl>
        {run.computer === 'hpc' && <Link className="v6-button" href={clusterSettings}><Server />{t('Cluster settings', 'Pengaturan kluster')}</Link>}
      </aside>
    </div>
  </>;
}

type Column = 'project' | 'calculation' | 'run' | 'target' | 'status' | 'updated';
function RunsTable({ items, owner, open, loading, failed, asOf }: {
  asOf?:string;
  items: ActivityRun[]; owner: string; open: (id: string) => void; loading: boolean; failed: boolean;
}) {
  const { t, intlLocale } = useLocale();
  const target = useTarget();
  const [sort, setSort] = useState<{ key: Column; desc: boolean }>({ key: 'updated', desc: true });
  const headings: Record<Column, string> = {
    project: t('Project', 'Project'), calculation: t('Calculation', 'Kalkulasi'), run: t('Run', 'Eksekusi'),
    target: t('Computer', 'Komputer'), status: 'Status', updated: t('Updated', 'Diperbarui'),
  };
  const value = (row: ActivityRun) => {
    switch (sort.key) {
      case 'project': return row.project?.name ?? row.projectId ?? '';
      case 'calculation': return row.name || row.calculationType;
      case 'run': return row.id;
      case 'target': return schedulerName(row.scheduler) || target(row.computer);
      case 'status': return statusLabel(activityPhase(row,asOf),t);
      default: return row[sort.key];
    }
  };
  const rows = items.toSorted((a, b) => {
    const x = value(a), y = value(b);
    if (!x !== !y) return x ? -1 : 1;
    return (sort.desc ? -1 : 1) * (sort.key === 'updated' ? Date.parse(x) - Date.parse(y) : x.localeCompare(y, intlLocale, { numeric: true }));
  });
  const title = t('Active, recent and latest project runs', 'Eksekusi aktif dan terbaru per project');
  const pending = loading && !failed && !rows.length;
  return <>
    <table aria-label={title} className="ra-table" aria-busy={pending}>
      <thead><tr>{(Object.keys(headings) as Column[]).map(key => <th key={key}
        aria-sort={sort.key !== key ? 'none' : sort.desc ? 'descending' : 'ascending'}>
        <button onClick={() => setSort({ key, desc: sort.key === key ? !sort.desc : key === 'updated' })}>{headings[key]}
          {sort.key === key && (sort.desc ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}</button>
      </th>)}<th /></tr></thead>
      <tbody>{pending && <LoadingRows columns={Object.keys(headings).length + 1} />}{rows.map(row => {
        const id = row.project?.remoteId ?? row.project?.id ?? row.projectId;
        const project = row.project?.name ?? id ?? '—';
        const name = row.name || row.calculationType;
        return <tr key={row.id} onClick={() => open(row.id)}>
          <td><button title={project} aria-label={t('Open run', 'Buka eksekusi') + ' ' + name + ' · ' + row.id}>
            {id && <i style={{ background: projectColor(owner, id) }} />}<span>{project}</span>
          </button></td>
          <td title={name}>{name}</td><td title={row.id}>{row.id}</td><td>{schedulerName(row.scheduler) || target(row.computer)}</td>
          <td><RunStatus status={activityPhase(row,asOf)} /></td>
          <td title={row.updated && new Date(row.updated).toLocaleString(intlLocale)}>{row.updated ? new Date(row.updated).toLocaleString(intlLocale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '—'}</td>
          <td><ChevronRight size={13} /></td>
        </tr>;
      })}</tbody>
    </table>
    {!rows.length && !failed && !loading && <p role="status">{t('No matching runs.', 'Tidak ada eksekusi yang cocok.')}</p>}
  </>;
}

type Cluster = Pick<HpcClusterProfile, 'id' | 'name' | 'scheduler' | 'isDefault'> & {
  ranks?:number; ready?:boolean; md?:boolean;
};
function ComputeOverview({ running, queued }: { running?: number; queued?: number }) {
  const { session } = useSession();
  const { t } = useLocale();
  const local = session?.mode === 'local';
  const { state, error, disabled } = useResearchModules(local, 15000);
  const [clusters, setClusters] = useState<Cluster[] | null>();
  useEffect(() => {
    if (!local) return;
    let active = true;
    const stop = startBrowserPoll(async () => {
      try {
        const data = await coalescedBrowserRead('hpc-clusters', () => localRequest<{ clusters:HpcClusterProfile[]; probes?:Record<string,HpcProbeResult>; mdChecks?:Record<string,MdClusterCheck> }>('hpc/clusters'));
        if (active) setClusters(data.clusters.map(profile => {
          const {id,name,scheduler,isDefault,defaults} = profile;
          const probe = profile.profileSha256 && data.probes?.[profile.profileSha256];
          return {id,name,scheduler,isDefault, ranks:defaults && defaults.nodes * defaults.ranksPerNode,
            md:qualifiedForMd([profile], data.mdChecks).length > 0,
            ready:probe ? hpcProbeHasQe(profile,probe) : undefined};
        }));
      } catch (issue) {
        if (active) setClusters(null);
        throw issue;
      }
    }, 15000, localEnvironment);
    return () => { active = false; stop(); };
  }, [local]);
  const installed = runtimeModules(state);
  const ready = readyModules(state, disabled).map(id => moduleTitles[id]);
  const unknown = t('Unavailable', 'Tidak tersedia');
  return <>
    <div className="ra-stats">
      <div><FlaskConical size={16} />{t('Ready tools', 'Alat siap')}<strong>{state ? ready.length : '—'}</strong></div>
      <div><Activity size={16} />{t('Running', 'Berjalan')}<strong>{running ?? '—'}</strong></div>
      <div><Clock3 size={16} />{t('Queued', 'Dalam antrean')}<strong>{queued ?? '—'}</strong></div>
    </div>
    <h2>{t('Computers', 'Komputer')}</h2>
    <Link className="ra-source" href={ready.length ? settings + '#compute-defaults' : computerSettings}><Monitor size={16} />
      <div>{t('This computer', 'Komputer ini')}<small>{state?.runtime.platform}</small></div>
      <span>{!local || error ? unknown : !state ? '…' : ready.length ? ready.join(' · ') : installed.length ? t('Check readiness', 'Periksa kesiapan') : t('No tools installed', 'Belum ada alat terpasang')}</span>
      <ChevronRight size={14} /></Link>
    {clusters?.map(cluster => <Link className="ra-source" href={clusterSettings} key={cluster.id}>
      <Server size={16} /><div>{cluster.name}<small>{schedulerName(cluster.scheduler)}
        {cluster.ranks ? ' · ' + cluster.ranks + ' MPI' : ''}
        {cluster.isDefault && ' · ' + t('Default profile','Profil utama')}</small></div>
      <span>{cluster.md ? t('LAMMPS verified', 'LAMMPS terverifikasi') + (cluster.ready ? ' · QE' : '') : cluster.ready === undefined ? t('Test connection','Uji koneksi')
        : cluster.ready ? t('QE detected on login node','QE terdeteksi di node login') : t('Review setup','Periksa pengaturan')}</span><ChevronRight size={14} />
    </Link>)}
    {clusters === null && <p role="alert">{t('Could not load HPC profiles.', 'Gagal memuat profil HPC.')}</p>}
  </>;
}

function ComputeSources() {
  const { session } = useSession();
  const { t } = useLocale();
  return <div className="ra-sources">
    <h2>{t('Compute sources', 'Sumber komputasi')}</h2>
    <Link className="ra-source" href={computerSettings}><Monitor size={16} />{t('This computer', 'Komputer ini')}<span>{t('Check readiness', 'Periksa kesiapan')}</span><ChevronRight size={14} /></Link>
    <Link className="ra-source" href={clusterSettings}><Server size={16} />{t('HPC cluster', 'Kluster HPC')}<span>Slurm · OpenPBS</span><ChevronRight size={14} /></Link>
    {session?.cloud?.research
      ? <div className="ra-source"><Cloud size={16} />Phynite Cloud<span>{t('Unavailable in Research', 'Tidak tersedia di Research')}</span></div>
      : <Link className="ra-source" href={cloudSettings}><Cloud size={16} />Phynite Cloud<span>{t('Check availability', 'Periksa ketersediaan')}</span><ChevronRight size={14} /></Link>}
  </div>;
}

function ResearchActivity({ compute }: { compute: boolean }) {
  const { session } = useSession();
  const { t } = useLocale();
  const shell = useResearchShell();
  const owner = session?.user.id;
  const { usage, error, refresh } = useAccountComputeUsage(owner);
  useEffect(() => {
    if (owner) return startBrowserPoll(refresh, 5000, localEnvironment, false);
  }, [owner, refresh]);
  const [jobs, setJobs] = useState(false);
  const [selected, setSelected] = useState('');
  const asOf = error ? undefined : usage?.measuredAt;
  const runs = activityRuns(shell?.projects ?? [], usage);
  const selectedRun = runs.find(run => run.id === selected);
  const query = shell?.projectQuery.trim().toLowerCase();
  const overview = compute && !jobs;
  const items = runs.filter(run => (!overview || ['RUNNING', 'QUEUED', 'PREPARING', 'CANCEL_REQUESTED', 'FAILED'].includes(run.status))
    && (!query || [run.project?.name, run.name, run.calculationType, run.id, run.status, run.scheduler, run.schedulerStatus?.state, run.schedulerStatus?.jobId, run.schedulerStatus?.reason, statusLabel(activityPhase(run,asOf),t)].join(' ').toLowerCase().includes(query)));
  const count = (status:string) => error ? undefined : usage?.activeRuns?.filter(run => activityPhase(run,asOf) === status).length;
  const title = compute ? t('Compute', 'Komputasi') : t('Runs', 'Eksekusi');
  return <section className="ra" aria-label={title}>
    {selectedRun ? <RunDetails asOf={asOf} run={selectedRun} close={() => setSelected('')} /> : <>
      <header><h1>{title}</h1>{compute
        ? <Link className="v6-button" href={settings}><Settings />{t('Preferences', 'Preferensi')}</Link>
        : <Link className="v6-button" href="/workspace?view=compute"><Cpu />{t('Compute', 'Komputasi')}</Link>}</header>
      <div className={compute ? 'ra-page ra-compute' : 'ra-page'}>
        {compute && <div className="ra-tabs">
          <button className="v6-button" aria-pressed={!jobs} onClick={() => setJobs(false)}><Cpu />{t('Overview', 'Ringkasan')}</button>
          <button className="v6-button" aria-pressed={jobs} onClick={() => setJobs(true)}><List />{t('Jobs', 'Pekerjaan')}</button>
        </div>}
        {overview && <><ComputeOverview key={owner} running={count('RUNNING')} queued={count('QUEUED')} />
          <h2>{t('Active and failed jobs', 'Pekerjaan aktif dan gagal')}<Link href="/workspace?view=runs" className="v6-button">{t('View runs', 'Lihat eksekusi')}</Link></h2>
        </>}
        {error && <p role="alert">{t('Unable to refresh runs.', 'Gagal memperbarui eksekusi.')}</p>}
        <RunsTable asOf={asOf} items={items} owner={owner ?? ''} open={setSelected} loading={!usage} failed={Boolean(error)} />
        {overview && <ComputeSources />}
      </div>
    </>}
  </section>;
}

export function ResearchRuns() { return <ResearchActivity compute={false} />; }
export function ResearchCompute() {
  const { session } = useSession();
  const { t } = useLocale();
  const params = useSearchParams();
  if (params.get('source') !== 'cloud') return <ResearchActivity compute />;
  return <section className="ra" aria-label="Phynite Cloud">
    <header><Link className="v6-button" href="/workspace?view=compute"><ArrowLeft />{t('Compute','Komputasi')}</Link><h1>Phynite Cloud</h1></header>
    <div className="ra-page ra-cloud">
      {session?.mode === 'local' && !session.cloud?.research
        ? <LocalSettings section="cloud-compute" />
        : <p>{t('Cloud compute is unavailable in this profile.', 'Komputasi cloud tidak tersedia di profil ini.')}</p>}
    </div>
  </section>;
}
