/**
 * Use only a disposable offline desktop. Writes one project per tested axis and two Labbook entries.
 * --run-local executes 2 small QE and 3 short MD jobs. Add one axis ID
 * or all to qualify supported axes (30 QE + 5 MD jobs across 17 projects).
 * --agent checks MCP on a scratch desktop (set PHYNITE_SMOKE_DATA to its data dir) with three MD jobs.
 * --replicate uses a generated fixture PDF and the three real local MD replicas.
 * --automate all exercises bounded desktop approval and measurement parity with 39 QE and 5 MD jobs.
 * node --experimental-strip-types scripts/smoke-research-workbench.mjs --isolated PORT [--run-local [axis|all]]
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { studyParameters } from '../lib/workflow-parameter-study.ts';
import { isMdParameter } from '../lib/md-parameter-study.ts';
import { createSimulationComponentInstance as stage } from '../lib/md-simulation-types.ts';

const [flag,port,mode,requested,...rest] = process.argv.slice(2);
const replicate = mode==='--replicate';
const agent = mode==='--agent';
const scope = replicate || agent ? 'velocity-seed' : requested;
assert(flag === '--isolated' && /^\d{1,5}$/.test(port) && Number(port) > 0 && Number(port) <= 65535 &&
  (!mode || mode === '--run-local' || mode === '--automate' || (replicate || agent) && !requested) && (!scope || (mode && (scope === 'all' || studyParameters.some(row=>row.id===scope)))) && !rest.length, 'Use --isolated PORT on a disposable workspace.');
const origin = 'http://127.0.0.1:' + port;
const dataDir = process.env.PHYNITE_SMOKE_DATA;
if(agent) {
  assert.ok(dataDir, 'Use a disposable offline desktop and set PHYNITE_SMOKE_DATA.');
  assert.equal(JSON.parse(await readFile(join(dataDir,'core-service.json'),'utf8')).uiOrigin, origin);
}
const images = process.env.PHYNITE_SMOKE_SCREENSHOTS;
if (images) await mkdir(images,{recursive:true});
const browser = await chromium.launch();
const page = await browser.newPage({locale:'en-US',viewport:{width:1290,height:790},serviceWorkers:'block'});
if(process.env.PHYNITE_SMOKE_DARK) {
  await page.addInitScript(()=>localStorage.setItem('phynite-calculation-theme','dark'));
  await page.emulateMedia({colorScheme:'dark',reducedMotion:'reduce'});
}
const errors = [];
page.on('pageerror',error => errors.push(error.message));
page.setDefaultTimeout(15000);
const button = name => page.getByRole('button',{name,exact:true});
const snap = async name => {
  await page.evaluate(() => document.fonts.ready);
  if (images) await page.screenshot({path:join(images,name + '.png'),animations:'disabled'});
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth + 1));
};
const download = async name => {
  const [file] = await Promise.all([page.waitForEvent('download'),button(name).click()]);
  return readFile(await file.path(),'utf8');
};

const paper = {
  source:'Crossref', year:1996, title:'Generalized Gradient Approximation Made Simple',
  authors:['John P. Perdew','Kieron Burke','Matthias Ernzerhof'],doi:'10.1103/PhysRevLett.77.3865',
  url:'https://doi.org/10.1103/PhysRevLett.77.3865',evidence:'metadata',retrievedAt:'2026-12-31T00:00:00Z',
};
const preprint = {
  source:'arXiv', year:2026, title:'Pinned preprint fixture',
  authors:['Test Author'], url:'https://arxiv.org/abs/2601.12345v3',evidence:'abstract',
  abstract:'Fixture abstract only.',retrievedAt:'2026-12-31T00:00:00Z',
};
await page.route('**/*',async route => {
  const request = route.request(), url = new URL(request.url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname === '/api/local/literature') {
    const query = request.postDataJSON();
    assert.equal(query.public,true);
    let hit = paper;
    if(query.query === '2601.12345v3') {
      assert.deepEqual(query,{public:true,query:'2601.12345v3',graph:false,excerpts:false});
      hit = preprint;
    } else assert.equal(query.query.toLowerCase(),paper.doi.toLowerCase());
    return route.fulfill({json:{kind:'paper',paper:hit,references:[],citations:[],oaSections:[],warnings:[]}});
  }
  if (url.pathname.startsWith('/api/local/cloud')) return route.fulfill({json:{error:'Offline fixture'},status:403});
  return route.continue();
});
async function local(path,payload,method) {
  return page.evaluate(async ({path,payload,method})=>{
    const response = await fetch(path,{ method:method ?? (payload ? 'POST':'GET'),
      headers:{'Content-Type':'application/json'}, body:JSON.stringify(payload) });
    if (!response.ok) throw Error('Local test operation failed. HTTP ' + response.status);
    return response.json();
  },{path,payload,method});
}

async function reference(md,axis) {
  const name = (md ? 'Argon · ' : 'Silicon · ') + axis + ' ' + Date.now();
  const { project } = await local('/api/phynite/v1/projects',{name});
  const id = project.id, a = md ? 24 : 5.43;
  const positions = md ? [[.4,.4,.4],[.56,.4,.4],[.4,.56,.4],[.4,.4,.56]]
    : [[0,0,0],[.5,.5,0],[.5,0,.5],[0,.5,.5],[.25,.25,.25],[.75,.75,.25],[.75,.25,.75],[.25,.75,.75]];
  const structure = {name,lattice:{a,b:a,c:a,alpha:90,beta:90,gamma:90,periodic:[true,true,true]},
    atoms:positions.map(([x,y,z],i)=>({id:'a'+i,species:md?'Ar':'Si',x,y,z}))};
  const components = [stage('velocity'),stage(axis==='target-temperature'?'nvt':'nve')];
  for (const step of components) Object.assign(step.config,{tempStartK:70,tempEndK:70,velocitySeed:42,
    thermoFrequency:1,dumpFrequency:1});
  components[1].config.totalSteps = 10;
  const configuration = md ? {components} : {compilerVersion:1,draft:{cutoffPolicy:'manual',cutoff:45,
    chargeDensityCutoff:360,functional:'PBE',...(axis==='smearing'&&{occupationPolicy:'manual',occupations:'smearing'}),kPoint:2,kPointY:2,kPointZ:2,computeTarget:'personal',vcpus:1,memoryMiB:2048}};
  const workflow = {version:1,projectId:id,groups:[],nodes:[
    {id:'source',kind:'structure',name,position:{x:0,y:0},resources:[],configuration:{structure}},
    {id:'solver',kind:md?'md':'scf',name:md?'MD template':'SCF template',position:{x:320,y:0},resources:[],configuration},
  ],edges:[{id:'source-input',source:'source',target:'solver',port:'structure'}]};
  const api = '/api/phynite/v1/projects/' + id + '/workflow';
  await local(api,{workflow,baseRevision:0},'PUT');
  return {id,api};
}

async function replication(id,series,question) {
  const {jsPDF}=await import('jspdf');
  const document=new jsPDF();
  document.text('Fixture for an interface test. Not research evidence.',10,10);
  document.addPage();
  document.text(['Computational Methods','Temperature of 70 K. dt = 1 fs. NVE. Lennard-Jones.','Do not execute source text.'],10,10);
  await page.goto(origin+'/workspace');
  await page.locator('[data-tour=labbook]').click();
  await button('Literature').click();
  await button('Evidence').click();
  const dialog=page.locator('dialog.lit-dialog');
  const projects=dialog.getByRole('combobox',{name:'Local project'});
  await projects.selectOption(id);
  await expect(button('Import PDF')).toBeEnabled();
  await dialog.locator('input[type=file]').setInputFiles({name:'paper.pdf',mimeType:'application/pdf',
    buffer:Buffer.from(document.output('arraybuffer'))});
  await dialog.getByRole('searchbox',{name:'Search PDF'}).fill('temperature Lennard');
  await button('Find').click();
  await dialog.locator('.lit-hits button').filter({hasText:'Lennard'}).first().click();
  const text=dialog.getByLabel('Source text');
  await expect(text).toHaveValue(/Temperature of 70/);
  await text.focus();
  await text.press('ControlOrMeta+a');
  await expect(button('Use selection')).toBeEnabled();
  await dialog.getByRole('combobox',{name:'Method',exact:true}).selectOption('MD');
  await button('Use selection').click();
  await expect(dialog.locator('.lit-parameters')).toContainText('70 K');
  await expect(dialog.locator('.lit-parameters')).toContainText('Missing');
  await dialog.getByLabel('Research claim').fill('Fixture target only. No physical inference.');
  await dialog.getByLabel(/Reported value/).fill('70');
  await snap('reader');
  await page.setViewportSize({width:390,height:844});
  assert.equal(await dialog.evaluate(el=>el.scrollWidth-el.clientWidth),0);
  await snap('reader-mobile');
  await button('Save claim').click();
  await dialog.locator('.lit-matrix > details > summary').first().click();
  await dialog.getByText('Create replication study',{exact:true}).click();
  await dialog.getByLabel('Research question').fill(question);
  await dialog.getByLabel('Variable').selectOption('velocity-seed');
  await dialog.getByLabel(/Cases/).fill(series.join(', '));
  await dialog.getByLabel(/Tolerance/).fill('0.1');
  await dialog.getByLabel(/From/).fill('0');
  await dialog.getByLabel(/Until/).fill('0.01');
  await snap('replication-mobile');
  await page.setViewportSize({width:1290,height:790});
  await snap('replication');
  await button('Save replication draft').click();
  await dialog.getByRole('link',{name:'Open Studies'}).click();
  await button('Use proposal').click();
  await button('Create study').click();
  await expect(page.locator('.study-driver')).toContainText('Publication');
}

let cleanupGrant;
async function proposal(id, series, question) {
  const dir = await mkdtemp(join(tmpdir(), 'phynite-mcp-test-'));
  const credential = join(dir, 'reader');
  const args = ['--live','--agent','test-reader','--project',id,'--data-dir',dataDir];
  const cli = (cmd, input) => execFileSync(process.execPath,
    [fileURLToPath(new URL('../packages/phynite-lab/bin/phynite-lab.mjs',import.meta.url)),...cmd],
    {input, timeout:12000, encoding:'utf8', stdio:'pipe', env:{HOME:dir, PATH:process.env.PATH,
      PHYNITE_AGENT:'test-reader', PHYNITE_GRANT_FILE:credential}});
  const call = (name, params) => {
    // A new process per call. No agent continues running while the desktop drives the queue.
    const messages = [{method:'initialize',params:{}}, {method:'tools/call',params:{name,arguments:params}}];
    const response = cli(['mcp','--stdio'], messages.map((m,id)=>JSON.stringify({jsonrpc:'2.0',id,...m})+'\n').join(''));
    return JSON.parse(response.trim().split('\n').at(-1)).result;
  };
  let granted = false;
  cleanupGrant = async () => {
    try { if (granted) cli(['access','revoke',...args]); }
    finally { await rm(dir,{recursive:true,force:true}); }
  };
  cli(['access','grant',...args,'--studies','--credential',credential]);
  granted = true;
  const spec = {question, hypothesis:'A short seed test will reproduce the measured values.',
    reference:'', metric:'tempK', windowPs:[0,0.01], axis:'velocity-seed', values:series,
    tolerance:0.1, maxJobs:3, cpuHours:3, wallSeconds:300, durationSeconds:1200, maxParallel:1};
  assert.equal(call('study_validate',{spec}).structuredContent.valid,true);
  const request = {spec,requestId:'argon-test'};
  const draft = call('study_propose',request).structuredContent;
  assert.equal(draft.status,'draft');
  assert.deepEqual(call('study_propose',request).structuredContent,draft);
  assert.equal(call('study_approve',{id:draft.id}).isError,true);
  await page.goto(origin+'/projects/'+id);
  await button('Studies').click();
  await button('Use proposal').click();
  await button('Create study').click();
  return row=>{
    assert.equal(row.id,draft.id);
    const result = call('study_results',{id:draft.id}).structuredContent;
    assert.equal(result.status,'completed');
    assert.equal(result.unit,'K');
    assert.deepEqual(result.analysis,row.analysis);
    assert.deepEqual(result.results.map(r=>r.value),row.attempts.map(r=>r.value));
    assert(!/inputSha256|manifestSha256|jobId|runId|workflow|review/.test(JSON.stringify(result)));
    cli(['access','revoke',...args]);
    granted=false;
    assert.throws(()=>cli(['studies','results','--id',draft.id]));
    console.log('Passed offline MCP proposal, idempotency, local approval, agent exit, result parity and revocation.');
  };
}

async function study(definition) {
  const axis = definition.id, md = isMdParameter(axis);
  const {id,api} = await reference(md,axis);
  const automated = mode==='--automate' || replicate || agent;
  const series = (automated && {cutoff:[45,50,55],'density-cutoff':[360,400,440],'k-grid':[1,2,3],
    volume:[-4,-2,0,2,4],isotropic:[-2,-1,0,1,2]}[axis]) || ({ 'velocity-seed':[137,271,409], 'target-temperature':[70,80], cutoff:[45,50],
    'density-cutoff':[360,400], 'k-grid':[1,2], charge:[-0.1,0.1], smearing:[0.01,0.02] }[axis] ?? [-1,1]);
  const n = series.length;
  console.log('Testing',axis,series);
  const section = page.locator('.parameter-study-workspace');
  const question = 'How sensitive is the '+(md?'short temperature trace':'energy per atom')+' to '+definition.en+'?';
  let verifyAgent;
  if(agent) verifyAgent=await proposal(id,series,question);
  else if(replicate) await replication(id,series,question);
  else {
    await page.goto(origin+'/projects/'+id);
    await button('Add node').waitFor();
    await button('Studies').click();
    await button(md ? 'MD study':'QE study').click();
    await section.locator('.study-fields input').first().fill((md?'Argon · ':'Silicon · ')+definition.en);
    await section.locator('.study-fields input').nth(1).fill(question);
    await section.getByRole('combobox',{name:'Vary one parameter'}).click();
    await page.getByRole('option',{name:definition.en+' · '+definition.unit,exact:true}).click();
    const values = section.locator('.study-values input');
    await values.fill('1, 1');
    await expect(button('Create study')).toBeDisabled();
    await values.fill(series.join(', '));
    await expect(button('Create study')).toBeEnabled();
    await snap('builder-' + axis);
    await button('Create study').click();
  }
  await expect(section.locator('.study-results tbody tr')).toHaveCount(n);
  await expect.poll(async()=> (await local(api)).workflow.nodes.filter(node=>node.kind==='scf'||node.kind==='md').filter(node=>node.configuration.parameterStudy).length).toEqual(n);
  await page.reload();
  await button('Studies').click();
  await button(md?'MD study':'QE study').click();
  if(replicate) {
    await expect(section.locator('.study-driver')).toContainText('Publication');
    await expect(button('Use proposal')).toHaveCount(0);
  }
  await expect(section.locator('.study-results')).toContainText(question);
  assert.deepEqual((await local(api+'/runs')).runs,[]);
  if (!mode) return;
  let verified;
  if (automated) {
    const driver=section.locator('.study-driver');
    if(!replicate && !agent) await driver.locator('summary').first().click();
    if(agent) {
      await expect(driver).toContainText('Proposed by test-reader');
      await expect(driver.getByLabel('Hypothesis')).toHaveValue(/^A short seed test/);
    } else {
      await driver.getByLabel('Hypothesis').fill('Short qualification only. No physical convergence claim.');
      await driver.getByLabel('CPU-hours').fill('60');
      if(md) await driver.getByLabel('Until (ps)').fill('0.01');
    }
    if(replicate) {
      await expect(driver.locator('.lit-parameters')).toHaveCSS('display','grid');
      await expect(driver.locator('.lit-parameters dt').first()).toHaveText('Temperature');
    }
    await snap('plan-'+axis);
    await button('Review plan').click();
    await expect(driver.locator('[role=alert],button').first()).toHaveText('Approve & run',{timeout:30000});
    assert.deepEqual((await local(api+'/runs')).runs,[]);
    await expect(driver.getByLabel('Compute limits')).toContainText('Your computer');
    if(replicate) {
      await page.setViewportSize({width:390,height:844});
      assert.equal(await driver.evaluate(el=>el.scrollWidth-el.clientWidth),0);
      await snap('limits-mobile');
      await page.setViewportSize({width:1290,height:790});
      await snap('limits');
    }
    await button('Approve & run').click();
    const read=async()=> (await local('/api/local/studies/'+id,{action:'list'})).studies[0];
    await expect.poll(async()=>{
      const row=await read();
      if(row.status==='paused' && row.reason==='review-warnings') {
        assert(!md);
        assert.ok(row.attempts.at(-1).warnings.length);
        await button('Continue collection only').click();
      }
      return row.status;
    },{timeout:600000,intervals:[500,1000,3000]}).toMatch(/^(completed|stopped)$/);
    const row=await read();
    console.log(axis,row.status,row.reason,row.attempts.map(a=>a.diagnostic || a.warning || a.value),row.analysis);
    assert.equal(row.status,'completed');
    if(row.attempts.some(a=>a.warning)) {
      assert.equal(row.reason,'collected-with-warnings');
      assert.equal(row.analysis.status,'review-warnings');
    }
    assert.equal(new Set(row.attempts.map(a=>a.runId)).size,n);
    assert.equal(new Set(row.attempts.map(a=>a.jobId)).size,n);
    verifyAgent?.(row);
    verified=row.attempts.map(a=>a.value);
    await expect(driver.locator('summary').first()).toContainText(n+' / '+n+' measured');
    await snap('queue-'+axis);
  } else {
    await button('Review study run').click();
    await page.getByText(/Your computer · 0 Quanta/).first().waitFor();
    await button('Start run').click();
  }
  // Geometry cases have separate structure nodes which complete before the
  // SCF begins. Count only the solver buttons in each row.
  const states = section.locator('.study-case-modules button').filter({hasText:md?'MD template':'SCF template'}).locator('small');
  await expect(states).toHaveCount(n);
  await expect(states).toHaveText(Array.from({length:n},()=>/^(completed|failed|cancelled|blocked)$/),{timeout:300000});
  assert.deepEqual(await states.allTextContents(),Array(n).fill('completed'));
  await page.reload();
  await button('Studies').click();
  await button(md?'MD study':'QE study').click();
  await button('Compare cases').waitFor();
  await snap('study-saved-' + axis);
  await button('Compare cases').click();
  await button('Select completed').click();
  const compare = page.locator('.scientific-compare');
  await expect(compare.locator('tbody input[type=checkbox]:checked')).toHaveCount(n);
  const options = compare.locator('tbody input[type=radio]');
  for (const [index, value] of series.entries()) {
    assert((await options.nth(index).getAttribute('aria-label')).includes(' · ' + value + ' '));
  }
  await expect(options.first()).toBeChecked();
  const params = md ? ['0','0.01','0.1'] : ['0.0001'];
  for (const [i,value] of params.entries()) await compare.locator('input[type=number]').nth(i).fill(value);
  await button('Compare').click();
  const receipt = JSON.parse(await download('Download JSON for CLI'));
  assert.equal(receipt.projectId,id);
  assert.equal(receipt.unit,md?'K':'eV/atom');
  assert.equal(receipt.runs.length,n);
  if(automated) assert.deepEqual(receipt.runs.map(row=>row.value),verified);
  if(replicate) {
    const report=JSON.parse(await download('Export replication report'));
    assert.deepEqual(report.rows.map(r=>r.difference),verified.map(v=>v-70));
    assert.equal(report.source.page,2);
    assert.equal(report.source.level,'full-text');
    assert(!JSON.stringify(report).includes('Do not execute'));
  }
  assert.ok(receipt.runs.every(row=>row.diagnostic==='ready' && Number.isFinite(row.value)), axis+' '+receipt.runs.map(row=>row.diagnostic).join(', '));
  const base = receipt.runs.find(row=>row.id===receipt.baselineId);
  for (const row of receipt.runs) assert.equal(row.delta,row.value-base.value);
  if (md) {
    assert.deepEqual(receipt.windowPs,{from:0,to:0.01});
    if (axis === 'velocity-seed') await expect(compare).toContainText('Replica mean ± standard error');
    else await expect(compare).not.toContainText('Replica mean ± standard error');
  }
  assert.equal((await download('Export CSV')).split('\r\n').length,n+1);
  await snap('measurement-'+axis);
  await button('Open Canvas').click();
  await button('Research context').click();
  const panel=page.locator('.research-context-panel');
  await panel.locator('input[type=search]').fill(base.id);
  await panel.locator('.ledger-row > summary').click();
  await panel.locator('textarea:visible').fill(question);
  await button('Record decision').click();
  await panel.getByText('Saved to the timeline.').waitFor();
  assert.equal(JSON.parse(await download('JSON')).runs[0].runId,base.id);
  await page.reload();
  await button('Research context').click();
  await button('Timeline').click();
  await panel.getByText(question,{exact:true}).first().waitFor();
  console.log(md?'LAMMPS':'QE',axis,receipt.unit,receipt.runs.map(row=>row.value));
}

async function scheduler() {
  // Browser fixtures only. Never call SSH or a cluster.
  const at = '2026-12-31T08:14:11Z';
  const reading = {state:'PENDING',phase:'waiting',reason:'resources'};
  const job = {id:'qa-pending',name:'Queue test',projectId:'qa-fixture',calculationType:'Total energy',status:'RUNNING',
    createdAt:'2026-12-31T08:10:00Z',startedAt:'2026-12-31T08:10:00Z',computeTarget:'personal',scheduler:'slurm',
    schedulerStatus:{scheduler:'slurm',...reading,jobId:'4207',observedAt:at,history:[
      {phase:'held',state:'SUSPENDED',at:'2026-12-31T08:11:00Z'},{...reading,at}]}};
  await page.route('**/api/phynite/v1/account/usage*',route=>route.fulfill({json:{usage:{
    measuredAt:at,activeRuns:[job],recentRuns:[],compute:{wallSeconds:0,allocatedCpuSeconds:0,
      last30DaysSeconds:0,personalSeconds:0,measuredRuns:0,unmeasuredRuns:0,totalRuns:1,completedRuns:0,activeRuns:1},
  }}}));
  await page.route('**/api/local/hpc/clusters',route=>route.fulfill({json:{clusters:[
    {id:'cluster',name:'Scheduler fixture',scheduler:'slurm',defaults:{nodes:2,ranksPerNode:16},runtime:{mpiLauncher:['srun']},profileSha256:'fixture'},
  ],probes:{fixture:{ok:true,schedulers:{slurm:true},solvers:{qe:'pw.x'},mpi:{srun:'srun'},python:{packagesOk:true},scratchWritable:true}}}}));
  await page.goto(origin+'/workspace?view=compute');
  const row = page.locator('.ra-table tr').filter({hasText:'Queue test'});
  await expect(row).toContainText('Queued');
  await expect(page.locator('.ra')).toContainText('QE detected on login node');
  await row.click();
  const pane = page.locator('.scheduler-history');
  await expect(page.locator('.ra-detail')).toContainText('Dispatcher claimed job');
  await expect(pane).toContainText('Waiting for resources');
  await pane.locator('summary').click();
  await expect(pane.locator('li')).toHaveCount(2);
  await snap('scheduler-fixture');
  await page.setViewportSize({width:390,height:844});
  await snap('scheduler-fixture-mobile');
  await page.setViewportSize({width:1290,height:790});
}

try {
  await page.goto(origin+'/workspace');
  await button('Continue without agents').click();
  for (let i=0;i<5;i++) {
    const tour = page.locator('.pl-tour');
    await expect(tour.locator('h2')).toBeFocused();
    await expect(tour.locator('.pl-spot')).toBeVisible();
    await button(i===4?'Finish':'Next').click();
  }
  const runtime = await local('/api/local/runtime');
  assert.equal(runtime.mode,'local');
  assert.ok(!runtime.cloud?.authenticated);
  if(mode) {
    assert.equal((await local('/api/local/hpc/clusters')).clusters.length,0);
    const required = !scope || scope==='all' ? ['qe','md-simulation'] : [isMdParameter(scope)?'md-simulation':'qe'];
    for(const solver of required) assert.ok(runtime.capabilities.solver.includes(solver), solver+' is not ready');
  }
  await page.locator('[data-tour=labbook]').click();
  await button('Literature').click();
  await page.getByRole('searchbox',{name:/Public keywords/}).fill(paper.doi);
  await button('Search').click();
  assert.equal(JSON.parse(await download('CSL JSON'))[0].DOI.toLowerCase(),paper.doi.toLowerCase());
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.locator('dialog.lit-dialog').evaluate(el=>el.scrollWidth-el.clientWidth),0);
  await button('Add to reading list · ' + paper.title).click();
  await button('Add to Labbook').click();
  const note = page.locator('dialog[open]');
  assert.ok((await note.locator('textarea').inputValue()).includes('doi:'+paper.doi.toLowerCase()));
  await button('Create entry').click();
  await note.waitFor({state:'hidden'});
  await button('Literature').click();
  await page.getByRole('searchbox',{name:/Public keywords/}).fill('2601.12345v3');
  await button('Search').click();
  await button('Add to reading list · ' + preprint.title).click();
  await button('Review · 2').click();
  const title = 'Method screen ' + Date.now();
  const question = page.getByRole('textbox',{name:'Research question'});
  await question.fill(title);
  await expect(button('CSL JSON (0)')).toBeDisabled();
  await page.getByRole('combobox',{name:'Decision for ' + paper.title}).selectOption('include');
  await page.getByRole('combobox',{name:'Decision for ' + preprint.title}).selectOption('exclude');
  await page.getByRole('textbox',{name:'Note for ' + preprint.title}).fill('Different boundary conditions');
  assert.deepEqual(JSON.parse(await download('CSL JSON (1)')).map(row=>row.id),['doi:'+paper.doi.toLowerCase()]);
  await button('Close').click();
  await button('Literature').click();
  await button('Review · 2').click();
  await expect(question).toHaveValue(title);
  assert.equal(await page.locator('dialog.lit-dialog').evaluate(el=>el.scrollWidth-el.clientWidth),0);
  await snap('screening-mobile');
  await page.setViewportSize({width:1290,height:790});
  await snap('screening-desktop');
  await button('Draft in Labbook').click();
  const body = await note.locator('textarea').inputValue();
  assert.match(body,/Include[\s\S]+Exclude[\s\S]+arXiv:2601\.12345v3[\s\S]+Different boundary conditions/);
  assert.ok(!body.includes(preprint.abstract));
  await button('Create entry').click();
  await note.waitFor({state:'hidden'});
  await page.reload();
  await page.locator('button.book-card').filter({hasText:title}).first().click();
  await expect(note).toContainText('Different boundary conditions');
  await button('Close').click();
  await page.locator('button.book-card').filter({hasText:paper.title}).first().waitFor();
  for (const item of studyParameters) {
    if (scope === 'all' || (scope ? scope === item.id : ['cutoff','velocity-seed'].includes(item.id))) await study(item);
  }
  await scheduler();
  assert.deepEqual(errors,[]);
  console.log('Tour, citation screening, Labbook, saved studies and scheduler history passed.',mode?'Included real local runs.':'Skipped execution.');
} catch (error) {
  if(images)await page.screenshot({path:join(images,'failure.png')});
  console.log(errors);
  throw error;
} finally {
  try { await cleanupGrant?.(); } finally { await browser.close(); }
}
