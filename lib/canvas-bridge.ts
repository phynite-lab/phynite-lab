/** Server-only loopback bridge. Credentials and WebSocket grants stay on the server. */
import { localAppMode } from './local-runtime.ts';
import { readJsonBody, RequestSecurityError } from './request-security.ts';

type Fields = Record<string, unknown>;
type Room = { workspace: string; code: string; host: boolean };
type LiveStream = { close: (code: number) => void; send: (message: unknown) => number };
const directoryCode = '000000000000';
const frameLimit = 64 * 1024;
const maxStreams = 4;
const encoder = new TextEncoder();
// Logout can be bundled into a separate route chunk. All routes belong to
// the same local launcher process and must be able to close pending joins.
const local = globalThis as typeof globalThis & { phyniteCanvasStreams?: Map<string, LiveStream> };
const streams = local.phyniteCanvasStreams ??= new Map<string, LiveStream>();

export function closeCanvasStreams() {
  for (const stream of streams.values()) stream.close(4003);
}

function assigned(data: unknown, room: Room) {
  return exact(data, 'projects') && Array.isArray(data.projects) && data.projects.some(item =>
    exact(item, 'workspace', 'id', 'code') && item.workspace === room.workspace && item.code === room.code);
}

function exact(value: unknown, ...keys: string[]): value is Fields {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
}

const id = (value: unknown) => typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const coord = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 100_000;
const index = (n: unknown, count: number) => typeof n === 'number' && Number.isInteger(n) && n >= 0 && n < count;

function title(value: unknown) {
  return typeof value === 'string' && !!value.trim() && Array.from(value).length <= 120 && !/[\p{Cc}\p{Cs}]/u.test(value);
}

function layoutSize(frame: Fields, publish = false) {
  const { nodes, edges } = frame;
  // The relay uses the topology revision to keep positions across reconnects.
  // Readers only receive the graph, never the revision or local identifiers.
  if (publish && (!id(frame.revision) || !title(frame.name))) return -1;
  if (!exact(frame, 'type', 'nodes', 'edges', ...(publish ? ['revision', 'name'] : [])) || !Array.isArray(nodes) || nodes.length > 256
    || !nodes.every(node => exact(node, 'x', 'y') && coord(node.x) && coord(node.y))
    || !Array.isArray(edges) || edges.length > 1024
    || !edges.every(edge => Array.isArray(edge) && edge.length === 2 && edge[0] !== edge[1] && edge.every(i => index(i, nodes.length)))) return -1;
  return nodes.length;
}

function movement(frame: Fields, count: number, remote: boolean) {
  const keys = remote ? ['type', 'id'] : ['type'];
  if (remote && !id(frame.id)) return false;
  if (frame.type === 'hide') return exact(frame, ...keys);
  if (!coord(frame.x) || !coord(frame.y)) return false;
  if (frame.type === 'cursor') return exact(frame, ...keys, 'x', 'y');
  return frame.type === 'move' && exact(frame, ...keys, 'index', 'x', 'y') && index(frame.index, count);
}

function utcTimestamp(value: unknown) {
  return typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString() === value;
}

const projectCode = (value: unknown): value is string => typeof value === 'string' && /^[0-9A-F]{12}$/.test(value);

function serverFrame(frame: Fields, count: number, directory: boolean) {
  if (directory && frame.type !== 'ready' && frame.type !== 'pong') {
    return frame.type === 'projects' && exact(frame, 'type', 'projects') && Array.isArray(frame.projects)
      && frame.projects.length <= 96 && frame.projects.every(project => exact(project, 'code', 'name', 'updatedAt')
        && projectCode(project.code) && project.code !== directoryCode
        && title(project.name) && utcTimestamp(project.updatedAt));
  }
  switch (frame.type) {
    case 'ready': return exact(frame, 'type', 'id') && id(frame.id);
    case 'peers': return exact(frame, 'type', 'peers') && Array.isArray(frame.peers) && frame.peers.length <= 16
      && frame.peers.every(peer => exact(peer, 'id', 'name', 'host') && id(peer.id) && typeof peer.host === 'boolean'
        && typeof peer.name === 'string' && peer.name.length <= 48);
    case 'memory':
    case 'pong': return exact(frame, 'type');
    case 'layout': return layoutSize(frame) >= 0;
    default: return movement(frame, count, true);
  }
}

function core(path: '/__local/session' | '/__local/canvas-grant' | '/__local/canvas-workspaces', signal: AbortSignal, room?: Room) {
  return fetch(new URL(path, process.env.PHYNITE_LOCAL_API_URL), {
    headers: { Authorization: 'Bearer ' + process.env.PHYNITE_LOCAL_SERVICE_TOKEN, 'Content-Type': 'application/json' },
    method: room ? 'POST' : 'GET', body: room ? JSON.stringify(room) : undefined,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(room ? 20_000 : 4500)]),
  });
}

function openStream(request: Request, stream: string, room: Room) {
  const directory = room.code === directoryCode;
  const stop = new AbortController();
  let socket: WebSocket | undefined;
  let nodeCount = 0, hostLayoutSent = false;
  let lastBrowser = Date.now(), lastRelay = lastBrowser, lastRenewal = lastBrowser;
  let rateWindow = lastBrowser, sent = 0;
  let timer: ReturnType<typeof setInterval>;
  let output: ReadableStreamDefaultController<Uint8Array>;
  const abort = () => close(1000);
  function close(code: number) {
    if (stop.signal.aborted) return;
    streams.delete(stream);
    stop.abort();
    request.signal.removeEventListener('abort', abort);
    clearInterval(timer);
    try { socket?.close(); } catch { /* The transport may already have failed. */ }
    try {
      output.enqueue(encoder.encode(JSON.stringify({ type: 'closed', code }) + '\n'));
      output.close();
    } catch { /* Reader disconnected. */ }
  }

  function receive(event: MessageEvent) {
    if (stop.signal.aborted) return;
    const text = event.data;
    if (typeof text !== 'string' || text.length > frameLimit || /[\r\n]/.test(text)) return close(1008);
    try {
      const data = JSON.parse(text);
      if (!data || !serverFrame(data, nodeCount, directory)) return close(1008);
      if (data.type === 'layout') nodeCount = data.nodes.length;
      const bytes = encoder.encode(text + '\n');
      if (bytes.length > frameLimit || (output.desiredSize ?? 0) <= 0) return close(1009);
      lastRelay = Date.now();
      output.enqueue(bytes);
    } catch { close(1008); }
  }

  function send(message: unknown) {
    if (!message || typeof message !== 'object' || Array.isArray(message)) return 400;
    const frame = message as Fields;
    if (directory && frame.type !== 'ping') return 400;
    const layout = frame.type === 'layout';
    if (layout ? !room.host || hostLayoutSent || layoutSize(frame, true) < 0
      : frame.type === 'ping' ? !exact(frame, 'type') : !movement(frame, nodeCount, false)) return 400;
    // A slow first grant may overlap the browser's first heartbeat.
    if (!socket || socket.readyState === WebSocket.CONNECTING) return frame.type === 'ping' ? 204 : 409;
    if (socket.readyState !== WebSocket.OPEN) return 409;
    const now = Date.now();
    if (now - rateWindow >= 1000) { rateWindow = now; sent = 0; }
    if (++sent > 90 || socket.bufferedAmount > frameLimit * 2) return 429;
    try {
      socket.send(JSON.stringify(frame));
      if (layout) hostLayoutSent = true;
      lastBrowser = now;
      return 204;
    } catch { close(1011); return 502; }
  }

  async function authorize(renew: boolean) {
    try {
      const reply = await core('/__local/canvas-grant', stop.signal, room);
      if (!reply.ok) {
        await reply.body?.cancel();
        return close(reply.status === 404 ? 4004 : [401, 403].includes(reply.status) ? 4003 : 1011);
      }
      const { ticket } = await reply.json() as { ticket?: unknown };
      if (stop.signal.aborted) return;
      if (!id(ticket)) return close(1011);
      if (renew) {
        if (!socket || socket.readyState !== WebSocket.OPEN) return close(4008);
        socket.send(JSON.stringify({ type: 'renew', ticket }));
        return;
      }
      const url = new URL('wss://research.phynitelab.com/api/research/canvas');
      url.searchParams.set('workspace', room.workspace);
      url.searchParams.set('code', room.code);
      socket = new WebSocket(url, 'phynite.' + ticket);
      socket.onmessage = receive;
      socket.onclose = event => close(event.code || 1011);
      socket.onerror = () => close(1011);
    } catch { close(renew ? 4008 : 1011); }
  }

  async function check() {
    const now = Date.now();
    if (now - lastBrowser > 35_000 || now - lastRelay > 35_000) return close(4008);
    try {
      const response = await core(room.host ? '/__local/canvas-workspaces' : '/__local/session', stop.signal);
      if (!response.ok) {
        await response.body?.cancel();
        return close(4003);
      }
      const data = await response.json();
      if (room.host) {
        // The native endpoint verifies the bound account, team generation
        // and local project lifetime, even after edits from another tab.
        if (!assigned(data, room)) return close(4003);
      } else {
        const { cloud } = data as {
          cloud?: { authenticated?: boolean; research?: boolean; user?: { spaces?: { id: string }[] } };
        };
        if (cloud?.research !== true || cloud.authenticated !== true
          || !cloud.user?.spaces?.some(space => space.id === room.workspace)) return close(4003);
      }
    } catch { return close(4003); }
    if (now - lastRenewal >= 240_000 && !stop.signal.aborted) {
      lastRenewal = now;
      void authorize(true);
    }
  }

  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      output = controller;
      streams.set(stream, { send, close });
      if (request.signal.aborted) return abort();
      request.signal.addEventListener('abort', abort, { once: true });
      timer = setInterval(() => void check(), 5000);
      void authorize(false);
    },
    cancel: abort,
  }, new ByteLengthQueuingStrategy({ highWaterMark: 4 * frameLimit }));
  return new Response(body, { headers: {
    'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no',
  } });
}

const empty = (status: number) => new Response(null, { status, headers: { 'Cache-Control': 'no-store' } });

export async function canvasRequest(request: Request): Promise<Response> {
  try {
    if (!localAppMode()) return empty(404);
    const url = new URL(request.url);
    if (url.origin !== process.env.PHYNITE_LOCAL_UI_ORIGIN || request.headers.get('origin') !== url.origin || url.search) return empty(403);
    const data = await readJsonBody<Fields>(request, request.method === 'PUT' ? frameLimit : 512);
    const { stream, code, host, workspace } = data;
    if (typeof stream !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(stream)) return empty(400);
    const current = streams.get(stream);
    if (request.method === 'POST') {
      if (!exact(data, 'stream', 'workspace', 'code', 'host') || typeof workspace !== 'string'
        || workspace.length < 3 || workspace.length > 48 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(workspace)
        || ['personal', 'all'].includes(workspace)
        || !projectCode(code) || typeof host !== 'boolean' || (host && code === directoryCode)) return empty(400);
      if (current) return empty(409);
      if (streams.size >= maxStreams) return empty(429);
      return openStream(request, stream, { workspace, code, host });
    }
    if (request.method === 'DELETE' && exact(data, 'stream')) {
      current?.close(1000);
      return empty(204);
    }
    if (request.method === 'PUT' && exact(data, 'stream', 'message')) return empty(current?.send(data.message) ?? 404);
    return empty(400);
  } catch (error) { return empty(error instanceof RequestSecurityError ? error.status : 503); }
}
