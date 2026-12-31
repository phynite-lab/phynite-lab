/** Opt-in acceptance against a real npm tarball; never builds or downloads a browser. */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, chmod, mkdir, mkdtemp, open, readFile, realpath, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { release as kernelRelease, tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright';
import { expect } from '@playwright/test';
import { resolveDistribution } from '../packages/phynite-lab/lib/distribution.mjs';
import { verifyHpcDownloadUi } from './verify-hpc-download-ui.mjs';

const usage = 'Usage: node scripts/smoke-local-distribution.mjs --tarball LAUNCHER.tgz [--runtime-tarball NATIVE_PACKAGE.tgz] [--output NEW_DIRECTORY] [--browser-executable CHROMIUM]';
const options = {};
for (let index = 2; index < process.argv.length; index += 2) {
  const name = process.argv[index];
  if (name === '--help') { console.log(usage); process.exit(0); }
  if (!['--tarball', '--runtime-tarball', '--output', '--browser-executable'].includes(name) || !process.argv[index + 1] || options[name]) throw new Error(usage);
  options[name] = process.argv[index + 1];
}
if (!options['--tarball']) throw new Error(usage);
const tarball = resolve(options['--tarball']);
await access(tarball);
const runtimeTarball = options['--runtime-tarball'] ? resolve(options['--runtime-tarball']) : undefined;
if (runtimeTarball) await access(runtimeTarball);
const output = options['--output'] ? resolve(options['--output']) : await mkdtemp(join(tmpdir(), 'phynite-release-smoke-'));
if (options['--output']) await mkdir(output, { mode: 0o700 });
await chmod(output, 0o700);
const install = join(output, 'install'), dataDir = join(output, 'data');
// Canonicalize the disposable HOME so the skill installer's no-symlink policy
// also works with macOS aliases such as /var and /tmp.
const home = join(await realpath(output), 'home');
await mkdir(home, { mode: 0o700 });
const report = { format: 'phynite-local-distribution-smoke', schemaVersion: 1, passed: false,
  tarballSha256: createHash('sha256').update(await readFile(tarball)).digest('hex'),
  ...(runtimeTarball ? { runtimeTarballSha256: createHash('sha256').update(await readFile(runtimeTarball)).digest('hex') } : {}),
  checks: [], checkIds: [], artifacts: [], limitations: ['Solver reference runs, cloud services and cross-platform validation are separate acceptance gates.'] };
let current, browser, activePage;

function command(executable, args, settings = {}) {
  const child = spawn(executable, args, { cwd: output, stdio: ['ignore', 'pipe', 'pipe'], ...settings });
  let text = '', stdout = '';
  child.stdout.on('data', value => { text += value; stdout += value; }); child.stderr.on('data', value => { text += value; });
  const finished = new Promise((accept, reject) => {
    child.once('error', reject);
    child.once('exit', code => accept({ code, text }));
  });
  return { child, finished, stdout: () => stdout };
}

async function npmExecutable() {
  if (process.env.npm_execpath) return [process.execPath, resolve(process.env.npm_execpath)];
  for (const directory of (process.env.PATH ?? '').split(delimiter)) {
    const candidate = join(directory, process.platform === 'win32' ? 'npm.cmd' : 'npm');
    try { await access(candidate); return [candidate]; } catch { /* Try the next installed npm. */ }
  }
  throw new Error('Install Node.js with npm before running this opt-in release check.');
}

async function checked(executable, args, settings, label) {
  const result = await command(executable, args, settings).finished;
  if (result.code !== 0) {
    await writeFile(join(output, `${label}.log`), result.text, { mode: 0o600 });
    throw new Error(`${label} failed. Its private log is in the evidence directory.`);
  }
  return result;
}

const childEnv = { HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: join(home, '.config'),
  XDG_CACHE_HOME: join(home, '.cache'), PATH: '', LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8',
  ...(process.env.TMPDIR ? { TMPDIR: process.env.TMPDIR } : {}),
  ...(process.env.SystemRoot ? { SystemRoot: process.env.SystemRoot } : {}) };
const cli = join(install, 'node_modules', 'phynite-lab', 'bin', 'phynite-lab.mjs');

async function stop() {
  if (!current) return;
  await checked(process.execPath, [cli, 'stop', ...current.profileArgs], { env: childEnv }, 'stop');
  const timeout = new AbortController();
  let ended;
  try { ended = await Promise.race([current.finished, delay(15000, undefined, { signal: timeout.signal }).then(() => null)]); }
  finally { timeout.abort(); }
  if (!ended) { current.child.kill('SIGTERM'); throw new Error('The foreground launcher did not stop its services within 15 seconds.'); }
  await writeFile(join(output, 'launcher.log'), ended.text, { mode: 0o600 });
  assert.equal(ended.code, 0, 'Foreground launcher must stop successfully.');
  current = undefined;
}

async function start({ local = false } = {}) {
  // The default invocation must select Research without a profile or path hint.
  const directory = local ? dataDir : join(home, '.phynite-lab-research');
  const profileArgs = local ? ['--local', '--data-dir', dataDir] : [];
  current = command(process.execPath, [cli, '--no-open', ...profileArgs], { env: childEnv });
  current.profileArgs = profileArgs;
  for (let count = 0; count < 600; count++) {
    assert.equal(current.child.exitCode, null, 'Packaged launcher stopped before readiness.');
    let ready;
    try {
      const instance = JSON.parse(await readFile(join(directory, 'runtime', 'instance.json'), 'utf8'));
      assert.match(instance.url, /^http:\/\/127\.0\.0\.1:[0-9]+$/);
      const response = await fetch(instance.url + '/api/auth/session', { signal: AbortSignal.timeout(3000) });
      if (response.ok) ready = { origin: instance.url, session: await response.json() };
    } catch { /* The real core and web server are still starting. */ }
    if (ready) {
      await expect.poll(() => current.stdout().split(/\r?\n/),
        { message: 'Piped startup must print the active loopback URL in plain text.' })
        .toContain(`Phynite Lab is running at ${ready.origin}`);
      return ready;
    }
    await delay(100);
  }
  throw new Error('Packaged application did not become ready within 60 seconds.');
}

async function api(page, path, method = 'GET', payload) {
  return page.evaluate(async ({ path, method, payload }) => {
    const response = await fetch(path, { method, cache: 'no-store', ...(payload === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }) });
    if (!response.ok) throw new Error(`Same-origin API ${method} ${path} returned ${response.status}.`);
    return response.json();
  }, { path, method, payload });
}

async function contextFor(origin, viewport) {
  const context = await browser.newContext({ viewport, isMobile: viewport.width <= 520, hasTouch: viewport.width <= 520, locale: 'en-US', serviceWorkers: 'block' });
  const externalRequests = [], unexpectedWrites = [];
  context.on('request', request => {
    const { pathname } = new URL(request.url());
    if (request.method() !== 'GET' && /^\/api\/(ai\/|local\/(?:ai\/|runtime\/install|materials-project|cloud\/(?:google|compute|monitor\/confirm)|sync\/confirm))/.test(pathname)) {
      unexpectedWrites.push(pathname);
    }
  });
  await context.addCookies([{ name: 'phynite-language', value: 'en', url: origin }]);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (['http:', 'https:', 'ws:', 'wss:'].includes(url.protocol) && url.origin !== origin) {
      externalRequests.push({ method: route.request().method(), host: url.host });
      return route.abort('blockedbyclient');
    }
    return route.continue();
  });
  return { context, externalRequests, unexpectedWrites };
}

async function visit(page, origin, path) {
  const response = await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
  assert.equal(response?.status(), 200, `${path} must open without login.`);
  await expect(page.locator('body')).toBeVisible();
  await expect.poll(() => new URL(page.url()).pathname).toBe(path);
  if (path === '/account/compute') await expect(page.getByRole('heading', { name: 'Compute', exact: true })).toBeVisible();
  if (path === '/account') await expect(page.getByRole('heading', { name: 'Phynite Cloud', exact: true })).toBeVisible();
  if (path === '/workspace') await expect(page.getByRole('heading', { name: 'Projects', exact: true })).toBeVisible();
}

async function verifyAccountEntry(page, origin, { research, configured }) {
  for (const path of research ? ['/', '/workspace', '/account/compute', '/account/ai-agents', '/account/skills', '/login', '/register'] : ['/login', '/register']) {
    await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
    if (research) {
      const welcome = page.locator('.v6-welcome');
      await expect(welcome).toBeVisible();
      await expect(page.locator('.research-app-shell')).toHaveCount(0);
      const connect = welcome.getByRole('button', { name: 'Connect to Phynite Lab', exact: true });
      await expect(welcome).not.toContainText('Google');
      if (configured) {
        await expect(connect).toBeEnabled();
        await expect(welcome).toContainText('Approve this computer in your browser.');
      } else {
        await expect(connect).toHaveCount(0);
        await expect(welcome.getByRole('alert')).toContainText('Device connection is unavailable');
      }
      for (const link of ['Terms', 'Privacy', 'Contact']) {
        await expect(welcome.getByRole('link', { name: link, exact: true })).toHaveAttribute('href', 'https://phynitelab.com/' + link.toLowerCase());
      }
    } else {
      await expect(page).toHaveURL(origin + '/account#cloud');
      await expect(page.getByRole('heading', { name: 'Phynite Cloud', exact: true })).toBeInViewport();
      await expect(page.getByRole('button', { name: 'Open Research workspace', exact: true })).toBeEnabled();
      await expect(page.locator('.local-cloud-login-form')).toHaveCount(0);
    }
  }
}

async function verifyTour(page) {
  const tour = page.getByRole('dialog', { name: 'Choose your coding agents', exact: true });
  await expect(tour).toBeVisible();
  assert.ok(await tour.evaluate(element => element.matches(':modal')));
  const agents = ['Codex', 'Claude Code', 'Antigravity'].map(name => tour.getByRole('checkbox', { name, exact: true }));
  for (const agent of agents) await expect(agent).not.toBeChecked();
  const initial = page.viewportSize();
  for (const viewport of [{ width: 1440, height: 900 }, { width: 360, height: 640 }, { width: 768, height: 400 }, { width: 390, height: 340 }, { width: 720, height: 480 }, { width: 320, height: 640 }]) {
    await page.setViewportSize(viewport);
    await tour.getByRole('button', { name: 'Select all', exact: true }).click();
    for (const agent of agents) {
      await expect(agent).toBeChecked();
      await agent.scrollIntoViewIfNeeded();
      await expect(agent).toBeInViewport();
    }
    await expect(tour.getByRole('button', { name: 'Install selected', exact: true })).toBeEnabled();
    assert.ok(await tour.evaluate(element => element.scrollWidth <= element.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth + 1), 'Agent choices and skill paths must fit the viewport.');
    await tour.getByRole('button', { name: 'Clear selection', exact: true }).click();
    await expect(tour.getByRole('button', { name: 'Install selected', exact: true })).toHaveCount(0);
    if (viewport.width === 320) {
      for (const agent of agents) await expect(agent).not.toBeChecked();
      await page.screenshot({ path: join(output, 'mobile-agents.png'), animations: 'disabled' });
    }
  }
  await page.setViewportSize(initial);
  await tour.getByRole('button', { name: 'Continue without agents', exact: true }).click();
  const steps = ['Choose a workspace', 'Choose your tools', 'Connect your first nodes', 'Trace a decision', 'Control what leaves this device'];
  for (const [index, name] of steps.entries()) {
    const step = page.getByRole('dialog', { name, exact: true });
    await expect(step.getByRole('heading')).toBeFocused();
    await expect(step.locator('.pl-spot')).toBeVisible();
    await step.getByRole('button', { name: index === steps.length - 1 ? 'Finish' : 'Next', exact: true }).click();
  }
  await expect(page.locator('.v6-tour, .pl-tour')).toBeHidden();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('button', { name: 'New project', exact: true })).toBeEnabled();
  await expect(page.locator('.v6-tour, .pl-tour')).toBeHidden();
  await page.getByRole('button', { name: 'Replay product tour' }).click();
  const replay = page.locator('.pl-tour');
  await expect(replay).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(replay.getByRole('heading')).toHaveText(steps[1]);
  await page.keyboard.press('Escape');
  await replay.getByRole('button', { name: 'Later', exact:true }).click();
  await expect(replay).toBeHidden();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Replay product tour' }).click();
  await expect(replay.getByRole('heading')).toHaveText(steps[1]);
  await page.keyboard.press('ArrowLeft');
  await expect(replay.getByRole('heading')).toHaveText(steps[0]);
  await page.keyboard.press('Escape');
  await replay.getByRole('button', { name: 'Skip tour' }).click();
  await expect(replay).toBeHidden();
}

async function verifyExternalSkills(page, origin) {
  await page.goto(origin + '/account/ai-providers', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(origin + '/account/ai-agents#external-skills');
  await expect(page.getByRole('heading', { name: 'AI agents', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'External coding agents', exact: true })).toBeVisible();
  await page.goto(origin + '/account/privacy#external-skills', { waitUntil: 'domcontentloaded' });
  await expect(page).toHaveURL(origin + '/account/ai-agents#external-skills');
  await expect(page.getByLabel('Gateway URL', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Save gateway|Switch|Create account slot|Login with Codex|Open Claude Code login|Open Antigravity login|Check CLI and sign in/ })).toHaveCount(0);
  const installButtons = page.getByRole('button', { name: /^Install skill for / });
  await expect(installButtons).toHaveCount(3);
  const files = ['.agents/skills', '.claude/skills', '.gemini/config/skills'].map(path => join(home, path, 'phynite-lab', 'SKILL.md'));
  for (const file of files) await assert.rejects(access(file), { code: 'ENOENT' });
  // This launches a real local install into the test process's disposable HOME.
  await page.getByRole('button', { name: 'Install skill for Claude Code', exact: true }).click();
  await expect(page.locator('.external-skill').filter({ hasText: 'Claude Code' }).getByRole('status')).toHaveText('Installed');
  await expect(installButtons).toHaveCount(2);
  assert.match(await readFile(files[1], 'utf8'), /^---\nname: phynite-lab\n/);
  const guide = await readFile(files[1], 'utf8');
  await page.locator('.agent-guide summary').click();
  assert.equal(await page.locator('.agent-guide pre').textContent(), guide);
  await page.getByRole('button', { name: 'Disable skill for Claude Code', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Enable skill for Claude Code', exact: true })).toBeEnabled();
  await assert.rejects(access(files[1]), { code: 'ENOENT' });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: 'Enable skill for Claude Code', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Disable skill for Claude Code', exact: true })).toBeEnabled();
  assert.equal(await readFile(files[1], 'utf8'), guide);
  for (const file of [files[0], files[2]]) await assert.rejects(access(file), { code: 'ENOENT' });
}

async function verifySkillLibrary(page, origin) {
  await visit(page, origin, '/account/skills');
  await expect(page.getByRole('heading', { name: 'Skills', exact: true })).toBeVisible();
  const add = page.getByRole('button', { name: 'Add skill', exact: true });
  const save = page.getByRole('button', { name: 'Save skill', exact: true });
  const search = page.getByRole('searchbox', { name: 'Search skills' });
  await expect(add).toBeEnabled();
  await expect(page.locator('.skill-library').getByRole('combobox')).toHaveCount(0);
  await expect(page.getByRole('switch', { name: 'Convergence review', exact: true })).not.toBeChecked();
  await add.click();
  await page.getByLabel('Name', { exact: true }).fill('Check units');
  await page.getByLabel('Description', { exact: true }).fill('Review the stated units.');
  await page.getByLabel('Instructions', { exact: true }).fill('List units exactly. Flag missing conversions.');
  await save.click();
  const toggle = page.getByRole('switch', { name: 'Check units', exact: true });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  const library = await api(page, '/api/local/external-skills/library');
  const skill = library.skills.find(item => item.name === 'Check units');
  assert.deepEqual(skill.agents, { codex: 'installed', claude: 'installed', antigravity: 'installed' });
  const folders = ['.agents/skills', '.claude/skills', '.gemini/config/skills'].map(path =>
    join(home, path, 'phynite-' + skill.id + '-v' + skill.version));
  const guides = await Promise.all(folders.map(folder => readFile(join(folder, 'SKILL.md'), 'utf8')));
  assert.equal(new Set(guides).size, 1);
  assert.ok(guides[0].endsWith('List units exactly. Flag missing conversions.'));
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeDisabled();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await search.fill('Check units');
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  for (const folder of folders) {
    await assert.rejects(access(join(folder, 'SKILL.md')), { code: 'ENOENT' });
    assert.equal(await readFile(join(folder, '.phynite-disabled'), 'utf8'), guides[0]);
  }
  await page.locator('.skill-row button[aria-expanded]').filter({ hasText: 'Check units' }).click();
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByLabel('Name', { exact: true }).fill('Audit units');
  await save.click();
  await expect(page.getByRole('switch', { name: 'Audit units', exact: true })).not.toBeChecked();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.getByRole('button', { name: 'Delete skill', exact: true }).click();
  await expect(page.getByRole('switch', { name: 'Audit units', exact: true })).toHaveCount(0);
  // Tools belong to the workspace. Settings no longer duplicates the destination.
  const tools = page.getByRole('link', { name: 'Tools', exact: true });
  await expect(tools).toHaveCount(0);
  await page.getByRole('link', { name: 'Back to workspace', exact: true }).click();
  await expect(tools).toHaveAttribute('href', '/workspace?view=modules');
  await tools.click();
  await expect(page).toHaveURL(origin + '/workspace?view=modules');
  await expect(page.locator('.research-modules .rm-tabs [aria-pressed="true"]')).toBeVisible();
}

async function verifyComputeSettings(page, origin) {
  await visit(page, origin, '/account/compute');
  const { resources } = await api(page, '/api/local/resources');
  const defaults = page.locator('#compute-defaults');
  for (const [name, value] of [['CPU', resources.vcpus], ['RAM (MiB)', resources.memoryMiB], ['Parallel jobs', resources.maxParallelJobs]]) {
    await expect(defaults.getByRole('spinbutton', { name, exact: true })).toHaveValue(String(value));
  }
  const saveBudget = defaults.getByRole('button', { name: 'Save budget', exact: true });
  await expect(saveBudget).toBeDisabled();
  // Round-trip a budget change through the real scheduler in this disposable profile.
  const alternate = resources.memoryMiB > 1024 ? resources.memoryMiB - 1 : resources.memoryMiB + 1;
  for (const memoryMiB of [alternate, resources.memoryMiB]) {
    await defaults.getByRole('spinbutton', { name: 'RAM (MiB)', exact: true }).fill(String(memoryMiB));
    await saveBudget.click();
    await expect(defaults.getByRole('status')).toHaveText('Saved.');
    const latest = await api(page, '/api/local/resources');
    assert.equal(latest.resources.memoryMiB, memoryMiB);
    assert.equal(latest.resources.vcpus, resources.vcpus);
    assert.equal(latest.resources.maxParallelJobs, resources.maxParallelJobs);
  }
  await expect(page.locator('#mlip, #pseudopotentials, #materials-project, #materials-project-api-key, #cloud-compute')).toHaveCount(0);
  await expect(page.getByRole('heading', { name: /Scientific runtime|SSSP|MACE|Materials Project|Run on cloud/i })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /install runtime|install and qualify|save API key/i })).toHaveCount(0);
  const mlip = await api(page, '/api/local/mlip');
  assert.equal(typeof mlip.ready, 'boolean');
  assert.equal(typeof mlip.supportedPlatform, 'boolean');
  await page.getByRole('button', { name: 'Add Cluster', exact: true }).click();
  const clusterDialog = page.getByRole('dialog', { name: 'Add HPC Cluster Profile', exact: true });
  await expect(clusterDialog).toBeVisible();
  assert.ok(await clusterDialog.evaluate(element => element.matches(':modal')));
  await clusterDialog.getByRole('button', { name: 'Save Cluster Profile', exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(clusterDialog.getByRole('button', { name: 'Close HPC profile', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(clusterDialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add Cluster', exact: true })).toBeFocused();
  await expect(page.getByRole('button', { name: 'Disconnect computer', exact: true })).toHaveCount(0);

  const shell = page.locator('.research-app-shell[data-settings="true"]');
  const resize = page.getByRole('separator', { name: 'Resize sidebar' });
  const expand = page.getByRole('button', { name: 'Expand navigation sidebar' });
  await resize.click();
  await expect(shell).toHaveAttribute('data-docked', 'false');
  await expect(expand).toBeVisible();
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(defaults).toBeVisible();
  await expect(shell).toHaveAttribute('data-docked', 'false');
  await expand.hover();
  await expect(shell).toHaveAttribute('data-preview', 'false');
  await page.mouse.move(1, 160);
  await expect(shell).toHaveAttribute('data-preview', 'true');
  await page.mouse.move(660, 160);
  await expect(shell).toHaveAttribute('data-preview', 'false');
  await expand.click();
  await expect(shell).toHaveAttribute('data-docked', 'true');
  await expect(resize).toBeVisible();

  // Old bookmarks should still reach the right workspace surface without
  // installing a runtime, saving a credential or submitting a cloud job.
  for (const [hash, destination, selector] of [
    ['runtime', 'modules', '.research-modules .rm-tabs [aria-pressed="true"]'],
    ['pseudopotentials', 'modules&module=qe#pseudopotentials', '.research-modules #pseudopotentials[open]'],
    ['materials-project', 'materials&tab=materials-project', '#materials-project-api-key[type="password"]'],
    ['cloud-compute', 'compute&source=cloud', '#cloud-compute'],
  ]) {
    await page.goto(origin + '/account/compute#' + hash, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(origin + '/workspace?view=' + destination);
    await expect(page.locator(selector)).toBeVisible();
  }
}

try {
  const [npm, ...prefix] = await npmExecutable();
  await checked(npm, [...prefix, 'install', '--prefix', install, '--ignore-scripts', '--offline', '--no-audit', '--no-fund', '--userconfig', join(home, 'npmrc'), '--cache', join(output, 'npm-cache'), tarball, ...(runtimeTarball ? [runtimeTarball] : [])],
    { env: { ...childEnv, PATH: process.env.PATH ?? '' } }, 'offline-install');
  const packageRoot = dirname(dirname(cli));
  const manifest = JSON.parse(await readFile(join(packageRoot, 'distribution.json'), 'utf8'));
  const target = `${process.platform}-${process.arch}`;
  const kernel = process.platform === 'linux' ? (await readFile('/proc/sys/kernel/osrelease', 'utf8')).trim() : kernelRelease();
  const wsl2 = process.platform === 'linux' && /microsoft.*wsl2/i.test(kernel);
  report.version = manifest.version; report.sourceCommit = manifest.source?.commit;
  report.target = `${wsl2 ? 'wsl2-' : ''}${target}`;
  report.environment = { platform: process.platform, arch: process.arch, nodeVersion: process.version, kernelRelease: kernel, wsl2,
    ...(process.platform === 'linux' ? { glibcVersion: process.report.getReport().header.glibcVersionRuntime } : {}) };
  report.packages = { launcherSha256: report.tarballSha256, runtimeSha256: report.runtimeTarballSha256 };
  const distribution = await resolveDistribution(packageRoot, target);
  const descriptor = await open(distribution.executable, 'r');
  const magic = Buffer.alloc(4); try { await descriptor.read(magic, 0, 4, 0); } finally { await descriptor.close(); }
  assert.ok(['7f454c46', 'cffaedfe', 'feedfacf', 'cefaedfe', 'feedface', 'cafebabe', 'bebafeca'].includes(magic.toString('hex')), 'Acceptance requires a real frozen native core, never a shell/Node fixture.');
  report.checkIds.push('clean-install', 'native-core');
  report.checks.push('Offline clean-prefix npm installation; real native core; runtime PATH empty; no cloud, Python or Docker environment.');
  const initial = await start({ local: true });
  assert.equal(initial.session.mode, 'local'); assert.equal(initial.session.authenticated, false);
  assert.equal(initial.session.cloud.authenticated, false);
  assert.equal(initial.session.cloud.research, false);
  assert.equal(initial.session.cloud.configured, Boolean(manifest.cloud));
  const owner = initial.session.user.id;
  const spoofed = await new Promise((accept, reject) => {
    const request = httpRequest(initial.origin + '/api/auth/session', { headers: { Host: 'untrusted.invalid' }, timeout: 5000 }, response => { response.resume(); accept(response.statusCode); });
    request.once('timeout', () => request.destroy(new Error('The hostile Host probe timed out.')));
    request.once('error', reject); request.end();
  });
  assert.equal(spoofed, 403, 'Loopback web server must reject an untrusted Host.');
  assert.equal((await fetch(initial.origin + '/api/phynite/v1/projects', { method: 'POST', headers: { Origin: 'https://untrusted.invalid', 'Content-Type': 'application/json' }, body: '{"name":"Must reject"}', signal: AbortSignal.timeout(5000) })).status, 403);
  report.checkIds.push('local-workspace', 'loopback-security');
  report.checks.push('The separate --local workspace is available without cloud sign-in. Wrong Host and cross-origin mutations rejected.');
  browser = await chromium.launch({ headless: true, ...(options['--browser-executable'] ? { executablePath: resolve(options['--browser-executable']) } : {}) });
  const desktop = await contextFor(initial.origin, { width: 1440, height: 900 });
  const page = await desktop.context.newPage();
  activePage = page;
  await visit(page, initial.origin, '/workspace');
  await verifyTour(page);
  await expect(page.locator('.lab-account-toggle')).toHaveCount(0);
  const settingsAction = page.locator('.lab-local-connection-actions:visible').getByRole('link', { name: 'Settings', exact: true }).first();
  await expect(settingsAction).toBeVisible();
  await expect(page.getByRole('menuitem', { name: 'Log out', exact: true })).toHaveCount(0);
  await settingsAction.click();
  await expect(page).toHaveURL(initial.origin + '/account/appearance');
  await expect(page.getByRole('heading', { name: 'Appearance & language', exact: true })).toBeVisible();
  await verifyAccountEntry(page, initial.origin, initial.session.cloud);
  await verifyExternalSkills(page, initial.origin);
  await verifySkillLibrary(page, initial.origin);
  await verifyComputeSettings(page, initial.origin);
  await page.goto(initial.origin + '/account/privacy', { waitUntil: 'domcontentloaded' });
  await expect(page.getByRole('heading', { name: 'Local privacy', exact: true })).toBeVisible();
  await expect(page.locator('#external-skills')).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'AI agents', exact: true }).first()).toHaveAttribute('href', '/account/ai-agents');
  await expect(page.getByRole('button', { name: 'Manage preferences', exact: true })).toHaveCount(0);
  const bridge = await api(page, '/api/local/ai/status');
  assert.deepEqual(bridge.providers.map(provider => provider.id).sort(), ['antigravity', 'claude', 'codex']);
  for (const provider of bridge.providers) {
    assert.equal(provider.optedIn, false);
    assert.equal(provider.status, 'disconnected');
    assert.deepEqual(provider.accounts.map(account => account.id), [provider.id + ':default']);
    assert.equal(provider.account.status, 'unknown');
    assert.ok(provider.account.email === null);
  }
  assert.equal(bridge.models.length, 0);
  report.checkIds.push('local-ai-provider-connections', 'external-agent-skills', 'optional-cloud-no-auto-upload');
  report.checks.push('The local compatibility bridge reports all three providers disconnected and no active models after installing a guide.');
  report.checks.push('Local workspace has no unauthenticated profile; its sidebar Settings link opens device preferences and login/register pages lead to optional cloud connection; public cloud configuration matches manifest; first-run tour, replay, dismissal and external agent choices verified in six viewport sizes. Selected guides were installed only in a disposable HOME. Personal skill creation, shared activation in all three agent directories, restart of the browser page, disabling, editing and deletion were verified. No embedded provider credentials; Compute settings match the native CPU, RAM and parallel-job budgets and expose HPC profiles without installers, key entry, cloud job submission or worker pairing. No provider or cloud login was attempted.');
  let simulatedCloud = true;
  await page.route('**/api/auth/session', async route => {
    const upstream = await route.fetch();
    const value = await upstream.json();
    await route.fulfill({ json: { ...value, cloud: { ...value.cloud, authenticated: simulatedCloud, account: simulatedCloud ? 'ui-fixture@example.test' : undefined } } });
  });
  await page.route('**/api/local/cloud/logout', async route => { simulatedCloud = false; await route.continue(); });
  await visit(page, initial.origin, '/workspace');
  for (let attempt = 0; attempt < 2; attempt++) {
    if (attempt) {
      simulatedCloud = true;
      await page.evaluate(() => window.dispatchEvent(new Event('phynite:session-change')));
    }
    await page.locator('.lab-account-toggle:visible').first().click();
    await expect(page.getByRole('menuitem', { name: 'Settings', exact: true })).toHaveAttribute('href', '/account');
    await expect(page.locator('.lab-account-popover [role=menuitem]')).toHaveText([
      'Settings', 'Theme', 'Talk to us', 'Sign out of Phynite Cloud',
    ]);
    const themes = page.getByRole('menuitem', { name: 'Theme', exact: true });
    await themes.focus();
    await themes.press('ArrowRight');
    await expect(page.getByRole('menuitemradio')).toHaveCount(3);
    await expect(page.locator('[role=menuitemradio][aria-checked=true]')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(themes).toBeFocused();
    const logout = page.getByRole('menuitem', { name: 'Sign out of Phynite Cloud', exact: true });
    await expect(logout).toBeInViewport();
    await logout.click();
    await expect(page.locator('.lab-account-popover')).toHaveCount(0);
    await expect(page).toHaveURL(initial.origin + '/workspace');
    await expect(page.locator('.lab-account-toggle')).toHaveCount(0);
    await expect(page.locator('.lab-local-connection-actions:visible').getByRole('link', { name: 'Settings', exact: true }).first()).toBeVisible();
  }
  await page.unroute('**/api/auth/session');
  await page.unroute('**/api/local/cloud/logout');
  report.checks.push('With explicitly simulated cloud identity only: actual local logout endpoint keeps workspace open, removes the profile menu, restores the sidebar Settings link and supports a second disconnect after reconnection.');
  await visit(page, initial.origin, '/workspace');
  await page.screenshot({ path: join(output, 'desktop-workspace.png'), fullPage: true });
  await visit(page, initial.origin, '/account/compute');
  await expect(page.locator('.research-app-shell[data-settings="true"]')).toBeVisible();
  await expect(page.locator('.studio-mobile-header')).toHaveCount(0);
  await page.screenshot({ path: join(output, 'desktop-local.png'), fullPage: true });
  await visit(page, initial.origin, '/account');
  await page.locator('section.settings-section').filter({ has: page.getByRole('heading', { name: 'Phynite Cloud', exact: true }) }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: join(output, 'desktop-connections.png') });
  await visit(page, initial.origin, '/workspace');
  await page.getByRole('button', { name: 'New project', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'New project', exact: true });
  await dialog.getByLabel('Project name', { exact: true }).fill('Distribution acceptance silicon');
  await dialog.getByRole('button', { name: 'Create project', exact: true }).click();
  // The workspace preserves the full editor layout in the query string. Assert
  // the project pathname independently so a valid `?layout=full` URL does not
  // look like a failed navigation.
  await expect.poll(() => new URL(page.url()).pathname).toMatch(/^\/projects\/[A-Za-z0-9_-]+$/);
  const projectPath = new URL(page.url()).pathname;
  const project = projectPath.split('/').at(-1);
  await expect(page.locator('.workflow-canvas-area')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
  // No calculation node and no runtime. Opening Resources must not assume QE.
  await page.getByRole('button', { name: 'Workspace resources', exact: true }).click();
  const projectResources = page.getByRole('dialog', { name: 'Workspace resources', exact: true });
  await expect(projectResources.getByRole('link', { name: 'No tools ready for local compute' })).toBeVisible();
  await projectResources.getByRole('tab', { name: 'Compute', exact: true }).click();
  await expect(projectResources.getByText('Add a calculation node to choose its computer.')).toBeVisible();
  await expect(projectResources.locator('.workspace-compute-destination')).toHaveCount(0);
  await projectResources.getByRole('button', { name: 'Close configuration' }).click();
  await expect(projectResources).toHaveCount(0);
  const structure = { name: 'Exact silicon input', atoms: [{ id: 'si-1', species: 'Si', x: 0, y: 0, z: 0 }], lattice: { a: 5.43, b: 5.43, c: 5.43, alpha: 90, beta: 90, gamma: 90 }, periodic: [true, true, true], units: 'angstrom' };
  const uploaded = await page.evaluate(async ({ project, structure }) => {
    async function json(path, method, body) {
      const response = await fetch(path, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!response.ok) throw new Error(`Structure API ${method} failed with ${response.status}.`);
      return response.json();
    }
    const ticket = await json(`/api/phynite/v1/projects/${project}/structures/upload-url`, 'POST', { filename: 'silicon.json', contentType: 'application/json' });
    if (!ticket.upload.url.startsWith('/api/local-artifacts?')) throw new Error('Local structure upload escaped the same-origin artifact boundary.');
    const body = new FormData();
    for (const [key, value] of Object.entries(ticket.upload.fields)) body.append(key, String(value));
    body.append('file', new Blob([JSON.stringify(structure)], { type: 'application/json' }), 'silicon.json');
    const transfer = await fetch(ticket.upload.url, { method: 'POST', body });
    if (!transfer.ok) throw new Error(`Actual structure byte upload failed with ${transfer.status}.`);
    await json(`/api/phynite/v1/structures/${ticket.structure.id}`, 'PATCH', { name: structure.name, formula: 'Si', atomCount: 1, status: 'READY' });
    return ticket.structure.id;
  }, { project, structure });
  const graph = { version: 1, projectId: project, nodes: [{ id: 'silicon-input', kind: 'structure', name: structure.name, position: { x: 80, y: 80 }, configuration: { structure }, resources: [{ kind: 'structure', id: uploaded }] }], edges: [], groups: [] };
  const saved = await api(page, `/api/phynite/v1/projects/${project}/workflow`, 'PUT', { baseRevision: 0, workflow: graph });
  assert.deepEqual(saved.workflow.nodes[0].configuration.structure, structure);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await expect(page.locator('.workflow-canvas-area')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
  await page.getByRole('button', { name: 'Open editors', exact: true }).click();
  await expect(page.locator('.canvas-editors').getByRole('status')).toHaveText('Saved');
  await page.keyboard.press('Escape');
  await expect(page.locator('.canvas-editors')).toBeHidden();
  await page.screenshot({ path: join(output, 'desktop-project.png'), fullPage: true });
  const archive = await page.evaluate(async project => {
    async function request(path, method = 'GET', body, contentType = 'application/json') {
      const response = await fetch(path, { method, ...(body === undefined ? {} : { headers: { 'Content-Type': contentType }, body: contentType === 'application/json' ? JSON.stringify(body) : body }) });
      if (!response.ok) throw new Error(`Project archive ${method} failed with ${response.status}.`);
      return response;
    }
    const exported = await (await request(`/api/local/projects/${project}/export`, 'POST', {})).json();
    if (!exported.downloadUrl.startsWith('/api/local/')) throw new Error('Archive download must stay on the UI origin.');
    const blob = await (await request(exported.downloadUrl)).blob();
    const transfer = await (await request('/api/local/projects/imports', 'POST', { sizeBytes: blob.size, asCopy: true })).json();
    for (let offset = 0, part = 0; offset < blob.size; offset += transfer.partBytes, part++) {
      await request(`/api/local/projects/imports/${transfer.importId}/parts/${part}`, 'PUT', blob.slice(offset, offset + transfer.partBytes), 'application/octet-stream');
    }
    const imported = await (await request(`/api/local/projects/imports/${transfer.importId}/complete`, 'POST', {})).json();
    return { sizeBytes: blob.size, importedProjectId: imported.projectId };
  }, project);
  assert.ok(archive.sizeBytes > 0); assert.notEqual(archive.importedProjectId, project);
  const copy = await api(page, `/api/phynite/v1/projects/${archive.importedProjectId}/workflow`);
  assert.equal(copy.workflow.projectId, archive.importedProjectId);
  assert.deepEqual(copy.workflow.nodes[0].configuration.structure, structure);
  report.checkIds.push('project-import-export');
  report.checks.push('Desktop no-login UI; project created with UI; actual same-origin structure upload; workflow saved; real archive exported/imported as a copy.');
  const mobile = await contextFor(initial.origin, { width: 320, height: 640 });
  const mobilePage = await mobile.context.newPage();
  activePage = mobilePage;
  for (const path of ['/workspace', '/account/compute']) {
    await visit(mobilePage, initial.origin, path);
    if (path === '/workspace') {
      await mobilePage.getByRole('button', { name: 'Skip tour' }).click();
      await expect(mobilePage.getByRole('navigation', { name: 'Monitoring' }).getByRole('link')).toHaveCount(3);
      await mobilePage.getByRole('button', { name: 'Filter and sort' }).click();
      await expect(mobilePage.getByRole('menuitemradio', { name: /^Updated\b/ })).toBeChecked();
      await expect(mobilePage.getByRole('menuitem', { name: 'New project', exact: true })).toHaveCount(0);
      await mobilePage.keyboard.press('Escape');
      await expect(mobilePage.getByRole('button', { name: 'Filter and sort' })).toBeFocused();
      const create = mobilePage.getByRole('button', { name: 'New project', exact: true });
      await create.click();
      const form = mobilePage.getByRole('dialog', { name: 'New project', exact: true });
      await expect(form.getByRole('textbox', { name: 'Project name' })).toBeInViewport();
      await mobilePage.keyboard.press('Escape');
      await expect(form).toBeHidden();
      await expect(create).toBeFocused();
    }
    assert.ok(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `${path} must fit a mobile viewport.`);
    await mobilePage.screenshot({ path: join(output, path === '/workspace' ? 'mobile-workspace.png' : 'mobile-local.png'), fullPage: true });
    if (path === '/workspace') {
      await expect(mobilePage.locator('.lab-account-toggle')).toHaveCount(0);
      await expect(mobilePage.locator('.research-mobile-header .lab-local-connection-actions')).toHaveCount(0);
      await mobilePage.getByRole('button', { name: 'Open navigation', exact: true }).click();
      const action = mobilePage.locator('.lab-local-connection-actions:visible').getByRole('link', { name: 'Settings', exact: true }).first();
      await expect(action).toBeVisible();
      assert.ok(await action.evaluate(element => {
        const rect = element.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight
          && element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      }), 'Local settings must fit the mobile viewport and remain unobstructed.');
      await mobilePage.screenshot({ path: join(output, 'mobile-settings.png'), fullPage: true, animations: 'disabled' });
    } else {
      await expect(mobilePage.locator('.research-app-shell[data-settings="true"]')).toBeVisible();
      await expect(mobilePage.locator('.research-navigation')).toBeHidden();
      await expect(mobilePage.locator('.settings-local-navigation')).toHaveCount(0);
      await mobilePage.getByRole('button', { name: 'Open navigation', exact: true }).click();
      await expect(mobilePage.getByRole('link', { name: 'Compute', exact: true })).toBeVisible();
      await mobilePage.keyboard.press('Escape');
      await expect(mobilePage.locator('.research-navigation')).toBeHidden();
      await visit(mobilePage, initial.origin, '/account');
      await mobilePage.locator('section.settings-section').filter({ has: mobilePage.getByRole('heading', { name: 'Phynite Cloud', exact: true }) }).scrollIntoViewIfNeeded();
      assert.ok(await mobilePage.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Account settings must fit a mobile viewport.');
      await mobilePage.screenshot({ path: join(output, 'mobile-connections.png') });
    }
  }
  // Saved links to the old embedded composer must open a single Canvas.
  await mobilePage.goto(initial.origin + projectPath + '?layout=full&tab=tool%3Aai', { waitUntil: 'domcontentloaded' });
  const canvasTab = mobilePage.getByRole('navigation', { name: 'Project views' }).getByRole('button', { name: 'Canvas', exact: true });
  await expect(canvasTab).toHaveAttribute('aria-pressed', 'true');
  await expect(mobilePage.locator('.workflow-canvas-area')).toHaveAttribute('data-ready', 'true', { timeout: 20_000 });
  await expect(mobilePage.locator('.ai-composer-toolbar, .ai-overlay')).toHaveCount(0);
  await canvasTab.click();
  assert.ok(await canvasTab.evaluate(element => {
    const rect = element.getBoundingClientRect();
    return rect.width >= 70 && rect.left >= 0 && rect.right <= innerWidth
      && element.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
  }), 'Project tabs must retain usable width beside navigation and settings at 320px.');
  const add = mobilePage.locator('.canvas-actions').getByRole('button', { name: 'Add node', exact: true });
  await add.click();
  const picker = mobilePage.getByRole('dialog', { name: 'Add node', exact: true });
  const search = picker.getByRole('searchbox', { name: 'Find node', exact: true });
  await expect(search).toBeFocused();
  await expect(picker.locator('[data-picker-kind="scf"], [data-picker-kind="md"]')).toHaveCount(0);
  await search.fill('ST');
  await expect(picker.locator('[data-picker-kind]')).toHaveCount(1);
  await expect(picker.locator('[data-picker-kind="structure"]')).toBeInViewport();
  await mobilePage.keyboard.press('Escape');
  await expect(picker).toHaveCount(0);
  await mobilePage.screenshot({ path: join(output, 'mobile-project.png') });
  report.checkIds.push('ui-desktop-mobile');
  report.checks.push('Workspace, settings, project views and node search fit 320px. Legacy chat links open Canvas. Nodes requiring absent runtimes are hidden. No AI or sharing submissions and no external browser requests.');
  await verifyHpcDownloadUi(page, initial.origin, output);
  await verifyHpcDownloadUi(mobilePage, initial.origin, output, { width: 390, height: 844 });
  report.checkIds.push('hpc-download-layout');
  report.checks.push('Feature-branch Download/Simple/Manual/Run toolbar on desktop/mobile; grouped menu; distinct ZIP paths and visible result-fetch errors. Explicit synthetic UI fixtures; no solver execution.');
  assert.deepEqual(desktop.unexpectedWrites, []); assert.deepEqual(mobile.unexpectedWrites, []);
  assert.deepEqual(desktop.externalRequests, []); assert.deepEqual(mobile.externalRequests, []);
  await desktop.context.close(); await mobile.context.close();
  await stop();
  const research = await start();
  assert.equal(research.session.mode, 'local');
  assert.equal(research.session.authenticated, false);
  assert.equal(research.session.cloud.authenticated, false);
  assert.equal(research.session.cloud.research, true);
  assert.equal(research.session.cloud.configured, Boolean(manifest.cloud));
  assert.notEqual(research.session.user.id, owner, 'Research must use its own workspace identity.');
  const isolated = await contextFor(research.origin, { width: 1440, height: 900 });
  const researchPage = await isolated.context.newPage();
  activePage = researchPage;
  await verifyAccountEntry(researchPage, research.origin, research.session.cloud);
  // Use the real same-origin service, with neither session fixtures nor Google approval.
  const locked = await researchPage.evaluate(async () => {
    const projects = '/api/phynite/v1/projects';
    const read = await fetch(projects, { cache: 'no-store', redirect: 'error' });
    const write = await fetch(projects, { method: 'POST', redirect: 'error',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: 'Must reject before sign-in' }) });
    return [read.status, write.status];
  });
  assert.deepEqual(locked, [401, 401], 'Signed-out Research must reject project reads and writes.');
  const alias = await checked(process.execPath, [cli, 'status', '--research'], { env: childEnv }, 'research-status');
  assert.ok(alias.text.includes(research.origin), 'The --research alias must identify the default instance.');
  const rejected = await command(process.execPath,
    [cli, '--no-open', '--local', '--data-dir', join(home, '.phynite-lab-research')],
    { env: childEnv, timeout: 15000 }).finished;
  assert.ok(rejected.code > 0, 'The local profile must refuse to open an existing Research directory.');
  assert.deepEqual(isolated.externalRequests, []);
  assert.deepEqual(isolated.unexpectedWrites, []);
  await isolated.context.close();
  await stop();
  report.checkIds.push('research-workspace', 'default-research-login');
  report.checks.push('Default launch prints the active URL and opens a separate Research profile. Signed-out users see the welcome screen on launch, settings, login and registration. Project reads and writes return 401. No device approval or external browser requests.');
  const restarted = await start({ local: true });
  assert.equal(restarted.session.cloud.research, false);
  assert.equal(restarted.session.user.id, owner, 'Workspace identity must survive restart.');
  const fresh = await contextFor(restarted.origin, { width: 1440, height: 900 });
  const freshPage = await fresh.context.newPage();
  activePage = freshPage;
  await visit(freshPage, restarted.origin, '/workspace');
  await freshPage.getByRole('button', { name: 'Skip tour', exact: true }).click();
  await expect(freshPage.getByRole('button', { name: 'New project', exact: true })).toBeEnabled();
  const retained = await api(freshPage, `/api/phynite/v1/projects/${project}/workflow`);
  assert.deepEqual(retained.workflow, saved.workflow);
  assert.equal(retained.revision, saved.revision);
  const downloaded = await freshPage.evaluate(async id => {
    const metadata = await (await fetch(`/api/phynite/v1/structures/${id}`)).json();
    if (!metadata.downloadUrl.startsWith('/api/local-artifacts?')) throw new Error('Structure download escaped the same-origin artifact boundary.');
    const response = await fetch(metadata.downloadUrl); if (!response.ok) throw new Error('Saved structure download failed.');
    return response.json();
  }, uploaded);
  assert.deepEqual(downloaded, structure);
  assert.deepEqual(fresh.unexpectedWrites, []);
  assert.deepEqual(fresh.externalRequests, []);
  await fresh.context.close();
  report.checkIds.push('persistence-restart');
  report.checks.push('Fresh browser after real CLI stop/restart: stable workspace identity, workflow revision and exact structure bytes retained in SQLite/filesystem.');
  report.passed = true;
} catch (error) {
  try { await activePage?.screenshot({ path: join(output, 'failure.png'), fullPage: true }); } catch { /* Keep the original acceptance failure. */ }
  report.failure = error instanceof Error ? error.message : 'Unknown smoke failure';
  process.exitCode = 1;
} finally {
  await browser?.close();
  try { await stop(); } catch (error) { report.passed = false; report.shutdownFailure = error instanceof Error ? error.message : 'Shutdown failed'; process.exitCode = 1; }
  for (const name of ['desktop-workspace.png', 'desktop-local.png', 'desktop-connections.png', 'desktop-project.png', 'mobile-workspace.png', 'mobile-local.png', 'mobile-settings.png', 'mobile-connections.png', 'mobile-project.png', 'mobile-agents.png', 'desktop-hpc-editor.png', 'desktop-hpc-download.png', 'mobile-hpc-editor.png', 'mobile-hpc-download.png', 'failure.png', 'launcher.log']) {
    try { report.artifacts.push({ path: name, sha256: createHash('sha256').update(await readFile(join(output, name))).digest('hex') }); } catch { /* Failed acceptance may have no screenshot yet. */ }
  }
  await writeFile(join(output, 'report.json'), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
  const diagnostic = report.failure ? ` Failure: ${String(report.failure).slice(0, 500)}` : '';
  console.log(`${report.passed ? 'PASS' : 'FAIL'}: actual local npm distribution acceptance.${diagnostic} Evidence: ${output}`);
}
