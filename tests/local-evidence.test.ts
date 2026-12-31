import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmod, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { compareSamples } from '../lib/scientific-compare.ts';

const cli = resolve('packages/phynite-lab/bin/phynite-lab.mjs');
const comparison = compareSamples({ projectId: 'project-1', studyId: 'study-1', baselineId: 'reference', metric: 'energy', tolerance: 0.01 }, [
  { id: 'reference', status: 'completed', value: 0, diagnostic: 'ready', invariant: 'fixture' },
  { id: 'trial', status: 'failed', value: null, diagnostic: 'scheduler' },
]);

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'phynite-grant-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = join(root, 'comparison.json');
  const credential = join(root, 'credential');
  const env = { NODE_ENV: 'test' as const, HOME: root, PATH: process.env.PATH, PHYNITE_AGENT: 'review', PHYNITE_GRANT_FILE: credential };
  await writeFile(file, JSON.stringify(comparison));
  const read = (...args: string[]) => spawnSync(process.execPath, [cli, ...args], { env, encoding: 'utf8' });
  const access = ['--agent', 'review', '--project', 'project-1'];
  const grant = () => read('access', 'grant', ...access, '--file', file, '--credential', credential);
  const revoke = () => read('access', 'revoke', ...access);
  return { root, credential, file, env, read, grant, revoke };
}

test('CLI and Python SDK read only a granted comparison, preserving units and exact IDs', async t => {
  const { env, file, credential, grant, read, revoke } = await fixture(t);
  assert.equal(read('projects', 'list').status, 1);
  const granted = grant();
  assert.equal(granted.status, 0, granted.stderr);
  assert.equal((await stat(credential)).mode & 0o777, 0o600);
  const secret = JSON.parse(await readFile(credential, 'utf8')).token;
  assert.ok(!granted.stdout.includes(secret) && !granted.stdout.includes(credential));
  assert.equal(grant().status, 1);
  await rm(file);
  const projects = JSON.parse(read('projects', 'list').stdout);
  assert.deepEqual(projects.projects, [{ id: 'project-1', studyId: 'study-1' }]);
  const output = JSON.parse(read('studies', 'compare', '--study', 'study-1', '--json').stdout);
  assert.equal(output.sourceSha256, projects.sourceSha256);
  assert.deepEqual(output.comparison, comparison);
  assert.equal(JSON.parse(read('runs', 'list', '--project', 'project-1').stdout).runs.length, 2);
  assert.equal(JSON.parse(read('diagnostics', '--run', 'trial').stdout).diagnostic, 'scheduler');
  for (const args of [['runs', 'list', '--project', 'project-2'], ['diagnostics', '--run', '../private'],
    ['studies', 'compare', '--study', 'study-2'], ['runs','triage','--project','project-1'], ['runs', 'submit'], ['projects', 'list', '--extra', secret]]) {
    const refused = read(...args);
    assert.equal(refused.status, 1);
    assert.ok(!refused.stdout && !refused.stderr.includes(secret) && !refused.stderr.includes(credential));
  }
  env.PHYNITE_AGENT = 'different';
  assert.equal(read('projects', 'list').status, 1);
  env.PHYNITE_AGENT = 'review';
  const sdk = spawnSync('python3', ['-B', '-c', `
import json, os, sys
sys.path.insert(0, "sdk/python")
from phynite_lab import EvidenceClient, EvidenceError
client = EvidenceClient("review", os.environ["PHYNITE_GRANT_FILE"], executable=sys.argv[1])
assert len(client.projects_list()["projects"]) == 1
assert len(client.runs_list("project-1")["runs"]) == 2
try:
    client.runs_list("project-1", require_live=True)
except EvidenceError:
    pass
else:
    raise AssertionError("snapshot was accepted as live data")
assert client.diagnostics("trial")["diagnostic"] == "scheduler"
assert client.studies_assess("study-1")["physicalValidation"] == "unassessed"
print(json.dumps(client.studies_compare("study-1")))
`, cli], { env, encoding: 'utf8' });
  assert.equal(sdk.status, 0, sdk.stderr);
  assert.deepEqual(JSON.parse(sdk.stdout), output);
  assert.equal(revoke().status, 0);
  assert.equal(read('projects', 'list').status, 1);
});

test('extra data, mismatched units, private-file permissions and tampered evidence fail closed', async t => {
  const { root, file, credential, read, grant } = await fixture(t);
  for (const value of [{ ...comparison, logs: 'private-log' }, { ...comparison, unit: 'Ry' },
    { ...comparison, runs: comparison.runs.map(row => ({ ...row, delta: 1 })) },
    { ...comparison, projectId: 'other' }, { ...comparison, runs: comparison.runs.map(row => ({ ...row, id: '/private/foo' })) }]) {
    await writeFile(file, JSON.stringify(value));
    const answer = grant();
    assert.equal(answer.status, 1);
    assert.doesNotMatch(answer.stderr, /private-log|private\/foo/);
  }
  await writeFile(file, JSON.stringify(comparison));
  assert.equal(grant().status, 0);
  await chmod(credential, 0o644);
  assert.equal(read('projects', 'list').status, 1);
  await chmod(credential, 0o600);
  const directory = join(root, '.phynite-lab-grants');
  const record = join(directory, (await readdir(directory))[0]);
  const saved = JSON.parse(await readFile(record, 'utf8'));
  saved.comparison.tolerance *= 10;
  await writeFile(record, JSON.stringify(saved));
  assert.equal(read('projects', 'list').status, 1);
});

test('MCP advertises read-only tools and observes revocation on the next call', { timeout: 15000 }, async t => {
  const { env, grant, revoke } = await fixture(t);
  assert.equal(grant().status, 0);
  const child = spawn(process.execPath, [cli, 'mcp', '--stdio'], { env });
  t.after(() => { child.kill(); });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let id = 0;
  async function request(method: string, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n');
    const row = JSON.parse((await lines.next()).value);
    assert.equal(row.id, id);
    return row.result;
  }
  assert.deepEqual((await request('initialize')).capabilities.prompts,{});
  const listed = await request('prompts/list');
  assert.deepEqual(listed.prompts.map((p:{name:string})=>p.name),['review_study']);
  const review = { name:'review_study', arguments:{study:'study-1'} };
  const text = (await request('prompts/get',review)).messages[0].content.text;
  const evidence = JSON.parse(text.split('\n').at(-1));
  assert.equal(evidence.assessment.sourceSha256,evidence.sourceSha256);
  assert.deepEqual(evidence.comparison,comparison);
  assert.equal(evidence.assessment.physicalValidation,'unassessed');
  assert.equal(await request('prompts/get',{...review,arguments:{study:'other'}}),undefined);
  assert.equal(await request('prompts/get',{...review,arguments:{study:'study-1',file:'private'}}),undefined);
  assert.equal(await request('prompts/get',{...review,name:'record_prompt'}),undefined);
  const { tools } = await request('tools/list');
  assert.equal(tools.length, 5);
  const assessment = (await request('tools/call', {name:'studies_assess', arguments:{study:'study-1'}})).structuredContent;
  assert.equal(assessment.numericalAgreement,'insufficient-evidence');
  assert.equal(assessment.coverage,'partial');
  assert.equal(assessment.excluded[0].diagnostic,'scheduler');
  assert.ok(tools.every((tool: { annotations: { readOnlyHint: boolean } }) => tool.annotations.readOnlyHint));
  const query = { name: 'projects_list', arguments: {} };
  assert.equal((await request('tools/call', query)).structuredContent.projects[0].id, 'project-1');
  assert.ok((await request('tools/call', { ...query, arguments: { file: '/private' } })).isError);
  assert.ok((await request('tools/call', { name: 'access_grant', arguments: {} })).isError);
  assert.equal(revoke().status, 0);
  assert.ok((await request('tools/call', query)).isError);
  assert.equal(await request('prompts/get',review),undefined);
  child.stdin.end();
});

test('assess distinguishes the inclusive tolerance boundary, outliers and non-replicates', async t => {
  const { file, grant, read } = await fixture(t);
  const record = { ...comparison, runs: [
    comparison.runs[0], comparison.runs[1],
    { id:'boundary', status:'reused', diagnostic:'ready', value:-0.01, delta:-0.01 },
    { id:'outlier', status:'completed', diagnostic:'ready', value:0.010001, delta:0.010001 },
  ] };
  await writeFile(file, JSON.stringify(record));
  assert.equal(grant().status,0);
  const result = JSON.parse(read('studies','assess','--study','study-1').stdout);
  assert.equal(result.numericalAgreement,'outside-tolerance');
  assert.equal(result.physicalValidation,'unassessed');
  assert.deepEqual(result.within,[{id:'boundary',delta:-0.01,reused:true}]);
  assert.deepEqual(result.outside,[{id:'outlier',delta:0.010001,reused:false}]);
  assert.equal(result.excluded.length,1);
  assert.equal(result.unit,'eV/atom');
  assert.equal(read('studies','assess','--study','other').status,1);
});

test('MD windows are explicit, bounded to valid ps intervals and preserved on assessment', async t => {
  const { file, read, grant } = await fixture(t);
  const windowPs = { from:0, to:0.01 };
  const md = { ...comparison, metric:'tempK',unit:'K',windowPs };
  for (const row of [ {...comparison,windowPs}, {...md,windowPs:null}, {...md,windowPs:{from:0,to:0}},
    {...md,windowPs:{from:-1,to:5}}, {...md,windowPs:{...windowPs,log:'private'}} ]) {
    await writeFile(file,JSON.stringify(row));
    assert.equal(grant().status,1);
  }
  await writeFile(file,JSON.stringify(md));
  assert.equal(grant().status,0);
  const result = JSON.parse(read('studies','assess','--study','study-1').stdout);
  assert.deepEqual(result.windowPs,windowPs);
  assert.equal(result.unit,'K');
});
