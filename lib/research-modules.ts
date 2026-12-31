import { localComputeReadiness, type LocalRuntimeState } from './local-compute-readiness.ts';
import { hpcProfileSelection, type ComputeSelection } from './compute-selection.ts';
import { hpcProbeHasQe, qualifiedForMd, type MdClusterCheck, type HpcClusterProfile, type HpcProbeResult } from './hpc-profile.ts';
import { installingTool } from './runtime-progress.ts';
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
    transportChecking?: boolean;
    requirements?: Record<string, { downloadBytes?: number; maxInstalledBytes?: number }>;
  };
};

export function moduleReadiness(id: ResearchModule, state: ModuleRuntimeState | null) {
  if (id === 'phynite') return { status: 'builtin' as const };
  if (!state) return { status: 'checking' as const };
  if (id === 'btp') {
    const { runtime } = state;
    if (runtime.transportChecking) return { status: 'checking' as const };
    if (runtime.transportAvailable) return { status: state.capabilities?.solver?.includes('qe') ? 'ready' as const : 'dependency' as const };
    if (runtime.progress?.tool === 'btp') {
      if (installingTool(runtime.progress)) return { status: 'installing' as const };
      if (runtime.progress.state === 'failed') return { status: 'failed' as const };
    }
    return { status: runtime.requirements?.transport?.compatible ? 'missing' as const : 'unavailable' as const };
  }
  return localComputeReadiness(state, id === 'qe' ? 'qe' : id === 'lammps' ? 'md-simulation' : 'md-analysis');
}

export function installedModule(id: ResearchModule, state: ModuleRuntimeState | null) {
  if (id === 'phynite') return true;
  if (id === 'btp') return state?.runtime.transportAvailable === true
    || Boolean(state?.runtime.transportChecking && state.runtime.installed.transport);
  return moduleReadiness(id, state).status === 'ready' || Boolean(state?.runtime.installed[id === 'qe' ? 'dft' : 'md']
    || (id === 'ovito' && state?.runtime.installed.analysis));
}

// Keep the local Compute overview and Add node in agreement. Existing graphs
// retain their nodes and run preflight still checks the selected target.
export function readyModules(state: ModuleRuntimeState | null, disabled: ReadonlySet<ResearchModule>) {
  return moduleIds.filter(id => !disabled.has(id) && !(id === 'btp' && disabled.has('qe'))
    && moduleReadiness(id, state).status === 'ready');
}

export type ClusterInventory = { clusters: HpcClusterProfile[]; probes?: Record<string, HpcProbeResult>; mdChecks?: Record<string, MdClusterCheck> };

/** Only the chosen profile's current, explicitly probed snapshot may supply remote QE. */
export function verifiedQeSelection(inventory: ClusterInventory | null, selection: ComputeSelection) {
  if (!inventory || (selection.computeTarget && selection.computeTarget !== 'hpc')) return;
  const { clusters, probes } = inventory;
  const saved = selection.hpc;
  const profile = saved ? clusters.find(item => item.id === saved.clusterId)
    : clusters.find(item => item.isDefault) ?? (clusters.length === 1 ? clusters[0] : undefined);
  if (!profile?.profileSha256 || (saved && saved.profileSha256 !== profile.profileSha256)) return;
  if (!hpcProbeHasQe(profile, probes?.[profile.profileSha256])) return;
  return saved ?? hpcProfileSelection(profile);
}

export function verifiedMdSelection(inventory: ClusterInventory | null, selection: ComputeSelection) {
  if (!inventory || (selection.computeTarget && selection.computeTarget !== 'hpc')) return;
  const ready = qualifiedForMd(inventory.clusters, inventory.mdChecks);
  const saved = selection.hpc;
  const profile = saved ? ready.find(c => c.id === saved.clusterId && c.profileSha256 === saved.profileSha256)
    : ready.find(c => c.isDefault) ?? (ready.length === 1 ? ready[0] : undefined);
  if (profile) return saved ?? hpcProfileSelection(profile);
}

export function availableNodeKinds(state: ModuleRuntimeState | null, disabled: ReadonlySet<ResearchModule>, remoteQe = false, remoteMd = false): ReadonlySet<WorkflowKind> {
  const kinds = new Set<WorkflowKind>(moduleNodes.phynite);
  for (const id of readyModules(state, disabled)) {
    for (const kind of moduleNodes[id]) kinds.add(kind);
  }
  if (remoteMd && !disabled.has('lammps')) kinds.add('md');
  if (remoteQe && !disabled.has('qe')) for (const kind of moduleNodes.qe) kinds.add(kind);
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
  if (moduleId === 'lammps' && workflowComputeSelection(node).computeTarget === 'hpc') return false;
  if (moduleId === 'qe' || moduleId === 'btp') {
    const target = workflowComputeSelection(node).computeTarget ?? defaultTarget;
    if (target === 'hpc' || target === 'shared') return false;
  }
  const { status } = moduleReadiness(moduleId, state);
  return status !== 'ready' && status !== 'checking';
}

// Installed modules and active installations are separate. A shared MD download
// must never make both solver modules look installed before activation.
export function runtimeModules(state: ModuleRuntimeState | null) {
  return moduleIds.filter(id => id !== 'phynite' && installedModule(id, state));
}

export function runtimeComponent(id: ResearchModule) {
  return id === 'qe' ? 'dft' : id === 'btp' ? 'transport' : id === 'ovito' || id === 'lammps' ? 'md' : null;
}

export const ssspLibraries = ['precision', 'efficiency'] as const;

export function missingLibraries(state: ModuleRuntimeState | null) {
  const libraries = state?.pseudopotentials?.libraries;
  return libraries ? ssspLibraries.filter(name => !libraries[name].installed) : [];
}

/** The managed DFT interpreter is the only supported bootstrap for MACE. */
export function macePrerequisite(state: ModuleRuntimeState | null) {
  if (!state) return 'checking';
  const dft = state.runtime.installed.dft;
  if (!dft) return state.capabilities?.solver?.includes('qe') ? 'system-qe' : 'missing-qe';
  const commands = typeof dft === 'object' && 'executables' in dft ? dft.executables : null;
  const python = commands && typeof commands === 'object' &&
    (('python' in commands && commands.python) || ('python3' in commands && commands.python3));
  return typeof python === 'string' && python.length ? 'managed' : 'missing-python';
}

/** All published DFT and MD locks require a successful sandbox probe. */
export function isolationBlocksSetup(id: ResearchModule, state: ModuleRuntimeState | null) {
  const component = runtimeComponent(id);
  const runtime = state?.runtime;
  return !!component && runtime?.isolation?.available === false && !installedModule(id, state)
    && runtime.downloadAvailable && !!runtime.availableComponents?.includes(component)
    && runtime.requirements?.[component]?.compatible !== false;
}

/** Only the signed-off local manifest can advertise an installer. Re-evaluate before submitting. */
export function installableComponent(id: ResearchModule, state: ModuleRuntimeState | null, action: 'install' | 'reinstall' = 'install') {
  const component = runtimeComponent(id);
  const runtime = state?.runtime;
  if (!component || !runtime || runtime.error || installingTool(runtime.progress)
    || installingTool(state?.pseudopotentials?.progress)) return null;
  if (id === 'btp') {
    if (action !== 'install' || runtime.transportChecking || runtime.transportAvailable || !runtime.downloadAvailable
      || !runtime.isolation?.available || !runtime.availableComponents?.includes('transport')
      || runtime.requirements?.transport?.compatible !== true || !state?.pseudopotentials?.libraries
      || missingLibraries(state).some(name => !state.pseudopotentials?.libraries[name].totalElements)) return null;
    if (!installedModule('qe', state) && !installableComponent('qe', state)) return null;
    return component;
  }
  if (id === 'qe' && action === 'install') {
    const missing = missingLibraries(state);
    if (missing.some(name => !state?.pseudopotentials?.libraries[name].totalElements)) return null;
    if (missing.length && installedModule(id, state)) return component;
  }
  if (runtime.isolation?.available === false || !runtime.downloadAvailable || !runtime.availableComponents?.includes(component)
    || runtime.requirements?.[component]?.compatible === false) return null;
  // Never label a detected system executable as a managed package to replace.
  if (action === 'reinstall') return runtime.installed[component] ? component : null;
  if (runtime.installed[component]) return null;
  const status = moduleReadiness(id, state).status;
  return status === 'missing' || status === 'failed' ? component : null;
}
