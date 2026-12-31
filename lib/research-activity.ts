import type { AccountComputeUsage, AccountUsageRun } from './account-api';
import type { StudioProjectItem } from './project-navigation';

export type ActivityRun = AccountUsageRun & {
  project?: StudioProjectItem;
  updated: string;
  computer?: 'personal' | 'hpc' | 'cloud';
};

export function activityRuns(projects: StudioProjectItem[], usage: Pick<AccountComputeUsage, 'recentRuns' | 'activeRuns'> | null): ActivityRun[] {
  const byProject = new Map<string, StudioProjectItem>();
  const rows = new Map<string, ActivityRun>();
  for (const project of projects) {
    byProject.set(project.id, project);
    if (project.remoteId) byProject.set(project.remoteId, project);
    const run = project.latestRun;
    // A project summary can outlive the recent-receipts window. Never resurrect
    // a cached "running" state after the active list no longer reports that job.
    if (!run || run.status === 'DRAFT' || (usage?.activeRuns && ['RUNNING', 'PREPARING', 'QUEUED', 'CANCEL_REQUESTED'].includes(run.status))) continue;
    rows.set(run.id, {
      project, id: run.id, status: run.status, computer: run.compute,
      name: '', calculationType: run.kind === 'MD_SIMULATION' ? 'LAMMPS' : run.kind === 'MD_ANALYSIS' ? 'OVITO' : 'DFT',
      createdAt: run.createdAt, updated: run.updatedAt,
    });
  }
  for (const run of [...(usage?.recentRuns ?? []), ...(usage?.activeRuns ?? [])]) {
    if (run.status === 'DRAFT') continue;
    const project = run.projectId ? byProject.get(run.projectId) : rows.get(run.id)?.project;
    const latest = project?.latestRun?.id === run.id ? project.latestRun : undefined;
    // Personal receipts may be dispatched to HPC. Only label the target if known.
    const computer = run.scheduler ? 'hpc' : latest?.compute ?? (run.computeTarget === 'shared' || run.computeTarget === 'cloud' ? 'cloud' : undefined);
    const updated = [run.completedAt, run.startedAt, run.createdAt, run.schedulerStatus?.observedAt, latest?.updatedAt]
      .reduce<string>((max, value) => value && (!max || Date.parse(value) > Date.parse(max)) ? value : max, '');
    rows.set(run.id, { ...run, project, updated, computer });
  }
  return Array.from(rows.values());
}
