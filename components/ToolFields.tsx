'use client';

import { Atom, Box, ChartNoAxesCombined, Layers, Ruler, Sigma } from 'lucide-react';
import { useLocale } from '@/app/locale-provider';
import { toolFields } from '@/lib/tool-node';
import type { ToolManifest } from '@/lib/tools-sdk';
import { resolveFields, type ToolValues } from '@/lib/tool-fields';

export function ToolLogo({ manifest }: { manifest: ToolManifest }) {
  const logos = { atom: Atom, box: Box, chart: ChartNoAxesCombined, layers: Layers, ruler: Ruler, sigma: Sigma };
  const Icon = manifest.schema === 'phynite-tool-v2' ? logos[manifest.logo] : Box;
  return <Icon size={15} aria-hidden="true" />;
}

// Keep intermediate text (e.g. "-1e-") out of saved, typed workflow parameters.
export function formValues(manifest: ToolManifest, raw: ToolValues) {
  const values: ToolValues = {};
  for (const field of toolFields(manifest)) {
    const cond = field.visibleWhen;
    if (cond && values[cond.field] !== cond.equals) continue;
    const value = raw[field.id] ?? field.default;
    if (value === undefined || value === '') {
      if (field.required || field.default !== undefined) throw Error('Required parameter — ' + field.label);
      continue;
    }
    if (field.type === 'integer' || field.type === 'number') {
      if (typeof value === 'string' && !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value)) throw Error('Invalid number — ' + field.label);
      values[field.id] = Number(value);
    } else values[field.id] = value;
  }
  resolveFields(toolFields(manifest), values);
  return values;
}

export function ToolFields({ manifest, raw, onChange, disabled }: {
  manifest: ToolManifest; raw: ToolValues; onChange: (values: ToolValues) => void; disabled: boolean;
}) {
  const { t } = useLocale();
  const active: ToolValues = {};
  return toolFields(manifest).map(f => {
    if (f.visibleWhen && active[f.visibleWhen.field] !== f.visibleWhen.equals) return null;
    const value = raw[f.id] ?? f.default;
    const numeric = f.type === 'number' || f.type === 'integer';
    if (value !== undefined && value !== '') active[f.id] = numeric ? Number(value) : value;
    const set = (next: string | boolean) => onChange({ ...raw, [f.id]: next });
    const toggle = f.type === 'toggle';
    const options = toggle ? ['true', 'false'] : f.options;
    return <label key={f.id} className="lt-param">
      <span>{f.label}{f.binding && f.binding !== 'displayUnit' && ' (' + manifest.outputs[0].unit + ')'}{f.required && ' *'}
        {numeric && (f.min !== undefined || f.max !== undefined) &&
          <small>{[f.min !== undefined && ' ≥ ' + f.min, f.max !== undefined && ' ≤ ' + f.max].filter(Boolean).join(', ')}</small>}</span>
      {toggle && f.default !== undefined
        ? <input type="checkbox" role="switch" disabled={disabled} checked={value === true} onChange={e => set(e.target.checked)} />
        : options ? <select disabled={disabled} value={String(value ?? '')} onChange={e => {
          const selected = e.target.value;
          set(toggle && selected !== '' ? selected === 'true' : selected);
        }}>
          {f.default === undefined && <option value="">—</option>}
          {options.map(option => <option key={option} value={option}>{toggle
            ? option === 'true' ? t('On', 'Aktif') : t('Off', 'Nonaktif') : option}</option>)}
        </select> : <input type="text" disabled={disabled} maxLength={120} value={String(value ?? '')} autoComplete="off"
          inputMode={numeric ? 'decimal' : 'text'} onChange={e => set(e.target.value)} />}
    </label>;
  });
}
