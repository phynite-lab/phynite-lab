import type { LocalWorkerCapability } from './phynite-api.ts';

import { installingTool, runtimeProgressDisplay, type RuntimeInstallProgress } from './runtime-progress.ts';

export type LocalRuntimeState = {
  capabilities?: { solver?: string[] };
  runtime: {
    installed: Record<string, unknown>;
    availableComponents?: string[];
    downloadAvailable: boolean;
    error?: string;
    requirements?: Record<string, { compatible: boolean; reason?: string }>;
    progress?: RuntimeInstallProgress;
  };
};

/** Installed files alone are insufficient: the worker must validate the solver. */
export function localComputeReadiness(state: LocalRuntimeState, capability: LocalWorkerCapability) {
  const component = capability === 'qe' ? 'dft' : 'md';
  const progress = state.runtime.progress;
  if (progress?.component === component && installingTool(progress)) {
    const { stage, downloadPercent } = runtimeProgressDisplay(progress);
    return { status: 'installing' as const, component, phase: stage, percent: downloadPercent === undefined ? undefined : Number(downloadPercent) };
  }
  // A separately verified solver can still run custom UPFs after a library failure.
  if (state.capabilities?.solver?.includes(capability)) return { status: 'ready' as const, component };
  if (progress?.component === component && progress.state === 'failed') {
    return { status: 'failed' as const, component, error: progress.error || 'Tool installation failed.' };
  }
  if (state.runtime.installed[component] || (capability === 'md-analysis' && state.runtime.installed.analysis)) {
    return { status: 'starting' as const, component };
  }
  const requirement = state.runtime.requirements?.[component];
  if (requirement?.compatible === false || !state.runtime.availableComponents?.includes(component)) {
    return { status: 'unavailable' as const, component, error: requirement?.reason || state.runtime.error };
  }
  return { status: 'missing' as const, component };
}
