import { jsonKeyCount, localToolLimit, toolKey, toolManifestLimit, validateToolManifest, type CurrentToolManifest } from './tools-sdk.ts';
import { compatibleVersion, readNodeTool, sourceHash } from './tool-node.ts';
import type { LocalTool } from './tools-sdk-registry.ts';
import type { ProjectWorkflow } from './project-workflow.ts';

export const toolSetSchema = 'phynite-tool-set-v2';
// Each source is already UTF-8 JSON. A quote or backslash can double in size.
export const toolSetLimit = 2 * toolManifestLimit * localToolLimit + 4096;

type Definition = { manifest: CurrentToolManifest; source: string; sha256: string };
type State = 'missing' | 'enabled' | 'disabled' | 'conflict' | 'incompatible';

function definitions(sources: unknown): Definition[] {
  if (!Array.isArray(sources) || !sources.length || sources.length > localToolLimit) throw Error('count');
  const keys = new Set<string>();
  return sources.map(source => {
    if (typeof source !== 'string' || !source.isWellFormed()) throw Error('source');
    const result = validateToolManifest(source);
    if (!result.ok) throw Error('manifest');
    const key = toolKey(result.manifest);
    if (keys.has(key)) throw Error('duplicate');
    keys.add(key);
    return { source, manifest: result.manifest, sha256: sourceHash(source) };
  });
}

function digest(items: Definition[]) {
  return sourceHash(JSON.stringify(items.map(item => [toolKey(item.manifest), item.sha256])));
}

export function exportToolSet(sources: string[]) {
  const items = definitions([...new Set(sources)]);
  items.sort((a, b) => toolKey(a.manifest) < toolKey(b.manifest) ? -1 : 1);
  return JSON.stringify({ schema: toolSetSchema, sha256: digest(items), sources: items.map(item => item.source) }, null, 2) + '\n';
}

// Only include sources that match the saved node's digest. Never serialize a
// node, its parameters, a local filename or the input to a calculation.
export function projectToolSet(nodes: ProjectWorkflow['nodes']) {
  return exportToolSet(nodes.filter(node => node.kind === 'tool').map(node => {
    readNodeTool(node.configuration);
    return node.configuration.source as string;
  }));
}

export function reviewToolSet(text: string, library: LocalTool[]) {
  if (text.length > toolSetLimit || new TextEncoder().encode(text).length > toolSetLimit) throw Error('size');
  const data = JSON.parse(text.replace(/^\uFEFF/, ''));
  if (data?.schema !== toolSetSchema || Object.keys(data).length !== 3 || jsonKeyCount(text) !== 3) throw Error('shape');
  const items = definitions(data.sources);
  const sha256 = digest(items);
  if (sha256 !== data.sha256) throw Error('digest');
  const installed = new Map(library.map(item => [toolKey(item.manifest), item]));
  const entries = items.map(item => {
    const existing = installed.get(toolKey(item.manifest));
    const state: State = !compatibleVersion(item.manifest) ? 'incompatible'
      : !existing ? 'missing' : existing.source !== item.source ? 'conflict'
      : existing.enabled ? 'enabled' : 'disabled';
    return { ...item, state };
  });
  const missing = entries.filter(item => item.state === 'missing');
  const full = library.length + missing.length > localToolLimit;
  const blocked = full || entries.some(item => item.state === 'conflict' || item.state === 'incompatible');
  return { entries, sha256, missing, blocked, full };
}
