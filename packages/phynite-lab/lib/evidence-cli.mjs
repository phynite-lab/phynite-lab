/** Read-only local operations on an explicitly exported Scientific Compare snapshot.
 * Independent of the launcher session, API, workspace database, and outbound MCP registry.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';

export const evidenceUsage = `Local evidence preview (JSON)
  access grant --agent NAME --project ID --file EXPORT.json --credential NEW_ABSOLUTE_PATH
  access revoke --agent NAME --project ID
  projects list
  runs list --project ID
  studies compare --study ID
  diagnostics --run ID
  mcp --stdio
Export a comparison from Scientific Compare first. Set PHYNITE_AGENT and PHYNITE_GRANT_FILE
to the authorized agent name and private credential path for each read. Re-granting replaces
that agent's snapshot for the project. Reads never launch the app or submit jobs.`;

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

async function manageAccess(action, args) {
  const grant = action === 'grant';
  requireValid(grant || action === 'revoke');
  const flags = grant ? ['--agent', '--project', '--file', '--credential'] : ['--agent', '--project'];
  requireValid(args.length === flags.length * 2);
  const params = new Map();
  for (let i = 0; i < args.length; i += 2) {
    requireValid(flags.includes(args[i]) && !params.has(args[i]) && args[i + 1] && !args[i + 1].startsWith('--'));
    params.set(args[i], args[i + 1]);
  }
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

async function authorizedSnapshot() {
  const { PHYNITE_AGENT: agent, PHYNITE_GRANT_FILE: credential } = process.env;
  try {
    requireValid(id(agent) && credential && isAbsolute(credential), accessDenied);
    const { value: auth } = await readLocal(credential);
    requireValid(exact(auth, ['agent', 'project', 'token']) && auth.agent === agent && id(auth.project) && hex(auth.token), accessDenied);
    const { value: record } = await readLocal(await grantPath(agent, auth.project));
    requireValid(exact(record, ['comparison', 'sourceSha256', 'mac']) && hex(record.sourceSha256) && hex(record.mac)
      && timingSafeEqual(signature(auth.token, agent, auth.project, record), Buffer.from(record.mac, 'hex')), accessDenied);
    validateExport(record.comparison, auth.project);
    return { comparison: record.comparison, sourceSha256: record.sourceSha256 };
  } catch { throw new EvidenceError(accessDenied); }
}

const operations = [
  { cli: ['projects', 'list'], name: 'projects_list', description: 'List projects in this local evidence grant.' },
  { cli: ['runs', 'list'], name: 'runs_list', parameter: 'project', description: 'List the exported run IDs and statuses in a project.' },
  { cli: ['studies', 'compare'], name: 'studies_compare', parameter: 'study', description: 'Read an exported comparison with its original units and baseline.' },
  { cli: ['diagnostics'], name: 'diagnostics', parameter: 'run', description: 'Read the exported diagnostic category for one run.' },
];

async function query(operation, args) {
  const key = operation?.parameter;
  requireValid(operation && exact(args, key ? [key] : []) && (!key || id(args[key])));
  const snapshot = await authorizedSnapshot();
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

async function serveMcp() {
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
    if (method === 'tools/list') return send(requestId, { result: { tools } });
    if (method !== 'tools/call') return send(requestId, { error: { code: -32601, message: 'Unsupported method.' } });
    try {
      const operation = operations.find(item => item.name === params?.name);
      requireValid(operation && Object.keys(params).every(key => ['name', 'arguments', '_meta'].includes(key)));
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
      await authorizedSnapshot();
      await serveMcp();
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
