import { localComputeReadiness, type LocalRuntimeState } from './local-compute-readiness.ts';
import type { WorkflowKind, WorkflowNode } from './project-workflow.ts';
import { workflowComputeSelection } from './workflow-compute.ts';

export const moduleNodes = {
  qe: ['relax', 'scf', 'bands', 'dos', 'phonon'],
  btp: ['btp2'],
  lammps: ['md'],
  ovito: ['md-analysis', 'extract-frame'],
  phynite: ['structure', 'trajectory', 'figure'],
} as const satisfies Record<string, readonly WorkflowKind[]>;

export const moduleTitles = { qe: 'Quantum ESPRESSO', btp: 'BoltzTraP2', lammps: 'LAMMPS', ovito: 'OVITO', phynite: 'Phynite Lab' } as const;

export type ResearchModule = keyof typeof moduleNodes;
export const moduleIds = Object.keys(moduleNodes) as ResearchModule[];
export type PseudopotentialState = {
  version: string;
  source: string;
  libraries: Record<'precision' | 'efficiency', { installed: boolean; elements: number; totalElements: number; downloadBytes: number; error?: string }>;
  progress: { state: string; library: 'precision' | 'efficiency' | null; downloadedBytes: number; totalBytes?: number; error?: string };
};

export type ModuleRuntimeState = LocalRuntimeState & {
  identity?: { workspaceId?: string };
  pseudopotentials?: PseudopotentialState;
  runtime: {
    platform?: string;
    isolation?: { available: boolean; reason?: string; kind?: string | null };
    qualification?: Record<string, string>;
    transportAvailable?: boolean;
    requirements?: Record<string, { downloadBytes?: number; maxInstalledBytes?: number }>;
    progress?: { phase?: string };
  };
};

export function moduleReadiness(id: ResearchModule, state: ModuleRuntimeState | null) {
  if (id === 'phynite') return { status: 'builtin' as const };
  if (!state) return { status: 'checking' as const };
  if (id === 'btp') {
    // The DFT manifest does not ship a standalone BoltzTraP2 installer.
    if (state.runtime.transportAvailable !== true) return { status: 'unavailable' as const };
    return { status: state.capabilities?.solver?.includes('qe') ? 'ready' as const : 'dependency' as const };
  }
  return localComputeReadiness(state, id === 'qe' ? 'qe' : id === 'lammps' ? 'md-simulation' : 'md-analysis');
}

export function installedModule(id: ResearchModule, state: ModuleRuntimeState | null) {
  if (id === 'phynite') return true;
  if (id === 'btp') return state?.runtime.transportAvailable === true;
  return moduleReadiness(id, state).status === 'ready' || Boolean(state?.runtime.installed[id === 'qe' ? 'dft' : 'md']
    || (id === 'ovito' && state?.runtime.installed.analysis));
}

// Keep the local Compute overview and Add node in agreement. Existing graphs
// retain their nodes and run preflight still checks the selected target.
export function readyModules(state: ModuleRuntimeState | null, disabled: ReadonlySet<ResearchModule>) {
  return moduleIds.filter(id => !disabled.has(id) && !(id === 'btp' && disabled.has('qe'))
    && moduleReadiness(id, state).status === 'ready');
}

export function availableNodeKinds(state: ModuleRuntimeState | null, disabled: ReadonlySet<ResearchModule>): ReadonlySet<WorkflowKind> {
  const kinds = new Set<WorkflowKind>(moduleNodes.phynite);
  for (const id of readyModules(state, disabled)) {
    for (const kind of moduleNodes[id]) kinds.add(kind);
  }
  return kinds;
}

export function disabledModules(value: string | null): Set<ResearchModule> {
  const keys = value?.split(',') ?? [];
  return new Set(moduleIds.filter(id => id !== 'phynite' && keys.includes(id)));
}

/** Existing node badges reflect the selected execution target, never Add node preferences. */
export function localModuleMissing(node: WorkflowNode, state: ModuleRuntimeState | null, defaultTarget?: string) {
  if (!state || node.kind === 'legacy') return false;
  const moduleId = moduleIds.find(id => (moduleNodes[id] as readonly WorkflowKind[]).includes(node.kind));
  if (!moduleId || moduleId === 'phynite') return false;
  if (moduleId === 'qe' || moduleId === 'btp') {
    const target = workflowComputeSelection(node).computeTarget ?? defaultTarget;
    if (target === 'hpc' || target === 'shared') return false;
  }
  return moduleReadiness(moduleId, state).status !== 'ready';
}

// Installed modules and active installations are separate. A shared MD download
// must never make both solver modules look installed before activation.
export function runtimeModules(state: ModuleRuntimeState | null) {
  return moduleIds.filter(id => id !== 'phynite' && installedModule(id, state));
}

export function runtimeComponent(id: ResearchModule) {
  return id === 'qe' ? 'dft' : id === 'ovito' || id === 'lammps' ? 'md' : null;
}

/** Only the signed-off local manifest can advertise an installer. Re-evaluate before submitting. */
export function installableComponent(id: ResearchModule, state: ModuleRuntimeState | null, action: 'install' | 'reinstall' = 'install') {
  const component = runtimeComponent(id);
  const runtime = state?.runtime;
  if (!component || !runtime?.downloadAvailable || !runtime.availableComponents?.includes(component)
    || runtime.requirements?.[component]?.compatible === false) return null;
  const phase = runtime.progress?.state;
  if (phase && !['idle', 'failed', 'complete'].includes(phase)) return null;
  // Never label a detected system executable as a managed package to replace.
  if (action === 'reinstall') return runtime.installed[component] ? component : null;
  if (runtime.installed[component]) return null;
  const status = moduleReadiness(id, state).status;
  return status === 'missing' || status === 'failed' ? component : null;
}
