/** Run against the local dev server. Browser API calls use in-memory fixtures only. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const port = Number(process.argv[2] || 3001);
assert(Number.isInteger(port) && port > 0 && port <= 65535);
const origin = 'http://127.0.0.1:' + port;

async function check(browser, dark) {
  const page = await browser.newPage({
    viewport: { width: 1150, height: 724 }, locale: 'en-US', serviceWorkers: 'block',
    colorScheme: dark ? 'dark' : 'light', reducedMotion: dark ? 'reduce' : 'no-preference',
  });
  page.setDefaultTimeout(15000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(theme => localStorage.setItem('phynite-calculation-theme', theme), dark ? 'dark' : 'light');
  let installs = 0, stops = 0, state = 'idle', tool = 'qe';
  const progress = () => ({
    tool, component: tool === 'btp' ? 'transport' : 'dft', installationId: String(installs).padStart(32, '0'), state,
    downloadedBytes: 185000000, totalBytes: 500000000, error: state === 'failed' ? 'Checksum mismatch' : undefined,
  });
  await page.route('**/*', route => {
    const request = route.request();
    const { pathname, origin: target } = new URL(request.url());
    if (target !== origin) return route.abort();
    if (!pathname.startsWith('/api/')) return request.method() === 'GET' ? route.continue() : route.abort();
    const respond = (json, status = 200) => route.fulfill({ json, status });
    const cloud = { authenticated: false, research: false };
    switch (pathname) {
      case '/api/auth/session': return respond({ mode: 'local', user: { id: 'fixture' }, cloud });
      case '/api/phynite/v1/projects': return respond({ projects: [] });
      case '/api/phynite/v1/workspace': return respond({ workspace: null, revision: 0 });
      case '/api/local/cloud': return respond(cloud);
      case '/api/local/runtime/tools/install':
        assert.deepEqual(request.postDataJSON(), { tool });
        installs++;
        state = 'downloading';
        return respond({ accepted: true, progress: progress() }, 202);
      case '/api/local/runtime/tools/cancel':
        assert.equal(request.postDataJSON().installationId, progress().installationId);
        stops++;
        state = 'cancelled';
        return respond({ accepted: true, progress: progress() }, 202);
      case '/api/local/runtime/tools/progress': return respond(progress());
      case '/api/local/runtime': {
        const installed = tool === 'btp' || state === 'complete';
        const library = { totalElements: 85, installed, downloadBytes: 50000000 };
        return respond({
          identity: { workspaceId: 'fixture' }, capabilities: { solver: installed ? ['qe'] : [] },
          pseudopotentials: { libraries: { efficiency: library, precision: library }, progress: { state: 'idle' } },
          runtime: { installed: {}, downloadAvailable: true, availableComponents: ['dft', 'md', 'transport'], progress: progress(),
            isolation: { available: true }, transportAvailable: tool === 'btp' && state === 'complete',
            requirements: { transport: { compatible: true, downloadBytes: 31000000 }, dft: { compatible: true, downloadBytes: 400000000 }, md: { compatible: true, downloadBytes: 300000000 } } },
        });
      }
      default: return respond({}, 404);
    }
  });
  await page.goto(origin + '/workspace');
  await page.getByText('Skip tour').click();
  const empty = page.locator('.p6-empty');
  await empty.waitFor();
  assert.equal(await empty.locator('button').count(), 1);
  const hint = page.locator('#workspace-hint');
  await page.locator('[data-sidebar-search]').hover();
  await hint.getByText('Search', { exact: true }).waitFor();
  await page.locator('.research-sidebar-resizer').hover();
  await hint.getByText('Drag to resize', { exact: true }).waitFor();
  assert.equal(await hint.locator('kbd').textContent(), '[');
  await page.keyboard.press('Escape');
  await hint.waitFor({ state: 'hidden' });
  await page.goto(origin + '/workspace?view=materials');
  await empty.getByText('No structures yet').waitFor();
  assert.equal(await page.locator('.mat-search').count(), 0);
  const rect = await empty.boundingBox(), heading = await empty.locator('h2').boundingBox();
  assert.ok(Math.abs(rect.x + rect.width / 2 - heading.x - heading.width / 2) < 2 && heading.y > 200);
  await empty.getByText('New project', { exact: true }).click();
  await page.locator('dialog[open]').getByLabel('Project name').waitFor();
  await page.keyboard.press('Escape');

  await page.goto(origin + '/workspace?view=modules');
  const install = page.getByRole('button', { name: 'Install Quantum ESPRESSO' });
  const ring = page.getByRole('progressbar', { name: 'Tool installation' });
  const transfer = page.getByText('Downloading 37%');
  await install.click();
  await transfer.waitFor();
  assert.equal(await ring.getAttribute('aria-valuenow'), '37');
  assert.equal((await ring.boundingBox()).width, 28);
  await page.reload();
  await transfer.waitFor();
  assert.equal(installs, 1);
  await page.setViewportSize({ width: 390, height: 800 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  const stop = page.getByRole('button', { name: 'Stop download' });
  await stop.click();
  await page.getByText('Stopped', { exact: true }).waitFor();
  assert.equal(stops, 1);
  await install.click();
  await transfer.waitFor();
  state = 'verifying';
  await page.getByText('Verifying…').waitFor();
  assert.equal(await ring.getAttribute('aria-valuenow'), null);
  assert.equal(await stop.count(), 0);
  if (dark) assert.equal(await ring.evaluate(el => getComputedStyle(el).animationName), 'none');
  state = 'failed';
  await page.getByText('Checksum mismatch').waitFor();
  await page.getByRole('button', { name: 'Retry Quantum ESPRESSO' }).click();
  await transfer.waitFor();
  state = 'complete';
  await page.locator('.rm-entry').filter({ hasText: 'Quantum ESPRESSO' }).getByText('Ready').waitFor();
  assert.equal(installs, 3);
  const entry = page.locator('.rm-entry').filter({ hasText: 'BoltzTraP2' });
  await entry.getByText('31 MB', { exact: true }).waitFor();
  tool = 'btp';
  await entry.getByRole('button', { name: 'Install BoltzTraP2' }).click();
  await entry.getByText('Downloading 37%').waitFor();
  assert.equal(await entry.getByRole('progressbar').getAttribute('aria-valuenow'), '37');
  await stop.click();
  await entry.getByText('Stopped', { exact: true }).waitFor();
  assert.equal(stops, 2);
  await entry.getByRole('button', { name: 'Install BoltzTraP2' }).click();
  await transfer.waitFor();
  state = 'complete';
  await entry.getByText('Ready', { exact: true }).waitFor();
  assert.equal(installs, 5);
  assert.deepEqual(errors, []);
  await page.close();
}

const browser = await chromium.launch();
try {
  for (const dark of [false, true]) await check(browser, dark);
  console.log('Workspace and tool installation smoke checks passed in both themes.');
} finally { await browser.close(); }
