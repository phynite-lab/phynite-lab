export type RuntimeInstallProgress = {
  state?: string;
  phase?: string;
  tool?: 'qe' | 'lammps' | 'ovito';
  library?: 'precision' | 'efficiency';
  component?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  error?: string;
};

export function installingTool(progress?: Pick<RuntimeInstallProgress, 'state'>) {
  return !!progress?.state && !['idle', 'complete', 'failed'].includes(progress.state);
}

/** Byte counts measure downloads; they never measure package extraction. */
export function runtimeProgressDisplay(progress: RuntimeInstallProgress) {
  return {
    stage: progress.state === 'installing' && progress.phase === 'unpacking' ? 'unpacking' : progress.state,
    downloadPercent: progress.state === 'downloading' && progress.totalBytes && progress.totalBytes > 0 && progress.downloadedBytes !== undefined
      ? String(Math.min(100, Math.max(0, Math.floor(progress.downloadedBytes / progress.totalBytes * 100))))
      : undefined,
  };
}
