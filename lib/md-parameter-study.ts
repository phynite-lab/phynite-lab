import { compileMdSimulationWorkflow } from './md-workflow-compiler.ts';
import { MD_FORCE_FIELD_PRESETS, validateMdSimulationConfig, type MdSimulationComponentInstance } from './md-simulation-types.ts';
import type { WorkflowNode } from './project-workflow.ts';
import type { ParsedStructure } from './structure-parsers.ts';

export const mdStudyParameters = [
  { id: 'velocity-seed', en: 'Replica velocity seed', idLabel: 'Seed kecepatan replika', unit: 'seed', geometry: false, values: '137, 271, 405' },
  { id: 'target-temperature', en: 'NVT / NPT target temperature', idLabel: 'Suhu target NVT / NPT', unit: 'K', geometry: false, values: '250, 300, 350' },
] as const;
export type MdParameter = typeof mdStudyParameters[number]['id'];
export const isMdParameter = (parameter: string): parameter is MdParameter => mdStudyParameters.some(item => item.id === parameter);

// Use the same stage and global settings as the workflow compiler. In particular,
// changing a seed in an NVT editor would have no effect on the executed script.
function mdStudyStage(node: WorkflowNode, parameter: MdParameter) {
  const components = node.configuration.components as MdSimulationComponentInstance[];
  if (node.kind !== 'md' || !Array.isArray(components) || !components.length || components.length > 64) throw Error('Configure 1–64 guided MD stages on the template.');
  if (new Set(components.map(item => item.id)).size !== components.length) throw Error('Every stage needs a unique ID.');
  for (const { config, selected, name } of components) {
    if (!config || config.mode === 'manual' || config.manualBody?.trim() || config.directives?.length) throw Error('Use guided MD stages without manual input or directive blocks.');
    if (config.units !== 'metal' || typeof selected !== 'boolean') throw Error('Use LAMMPS metal units and explicitly enable the intended stages.');
    if (config.potentialAssetId !== components[0].config.potentialAssetId) throw Error('Check the potential selection across all MD stages.');
    const issue = validateMdSimulationConfig(config);
    if (issue && (selected || config === components[0].config)) throw Error(`${name} · ${issue}`);
  }
  const workflow = compileMdSimulationWorkflow(components);
  const potential = workflow.potential;
  const refs = node.resources.filter(item => item.kind === 'potential');
  if (potential.kind === 'project' ? refs.length !== 1 || refs[0].id !== potential.assetId || refs[0].deviceOnly : refs.length) {
    throw Error('Choose the matching project potential in the MD editor.');
  }
  const enabled = workflow.steps.filter(step => step.enabled);
  if (enabled.some(step => step.kind === 'velocity' && step.params.temperatureK < 1e-6)) {
    throw Error('Set velocity initialization to at least 0.000001 K to avoid the LAMMPS input floor.');
  }
  if (parameter === 'velocity-seed') {
    const velocities = enabled.filter(step => step.kind === 'velocity');
    const dynamics = enabled.findIndex(step => 'totalSteps' in step.params);
    if (velocities.length !== 1 || dynamics <= enabled.indexOf(velocities[0])) {
      throw Error('Place exactly one enabled Velocity initialization stage before dynamics in the MD editor.');
    }
    if (enabled.some(step => step.kind === 'langevin')) throw Error('A shared Langevin random stream prevents independent velocity-seed replicas.');
    return { components, stage: velocities[0], original: velocities[0].params.velocitySeed };
  }
  const baths = enabled.filter(step => step.kind === 'nvt' || step.kind === 'npt');
  if (baths.length !== 1 || baths[0].params.tempStartK !== baths[0].params.tempEndK) {
    throw Error('Use exactly one enabled NVT or NPT stage with equal start and end temperatures.');
  }
  return { components, stage: baths[0], original: baths[0].params.tempStartK };
}

export function mdStudyMatches(node: WorkflowNode, parameter: string, value: number, stageId?: string) {
  if (!isMdParameter(parameter)) return false;
  try {
    const { stage, original } = mdStudyStage(node, parameter);
    return stage.id === stageId && value === original;
  } catch { return false; }
}

export function mdStudyCases(node: WorkflowNode, structure: ParsedStructure, parameter: MdParameter, values: number[]) {
  const { components, stage, original } = mdStudyStage(node, parameter);
  if (!components[0].config.potentialAssetId && structure.atoms.some(atom => !MD_FORCE_FIELD_PRESETS[0].supportedElements.includes(atom.species))) {
    throw Error('Choose a project potential that maps all elements. The built-in Lennard-Jones model supports only Ar, Kr, Xe and Generic.');
  }
  const periodic = (structure as ParsedStructure & { periodic?: boolean[] }).periodic ?? structure.lattice.periodic ?? [true, true, true];
  if (periodic.length !== 3 || periodic.some(value => typeof value !== 'boolean') ||
      periodic.map(value => value ? 'p' : 'f').join(' ') !== components[0].config.boundaryType) {
    throw Error('Match the MD boundary to the reference structure periodicity.');
  }
  if (!periodic.every(Boolean) && compileMdSimulationWorkflow(components).steps.some(step =>
    step.enabled && ['npt', 'nph', 'pressure-ramp', 'press-berendsen'].includes(step.kind))) {
    throw Error('Pressure control requires periodic boundaries on all axes.');
  }
  return values.map(value => {
    const next = structuredClone(components);
    const config = next.find(item => item.id === stage.id)!.config;
    if (parameter === 'velocity-seed') {
      if (!Number.isInteger(value) || value < 1 || value > 2_147_483_646) throw Error('Velocity seeds must be whole numbers from 1 to 2147483646.');
      config.velocitySeed = value;
    } else {
      // The runner writes thermodynamic targets with .12g precision.
      if (value <= 0 || value > 100_000 || Number(value.toPrecision(12)) !== value) throw Error('Use temperatures above 0 and up to 100000 K with at most 12 significant digits.');
      config.tempStartK = config.tempEndK = value;
    }
    const workflow = compileMdSimulationWorkflow(next);
    return { value, components: next, workflow, stage: { id: stage.id, kind: stage.kind, original } };
  });
}
