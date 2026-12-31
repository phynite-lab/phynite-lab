import { compatibleVersion, toolOutput } from './tool-node.ts';
import type { ToolValues } from './tool-fields.ts';
import { compatibleTools, convertToolOutput, previewConversion, validateToolManifest, type ToolManifest } from './tools-sdk.ts';
import { cellVectorsFromLattice, cellVolume } from './crystal-cell.ts';
import { parseStructureText } from './structure-parsers.ts';

export const toolInputLimit = 1024 * 1024;
export const toolChainLimit = 8;
export type ToolInput = { text: string; fileName?: string; format: 'scalar' | 'POSCAR' | 'EXTXYZ' };

function measureCell(input: ToolInput) {
  const text = input.text.replace(/^\uFEFF/, '');
  if (input.format !== 'POSCAR' && input.format !== 'EXTXYZ') throw Error('format');
  // Never let content-based QE autodetection override the explicit format.
  if (/&\s*SYSTEM\b/i.test(text) && /ATOMIC_POSITIONS\b/i.test(text)) throw Error('format');
  if (input.format === 'EXTXYZ') {
    const lines = text.trim().split(/\r?\n/);
    const header = lines[1] ?? '';
    const lattice = header.match(/(?:^|\s)Lattice\s*=\s*"([^"]+)"/i);
    const pbc = header.match(/(?:^|\s)pbc\s*=\s*"([^"]+)"/i);
    const properties = header.match(/(?:^|\s)Properties\s*=\s*(\S+)/i)?.[1];
    // Plain XYZ is normally padded with an artificial bounding box. A cell
    // observable must only use explicit vectors and a single periodic frame.
    if (!/^\d+$/.test(lines[0].trim()) || Number(lines[0]) !== lines.length - 2 || Number(lines[0]) > 5000
      || !lattice || lattice[1].trim().split(/\s+/).length !== 9 || header.match(/Lattice\s*=/gi)?.length !== 1
      || (header.match(/pbc\s*=/gi)?.length ?? 0) !== (pbc ? 1 : 0)
      || (properties && !/^species:S:1:pos:R:3(?::|$)/.test(properties))) throw Error('format');
  }
  const { atoms, lattice } = parseStructureText(text, input.format === 'POSCAR' ? 'POSCAR' : 'structure.extxyz');
  if (lattice.periodic?.some(flag => !flag)) throw Error('periodicity');
  const vectors = cellVectorsFromLattice(lattice);
  return { vectorsAngstrom: vectors, atomCount: atoms.length, volumeAngstrom3: Math.abs(cellVolume(vectors)) };
}

async function sha256(text: string) {
  const bytes = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(hash), value => value.toString(16).padStart(2, '0')).join('');
}

type Step = ReturnType<typeof toolOutput> & {
  manifest: ToolManifest; source: string; sha256: string; value: string;
  method: 'decimal-shift' | 'abs(det(cell))' | 'abs(det(cell))/N' | 'N/abs(det(cell))';
};

// The execution boundary always parses the original text. Callers cannot pass
// a deserialized callback, resolver or unvalidated capability.
export async function runLocalTools(definitions: readonly string[], request: ToolInput, settings: ToolValues[] = []) {
  if (!definitions.length || definitions.length > toolChainLimit) throw Error('chain');
  // Pin the text before the first async digest so a caller cannot accidentally
  // attribute the results to a subsequently edited definition or input.
  const sources = [...definitions];
  const values = structuredClone(settings);
  const input = { ...request };
  const manifests = sources.map(source => {
    const check = validateToolManifest(source);
    if (!check.ok || !compatibleVersion(check.manifest)) throw Error('manifest');
    return check.manifest;
  });
  if (manifests.some((item, index) => index > 0 && !compatibleTools(manifests[index - 1], item))) throw Error('chain');
  if (new TextEncoder().encode(input.text).length > toolInputLimit || input.text.includes('\0')) throw Error('input');
  if ((manifests[0].inputs[0].type === 'scalar') !== (input.format === 'scalar')) throw Error('format');
  const cell = input.format === 'scalar' ? undefined : measureCell(input);
  const steps: Step[] = [];
  let value = input.text;
  for (const [index, manifest] of manifests.entries()) {
    let method: Step['method'];
    if (manifest.capability === 'convert-units') {
      const convert = index === 0 ? previewConversion : convertToolOutput;
      const next = convert(value, manifest.inputs[0].unit, manifest.outputs[0].unit);
      if (next === null) throw Error('decimal');
      value = next;
      method = 'decimal-shift';
    } else {
      if (!cell) throw Error('structure');
      const { volumeAngstrom3: volume, atomCount: count } = cell;
      const quantity = manifest.capability === 'cell-volume' ? volume :
        manifest.capability === 'volume-per-atom' ? volume / count : count / volume;
      if (!Number.isFinite(quantity) || quantity <= 0) throw Error('quantity');
      value = String(quantity);
      method = manifest.capability === 'cell-volume' ? 'abs(det(cell))' :
        manifest.capability === 'volume-per-atom' ? 'abs(det(cell))/N' : 'N/abs(det(cell))';
    }
    const source = sources[index];
    steps.push({ source, manifest, method, ...toolOutput(manifest, values[index] ?? {}, value), sha256: await sha256(source) });
  }
  return {
    schema: 'phynite-tool-run-v1', createdAt: new Date().toISOString(),
    input: { ...input, sha256: await sha256(input.text) }, cell, steps,
  };
}

export type ToolRun = Awaited<ReturnType<typeof runLocalTools>>;
