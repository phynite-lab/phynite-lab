/** Declarative fields, with bindings restricted to capabilities of the host. */
export type FieldValue = string | boolean | number;
export type ToolValues = Record<string, FieldValue>;
export type ToolField = {
  id: string; label: string; type: 'number' | 'integer' | 'text' | 'toggle' | 'select' | 'unit';
  required: boolean; default?: FieldValue; min?: number; max?: number; options?: string[];
  visibleWhen?: { field: string; equals: FieldValue };
  binding?: 'reference' | 'tolerance' | 'displayUnit';
};
export const toolLogos = ['box', 'atom', 'ruler', 'chart', 'sigma', 'layers'] as const;
export type ToolExtras = {
  description: string; logo: typeof toolLogos[number]; minAppVersion: string; fields: ToolField[];
};

export const plainText = (value: unknown, limit: number): value is string =>
  typeof value === 'string' && value.length > 0 && value.length <= limit && value.trim() === value && !/[<>\p{C}\p{Zl}\p{Zp}]/u.test(value);
export const semanticVersion = (value: unknown): value is string =>
  typeof value === 'string' && /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/.test(value);
export function supportsVersion(minimum: string, current: string) {
  const available = current.split('.').map(Number);
  const difference = minimum.split('.').map((n, i) => Number(n) - available[i]).find(d => d !== 0);
  return difference === undefined || difference < 0;
}

function validValue(field: ToolField, value: unknown) {
  if (field.type === 'toggle') return typeof value === 'boolean';
  if (field.type === 'text') return plainText(value, 120);
  if (field.type === 'select' || field.type === 'unit') return typeof value === 'string' && field.options?.includes(value);
  return typeof value === 'number' && Number.isFinite(value) && (field.type !== 'integer' || Number.isSafeInteger(value))
    && (field.min === undefined || value >= field.min) && (field.max === undefined || value <= field.max)
    && (field.binding !== 'tolerance' || value > 0);
}

const keys = new Set(['id','label','type','required','default','min','max','options','visibleWhen','binding']);
export function validFields(fields: unknown, displayUnits: string[]): fields is ToolField[] {
  if (!Array.isArray(fields) || fields.length > 16) return false;
  const known = new Map<string, ToolField>(), bindings = new Map<string, ToolField>();
  for (const f of fields) {
    if (!f || typeof f !== 'object' || Array.isArray(f) || Object.keys(f).some(k => !keys.has(k))
      || typeof f.id !== 'string' || f.id.length > 40 || !/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(f.id)
      || Object.hasOwn(Object.prototype, f.id) || known.has(f.id) || !plainText(f.label, 64) || typeof f.required !== 'boolean'
      || !['number','integer','text','toggle','select','unit'].includes(f.type)) return false;
    const numeric = f.type === 'number' || f.type === 'integer';
    for (const key of ['min', 'max']) if (key in f && (!numeric || !Number.isFinite(f[key])
      || (f.type === 'integer' && !Number.isSafeInteger(f[key])))) return false;
    if (f.min > f.max) return false;
    if (f.type === 'select' || f.type === 'unit') {
      if (!Array.isArray(f.options) || !f.options.length || f.options.length > 16 || new Set(f.options).size !== f.options.length
        || !f.options.every((s: unknown) => plainText(s, 64) && (f.type !== 'unit' || displayUnits.includes(s)))) return false;
    } else if ('options' in f) return false;
    if ((f.type === 'unit') !== (f.binding === 'displayUnit')) return false;
    if ('binding' in f) {
      if (bindings.has(f.binding) || !(f.binding === 'displayUnit' || (numeric && ['reference','tolerance'].includes(f.binding)))) return false;
      bindings.set(f.binding, f);
    }
    if ('default' in f && !validValue(f, f.default)) return false;
    if ('visibleWhen' in f) {
      const when = f.visibleWhen, earlier = known.get(when?.field);
      if (!earlier || Object.keys(when).length !== 2 || !validValue(earlier, when.equals)) return false;
    }
    known.set(f.id, f);
  }
  const a = bindings.get('reference'), b = bindings.get('tolerance');
  return !!a === !!b && a?.visibleWhen?.field === b?.visibleWhen?.field && a?.visibleWhen?.equals === b?.visibleWhen?.equals;
}

/** Hidden values remain editable in a draft, but never influence a result. */
export function resolveFields(fields: ToolField[], values: ToolValues, draft = false) {
  const active: ToolValues = {};
  const visible: ToolField[] = [];
  const bound: Partial<Record<NonNullable<ToolField['binding']>, FieldValue>> = {};
  if (!values || typeof values !== 'object' || Array.isArray(values) || Object.keys(values).some(key => !fields.some(f => f.id === key))) {
    throw Error('Unknown tool parameter.');
  }
  for (const field of fields) {
    const value = Object.hasOwn(values, field.id) ? values[field.id] : field.default;
    if (value !== undefined && !validValue(field, value)) throw Error('Invalid parameter — ' + field.label);
    if (field.visibleWhen && active[field.visibleWhen.field] !== field.visibleWhen.equals) continue;
    visible.push(field);
    if (value === undefined) {
      if (field.required && !draft) throw Error('Required parameter — ' + field.label);
      continue;
    }
    active[field.id] = value;
    if (field.binding) bound[field.binding] = value;
  }
  if (!draft && (bound.reference === undefined) !== (bound.tolerance === undefined)) throw Error('Enter both reference and tolerance.');
  return { active, visible, bound };
}
