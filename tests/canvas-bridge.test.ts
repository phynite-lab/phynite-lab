import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { type IncomingMessage } from 'node:http';
import { type EventEmitter, once } from 'node:events';
import { createRequire } from 'node:module';
import { canvasRequest, closeCanvasStreams } from '../lib/canvas-bridge.ts';

const origin = 'http://127.0.0.1:3011';
const room = { code: '123456789ABC', workspace: 'lab-1', host: true };
const layout = { type: 'layout', nodes: [{ x: 0, y: 0 }, { x: 50, y: 15 }], edges: [[0, 1]] };
const publish = { ...layout, revision: 'a'.repeat(32), name: '硅 lattice @ 4 K' };
function call(method: string, data: object, source = origin) {
  return canvasRequest(new Request(origin + '/api/canvas-live', {
    method, headers: { origin: source, 'content-type': 'application/json' }, body: JSON.stringify(data),
  }));
}
function fixture(t: TestContext) {
  for (const [key, value] of Object.entries({
    PHYNITE_BUILD_TARGET: 'local', PHYNITE_APP_MODE: 'local', PHYNITE_LOCAL_UI_ORIGIN: origin,
    PHYNITE_LOCAL_API_URL: 'http://127.0.0.1:3012', PHYNITE_LOCAL_SERVICE_TOKEN: 'local-test-only',
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  t.after(closeCanvasStreams);
}

test('live canvas rejects foreign origins, non-team spaces, extra fields, unusable grants and missing streams', async t => {
  fixture(t);
  const join = { ...room, stream: crypto.randomUUID() };
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async () => {
    requests++;
    return Response.json({ error: 'private', ticket: 'invalid' }, { status: 403 });
  });
  assert.equal((await call('POST', join, 'https://example.test')).status, 403);
  for (const change of [{ workspace: 'personal' }, { workspace: 'all' }, { workspace: '-lab' }, { host: 1 }, { code: 'a'.repeat(12) },
    { stream: 'guess' }, { token: 'private' }, { endpoint: 'https://example.test/' }]) {
    assert.equal((await call('POST', { ...join, ...change })).status, 400);
  }
  assert.equal((await call('PUT', { stream: join.stream, message: { type: 'hide' } })).status, 404);
  assert.equal((await call('PUT', { stream: join.stream, message: 'x'.repeat(65536) })).status, 413);
  assert.equal(requests, 0);
  const denied = await call('POST', join);
  assert.deepEqual(JSON.parse(await denied.text()), { type: 'closed', code: 4003 });
  assert.equal(requests, 1);
});

// Exercise actual Node WebSocket framing over loopback without joining a live
// team. The server helper ships with the repository's existing Next dependency.
type Peer = EventEmitter & { send: (frame: string) => void; terminate: () => void };
type Relay = EventEmitter & { address: () => { port: number }; close: () => void };
const RelayServer: new(options: { host: string; port: number }) => Relay =
  createRequire(import.meta.url)('next/dist/compiled/ws').WebSocketServer;

test('two canvas streams exchange only layout, moves and cursors and close on local logout', { timeout: 15000 }, async t => {
  fixture(t);
  const relay = new RelayServer({ host: '127.0.0.1', port: 0 });
  const peers: Peer[] = [];
  const issued: string[] = [];
  const outgoing: string[] = [];
  const NativeSocket = globalThis.WebSocket;
  t.after(() => {
    globalThis.WebSocket = NativeSocket;
    peers.forEach(peer => peer.terminate());
    relay.close();
  });
  await once(relay, 'listening');
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer local-test-only');
    if (url.pathname === '/__local/session') return Response.json({
      cloud: { research: true, authenticated: true, user: { spaces: [{ id: room.workspace }] } },
    });
    if (url.pathname === '/__local/canvas-workspaces') return Response.json({
      projects: [{ workspace: room.workspace, id: 'project-id', code: room.code }],
    });
    assert.equal(url.href, 'http://127.0.0.1:3012/__local/canvas-grant');
    assert.deepEqual(JSON.parse(String(init.body)), { ...room, host: !issued.length });
    const ticket = crypto.randomUUID().replaceAll('-', '');
    issued.push(ticket);
    return Response.json({ ticket });
  });
  globalThis.WebSocket = class extends NativeSocket {
    constructor(url: string | URL, protocol?: string | string[]) {
      const target = new URL(url);
      assert.equal(target.href, 'wss://research.phynitelab.com/api/research/canvas?workspace=lab-1&code=123456789ABC');
      super('ws://127.0.0.1:' + relay.address().port, protocol);
    }
  };
  relay.on('connection', (socket: Peer, request: IncomingMessage) => {
    const id = String(peers.length + 1).repeat(32);
    assert.equal(request.headers['sec-websocket-protocol'], 'phynite.' + issued[peers.length]);
    assert.equal(request.headers.cookie, undefined);
    assert.equal(request.headers.origin, undefined);
    peers.push(socket);
    socket.send(JSON.stringify({ type: 'ready', id }));
    socket.on('message', (raw: Buffer) => {
      const data = JSON.parse(raw.toString());
      outgoing.push(data.type);
      if (data.type === 'layout') assert.deepEqual(data, publish);
      for (const target of peers) target.send(JSON.stringify(data.type === 'layout' ? layout : { ...data, id }));
    });
  });

  async function join(host: boolean) {
    const stream = crypto.randomUUID();
    const response = await call('POST', { ...room, stream, host });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/x-ndjson');
    const reader = response.body!.getReader();
    const read = async () => {
      const { value, done } = await reader.read();
      assert.equal(done, false);
      const text = new TextDecoder().decode(value);
      assert.ok(text.endsWith('\n') && !issued.some(ticket => text.includes(ticket)));
      return JSON.parse(text);
    };
    assert.deepEqual(await read(), { type: 'ready', id: (host ? '1' : '2').repeat(32) });
    return { stream, read, put: async (message: unknown) => (await call('PUT', { stream, message })).status };
  }

  const host = await join(true);
  const guest = await join(false);
  assert.equal((await call('POST', { ...room, stream: host.stream })).status, 409);
  assert.equal(await guest.put(publish), 400);
  assert.equal(await guest.put({ type: 'memory' }), 400);
  peers[1].send(JSON.stringify({ type: 'memory' }));
  assert.deepEqual(await guest.read(), { type: 'memory' });
  for (const invalid of [
    layout, { ...publish, revision: 'xyz' }, { ...publish, revision: 'F'.repeat(32) },
    { ...publish, name: '   ' }, { ...publish, name: 'a\nb' }, { ...publish, name: 'a'.repeat(121) },
    { ...publish, nodes: [{ x: 0, y: 0, name: 'private' }] }, { ...publish, edges: [[0, 2]] },
    { ...publish, edges: Array(1025).fill([0, 1]) }, { ...publish, nodes: Array(257).fill({ x: 1, y: 1 }) },
    { type: 'cursor', x: 0, y: 100001 }, { type: 'cursor', x: 1, y: 1, project: 'private' },
    { type: 'renew', ticket: 'forbidden' }, { type: 'hide', name: 'private' }, { type: 'ping', id: 'fake' },
  ]) assert.equal(await host.put(invalid), 400);
  assert.equal(await host.put(publish), 204);
  for (const tab of [host, guest]) assert.deepEqual(await tab.read(), layout);
  assert.equal(await host.put(publish), 400);
  assert.equal(await guest.put({ type: 'move', index: 2, x: 1, y: 1 }), 400);
  for (const message of [{ type: 'move', index: 1, x: 5, y: -1 }, { type: 'cursor', x: 0.2, y: -3 }, { type: 'hide' }]) {
    assert.equal(await guest.put(message), 204);
    for (const tab of [host, guest]) assert.deepEqual(await tab.read(), { ...message, id: '2'.repeat(32) });
  }
  assert.deepEqual(outgoing, ['layout', 'move', 'cursor', 'hide']);
  closeCanvasStreams();
  for (const tab of [host, guest]) {
    assert.deepEqual(await tab.read(), { type: 'closed', code: 4003 });
    assert.equal(await tab.put({ type: 'hide' }), 404);
  }
});

test('renewal stays in the bridge, and a session losing team access stops the stream', async t => {
  fixture(t);
  const original = globalThis.WebSocket;
  t.after(() => { globalThis.WebSocket = original; });
  let current = 0;
  let member = true;
  let grants = 0;
  const renewed: object[] = [];
  let tick!: () => void;
  t.mock.method(Date, 'now', () => current);
  t.mock.method(globalThis, 'setInterval', (callback: () => void) => { tick = callback; });
  t.mock.method(globalThis, 'fetch', async (url: URL) =>
    url.pathname === '/__local/canvas-workspaces'
      ? Response.json({ projects: member ? [{ workspace: room.workspace, id: 'project-id', code: room.code }] : [] })
      : Response.json({ ticket: String(++grants).repeat(32) }));
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    onmessage!: (event: MessageEvent) => void;
    send(raw: string) {
      const frame = JSON.parse(raw);
      if (frame.type === 'renew') renewed.push(frame);
      this.onmessage(new MessageEvent('message', { data: '{"type":"pong"}' }));
    }
    close() {}
  } as unknown as typeof WebSocket;
  const stream = crypto.randomUUID();
  const response = await call('POST', { ...room, stream });
  const pause = () => new Promise<void>(done => setImmediate(done));
  await pause();
  assert.equal((await call('PUT', { stream, message: { ...publish, nodes: [] } })).status, 400);
  assert.equal((await call('PUT', { stream, message: { ...publish, nodes: [], edges: [] } })).status, 204);
  for (let i = 0; i < 24; i++) {
    current += 10000;
    assert.equal((await call('PUT', { stream, message: { type: 'ping' } })).status, 204);
    tick();
    await pause();
  }
  assert.deepEqual(renewed, [{ type: 'renew', ticket: '2'.repeat(32) }]);
  member = false;
  tick();
  assert.equal(await response.text(), '{"type":"pong"}\n'.repeat(26) + '{"type":"closed","code":4003}\n');
});

test('the team directory is read-only and only exposes project names and internal references', async t => {
  fixture(t);
  const original = globalThis.WebSocket;
  t.after(() => { globalThis.WebSocket = original; });
  let emit!: (message: object) => void;
  t.mock.method(globalThis, 'fetch', async () => Response.json({ ticket: 'a'.repeat(32) }));
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    bufferedAmount = 0;
    onmessage!: (event: MessageEvent) => void;
    constructor() {
      emit = message => this.onmessage(new MessageEvent('message', { data: JSON.stringify(message) }));
    }
    send(raw: string) {
      assert.deepEqual(JSON.parse(raw), { type: 'ping' });
      emit({ type: 'pong' });
    }
    close() {}
  } as unknown as typeof WebSocket;
  const stream = crypto.randomUUID();
  const directory = { ...room, code: '000000000000', stream };
  assert.equal((await call('POST', directory)).status, 400);
  const response = await call('POST', { ...directory, host: false });
  await new Promise<void>(done => setImmediate(done));
  for (const message of [layout, { type: 'cursor', x: 4, y: 2 }, { type: 'hide' }]) {
    assert.equal((await call('PUT', { stream, message })).status, 400);
  }
  const project = { code: room.code, name: '🧪'.repeat(120), updatedAt: '2026-12-30T12:21:00.012Z' };
  const frame = { type: 'projects', projects: [project] };
  emit(frame);
  assert.equal((await call('PUT', { stream, message: { type: 'ping' } })).status, 204);
  emit({ type: 'projects', projects: [{ ...project, path: '/private' }] });
  assert.deepEqual((await response.text()).trim().split('\n').map(line => JSON.parse(line)),
    [frame, { type: 'pong' }, { type: 'closed', code: 1008 }]);
  for (const invalid of [{ updatedAt: '2026-02-30T00:00:00.000Z' }, { updatedAt: 123 }, { name: 'x'.repeat(121) }]) {
    const rejected = await call('POST', { ...directory, host: false });
    await new Promise<void>(done => setImmediate(done));
    emit({ type: 'projects', projects: [{ ...project, ...invalid }] });
    assert.deepEqual(JSON.parse(await rejected.text()), { type: 'closed', code: 1008 });
  }
});
