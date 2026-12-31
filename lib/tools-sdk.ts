import { plainText, semanticVersion, toolLogos, validFields, type ToolExtras } from './tool-fields.ts';
// Shared by the installer, source CLI and trusted workflow compiler. Manifests
// describe data only. No entry points, expressions, URLs or host permissions.
export const toolManifestLimit = 16 * 1024;
export const localToolLimit = 64;

export function toolKey(manifest: ToolManifest) {
  return manifest.id + '@' + manifest.version;
}

// Powers of ten relative to a common unit *within* each quantity. In
// particular, total and per-atom quantities are never interchangeable.
export const unitGroups = [
  { eV: 0, meV: -3 }, { 'eV/atom': 0, 'meV/atom': -3 },
  { Å: 0, nm: 1, pm: -2 }, { 'Å³': 0, 'nm³': 3 },
  { 'Å³/atom': 0, 'nm³/atom': 3 }, { 'atoms/Å³': 0, 'atoms/nm³': -3 },
  { Pa: 0, MPa: 6, GPa: 9, bar: 5, kbar: 8 }, { fs: 0, ps: 3, ns: 6 },
] as const;
type Keys<T> = T extends unknown ? keyof T : never;
export type ScalarUnit = Keys<typeof unitGroups[number]>;
export type EnergyUnit = 'eV' | 'meV' | 'eV/atom' | 'meV/atom';
export const structureOutputs = {
  'cell-volume': 'Å³', 'volume-per-atom': 'Å³/atom', 'number-density': 'atoms/Å³',
} as const;

export type ToolPort = { id: string; type: 'scalar'; unit: ScalarUnit } | { id: string; type: 'structure'; unit: 'Å' };
export type ToolManifest = ({ schema: 'phynite-tool-v1' } | ({ schema: 'phynite-tool-v2' } & ToolExtras)) & {
  id: string;
  publisher: string;
  name: string;
  version: string;
  target: 'local' | 'local-preview';
  capability: 'convert-units' | keyof typeof structureOutputs;
  inputs: [ToolPort];
  outputs: [Extract<ToolPort, { type: 'scalar' }>];
};

function decimalShift(from: ScalarUnit, to: ScalarUnit) {
  if (from === to) return null;
  const group: Record<string, number> | undefined = unitGroups.find(item => Object.hasOwn(item, from) && Object.hasOwn(item, to));
  return group ? group[from] - group[to] : null;
}

export function compatibleTools(first: ToolManifest, next: ToolManifest) {
  return first.outputs[0].type === next.inputs[0].type && first.outputs[0].unit === next.inputs[0].unit;
}

const fields = ['schema', 'id', 'publisher', 'name', 'version', 'target', 'capability', 'inputs', 'outputs'];
const portFields = ['id', 'type', 'unit'];
export type ManifestIssue = keyof ToolExtras | keyof ToolManifest | 'size' | 'json' | 'fields' | 'ports' | 'units';
export type CurrentToolManifest = Extract<ToolManifest, { schema: 'phynite-tool-v2' }>;
type Validation<T extends ToolManifest> = { ok: true; manifest: T } | { ok: false; issue: ManifestIssue };

function exactKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function slug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(value);
}

function port(value: unknown): value is [ToolPort] {
  if (!Array.isArray(value) || value.length !== 1 || !exactKeys(value[0], portFields)) return false;
  const { id, type, unit } = value[0];
  return slug(id) && typeof unit === 'string' && (
    type === 'structure' ? unit === 'Å' :
    type === 'scalar' && unitGroups.some(group => Object.hasOwn(group, unit))
  );
}

// New installations and standalone calculations accept one format. Stored
// projects retain their original definition and digest for exact replay.
export function validateToolManifest(source: string): Validation<CurrentToolManifest> {
  const result = readStoredToolManifest(source);
  if (!result.ok) return result;
  if (result.manifest.schema !== 'phynite-tool-v2') return { ok: false, issue: 'schema' };
  return { ok: true, manifest: result.manifest };
}

export function readStoredToolManifest(source: string): Validation<ToolManifest> {
  if (source.length > toolManifestLimit || new TextEncoder().encode(source).length > toolManifestLimit) {
    return { ok: false, issue: 'size' };
  }
  let raw: unknown;
  try { raw = JSON.parse(source.replace(/^\uFEFF/, '')); } catch { return { ok: false, issue: 'json' }; }
  const v2 = (raw as {schema?: unknown} | null)?.schema === 'phynite-tool-v2';
  const required = v2 ? [...fields, 'description', 'logo', 'minAppVersion', 'fields'] : fields;
  if (!exactKeys(raw, required)) return { ok: false, issue: 'fields' };
  const { schema, id, name, version, publisher, target, capability, inputs, outputs } = raw;
  if (schema !== 'phynite-tool-v1' && schema !== 'phynite-tool-v2') return { ok: false, issue: 'schema' };
  if (!slug(publisher) || ['phynite', 'phynitelab', 'official'].includes(publisher.replaceAll('-', ''))) return { ok: false, issue: 'publisher' };
  if (typeof id !== 'string' || !id.startsWith(publisher + '.') || !slug(id.slice(publisher.length + 1))) return { ok: false, issue: 'id' };
  if (typeof name !== 'string' || name.length > 64 || !name || name.trim() !== name || /[<>\p{C}\p{Zl}\p{Zp}]/u.test(name)) return { ok: false, issue: 'name' };
  if (typeof version !== 'string' || !/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(version)) return { ok: false, issue: 'version' };
  if (target !== 'local' && target !== 'local-preview') return { ok: false, issue: 'target' };
  if (capability !== 'convert-units' && capability !== 'cell-volume' && capability !== 'volume-per-atom' && capability !== 'number-density') return { ok: false, issue: 'capability' };
  if (!port(inputs)) return { ok: false, issue: 'inputs' };
  if (!port(outputs) || outputs[0].type !== 'scalar') return { ok: false, issue: 'outputs' };
  if (inputs[0].id === outputs[0].id) return { ok: false, issue: 'ports' };
  if (capability === 'convert-units'
    ? inputs[0].type !== 'scalar' || decimalShift(inputs[0].unit, outputs[0].unit) === null
    : inputs[0].type !== 'structure' || outputs[0].unit !== structureOutputs[capability]) {
    return { ok: false, issue: 'units' };
  }
  let expected = required.length + 2 * portFields.length;
  if (v2) {
    if (target !== 'local') return { ok: false, issue: 'target' };
    if (!semanticVersion(raw.minAppVersion)) return { ok: false, issue: 'minAppVersion' };
    if (!plainText(raw.description, 240)) return { ok: false, issue: 'description' };
    if (!toolLogos.some(logo => logo === raw.logo)) return { ok: false, issue: 'logo' };
    const units = unitGroups.find(group => Object.hasOwn(group, outputs[0].unit));
    if (!validFields(raw.fields, Object.keys(units ?? {}))) return { ok: false, issue: 'fields' };
    for (const f of raw.fields) expected += Object.keys(f).length + (f.visibleWhen ? 2 : 0);
  }
  // JSON.parse collapses duplicate keys. Once the exact shape is known, count
  // key tokens in the original JSON to also reject escaped aliases and repeats.
  if (jsonKeyCount(source) !== expected) {
    return { ok: false, issue: 'fields' };
  }
  return { ok: true, manifest: raw as ToolManifest };
}

// Once the decoded shape is known, reject repeated keys even if escaped.
export function jsonKeyCount(source: string) {
  const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g);
  let count = 0;
  for (const token of tokens) if (token[1]) count++;
  return count;
}

// Shift decimal digits rather than rounding a binary floating-point product.
export function previewConversion(input: string, from: ScalarUnit, to: ScalarUnit): string | null {
  if (input.length > 48 || /[eE][+-]?\d{3}/.test(input)) return null;
  return convertToolOutput(input, from, to);
}

// Expanded outputs of earlier steps can be longer than the original entry.
// A separate bound permits decimal expansion without rounding or truncation.
export function convertToolOutput(input: string, from: ScalarUnit, to: ScalarUnit): string | null {
  const shift = decimalShift(from, to);
  if (shift === null || input.length > 512) return null;
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,3}))?$/.exec(input.trim());
  if (!match || !(match[2] || match[3])) return null;
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  const digits = whole + fraction;
  const point = whole.length + Number(exponent) + shift;
  const left = point <= 0 ? '0' : digits.slice(0, point).padEnd(point, '0').replace(/^0+(?=\d)/, '');
  const right = ('0'.repeat(Math.max(0, -point)) + digits.slice(Math.max(0, point))).replace(/0+$/, '');
  return (sign === '-' ? '-' : '') + left + (right ? '.' + right : '');
}
