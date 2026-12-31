import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import app from '../package.json' with { type: 'json' };
import { cellVolume, cellVectorsFromLattice } from './crystal-cell.ts';
import { orderedStructureIssue } from './structure-occupancy.ts';
import type { ParsedStructure } from './structure-parsers.ts';
import { resolveFields, supportsVersion, type ToolValues } from './tool-fields.ts';
import { compatibleTools, convertToolOutput, previewConversion, readStoredToolManifest, type ScalarUnit, type ToolManifest } from './tools-sdk.ts';

export type NodeConfiguration = { source: string; sha256: string; values: ToolValues; scalar?: string };
export type ScalarResult = { value: string; unit: ScalarUnit };
export const sourceHash = (source: string) => bytesToHex(sha256(new TextEncoder().encode(source)));
export const toolFields = (m: ToolManifest) => m.schema === 'phynite-tool-v2' ? m.fields : [];
export const compatibleVersion = (m: ToolManifest) => m.schema === 'phynite-tool-v1' || supportsVersion(m.minAppVersion, app.version);

export function readNodeTool(config: Record<string, unknown>) {
  const { source, values, scalar } = config as NodeConfiguration;
  if (typeof source !== 'string' || source.length > 16384 || config.sha256 !== sourceHash(source)
    || Object.keys(config).some(key => !['source', 'sha256', 'values', 'scalar'].includes(key))) {
    throw Error('Check the tool definition and its SHA-256.');
  }
  const check = readStoredToolManifest(source);
  if (!check.ok || check.manifest.target !== 'local') throw Error('Invalid tool definition.');
  const m = check.manifest;
  if (!compatibleVersion(m)) throw Error('Update Phynite Lab to use this tool.');
  if (scalar !== undefined && (m.inputs[0].type !== 'scalar' || typeof scalar !== 'string' || scalar.length > 48)) {
    throw Error('Invalid scalar input.');
  }
  resolveFields(toolFields(m), values, true);
  return m;
}

// Both the desktop compiler and Canvas validate the same immutable manifest.
export function inspectToolGraph(nodes: { id: string; configuration: NodeConfiguration }[], edges: { source: string; target: string; port: string }[], run: boolean) {
  const manifests = new Map(nodes.map(node => [node.id, readNodeTool(node.configuration)]));
  const incoming = new Map(edges.map(edge => [edge.target, edge]));
  return nodes.map(({ id, configuration }) => {
    const manifest = manifests.get(id)!;
    const input = manifest.inputs[0];
    const edge = incoming.get(id);
    const source = edge && manifests.get(edge.source);
    if (edge && (input.type !== edge.port || (input.type === 'scalar' && (!source || !compatibleTools(source, manifest))))) {
      throw Error('Connect a tool with matching type and units.');
    }
    if (run) {
      try {
        resolveFields(toolFields(manifest), configuration.values);
        if (!edge && input.type === 'structure') throw Error('Connect a saved periodic structure.');
        if (!edge && input.type === 'scalar' && previewConversion(configuration.scalar ?? '', input.unit, manifest.outputs[0].unit) === null) {
          throw Error('Enter a decimal value or connect a scalar input.');
        }
      } catch (err) { return { id, issue: (err as Error).message }; }
    }
    return { id };
  });
}

// Compare literal decimal shifts without losing significant digits to binary64.
function insideWindow(value: string, reference: number, tolerance: number) {
  const parts = [value, String(reference), String(tolerance)].map(raw => {
    const [mantissa, exp = '0'] = raw.toLowerCase().split('e');
    return { n: BigInt(mantissa.replace('.', '')), e: Number(exp) - (mantissa.split('.')[1]?.length ?? 0) };
  });
  const scale = Math.min(...parts.map(p => p.e));
  const [a, b, t] = parts.map(p => p.n * (BigInt(10) ** BigInt(p.e - scale)));
  return (a > b ? a - b : b - a) <= t;
}

export function toolOutput(m: ToolManifest, values: ToolValues, value: string) {
  const { active, bound } = resolveFields(toolFields(m), values);
  const unit = m.outputs[0].unit;
  const displayUnit = (bound.displayUnit ?? unit) as ScalarUnit;
  const display = displayUnit === unit ? value : convertToolOutput(value, unit, displayUnit);
  if (display === null) throw Error('Unsupported display unit.');
  return { value, unit, display, displayUnit, parameters: active,
    ...(typeof bound.reference === 'number' && typeof bound.tolerance === 'number' ? {
      comparison: { reference: bound.reference, tolerance: bound.tolerance, unit, withinTolerance: insideWindow(value, bound.reference, bound.tolerance) },
    } : {}) };
}

export function executeToolNode(config: NodeConfiguration, upstream?: ScalarResult | null, structure?: ParsedStructure & { periodic?: boolean[] }) {
  const m = readNodeTool(config);
  const input = m.inputs[0];
  const identity = { toolId: m.id, version: m.version, manifestSha256: config.sha256, method: m.capability };
  if (input.type === 'scalar') {
    if (upstream && upstream.unit !== input.unit) throw Error('Incompatible scalar unit.');
    const raw = upstream ? upstream.value : config.scalar ?? '';
    const converted = (upstream ? convertToolOutput : previewConversion)(raw, input.unit, m.outputs[0].unit);
    if (converted === null) throw Error('Invalid scalar input.');
    return { ...identity, input: { value: raw, unit: input.unit }, ...toolOutput(m, config.values, converted) };
  }
  if (!structure?.atoms?.length || structure.atoms.length > 5000 || !structure.lattice
    || [structure.periodic, structure.lattice.periodic].some(p => p !== undefined && (!Array.isArray(p) || p.length !== 3 || !p.every(x => x === true)))) {
    throw Error('Supply a periodic structure with 1–5000 atoms.');
  }
  if (m.capability !== 'cell-volume' && orderedStructureIssue(structure.atoms)) {
    throw Error('Supply a fully occupied, ordered structure for atom-count measurements.');
  }
  const vectorsAngstrom = cellVectorsFromLattice(structure.lattice);
  const volume = Math.abs(cellVolume(vectorsAngstrom)), count = structure.atoms.length;
  const result = m.capability === 'cell-volume' ? volume : m.capability === 'volume-per-atom' ? volume / count : count / volume;
  if (!Number.isFinite(result) || result <= 0) throw Error('Invalid cell measurement.');
  return { ...identity, input: { vectorsAngstrom, atomCount: count }, ...toolOutput(m, config.values, String(result)) };
}
