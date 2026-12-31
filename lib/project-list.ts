import type { StudioProjectItem } from './project-navigation';

export const projectColors = ['#7DAF9E', '#A7A3D9', '#DD9E72', '#88AEE2', '#D8869E', '#BBA256', '#B69AD8', '#9196A0'];
const colorKey = (owner: string, projectId: string) => `phynite:project-color:${encodeURIComponent(owner)}:${encodeURIComponent(projectId)}`;

export function normalizeProjectColor(value: string) {
  const hex = value.trim().replace(/^#/, '');
  return /^[0-9a-f]{6}$/i.test(hex) ? '#' + hex.toUpperCase() : null;
}

export function projectColor(owner: string, projectId: string): string {
  try {
    const saved = normalizeProjectColor(window.localStorage.getItem(colorKey(owner, projectId)) ?? '');
    if (saved) return saved;
  } catch { /* The deterministic color works offline or without storage. */ }
  const hash = Array.from(projectId).reduce((value, char) => (value * 31 + char.charCodeAt(0)) >>> 0, 0);
  return projectColors[hash % projectColors.length];
}

export function setProjectColor(owner: string, projectId: string, color: string) {
  const normalized = normalizeProjectColor(color);
  if (!normalized) throw new Error('Invalid project color.');
  window.localStorage.setItem(colorKey(owner, projectId), normalized);
}

export function projectMethods(project: Pick<StudioProjectItem, 'tags'>) {
  return [project.tags.includes('QE') && 'DFT', (project.tags.includes('MD') || project.tags.includes('LAMMPS')) && 'MD'].filter(Boolean).join(' + ');
}

export type ProjectColumn = 'name' | 'material' | 'method' | 'activity' | 'compute' | 'updated';
export type ProjectSort = { column: ProjectColumn; descending: boolean };
export type ProjectRow = { key: string; name: string; description: string; primaryFormula?: string; method: string; activity: string; compute: string; updatedAt: string; categoryNames?: string[] };

export function listProjects<T extends ProjectRow>(projects: T[], query: string, pins: string[], sort: ProjectSort) {
  const search = query.trim().toLowerCase();
  const pinned = new Set(pins);
  const value = (row: T) => sort.column === 'updated' ? row.updatedAt : sort.column === 'material' ? row.primaryFormula || '' : row[sort.column];
  return projects.filter(row => {
    return !search || [row.name, row.primaryFormula, row.description, row.method, row.activity, row.compute, ...(row.categoryNames ?? [])].join(' ').toLowerCase().includes(search);
  }).sort((a, b) => {
    const priority = Number(pinned.has(b.key)) - Number(pinned.has(a.key));
    if (priority) return priority;
    const av = value(a), bv = value(b);
    if (!av !== !bv) return av ? -1 : 1;
    const compare = sort.column === 'updated'
      ? (Date.parse(av) || 0) - (Date.parse(bv) || 0)
      : av.localeCompare(bv, undefined, { numeric: true, sensitivity: 'base' });
    return (sort.descending ? -compare : compare) || a.name.localeCompare(b.name);
  });
}

export function selectProject(keys: string[], selected: string[], anchor: string, key: string, extend: boolean) {
  const start = keys.indexOf(anchor), end = keys.indexOf(key);
  if (extend && start >= 0 && end >= 0) return Array.from(new Set([...selected, ...keys.slice(Math.min(start, end), Math.max(start, end) + 1)]));
  return selected.includes(key) ? selected.filter(id => id !== key) : [...selected, key];
}
