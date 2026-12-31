export type RuntimeInstallProgress = {
  state?: string;
  installationId?: string;
  phase?: string;
  tool?: 'qe' | 'btp' | 'lammps' | 'ovito';
  library?: 'precision' | 'efficiency';
  component?: string;
  downloadedBytes?: number;
  totalBytes?: number;
  error?: string;
};

export function installingTool(progress?: Pick<RuntimeInstallProgress, 'state'>) {
  return !!progress?.state && !['idle', 'complete', 'failed', 'cancelled'].includes(progress.state);
}

/** Byte counts measure downloads; they never measure package extraction. */
export function runtimeProgressDisplay(progress: RuntimeInstallProgress) {
  return {
    stage: progress.state === 'installing' && progress.phase === 'unpacking' ? 'unpacking' : progress.state,
    downloadPercent: progress.state === 'downloading' && progress.totalBytes !== undefined && Number.isSafeInteger(progress.totalBytes)
      && progress.totalBytes > 0 && progress.downloadedBytes !== undefined && Number.isSafeInteger(progress.downloadedBytes)
      && progress.downloadedBytes >= 0 && progress.downloadedBytes <= progress.totalBytes
      ? String(Math.floor(progress.downloadedBytes * 100 / progress.totalBytes))
      : undefined,
  };
}
