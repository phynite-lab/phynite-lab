/** Read-only evidence from a private snapshot or an explicitly granted desktop session. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const evidenceUsage = `Local evidence preview (JSON)
  access grant --agent NAME --project ID --file EXPORT.json --credential NEW_ABSOLUTE_PATH
  access revoke --agent NAME --project ID
  access grant --live --data-dir ABSOLUTE_PATH --agent NAME --project ID --credential NEW_ABSOLUTE_PATH
  access list --live --data-dir ABSOLUTE_PATH
  access revoke --live --data-dir ABSOLUTE_PATH --agent NAME --project ID
  projects list
  runs list --project ID
  studies compare --study ID
  diagnostics --run ID
  mcp --stdio
Set PHYNITE_AGENT and PHYNITE_GRANT_FILE for each read. Live access reads run history
until revoked or the app exits. Studies require a Scientific Compare export.
Reads never launch the app or submit jobs.`;

const units = { energy: 'eV/atom', tempK: 'K', pressureBar: 'bar', potentialEnergyEv: 'eV' };
const statuses = new Set(['completed', 'failed', 'blocked', 'cancelled', 'running', 'queued', 'pending', 'ready', 'reused']);
const diagnostics = new Set(['ready', 'not-completed', 'not-converged', 'missing-evidence', 'incompatible',
  'stale', 'missing-model', 'scheduler', 'isolation', 'memory', 'walltime', 'unverified']);
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/.test(value) && !value.includes('..');
const exact = (row, keys) => row && typeof row === 'object' && !Array.isArray(row)
  && Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key));
const sha256 = value => createHash('sha256').update(value).digest('hex');
const hex = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const accessDenied = 'Access denied. Check the agent, project and private credential, or request a fresh grant.';
const invalidExport = 'Invalid Scientific Compare export. Check the project, schema, units, run IDs and baseline.';
const invalidArgs = 'Invalid local evidence command. See phynite-lab --help.';
class EvidenceError extends Error {}
function requireValid(condition, message = invalidArgs) {
  if (!condition) throw new EvidenceError(message);
}

// Recheck the narrow public schema even on reads. Extra fields, logs and file
// paths never pass through, even if the user selected a different kind of JSON.
function validateExport(data, project) {
  requireValid(exact(data, ['schema', 'projectId', 'studyId', 'metric', 'unit', 'tolerance', 'baselineId', 'runs'])
    && data.schema === 'phynite-evidence-v1' && data.projectId === project && id(data.studyId)
    && typeof data.metric === 'string' && Object.hasOwn(units, data.metric) && units[data.metric] === data.unit
    && Number.isFinite(data.tolerance) && data.tolerance > 0
    && Array.isArray(data.runs) && data.runs.length >= 2 && data.runs.length <= 32, invalidExport);
  const seen = new Set();
  for (const run of data.runs) {
    requireValid(exact(run, ['id', 'status', 'value', 'delta', 'diagnostic']) && id(run.id) && !seen.has(run.id)
      && statuses.has(run.status) && diagnostics.has(run.diagnostic)
      && (run.value === null || (Number.isFinite(run.value) && ['completed', 'reused'].includes(run.status)))
      && (run.diagnostic === 'ready' ? Number.isFinite(run.delta) && Number.isFinite(run.value) : run.delta === null), invalidExport);
    seen.add(run.id);
  }
  const baseline = data.runs.find(run => run.id === data.baselineId);
  requireValid(baseline && data.runs.every(run => run.diagnostic !== 'ready' ||
    (baseline.diagnostic === 'ready' && run.delta === run.value - baseline.value)), invalidExport);
}

async function readLocal(file, privateFile = true) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    const max = 64 * 1024;
    requireValid(info.isFile() && info.size <= max && (!privateFile ||
      (info.uid === process.getuid() && !(info.mode & 0o077) && info.nlink === 1)), privateFile ? accessDenied : invalidExport);
    const bytes = Buffer.alloc(max + 1);
    const { bytesRead } = await handle.read(bytes);
    requireValid(bytesRead === info.size, privateFile ? accessDenied : invalidExport);
    const raw = bytes.subarray(0, bytesRead);
    return { value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(raw)), sourceSha256: sha256(raw) };
  } finally { await handle.close(); }
}

async function grantPath(agent, project, create = false) {
  const directory = join(homedir(), '.phynite-lab-grants');
  if (create) await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  requireValid(info.isDirectory() && info.uid === process.getuid() && !(info.mode & 0o077), accessDenied);
  return join(directory, sha256(JSON.stringify([agent, project])) + '.json');
}

function signature(token, agent, project, record) {
  return createHmac('sha256', token).update(JSON.stringify([agent, project, record.sourceSha256, record.comparison])).digest();
}

const validPort = port => Number.isInteger(port) && port > 0 && port <= 65535;
const liveId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,96}$/.test(value);
const timestamp = value => typeof value === 'string' && /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:]{8}(?:\.[0-9]{1,6})?Z$/.test(value);
const liveKinds = new Set(['PROJECT_RUN', 'CALCULATION', 'MD_SIMULATION', 'MD_ANALYSIS', 'MLIP_JOB']);
const liveStates = new Set([...statuses, 'cancel_requested', 'preparing', 'manual resume required', 'interrupted']);
const liveState = value => typeof value === 'string' && liveStates.has(value.toLowerCase());
const categories = new Set(['SCF_CONVERGENCE', 'OUT_OF_MEMORY', 'MISSING_PSEUDOPOTENTIAL',
  'ATOM_OVERLAP', 'MD_INSTABILITY', 'RUNTIME_OR_INFRASTRUCTURE', 'OTHER', null]);

// Never use a server-provided URL, follow redirects, or pass credentials in
// command-line arguments. The transport is restricted to numeric IPv4 loopback.
function postLocal(port, route, authorization, data) {
  requireValid(validPort(port), accessDenied);
  return new Promise((resolve, reject) => {
    const body = JSON.stringify(data);
    const fail = () => reject(new EvidenceError(accessDenied));
    const req = request({ hostname: '127.0.0.1', port, method: 'POST', path: '/__local/evidence/' + route,
      agent: false, signal: AbortSignal.timeout(5000) }, response => {
      response.on('error', fail);
      if (response.statusCode !== 200) { response.destroy(); fail(); return; }
      const chunks = [];
      let size = 0;
      response.on('data', bytes => {
        size += bytes.length;
        if (size > 4 * 1024 * 1024) { response.destroy(); fail(); return; }
        chunks.push(bytes);
      });
      response.on('end', () => {
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
        catch { fail(); }
      });
    });
    req.on('error', fail);
    req.setHeader('Content-Type', 'application/json');
    req.setHeader('Content-Length', Buffer.byteLength(body));
    req.setHeader('Authorization', authorization);
    req.end(body);
  });
}

async function manageLive(action, params) {
  const directory = params.get('--data-dir');
  requireValid(isAbsolute(directory));
  // Only the trusted administration command opens the private launcher descriptor.
  let service;
  try { service = (await readLocal(join(directory, 'core-service.json'))).value; }
  catch { throw new EvidenceError('Open the desktop app and check its private data directory.'); }
  const port = Number(/^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})$/.exec(service?.origin)?.[1]);
  requireValid(validPort(port) && typeof service.token === 'string' && /^[A-Za-z0-9_-]{64}$/.test(service.token), accessDenied);
  const authorization = 'EvidenceAdmin ' + createHmac('sha256', service.token).update('phynite-evidence-admin-v1').digest('hex');
  const admin = data => postLocal(port, 'access', authorization, data);
  if (action === 'list') {
    const result = await admin({ action });
    requireValid(exact(result, ['grants']) && Array.isArray(result.grants) &&
      result.grants.every(row => exact(row, ['agent', 'projectId', 'grantedAt']) &&
        id(row.agent) && liveId(row.projectId) && timestamp(row.grantedAt)), accessDenied);
    return { live: true, grants: result.grants };
  }
  const agent = params.get('--agent'), project = params.get('--project');
  requireValid(id(agent) && liveId(project));
  if (action === 'revoke') {
    requireValid((await admin({ action, agent, project }))?.revoked === true, accessDenied);
    return { live: true, revoked: true, agent, projectId: project };
  }
  const credential = params.get('--credential'), token = randomBytes(32).toString('hex');
  requireValid(isAbsolute(credential), 'Choose a new absolute credential file path outside your project.');
  try { await writeFile(credential, JSON.stringify({ agent, project, token, port }), { flag: 'wx', mode: 0o600 }); }
  catch { throw new EvidenceError('Grant failed. Choose an unused, writable private credential path.'); }
  try {
    requireValid((await admin({ action, agent, project, digest: sha256(token) }))?.granted === true, accessDenied);
    return { live: true, granted: true, agent, projectId: project };
  } catch {
    await unlink(credential).catch(() => {});
    throw new EvidenceError('Live grant failed. Check the running desktop app and project ID.');
  }
}

async function manageAccess(action, args) {
  const grant = action === 'grant', live = args.includes('--live');
  requireValid(grant || action === 'revoke' || (live && action === 'list'));
  const flags = action === 'list' ? [] : ['--agent', '--project'];
  if (live) {
    flags.push('--data-dir');
    args = args.slice();
    args.splice(args.indexOf('--live'), 1);
  } else if (grant) flags.push('--file');
  if (grant) flags.push('--credential');
  requireValid(args.length === flags.length * 2);
  const params = new Map();
  for (let i = 0; i < args.length; i += 2) {
    requireValid(flags.includes(args[i]) && !params.has(args[i]) && args[i + 1] && !args[i + 1].startsWith('--'));
    params.set(args[i], args[i + 1]);
  }
  if (live) return manageLive(action, params);
  const agent = params.get('--agent'), project = params.get('--project');
  requireValid(id(agent) && id(project));
  if (!grant) {
    try { await unlink(await grantPath(agent, project)); }
    catch { throw new EvidenceError('No revocable local grant found for that agent and project.'); }
    return { revoked: true, agent, projectId: project };
  }
  const credential = params.get('--credential');
  requireValid(isAbsolute(credential), 'Choose a new absolute credential file path outside your project.');
  let exported;
  try { exported = await readLocal(params.get('--file'), false); }
  catch { throw new EvidenceError(invalidExport); }
  validateExport(exported.value, project);
  const destination = await grantPath(agent, project, true);
  const staging = destination + '.' + randomBytes(16).toString('hex');
  const record = { sourceSha256: exported.sourceSha256, comparison: exported.value };
  const token = randomBytes(32).toString('hex');
  const mac = signature(token, agent, project, record).toString('hex');
  await writeFile(staging, JSON.stringify({ ...record, mac }), { flag: 'wx', mode: 0o600 });
  try {
    await writeFile(credential, JSON.stringify({ agent, project, token }), { flag: 'wx', mode: 0o600 });
    await rename(staging, destination);
  } catch {
    await unlink(staging).catch(() => {});
    throw new EvidenceError('Grant failed. Choose an unused, writable private credential path.');
  }
  return { granted: true, agent, projectId: project, sourceSha256: record.sourceSha256 };
}

async function authorizedGrant() {
  const { PHYNITE_AGENT: agent, PHYNITE_GRANT_FILE: credential } = process.env;
  try {
    requireValid(id(agent) && credential && isAbsolute(credential), accessDenied);
    const { value: auth } = await readLocal(credential);
    requireValid(auth?.agent === agent && hex(auth.token), accessDenied);
    if (exact(auth, ['agent', 'project', 'token', 'port'])) {
      requireValid(liveId(auth.project) && validPort(auth.port), accessDenied);
      return { live: auth };
    }
    requireValid(exact(auth, ['agent', 'project', 'token']) && id(auth.project), accessDenied);
    const { value: record } = await readLocal(await grantPath(agent, auth.project));
    requireValid(exact(record, ['comparison', 'sourceSha256', 'mac']) && hex(record.sourceSha256) && hex(record.mac)
      && timingSafeEqual(signature(auth.token, agent, auth.project, record), Buffer.from(record.mac, 'hex')), accessDenied);
    validateExport(record.comparison, auth.project);
    return { comparison: record.comparison, sourceSha256: record.sourceSha256 };
  } catch { throw new EvidenceError(accessDenied); }
}

const operations = [
  { cli: ['projects', 'list'], name: 'projects_list', description: 'List projects in this local evidence grant.' },
  { cli: ['runs', 'list'], name: 'runs_list', parameter: 'project', description: 'List granted run IDs and statuses in a project.' },
  { cli: ['studies', 'compare'], name: 'studies_compare', parameter: 'study', description: 'Read an exported comparison with its original units and baseline.' },
  { cli: ['diagnostics'], name: 'diagnostics', parameter: 'run', description: 'Read the diagnostic category for one granted run.' },
];

function validRun(row) {
  const keys = ['id', 'kind', 'status', 'createdAt', 'updatedAt'];
  if (row?.compute !== undefined) {
    if (!['personal', 'cloud', 'hpc'].includes(row.compute)) return false;
    keys.push('compute');
  }
  if (row?.snapshotSha256 !== undefined) {
    if (row.kind !== 'PROJECT_RUN' || !hex(row.snapshotSha256)) return false;
    keys.push('snapshotSha256');
  }
  return exact(row, keys) && liveId(row.id) && liveKinds.has(row.kind) && liveState(row.status)
    && timestamp(row.createdAt) && timestamp(row.updatedAt);
}

async function liveQuery({ agent, project, port, token }, action, args) {
  requireValid(action !== 'studies_compare', 'Study comparisons require a Scientific Compare snapshot grant.');
  requireValid(action !== 'runs_list' || args.project === project, accessDenied);
  const result = await postLocal(port, 'read', 'Evidence ' + token, { action, agent, project, ...args });
  if (action === 'projects_list') {
    requireValid(exact(result, ['projects']) && Array.isArray(result.projects) && result.projects.length === 1
      && exact(result.projects[0], ['id']) && result.projects[0].id === project, accessDenied);
  } else if (action === 'runs_list') {
    requireValid(exact(result, ['projectId', 'runs']) && result.projectId === project
      && Array.isArray(result.runs) && result.runs.every(validRun), accessDenied);
  } else {
    requireValid(exact(result, ['projectId', 'runId', 'status', 'diagnostic']) && result.projectId === project
      && result.runId === args.run && liveState(result.status) && categories.has(result.diagnostic), accessDenied);
  }
  return { live: true, ...result };
}

async function query(operation, args) {
  const key = operation?.parameter;
  requireValid(operation && exact(args, key ? [key] : []) && (!key || id(args[key])));
  const snapshot = await authorizedGrant();
  if (snapshot.live) return liveQuery(snapshot.live, operation.name, args);
  const { comparison: data, sourceSha256 } = snapshot;
  const { projectId, studyId, runs } = data;
  if (!key) return { projects: [{ id: projectId, studyId }], sourceSha256 };
  if (key === 'project' && args.project === projectId) {
    return { projectId, studyId, runs: runs.map(({ id, status }) => ({ id, status })), sourceSha256 };
  }
  if (key === 'study' && args.study === studyId) return snapshot;
  const row = key === 'run' && runs.find(item => item.id === args.run);
  if (row) return { projectId, studyId, runId: row.id, status: row.status, diagnostic: row.diagnostic, sourceSha256 };
  throw new EvidenceError('The requested ID is outside the granted snapshot.');
}

const tools = operations.map(({ name, description, parameter }) => ({
  name, description, annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
  inputSchema: { type: 'object', additionalProperties: false,
    properties: parameter ? { [parameter]: { type: 'string', minLength: 1, maxLength: 128 } } : {},
    required: parameter ? [parameter] : [] },
}));

async function serveMcp(live) {
  const available = live ? tools.filter(tool => tool.name !== 'studies_compare') : tools;
  let initialized = false;
  const send = (id, payload) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...payload }) + '\n');
  async function handle(line) {
    let msg;
    try { msg = JSON.parse(line); }
    catch { return send(null, { error: { code: -32700, message: 'Invalid JSON.' } }); }
    if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
      return send(null, { error: { code: -32600, message: 'Invalid request.' } });
    }
    if (!Object.hasOwn(msg, 'id')) return;
    const { id: requestId, method, params } = msg;
    if (!(Number.isSafeInteger(requestId) || (typeof requestId === 'string' && requestId.length <= 128))) {
      return send(null, { error: { code: -32600, message: 'Invalid request ID.' } });
    }
    if (method === 'ping') return send(requestId, { result: {} });
    if (method === 'initialize') {
      initialized = true;
      return send(requestId, { result: {
        protocolVersion: '2025-03-26', capabilities: { tools: {} },
        serverInfo: { name: 'phynite-local-evidence', version: '1' },
      } });
    }
    if (!initialized) return send(requestId, { error: { code: -32600, message: 'Initialize the local server first.' } });
    if (method === 'tools/list') return send(requestId, { result: { tools: available } });
    if (method !== 'tools/call') return send(requestId, { error: { code: -32601, message: 'Unsupported method.' } });
    try {
      const operation = operations.find(item => item.name === params?.name);
      requireValid(operation && available.some(tool => tool.name === operation.name) && Object.keys(params).every(key => ['name', 'arguments', '_meta'].includes(key)));
      // Re-open the private grant on each call, including on a long-lived stdio session.
      const value = await query(operation, params.arguments === undefined ? {} : params.arguments);
      return send(requestId, { result: { content: [{ type: 'text', text: JSON.stringify(value) }], structuredContent: value } });
    } catch (error) {
      return send(requestId, { result: { isError: true, content: [{ type: 'text', text: error instanceof EvidenceError ? error.message : accessDenied }] } });
    }
  }
  let pending = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    pending += chunk;
    let end;
    while ((end = pending.indexOf('\n')) !== -1) {
      requireValid(end <= 16384, 'MCP request too large.');
      const line = pending.slice(0, end).trim();
      pending = pending.slice(end + 1);
      if (line) await handle(line);
    }
    requireValid(pending.length <= 16384, 'MCP request too large.');
  }
  if (pending.trim()) await handle(pending);
}

export async function runEvidenceCli(args) {
  try {
    if (args.includes('--help')) { console.log(evidenceUsage); return; }
    if (args[0] === 'mcp') {
      requireValid(args.length === 2 && args[1] === '--stdio');
      const grant = await query(operations[0], {});
      await serveMcp(grant.live);
      return;
    }
    if (args.at(-1) === '--json') args = args.slice(0, -1);
    let result;
    if (args[0] === 'access') {
      result = await manageAccess(args[1], args.slice(2));
    } else {
      const operation = operations.find(item => item.cli.every((part, index) => part === args[index]));
      requireValid(operation);
      const rest = args.slice(operation.cli.length), key = operation.parameter;
      requireValid(key ? rest.length === 2 && rest[0] === '--' + key : rest.length === 0);
      result = await query(operation, key ? { [key]: rest[1] } : {});
    }
    console.log(JSON.stringify(result));
  } catch (error) {
    console.error(JSON.stringify({ error: error instanceof EvidenceError ? error.message : 'Local evidence operation failed.' }));
    process.exitCode = 1;
  }
}
