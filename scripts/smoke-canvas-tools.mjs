import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
// Creates a project. Only point this at a disposable local core and browser profile.
const [flag, appPort, studioPort] = process.argv.slice(2);
assert(flag === '--isolated' && /^\d{1,5}$/.test(appPort) && (!studioPort || /^\d{1,5}$/.test(studioPort)),
  'Usage: node scripts/smoke-canvas-tools.mjs --isolated <disposable-app-port> [local-studio-port]');
const base = 'http://127.0.0.1:' + appPort;
const portal = studioPort && 'http://127.0.0.1:' + studioPort;
const screenshots = process.env.PHYNITE_SMOKE_SCREENSHOTS;
if (screenshots) await mkdir(screenshots, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport:{width:1190,height:782}, locale:'en-US', colorScheme:'dark' });

const name='SDK smoke '+Date.now();
const errors=[];
page.setDefaultTimeout(8400);
page.on('pageerror', e=>errors.push(e.message));
await page.route('**/*', route => {
  const origin = new URL(route.request().url()).origin;
  return origin === base || origin === portal ? route.continue() : route.abort();
});
const button=(name)=>page.getByRole('button',{name,exact:true}).first();
const snap = async name => {
  if (!screenshots) return;
  await page.waitForTimeout(360);
  await page.screenshot({path:join(screenshots, 'preview-'+name+'.png')});
};
async function download(action) {
  const wait = page.waitForEvent('download');
  await button(action).click();
  return readFile(await (await wait).path());
}
try {
  let file = await readFile('examples/tools/energy-window.json');
  if (portal) {
    await page.goto(portal + '/studio');
    file = await download('Export JSON');
    const checksum = (await download('SHA-256')).toString().split(' ')[0];
    assert.equal(checksum, createHash('sha256').update(file).digest('hex'));
  }
  const digest = createHash('sha256').update(file).digest('hex');
  await page.addInitScript(()=>localStorage.setItem('phynite-calculation-theme','dark'));
  await page.goto(base+'/workspace');
  await button('Skip tour').click();
  await page.goto(base+'/workspace?view=modules');
  assert.equal(await page.getByRole('button',{name:'Import JSON'}).count(),0);
  await button('Installed').click();
  await button('Installed tool options').click();
  await button('Import JSON').click();
  await page.locator('dialog.lt-list input[type=file]').setInputFiles({name:'energy-window.json',mimeType:'application/json',buffer:file});
  await page.getByText('SHA-256 '+digest).waitFor();
  await button('Install and enable').click();
  const listing = page.locator('dialog.lt-list article.lt-entry');
  await listing.getByRole('button',{name:'Disable',exact:true}).click();
  assert.equal(await listing.getByText('Use tool').count(),0);
  await listing.getByRole('button',{name:'Enable',exact:true}).click();
  await button('Use tool').click();
  const toggle = page.locator('dialog.lt-list').getByRole('switch');
  await toggle.uncheck();
  assert.equal(await page.locator('dialog.lt-list').getByText(/Tolerance/).count(),0);
  await toggle.check();
  await page.locator('dialog .lt-run > input[type=text]').fill('0.125');
  await button('Run locally').click();
  await page.getByText('125 meV',{exact:true}).waitFor();
  const local = JSON.parse((await download('Save run with input')).toString());
  assert.equal(local.steps[0].sha256, digest);
  assert.equal(local.steps[0].value, '125');
  await snap('sdk-installed');
  await button('Done').click();
  await page.goto(base+'/workspace?create=1');
  await page.locator('dialog[open]').getByLabel('Project name').fill(name);
  await button('Create project').click();
  await page.waitForURL(/projects\//);
  await page.locator('.workflow-canvas-area[data-ready=true]').waitFor();
  await button('Add node').click();
  await page.locator('[data-picker-kind=tool]').first().click();
  const node=page.locator('.workflow-module-node[data-kind=tool]').first();
  await node.dblclick();
  await page.locator('.lt-editor input[type=text]').first().fill('0.125');
  await page.locator('.lt-editor select').selectOption('eV');
  await page.locator('.lt-editor').getByRole('button',{name:'Save',exact:true}).click();
  await page.locator('.lt-editor').getByRole('button',{name:'Review run'}).click();
  await button('Start run').click();
  await page.locator('.lt-editor output').getByText('0.125 eV',{exact:true}).waitFor();
  await page.locator('dialog.workflow-run-plan').waitFor({state:'hidden'});
  assert.equal(await page.locator('.workflow-run-history').count(),0);
  const exported = JSON.parse((await download('Export result')).toString());
  assert.equal(exported.result.manifestSha256, digest);
  assert.equal(exported.result.value, local.steps[0].value);
  assert.equal(exported.source, file.toString());
  await snap('sdk-canvas');
  await page.reload();
  await page.locator('.lt-editor output').getByText('0.125 eV',{exact:true}).waitFor();
  await page.setViewportSize({width:390,height:800});
  await snap('sdk-mobile');
  const editor=page.locator('.lt-editor');
  assert(await editor.evaluate(el=>el.scrollWidth<=el.clientWidth));
  await editor.locator('input[type=text]').first().fill('0.126');
  await editor.getByRole('button',{name:'Save',exact:true}).click();
  await editor.getByText('Inputs have changed since this run.').waitFor();
  assert.deepEqual(errors,[]);
  console.log('Tool import, local runner, Canvas configuration, execution and reopening passed.');
} catch (error) {
  await snap('sdk-issue');
  throw error;
} finally { await browser.close(); }
