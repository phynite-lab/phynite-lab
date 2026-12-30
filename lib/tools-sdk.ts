// This parser is shared by the local editor and the source-tree CLI. Manifests
// describe data only. No entry points, expressions, URLs or host permissions.
export const toolManifestLimit = 16 * 1024;
const conversions = {
  'eV/atom': 'meV/atom', 'meV/atom': 'eV/atom',
  eV: 'meV', meV: 'eV',
} as const;

export type EnergyUnit = keyof typeof conversions;
export type ToolPort = { id: string; type: 'scalar'; unit: EnergyUnit };
export type ToolManifest = {
  schema: 'phynite-tool-v1';
  id: string;
  publisher: string;
  name: string;
  version: string;
  target: 'local-preview';
  capability: 'convert-units';
  inputs: [ToolPort];
  outputs: [ToolPort];
};

const fields = ['schema', 'id', 'publisher', 'name', 'version', 'target', 'capability', 'inputs', 'outputs'];
const portFields = ['id', 'type', 'unit'];
export type ManifestIssue = keyof ToolManifest | 'size' | 'json' | 'fields' | 'ports' | 'units';
type Validation = { ok: true; manifest: ToolManifest } | { ok: false; issue: ManifestIssue };

function exactKeys(value: unknown, keys: string[]): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

function slug(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 40 && /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(value);
}

function port(value: unknown): value is [ToolPort] {
  if (!Array.isArray(value) || value.length !== 1 || !exactKeys(value[0], portFields)) return false;
  const item = value[0];
  return slug(item.id) && item.type === 'scalar' && typeof item.unit === 'string' && Object.hasOwn(conversions, item.unit);
}

export function validateToolManifest(source: string): Validation {
  if (source.length > toolManifestLimit || new TextEncoder().encode(source).length > toolManifestLimit) {
    return { ok: false, issue: 'size' };
  }
  let raw: unknown;
  try { raw = JSON.parse(source); } catch { return { ok: false, issue: 'json' }; }
  if (!exactKeys(raw, fields)) return { ok: false, issue: 'fields' };
  const { schema, id, name, version, publisher, target, capability, inputs, outputs } = raw;
  if (schema !== 'phynite-tool-v1') return { ok: false, issue: 'schema' };
  if (!slug(publisher) || ['phynite', 'phynite-lab', 'official'].includes(publisher)) return { ok: false, issue: 'publisher' };
  if (typeof id !== 'string' || !id.startsWith(publisher + '.') || !slug(id.slice(publisher.length + 1))) return { ok: false, issue: 'id' };
  if (typeof name !== 'string' || name.length > 64 || !name || name.trim() !== name || /[<>\p{C}\p{Zl}\p{Zp}]/u.test(name)) return { ok: false, issue: 'name' };
  if (typeof version !== 'string' || !/^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(version)) return { ok: false, issue: 'version' };
  if (target !== 'local-preview') return { ok: false, issue: 'target' };
  if (capability !== 'convert-units') return { ok: false, issue: 'capability' };
  if (!port(inputs)) return { ok: false, issue: 'inputs' };
  if (!port(outputs)) return { ok: false, issue: 'outputs' };
  if (inputs[0].id === outputs[0].id) return { ok: false, issue: 'ports' };
  if (conversions[inputs[0].unit] !== outputs[0].unit) return { ok: false, issue: 'units' };
  // JSON.parse collapses duplicate keys. Once the exact shape is known, count
  // key tokens in the original JSON to also reject escaped aliases and repeats.
  const tokens = source.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g);
  if (Array.from(tokens).filter(token => token[1]).length !== fields.length + 2 * portFields.length) {
    return { ok: false, issue: 'fields' };
  }
  return { ok: true, manifest: { schema, id, name, version, publisher, target, capability, inputs, outputs } };
}

// Shift decimal digits rather than rounding a binary floating-point product.
// This is the sole built-in preview operation. It never evaluates user text.
export function previewConversion(input: string, from: EnergyUnit, to: EnergyUnit): string | null {
  if (!Object.hasOwn(conversions, from) || conversions[from] !== to || input.length > 48) return null;
  const match = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d{1,2}))?$/.exec(input.trim());
  if (!match || !(match[2] || match[3])) return null;
  const [, sign, whole, fraction = '', exponent = '0'] = match;
  const digits = whole + fraction;
  const point = whole.length + Number(exponent) + (from.startsWith('m') ? -3 : 3);
  const left = point <= 0 ? '0' : digits.slice(0, point).padEnd(point, '0').replace(/^0+(?=\d)/, '');
  const right = ('0'.repeat(Math.max(0, -point)) + digits.slice(Math.max(0, point))).replace(/0+$/, '');
  return (sign === '-' ? '-' : '') + left + (right ? '.' + right : '');
}
