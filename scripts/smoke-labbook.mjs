/**
 * Writes to a disposable local desktop only. No solver job, download or sync.
 * node scripts/smoke-labbook.mjs --isolated PORT [--dark] [--webkit]
 */
import assert from 'node:assert/strict';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, webkit, expect } from '@playwright/test';

const [flag, port, ...opts] = process.argv.slice(2);
assert(flag === '--isolated' && /^\d{1,5}$/.test(port) && +port > 0 && +port <= 65535 &&
  opts.every(option => ['--dark','--webkit'].includes(option)), 'Use --isolated PORT on a disposable desktop.');
const dark = opts.includes('--dark');
const origin = 'http://127.0.0.1:' + port;
const dir = process.env.PHYNITE_SMOKE_SCREENSHOTS;
if (dir) await mkdir(dir, {recursive:true});
const browser = await (opts.includes('--webkit') ? webkit : chromium).launch();
const context = await browser.newContext({
  locale:'en-US', viewport:{width:1420,height:850}, serviceWorkers:'block',
  colorScheme:dark ? 'dark' : 'light', reducedMotion:dark ? 'reduce' : 'no-preference',
});
const errors = [];
context.on('page', p => p.on('pageerror', e => errors.push(e.message)));
await context.addInitScript(mode => {
  if (location.hostname === '127.0.0.1' && window === top) localStorage.setItem('phynite-calculation-theme',mode);
}, dark ? 'dark' : 'light');
const page = await context.newPage();
page.setDefaultTimeout(12000);
const button = name => page.getByRole('button',{name,exact:true});
const snap = async (name, selector) => {
  await page.evaluate(() => document.fonts.ready);
  if (dir) await page.screenshot({path:join(dir,name+'.png'),animations:'disabled'});
  for (const target of ['html',selector]) {
    const overflow = await page.locator(target).first().evaluate(el=>el.scrollWidth-el.clientWidth);
    assert.ok(overflow<=1,name + ' ' + target + ' overflow: ' + overflow);
  }
};
async function local(path, data, method) {
  return page.evaluate(async ({path,data,method}) => {
    const response = await fetch(path, {method:method || (data ? 'POST':'GET'),
      headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
    if (!response.ok) throw Error('Test desktop operation failed with ' + response.status);
    return response.json();
  },{path,data,method});
}

const name = 'Silicon · cutoff convergence';
const title = 'Basis set convergence in silicon';
const body = [
  '## Research question',
  '',
  'How sensitive is the total energy per atom to the plane-wave cutoff in crystalline silicon?',
  '',
  '## Method',
  '',
  'Hold the cell, **PBE functional**, pseudopotential and sampling mesh fixed. For successive cutoffs, compare the energy difference per atom.',
  '',
  '$$',
  '\\Delta E_i = \\frac{\\left| E_i - E_{i-1} \\right|}{N_{\\mathrm{atoms}}}',
  '$$',
  '',
  'Use the same $k$-point mesh for each calculation. Check the full convergence series before choosing a cutoff.',
  '',
  '### Reference',
  '',
  '[Perdew, Burke & Ernzerhof (1996)](https://doi.org/10.1103/PhysRevLett.77.3865)',
].join('\n');
const thread = 'Which mesh should we use for the cutoff series?';
async function testNotes(id) {
  const url = origin + '/projects/' + id + '?tab=tool%3Anotes';
  await page.goto(url);
  await button('New note').click();
  const article = page.locator('.project-note:visible');
  const titleField = page.getByLabel('Note title',{exact:true});
  const source = page.getByLabel('Note source editor',{exact:true});
  await titleField.fill(title);
  await source.fill(body);
  await expect(article.locator('.note-status')).toHaveText('Saved');
  await expect(article.getByRole('button',{name:'v2'})).toBeVisible();
  await button('Preview').click();
  await expect(article.locator('.katex')).toHaveCount(2);
  await button('Done').click();
  await expect(article.getByRole('heading',{name:title})).toBeVisible();
  await article.getByLabel('Reply',{exact:true}).fill('Check the $k$-point sampling independently.');
  await button('Send comment').click();
  await expect(article.locator('.lab-activity .katex')).toHaveCount(1);
  await page.reload();
  await expect(article.locator('.katex')).toHaveCount(3);
  await expect(article.locator('.lab-activity li')).toHaveCount(3);
  await snap('note','.project-notes');
  await page.setViewportSize({width:390,height:844});
  await snap('note-mobile','.project-notes');
  await page.setViewportSize({width:1420,height:850});
  await page.locator('.note-controls summary').click();
  const [file] = await Promise.all([page.waitForEvent('download'),button('Download Markdown').click()]);
  assert.equal(await readFile(await file.path(),'utf8'),body);
  await button('Edit note').click();
  await button('Find in note').click();
  await page.getByRole('searchbox',{name:'Find in note'}).fill('PBE');
  await button('Find next').click();
  assert.equal(await source.evaluate(el=>el.value.slice(el.selectionStart,el.selectionEnd)),'PBE');
  await source.press('Escape');
  await snap('note-edit','.project-notes');
  const other = await context.newPage();
  await other.goto(url);
  await other.getByRole('button',{name:'Edit note',exact:true}).click();
  const otherText = other.getByLabel('Note source editor',{exact:true});
  // A denied clipboard action is independent of document persistence.
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{
    writeText:async()=>{throw new DOMException('Unavailable','NotAllowedError');},
  }}));
  await button('Copy local link').click();
  await expect(article.getByRole('alert')).toContainText('clipboard');
  await source.fill(body + '\n\nFirst editor');
  await expect(article.locator('.note-status')).toHaveText('Saved');
  await otherText.fill('Second editor');
  await expect(other.locator('.note-error').first()).toBeVisible({timeout:7000});
  await expect(otherText).toHaveValue('Second editor');
  await other.close({ runBeforeUnload:false });
  await page.reload();
  await expect(article).toContainText('First editor');
  await expect(article).not.toContainText('Second editor');
  const { notes } = await local('/api/notes/' + id);
  assert.equal(notes[0].revision,3);
  // A blocked browser cache must not block core autosave.
  await page.evaluate(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name, ...args) {
      if (name === 'phynite-project-notes') throw new DOMException('Storage disabled', 'SecurityError');
      return open.call(this,name,...args);
    };
  });
  await button('New note').click();
  await titleField.fill('Mesh validation');
  const formula = '$$\n\\sum_i w_i = 1\n$$';
  await source.fill(formula);
  await expect.poll(async () => (await local('/api/notes/' + id)).notes.find(n => n.name === 'Mesh validation')?.revision).toBe(2);
  await expect(article.locator('.note-status')).toHaveText('Saved');
  await expect(article.getByRole('alert')).toContainText('Browser recovery');
  await page.reload();
  await expect(article).toContainText('Mesh validation');
  await expect(article.locator('.katex')).toHaveCount(1);
  await page.goto(url + '&note=' + notes[0].id);
  await expect(article).toContainText('First editor');
}
async function testThread(id) {
  await page.goto(origin + '/workspace?view=labbook');
  await button('Add entry to Open').click();
  await page.getByLabel('Title',{exact:true}).fill(thread);
  await page.getByLabel('Notes',{exact:true}).fill('Compare the sampling error per atom for $\\Gamma$-centered meshes.');
  await page.getByLabel('Project',{exact:true}).selectOption(id);
  await button('Create entry').click();
  const card = page.locator('button.book-card').filter({hasText:thread}).first();
  await page.getByLabel('Filter by project').selectOption(id);
  await card.click();
  await button('Assign to me').click();
  await page.getByLabel('Status',{exact:true}).selectOption('progress');
  await expect(page.locator('.lab-activity')).toContainText('set status to In progress');
  await button('Edit entry').click();
  const field = page.getByLabel('Description',{exact:true});
  await field.fill('Keep $E_\\mathrm{cut}$ fixed and compare the energy differences per atom on successive meshes.');
  await expect(page.locator('.lab-entry-edit [role=status]')).toHaveText('Saved');
  await button('Done').click();
  await page.getByLabel('Reply',{exact:true}).fill('Does the $\\Gamma$ point need to be included?');
  await button('Send comment').click();
  await expect(page.locator('.book-sheet .katex')).toHaveCount(2);
  await snap('thread','.book-sheet-scroll');
  await page.setViewportSize({width:390,height:844});
  await snap('thread-mobile','.book-sheet-scroll');
  await button('Resolve').click();
  await expect(page.locator('.lab-activity')).toContainText('set status to Resolved');
  await button('Close').click();
  await page.reload();
  await page.getByLabel('Filter by project').selectOption(id);
  await card.click();
  await expect(page.locator('.lab-activity li')).toHaveCount(6);
  await expect(page.locator('.lab-activity li').last()).toContainText('Resolved');
  await button('Edit entry').click();
  const updated = 'Keep this $k$-point draft after closing.';
  await field.fill(updated);
  await button('Close').click();
  await expect(page.locator('.book-sheet[open]')).toHaveCount(0);
  await card.click();
  await expect(page.locator('.book-sheet article > .lab-prose')).toContainText('after closing.');
  await expect(page.locator('.lab-activity li')).toHaveCount(6);
  await button('Show earlier activity (1)').click();
  await expect(page.locator('.lab-activity li')).toHaveCount(7);
  await page.keyboard.press('Escape');
  await page.setViewportSize({width:1420,height:850});
}

async function testConnector(id) {
  const api = '/api/phynite/v1/projects/' + id + '/workflow';
  const graph = {version:1,projectId:id,groups:[],edges:[],nodes:[
    {id:'source',kind:'structure',name:'Crystal structure',position:{x:0,y:0},resources:[],configuration:{}},
  ]};
  await local(api,{workflow:graph,baseRevision:0},'PUT');
  let enabled=false;
  // Only the reported inventory is simulated. Tests never start a real installer.
  await page.route('**/api/local/runtime', async route => {
    const response = await route.fetch();
    const snapshot = await response.json();
    snapshot.runtime = { installed:{},availableComponents:['md','dft'],downloadAvailable:true,isolation:{available:true} };
    snapshot.capabilities = {solver:enabled?['qe']:[]};
    await route.fulfill({json:snapshot});
  });
  await page.route('**/api/local/runtime/tools/install', route => {
    assert.deepEqual(route.request().postDataJSON(),{tool:'qe'});
    enabled=true;
    return route.fulfill({json:{progress:{state:'downloading',tool:'qe',installationId:'test',totalBytes:100,downloadedBytes:20}}});
  });
  await page.route('**/api/local/runtime/tools/progress', route => route.fulfill({json:{state:'complete',tool:'qe'}}));
  await page.goto(origin+'/projects/'+id+'?tab=canvas');
  const handle = page.locator('.workflow-module-node [aria-label="structure output · right"]');
  await expect(handle).toBeVisible();
  await expect(page.locator('.workflow-canvas-loading')).toHaveCount(0);
  const point = await handle.boundingBox();
  const x=point.x+point.width/2,y=point.y+point.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x+155,y-100,{steps:14});
  await page.mouse.up();
  await expect(page.locator('.workflow-notice')).toHaveCount(0);
  const picker = page.locator('.workflow-picker');
  await expect(picker).toBeVisible();
  const install = picker.locator('[data-picker-kind=install]').filter({hasText:'Quantum ESPRESSO'});
  await expect(install).toBeVisible();
  await snap('connect','.workflow-picker');
  await install.click();
  await picker.locator('[data-picker-kind=scf]').click();
  await expect(page.locator('.workflow-module-node')).toHaveCount(2);
  await expect(page.locator('.react-flow__edge')).toHaveCount(1);
  await expect.poll(async()=> (await local(api)).workflow.edges[0]?.port).toBe('structure');
  await snap('connected','.project-workflow');
}
try {
  await page.goto(origin+'/workspace');
  await button('Continue without agents').click();
  await expect(page.locator('.pl-tour .pl-spot')).toBeVisible();
  await expect(page.locator('.pl-pause,.pl-progress i,.lab-account-sidebar-chevron')).toHaveCount(0);
  await snap('tour','.pl-tour');
  await button('Skip tour').click();
  const runtime = await local('/api/local/runtime');
  assert.equal(runtime.mode,'local');
  assert.ok(!runtime.cloud?.authenticated);
  const {project} = await local('/api/phynite/v1/projects',{name});
  const projectPreloads = [];
  const record = req => {
    const url = new URL(req.url());
    if (url.pathname.startsWith('/projects/') && url.searchParams.has('_rsc')) projectPreloads.push(url.pathname);
  };
  page.on('request',record);
  await page.reload();
  const projectLink = page.locator('tr a[href="/projects/'+project.id+'"]');
  await expect(projectLink).toBeVisible();
  await projectLink.hover();
  await page.evaluate(() => document.fonts.ready);
  await page.locator('[data-tour="labbook"]').first().click();
  await expect(button('Add entry to Open')).toBeVisible();
  page.off('request',record);
  assert.deepEqual(projectPreloads,[], 'Opening Labbook should not fetch unrelated project routes');
  await testNotes(project.id);
  await testThread(project.id);
  await testConnector(project.id);
  assert.deepEqual(errors,[]);
  console.log('Passed: note autosave, conflict, comments, Markdown, LaTeX, thread activity, tour and connection picker.');
} catch (error) {
  if (dir) await page.screenshot({path:join(dir,'failure.png'),animations:'disabled'});
  throw error;
} finally { await browser.close(); }
