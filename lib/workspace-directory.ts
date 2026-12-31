import { followCanvas, type TeamProject } from './live-layout.ts';

export type DirectoryItem = TeamProject & { workspaceId: string; workspaceName: string };
export type Directory = Map<string, TeamProject[] | null>;

export function directoryItems(directory: Directory, spaces: { id: string; name: string }[],
    owned: { workspace: string; code: string }[]): DirectoryItem[] {
  const local = new Set(owned.map(item => item.workspace + '/' + item.code));
  return spaces.flatMap(({ id, name }) => (directory.get(id) ?? [])
    .filter(item => !local.has(id + '/' + item.code))
    .map(item => ({ ...item, workspaceId: id, workspaceName: name })));
}

// The native bridge permits four streams. Reserve room for the active board
// and another tab. Larger inventories rotate through two directory readers.
export function watchDirectories(ids: string[], receive: (directory: Directory) => void, follow = followCanvas, onRevoked?: () => void) {
  const inventory: Directory = new Map();
  const teams = [...new Set(ids.filter(id => id && id !== 'personal' && id !== 'all'))];
  const readers = new Set<() => void>();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout>;
  function poll() {
    let next = 0;
    const rotate = teams.length > 2;
    function read() {
      if (stopped) return;
      if (next >= teams.length) {
        if (!readers.size && rotate) timer = setTimeout(poll, 30000);
        return;
      }
      const workspace = teams[next++];
      const close = () => {
        clearTimeout(timeout);
        readers.delete(close);
        link.close();
      };
      const accept = (items: TeamProject[] | null) => {
        if (stopped || !readers.has(close)) return;
        inventory.set(workspace, items);
        receive(new Map(inventory));
        if (rotate) { close(); read(); }
      };
      const timeout = setTimeout(() => accept(null), 10000);
      const link = follow({ workspace, code: '000000000000', host: false }, frame => {
        if (frame.type !== 'projects' && frame.type !== 'closed') return;
        clearTimeout(timeout);
        if (stopped || !readers.has(close)) return;
        accept(frame.type === 'projects' ? frame.projects : null);
        if (frame.type === 'closed' && frame.code === 4003) onRevoked?.();
      });
      readers.add(close);
    }
    read();
    read();
  }
  if (teams.length) poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
    for (const close of readers) close();
  };
}
