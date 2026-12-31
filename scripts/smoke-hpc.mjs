/**
 * Use only an isolated desktop. Cluster responses stay inside the browser fixture.
 * node scripts/smoke-hpc.mjs --isolated PORT [--dark] [--webkit]
 */
import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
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

const checksum = '1b64d7a3'.repeat(8);
const profile = {
  id:'cluster-test',ownerId:'isolated',profileSha256:checksum,scheduler:'slurm',name:'Materials cluster',isDefault:true,
  connection:{host:'compute.example.invalid',port:22,username:'researcher',authKind:'agent'},
  storage:{scratchRoot:'/scratch/research',purgeWavefunctions:false},
  runtime:{environmentModules:['openmpi','lammps'],mpiLauncher:['mpiexec','-n','{ranks}'],pythonExecutable:'/opt/research/bin/python3'},
  defaults:{nodes:2,ranksPerNode:8,wallSeconds:3600,memoryMiBPerNode:8192,queue:'compute'},
};
let check;
const actions = [];
await page.route('**/*', async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname.startsWith('/api/local/cloud')) return route.fulfill({status:403,json:{error:'Offline fixture'}});
  if (!url.pathname.startsWith('/api/local/hpc/')) return route.continue();
  if (request.method() === 'GET' && url.pathname.endsWith('/hpc/ssh-hosts')) return route.fulfill({json:{hosts:[],partial:false}});
  if (request.method() === 'GET' && url.pathname.endsWith('/hpc/clusters')) {
    return route.fulfill({json:{clusters:[profile],probes:{},mdChecks:check?{[checksum]:check}:{}}});
  }
  if (request.method()==='POST' && url.pathname.endsWith('/clusters/cluster-test/qualify-md')) {
    actions.push(request.postDataJSON());
    check=actions.length===1
      ? {id:'check-test',state:'polling',jobNumber:'892',schedulerState:'PENDING',transfer:'pending',science:'pending'}
      : {...check,cancelRequested:true};
    return route.fulfill({status:202,json:{check}});
  }
  errors.push('Unexpected SSH operation. ' + url.pathname);
  return route.abort();
});
try {
  await page.goto(origin+'/workspace');
  await button('Continue without agents').click();
  await button('Skip tour').click();
  const open = async() => {
    if (page.url().includes('/account/compute')) await page.reload();
    else await page.goto(origin+'/account/compute#hpc-clusters');
    const summary = page.locator('.hpc-qualification summary');
    await expect(summary).toBeVisible();
    await expect(page.locator('#hpc-clusters')).toBeFocused();
    await summary.press('Enter');
    await page.locator('.hpc-qualification').scrollIntoViewIfNeeded();
  };
  await open();
  await expect(button('Submit test job')).toBeVisible();
  await expect(page.locator('.hpc-qualification')).toContainText('8 argon atoms');
  assert.deepEqual(actions,[]);
  await snap('qualification','.hpc-cluster-card');
  await button('Submit test job').click();
  await expect(button('Cancel check')).toBeVisible();
  await expect(page.locator('.hpc-qualification summary')).toContainText('PENDING');
  await button('Cancel check').click();
  await expect(button('Cancel check')).toBeDisabled();
  await expect(page.locator('.hpc-qualification summary')).toContainText('Stopping');
  assert.deepEqual(actions,[{action:'run-argon-10',profileSha256:checksum,previousId:''},
    {action:'cancel',profileSha256:checksum,previousId:'check-test'}]);
  check={...check,state:'reconcile',cancelRequested:false,message:'Review the saved scheduler receipt.'};
  await open();
  await expect(page.locator('.hpc-qualification summary')).toContainText('Review receipt');
  await expect(button('Submit test job')).toHaveCount(0);
  await expect(button('Check saved receipt')).toBeVisible();
  check={...check,state:'ready',message:'',schedulerState:'COMPLETED',transfer:'verified',science:'verified',lammpsVersion:'LAMMPS fixture',architecture:'aarch64'};
  await open();
  await expect(page.locator('.hpc-qualification summary')).toContainText('Verified');
  await snap('qualified','.hpc-cluster-card');
  await page.locator('.hpc-profile-info summary').click();
  await expect(page.locator('.hpc-checksum')).toHaveText(checksum);
  await page.locator('.hpc-discovery summary').click();
  await expect(button('Refresh')).toBeVisible();
  await snap('expanded','.hpc-cluster-card');
  await page.setViewportSize({width:390,height:844});
  await page.locator('.hpc-qualification').scrollIntoViewIfNeeded();
  await snap('mobile','.hpc-cluster-card');
  assert.equal(actions.length,2);
  assert.deepEqual(errors,[]);
  console.log('Verified isolated cluster disclosure, keyboard, guarded submission, cancellation, reconciliation and narrow layout.');
} catch(error) {
  if (dir) await page.screenshot({path:join(dir,'failure.png')});
  throw error;
} finally { await browser.close(); }
