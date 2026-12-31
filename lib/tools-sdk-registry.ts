import { reviewToolSet } from './tool-set.ts';
import { supportsVersion } from './tool-fields.ts';
import { compatibleVersion } from './tool-node.ts';
import { localToolLimit, readStoredToolManifest, toolKey, validateToolManifest, type ToolManifest } from './tools-sdk.ts';

export type LocalTool = { source: string; manifest: ToolManifest; enabled: boolean };
export type LocalToolChange = { action: 'install'; source: string }
  | { action: 'install-set'; source: string }
  | { action: 'enable' | 'disable' | 'uninstall'; source: string };
export { localToolLimit, toolKey };

export function localToolStorageKey(owner: string, account: string) {
  return 'phynite:local-tools:v1:' + JSON.stringify([owner, account]);
}

// Filter by host and port compatibility before choosing a version. Do not
// use this for replay: a saved node must still match its exact enabled source.
export function latestToolVersions(tools: LocalTool[], mode: 'use' | 'manage' = 'use') {
  const available = (item: LocalTool) => item.enabled && compatibleVersion(item.manifest);
  const current = new Map<string, LocalTool>();
  for (const tool of tools) {
    const { manifest } = tool;
    if (manifest.schema !== 'phynite-tool-v2' || (mode === 'use' && !available(tool))) continue;
    const previous = current.get(manifest.id);
    // Keep one management row even if every version is disabled.
    if (!previous || (available(previous) === available(tool)
      ? supportsVersion(previous.manifest.version, manifest.version)
      : available(tool))) current.set(manifest.id, tool);
  }
  return [...current.values()];
}

// Reject the entire snapshot on corruption. Never replace unreadable records
// with an empty library, or trust cached copies of parsed manifests.
export function parseLocalTools(snapshot: string | null): LocalTool[] | null {
  if (snapshot === null) return [];
  try {
    const items: unknown = JSON.parse(snapshot);
    if (!Array.isArray(items) || items.length > localToolLimit) return null;
    const keys = new Set<string>();
    const tools: LocalTool[] = [];
    for (const item of items) {
      if (!item || typeof item.source !== 'string' || typeof item.enabled !== 'boolean' || Object.keys(item).length !== 2) return null;
      const result = readStoredToolManifest(item.source);
      if (!result.ok || result.manifest.target !== 'local' || keys.has(toolKey(result.manifest))) return null;
      keys.add(toolKey(result.manifest));
      tools.push({ source: item.source, enabled: item.enabled, manifest: result.manifest });
    }
    return tools;
  } catch { return null; }
}

export function changeLocalTools(snapshot: string | null, change: LocalToolChange) {
  const tools = parseLocalTools(snapshot);
  if (!tools) throw Error('Invalid tool library.');
  const entries = tools.map(({ source, enabled }) => ({ source, enabled }));
  if (change.action === 'install') {
    const result = validateToolManifest(change.source);
    if (!result.ok || !compatibleVersion(result.manifest)) throw Error('Incompatible tool definition.');
    entries.push({ source: change.source, enabled: true });
  } else if (change.action === 'install-set') {
    const review = reviewToolSet(change.source, tools);
    if (review.blocked || !review.missing.length) throw Error('Review the tool set before installing.');
    for (const { source } of review.missing) entries.push({ source, enabled: true });
  } else {
    const index = entries.findIndex(item => item.source === change.source);
    if (index < 0) throw Error('Unknown tool.');
    if (change.action === 'uninstall') entries.splice(index, 1);
    else entries[index].enabled = change.action === 'enable';
  }
  const next = JSON.stringify(entries);
  if (!parseLocalTools(next)) throw Error('Invalid or duplicate tool, or library full.');
  return next;
}
