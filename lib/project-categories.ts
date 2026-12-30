// Personal organization only. Never include directory invitation codes, project
// names, or scientific data in the membership list.
export type ProjectCategory = { id: string; name: string; projectIds: string[] };

export function categoryStorageKey(owner: string, account: string) {
  return 'phynite:project-categories:v1:' + JSON.stringify([owner, account]);
}

export function parseProjectCategories(value: string | null): ProjectCategory[] {
  if (!value) return [];
  try {
    const items: unknown = JSON.parse(value);
    if (!Array.isArray(items)) return [];
    const ids = new Set<string>();
    return items.filter(item => {
      if (!item || typeof item.id !== 'string' || !item.id || ids.has(item.id)
        || typeof item.name !== 'string' || !item.name.trim() || !Array.isArray(item.projectIds)
        || !item.projectIds.every((id: unknown) => typeof id === 'string')) return false;
      ids.add(item.id);
      return true;
    });
  } catch { return []; }
}

export function assignProjectCategories(categories: ProjectCategory[], projectId: string, selected: string[]) {
  return categories.map(category => {
    const assigned = category.projectIds.includes(projectId);
    if (assigned === selected.includes(category.id)) return category;
    const projectIds = assigned ? category.projectIds.filter(id => id !== projectId) : [...category.projectIds, projectId];
    return { ...category, projectIds };
  });
}

export function categoryProjects<T extends { id: string; remoteId?: string }>(projects: T[], categories: ProjectCategory[], filter?: ProjectCategory) {
  const included = filter && new Set(filter.projectIds);
  const names = new Map<string, string[]>();
  for (const { name, projectIds } of categories) {
    for (const id of projectIds) names.set(id, [...names.get(id) ?? [], name]);
  }
  return projects.filter(project => !included || included.has(project.remoteId ?? project.id))
    .map(project => ({ ...project, categoryNames: names.get(project.remoteId ?? project.id) ?? [] }));
}
