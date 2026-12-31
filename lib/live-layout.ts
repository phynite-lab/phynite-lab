import type { ProjectWorkflow } from './project-workflow.ts';

export type Point = { x: number; y: number };
export type Layout = { type: 'layout'; nodes: Point[]; edges: [number, number][] };
export type Peer = { id: string; name: string; host: boolean };
export type Join = { workspace: string; code: string; host: boolean };
export type Publication = Layout & { revision: string; name: string };
export type Outgoing = Publication | ({ type: 'move'; index: number } & Point)
  | ({ type: 'cursor' } & Point) | { type: 'hide' | 'ping' };
export type TeamProject = { code: string; name: string; updatedAt: string };
export type Incoming = { type: 'projects'; projects: TeamProject[] } | Layout | { type: 'peers'; peers: Peer[] } | { type: 'ready' | 'hide'; id: string }
  | ({ type: 'cursor'; id: string } & Point) | ({ type: 'move'; index: number; id: string } & Point)
  | { type: 'closed'; code: number } | { type: 'pong' | 'memory' };

export const validPoint = (p: Point) => !!p && [p.x, p.y].every(n => Number.isFinite(n) && Math.abs(n) <= 100000);

// The wire projection contains no stable identifiers, labels, node kinds or port metadata.
export function projectLayout(graph: ProjectWorkflow): Layout | null {
  if (graph.nodes.length > 256 || graph.edges.length > 1024) return null;
  const indices = new Map(graph.nodes.map((node, index) => [node.id, index]));
  if (indices.size !== graph.nodes.length || graph.nodes.some(node => !validPoint(node.position))) return null;
  const edges: Layout['edges'] = [];
  for (const edge of graph.edges) {
    const a = indices.get(edge.source), b = indices.get(edge.target);
    if (a === undefined || b === undefined || a === b) return null;
    edges.push([a, b]);
  }
  return { type: 'layout', nodes: graph.nodes.map(({ position: { x, y } }) => ({ x, y })), edges };
}

// Only local state uses node identities. A change of topology replaces the
// stream before any further index-addressed movements can be applied.
export function topology(graph: ProjectWorkflow) {
  return JSON.stringify([graph.projectId, graph.nodes.map(node => node.id), graph.edges.map(e => [e.source, e.target])]);
}

export function moveNode(expected: string, current: ProjectWorkflow, index: number, point: Point): ProjectWorkflow | null {
  if (!Number.isInteger(index) || !current.nodes[index] || !validPoint(point) || topology(current) !== expected) return null;
  const nodes = current.nodes.slice();
  nodes[index] = { ...nodes[index], position: { x: point.x, y: point.y } };
  return { ...current, nodes };
}

// Only the originating editor knows the local node IDs. The relay gets an
// opaque revision so it can distinguish a new graph from a returning editor.
export async function layoutRevision(identity: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity));
  return Array.from(new Uint8Array(digest, 0, 16), n => n.toString(16).padStart(2, '0')).join('');
}

const equal = (a: Point, b: Point) => a.x === b.x && a.y === b.y;

// Recover moves made while the originating computer was offline. Preserve
// positions edited locally during the handshake and all scientific fields.
export function reconcilePositions(expected: string, sent: Layout, remote: Layout, current: ProjectWorkflow) {
  if (topology(current) !== expected || sent.nodes.length !== current.nodes.length ||
      remote.nodes.length !== current.nodes.length || !remote.nodes.every(validPoint) ||
      JSON.stringify(sent.edges) !== JSON.stringify(remote.edges)) return null;
  let changed = false;
  const nodes = current.nodes.map((node, i) => {
    const point = remote.nodes[i];
    if (equal(point, node.position) || !equal(node.position, sent.nodes[i])) return node;
    changed = true;
    return { ...node, position: { x: point.x, y: point.y } };
  });
  return changed ? { ...current, nodes } : current;
}

const path = '/api/canvas-live';
export function liveLink(join: Join, receive: (frame: Incoming) => void) {
  const stream = crypto.randomUUID();
  const controller = new AbortController();
  const pending = new Map<string, Outgoing>();
  let ended = false, writing = false, timer: ReturnType<typeof setTimeout> | undefined;
  let last = -Infinity;
  const send = (method: string, body: object) => fetch(path, {
    method, redirect: 'error', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stream, ...body }), keepalive: method === 'DELETE',
    signal: method === 'DELETE' ? undefined : controller.signal,
  });
  function close(code?: number) {
    if (ended) return;
    ended = true;
    controller.abort();
    clearInterval(heartbeat);
    clearTimeout(timer);
    pending.clear();
    void send('DELETE', {}).catch(() => {});
    if (code) receive({ type: 'closed', code });
  }
  // Keep one loopback write in flight. Coalesce pointer events, preserving the last
  // coordinate of every dragged node even on slower computers.
  function flush() {
    if (writing || ended || timer || !pending.size) return;
    const delay = last + 16 - performance.now();
    if (delay > 1) {
      timer = setTimeout(() => { timer = undefined; flush(); }, delay);
      return;
    }
    const [key, message] = pending.entries().next().value!;
    pending.delete(key);
    last = performance.now();
    writing = true;
    void send('PUT', { message }).then(response => {
      if (!response.ok) close(1006);
    }).catch(() => close(1006)).finally(() => { writing = false; flush(); });
  }
  function publish(message: Outgoing) {
    if (ended) return;
    const key = message.type === 'move' ? 'move-' + message.index : message.type === 'hide' ? 'cursor' : message.type;
    pending.set(key, message);
    flush();
  }
  let seen = Date.now();
  const heartbeat = setInterval(() => {
    if (Date.now() - seen > 32000) close(1006);
    else publish({ type: 'ping' });
  }, 10000);
  async function read() {
    const { workspace, code, host } = join;
    const response = await send('POST', { workspace, code, host });
    if (!response.ok || !response.body) return close(response.status === 401 || response.status === 403 ? 4003 : response.status === 404 ? 4004 : 1006);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let rest = '';
    while (!ended) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += value;
      const lines = rest.split('\n');
      rest = lines.pop()!;
      if (rest.length > 65536) break;
      for (const line of lines) {
        if (!line || ended) continue;
        seen = Date.now();
        const frame = JSON.parse(line) as Incoming;
        if (frame.type === 'closed') return close(frame.code || 1006);
        receive(frame);
      }
    }
    close(1006);
  }
  void read().catch(() => close(1006));
  return { publish, close };
}


// Restore an open canvas after a short network interruption or graph replacement.
// Access revocations are final. Do not keep polling an unavailable relay.
export function followCanvas(join: Join, receive: (frame: Incoming) => void) {
  let link: ReturnType<typeof liveLink> | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let attempts = 0;
  let denied = false;
  function disconnect() {
    clearTimeout(retry);
    link?.close();
    link = undefined;
  }
  function connect() {
    if (denied || link) return;
    clearTimeout(retry);
    link = liveLink(join, frame => {
      if (frame.type === 'projects' || frame.type === 'layout') attempts = 0;
      if (frame.type === 'closed') {
        link = undefined;
        denied = frame.code === 4003 || frame.code === 1008;
        if (!denied && attempts < 5) retry = setTimeout(connect, 300 * 2 ** attempts++);
      }
      receive(frame);
    });
  }
  connect();
  window.addEventListener('online', connect);
  window.addEventListener('pagehide', disconnect);
  window.addEventListener('pageshow', connect);
  return {
    publish(message: Outgoing) { link?.publish(message); },
    close() {
      window.removeEventListener('online', connect);
      window.removeEventListener('pagehide', disconnect);
      window.removeEventListener('pageshow', connect);
      disconnect();
    },
  };
}
