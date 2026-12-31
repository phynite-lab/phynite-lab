/** Exercise the desktop shell in a fresh browser with all API traffic intercepted. */
import assert from 'node:assert/strict';
import { chromium } from 'playwright';

const port = Number(process.argv[2] || 3001);
assert(Number.isInteger(port) && port > 0 && port <= 65535);
const origin = 'http://127.0.0.1:' + port;
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1150, height: 724 }, locale: 'en-US', serviceWorkers: 'block' });
const errors = [];
page.on('pageerror', error => errors.push(error.message));
page.setDefaultTimeout(10000);

let revision = 0, docked = true, mode = 'empty', fail = false;
let scans = 0;
const run = {
  id: 'fixture-1', name: 'Silicon convergence', calculationType: 'SCF', status: 'COMPLETED',
  computeTarget: 'personal', createdAt: '2026-10-25T02:11:00Z', startedAt: '2026-10-25T02:12:00Z',
  completedAt: '2026-10-25T02:17:00Z', computeSeconds: 260, chargedQuanta: 0, refundedQuanta: 0,
  effectiveVcpus: 4, effectiveMemoryMiB: 4096,
};
const usage = () => {
  const count = mode === 'empty' ? 0 : 1;
  return {
    measuredAt: '2026-10-25T03:00:00Z', recentRuns: count ? [run] : [],
    compute: mode === 'partial' ? {
      wallSeconds: 300, allocatedCpuSeconds: 0, last30DaysSeconds: 300, personalSeconds: 300,
      measuredRuns: 1, unmeasuredRuns: 1, unmeasuredCpuRuns: 2,
      reportedSolverSeconds: 0, reportedSolverRuns: 0, totalRuns: 2, completedRuns: 2, activeRuns: 0,
    } : {
      wallSeconds: 300 * count, allocatedCpuSeconds: 1200 * count, last30DaysSeconds: 300 * count,
      personalSeconds: 300 * count, measuredRuns: count, unmeasuredRuns: 0, unmeasuredCpuRuns: 0,
      reportedSolverSeconds: 260 * count, reportedSolverRuns: count, totalRuns: count, completedRuns: count, activeRuns: 0,
    },
    storage: {
      bytes: 5e6 * count, objects: count * 3, complete: mode !== 'partial', scope: 'current-objects',
      categories: { structures: 1e6 * count, calculations: 4e6 * count, trajectories: 0, other: 0 },
      researchQuotaBytes: 1e9, researchRetainedBytes: 0,
    },
  };
};
const cloud = { authenticated: false, research: false };
await page.route('**/*', route => {
  const request = route.request();
  const { pathname, origin: target, searchParams } = new URL(request.url());
  if (target !== origin) return route.abort();
  if (!pathname.startsWith('/api/')) return request.method() === 'GET' ? route.continue() : route.abort();
  const reply = (json, status = 200) => route.fulfill({ json, status });
  switch (pathname) {
    case '/api/auth/session': return reply({ mode: 'local', user: { id: 'fixture' }, cloud });
    case '/api/local/cloud': return reply(cloud);
    case '/api/local/runtime': return reply({
      identity: { workspaceId: 'fixture' }, capabilities: { solver: [] },
      runtime: { installed: {}, availableComponents: [], requirements: {}, progress: { state: 'idle' } },
    });
    case '/api/phynite/v1/projects': return reply({ projects: [] });
    case '/api/phynite/v1/projects/fixture': return reply({ project: {
      id: 'fixture', name: 'Fixture project', description: '', createdAt: run.createdAt, updatedAt: run.createdAt, lastOpenedAt: run.createdAt,
    } });
    case '/api/phynite/v1/projects/fixture/workflow': return reply({
      revision: 1, workflow: { version: 1, projectId: 'fixture', nodes: [], edges: [], groups: [] },
    });
    case '/api/phynite/v1/projects/fixture/workflow/runs': return reply({ runs: [] });
    case '/api/phynite/v1/workspace': return reply({ workspace: null, revision: 0 });
    case '/api/phynite/v1/navigation-preferences/v2':
      if (request.method() === 'PUT') { docked = request.postDataJSON().preferences.sidebarDocked; revision++; }
      return reply({ preferences: { version: 2, pinnedProjectIds: [], sidebarDocked: docked }, revision });
    case '/api/phynite/v1/account': return reply({ account: { limits: { researchBytes: 1e9 }, computer: { status: 'offline' }, quanta: { balance: 0, usedThisMonth: 0, usdPerQuanta: 1 } } });
    case '/api/phynite/v1/account/usage':
      if (searchParams.get('scope') !== 'compute') scans++;
      return fail ? reply({ error: 'Fixture offline' }, 503) : reply({ usage: usage() });
    case '/api/phynite/v1/account/calculations': return reply({ runs: [run], total: 1, nextCursor: null });
    default: return reply({}, 404);
  }
});

const screenshot = async name => {
  if (process.env.PHYNITE_SMOKE_SCREENSHOTS) await page.screenshot({
    path: process.env.PHYNITE_SMOKE_SCREENSHOTS + '/' + name + '.png', animations: 'disabled',
  });
};
const open = path => page.goto(origin + path, { waitUntil: 'domcontentloaded' });
const opener = page.getByRole('button', { name: 'Expand navigation sidebar' });
const checkOpener = async () => {
  await opener.waitFor();
  assert.equal(await opener.count(), 1);
  assert.deepEqual(await opener.boundingBox(), { x: 14, y: 12, width: 28, height: 28 });
  assert.equal(await opener.locator('svg').getAttribute('width'), '15');
};
const resizer = page.locator('.research-sidebar-resizer');
const refresh = () => page.getByRole('button', { name: 'Refresh', exact: true }).click();
const noOverflow = async () => assert.deepEqual(await page.evaluate(() =>
  Array.from(document.querySelectorAll('html,.research-app-content,.settings-page,.settings-group')).filter(
    el => el.scrollWidth > el.clientWidth + 1,
  ).map(el => el.className)), []);
try {
  await open('/workspace');
  await page.getByText('Skip tour').click();
  await page.locator('.p6-empty').waitFor();
  await resizer.hover();
  const initialWidth = Number(await resizer.getAttribute('aria-valuenow'));
  const handle = await resizer.boundingBox();
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 36, handle.y + handle.height / 2, { steps: 6 });
  await page.mouse.up();
  const resized = Number(await resizer.getAttribute('aria-valuenow'));
  assert.ok(resized > initialWidth + 30 && resized < initialWidth + 42);
  await page.reload();
  await page.locator('.p6-empty').waitFor();
  assert.equal(Number(await resizer.getAttribute('aria-valuenow')), resized);
  await resizer.press('ArrowLeft');
  assert.equal(Number(await resizer.getAttribute('aria-valuenow')), resized - 8);
  await resizer.click();
  await checkOpener();
  await opener.hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.v6-expand-pane')).opacity === '1');
  assert.equal(await page.locator('.research-app-shell').getAttribute('data-preview'), 'false');
  await screenshot('sidebar-hover');
  await page.mouse.move(0, 130);
  await page.locator('.research-app-shell[data-preview=true]').waitFor();
  await page.mouse.move(570, 400);
  await checkOpener();
  await opener.click();
  await page.locator('.research-app-shell[data-docked=true]').waitFor();
  await page.keyboard.press('[');
  await checkOpener();
  await page.reload();
  await checkOpener();
  for (const view of ['runs', 'compute', 'materials', 'labbook', 'modules', 'modules&module=qe']) {
    await open('/workspace?view=' + view);
    await checkOpener();
  }
  mode = 'populated';
  await open('/workspace?view=runs');
  await page.getByRole('button', { name: /Open run Silicon convergence/ }).click();
  await page.getByText('Run activity', { exact: true }).waitFor();
  await checkOpener();
  assert.ok((await page.locator('.ra-back').boundingBox()).x >= 46, 'Run breadcrumb must clear the opener');
  await screenshot('run-detail');
  await page.setViewportSize({ width: 390, height: 780 });
  await noOverflow();
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1150, height: 724 });
  await checkOpener();
  mode = 'empty';
  await open('/projects/fixture');
  await page.locator('.canvas-project').waitFor();
  await checkOpener();
  const projectButton = await page.locator('.canvas-project').boundingBox();
  assert.ok(projectButton.x >= 46, 'Canvas project name must clear the opener');
  await screenshot('canvas');
  const before = scans;
  await open('/account/usage');
  await checkOpener();
  await page.getByText('No runs recorded yet.', { exact: true }).waitFor();
  assert.equal(await page.locator('.receipt-table,.resource-totals').count(), 0);
  mode = 'populated';
  await refresh();
  const receipt = page.locator('.receipt-entry button');
  await receipt.click();
  await page.getByText('Refund', { exact: true }).waitFor();
  assert.equal(await receipt.getAttribute('aria-expanded'), 'true');
  await screenshot('usage');
  await receipt.press('Enter');
  assert.equal(await receipt.getAttribute('aria-expanded'), 'false');
  assert.equal(scans, before, 'The usage page must never scan storage');
  await page.setViewportSize({ width: 390, height: 780 });
  await receipt.click();
  await noOverflow();
  assert.ok((await page.locator('.receipt-table thead th:last-child').boundingBox()).width > 90);
  await screenshot('usage-mobile');
  await page.setViewportSize({ width: 1150, height: 724 });
  mode = 'partial';
  await refresh();
  await page.getByText(/Some timing or CPU records are missing/).waitFor();
  const totals = page.locator('.resource-totals dd');
  assert.deepEqual(await totals.allTextContents(), ['≥ 5 min', '—', '—', '0']);
  fail = true;
  await refresh();
  await page.getByText(/Refresh failed/).waitFor();
  assert.deepEqual(await totals.allTextContents(), ['≥ 5 min', '—', '—', '0']);
  await open('/account/usage');
  await page.getByText('Fixture offline').waitFor();
  assert.equal(await totals.count(), 0);
  fail = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText(/Some timing or CPU records are missing/).waitFor();
  assert.equal(scans, before);
  await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'dark' });
  await page.addInitScript(() => localStorage.setItem('phynite-calculation-theme', 'dark'));
  mode = 'empty';
  await open('/account/storage');
  await checkOpener();
  await page.getByText('No project files yet.', { exact: true }).waitFor();
  assert.equal(await page.locator('.resource-breakdown,.resource-segments').count(), 0);
  await page.getByText('Import archive', { exact: true }).waitFor();
  assert.equal(await page.locator('.resource-disclosure').getAttribute('open'), null);
  await screenshot('storage-empty');
  mode = 'populated';
  await refresh();
  const structures = page.locator('.resource-segments [data-category=structures]');
  await structures.hover();
  await page.locator('#workspace-hint').getByText(/Structures.*1 MB.*20%/).waitFor();
  assert.equal(await page.locator('.resource-breakdown li').count(), 2);
  assert.equal(await page.locator('.resource-capacity').getByText('Account quota').count(), 0);
  await screenshot('storage');
  await page.mouse.move(540, 600);
  await page.locator('#workspace-hint').waitFor({ state: 'hidden' });
  await screenshot('storage-graph');
  await page.getByRole('button', { name: 'Refresh', exact: true }).press('Tab');
  assert.ok(await structures.evaluate(element => element.matches(':focus-visible')));
  await page.locator('#workspace-hint').getByText(/Structures.*1 MB.*20%/).waitFor();
  const measurement = page.locator('.resource-disclosure summary');
  await measurement.press('Enter');
  await page.locator('.resource-disclosure[open]').waitFor();
  await measurement.press('Enter');
  await page.evaluate(() => window.dispatchEvent(new Event('phynite:usage-change')));
  await page.getByText('May have changed').waitFor();
  mode = 'partial';
  await refresh();
  await page.getByText('≥ 5 MB').waitFor();
  fail = true;
  await refresh();
  await page.getByText(/Refresh failed/).waitFor();
  assert.equal(await page.locator('.resource-segments').count(), 1);
  await open('/account/storage');
  await page.getByText('Fixture offline').waitFor();
  assert.equal(await page.locator('.resource-storage').count(), 0);
  fail = false;
  await page.getByRole('button', { name: 'Retry', exact: true }).click();
  await page.getByText('≥ 5 MB').waitFor();
  await open('/workspace');
  await opener.click();
  await page.getByRole('button', { name: 'Workspace resources' }).click();
  await page.locator('.workspace-resource-overview .resource-segments').waitFor();
  await page.locator('.workspace-resource-overview .resource-totals').waitFor();
  assert.equal(await page.locator('.workspace-resource-overview').getByText('Account balance available').count(), 0);
  await screenshot('resources-panel');
  await page.keyboard.press('Escape');
  await open('/account/storage');
  await page.getByText('≥ 5 MB').waitFor();
  await page.setViewportSize({ width: 390, height: 780 });
  await noOverflow();
  await screenshot('storage-mobile');
  await open('/workspace');
  await page.locator('.p6-empty').waitFor();
  assert.equal(await page.locator('.research-mobile-header .lab-local-connection-actions,.v6-expand:visible').count(), 0);
  await page.getByRole('button', { name: 'Open navigation', exact: true }).click();
  await page.getByRole('link', { name: 'Settings', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  assert.deepEqual(errors, []);
  console.log('Workspace navigation and resource checks passed.');
} catch (error) {
  await screenshot('failure');
  console.error(page.url(), errors, (await page.locator('body').innerText()).slice(0, 620));
  throw error;
} finally {
  await browser.close();
}
