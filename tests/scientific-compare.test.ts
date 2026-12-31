import assert from 'node:assert/strict';
import test from 'node:test';
import { checkScfOutput, compareSamples, diagnosticFor, energyMeasurement, mdMeasurement, qeInvariant, replicaEstimate, type Sample } from '../lib/scientific-compare.ts';

const sha = '1'.repeat(64);
const qe = {
  syntheticData:false, executedStructure:[{inputFile:'inputs/scf.in', inputSha256:sha, atomicNumbers:[14,14]}],
  modelIdentity:[{filename:'test.upf', sha256:sha}], solverExecutables:[{name:'pw.x',sha256:sha}],
};
const stage = { stage:'scf', calculationMode:'scf', jobDone:true, electronicConvergence:'converged',
  hybridConvergence:'not-applicable', scfAccuracy:{status:'verified',residualRy:1e-9,residualUpperRy:2e-9,thresholdRy:1e-7,source:'qe-log-bound'} };
const summary = { converged:true, jobDone:true, stageConvergence:[stage], totalEnergyRy:-2 };
const input = '&SYSTEM\n  ecutwfc = 50,\n  ecutrho = 450,\n/\nK_POINTS automatic\n4 4 4 1 0 1\n';
test('only measured, verified SCF results are normalized using the executed atom count', () => {
  assert.equal(energyMeasurement(summary,qe,input,sha,'cutoff').value, -13.605693122990);
  assert.throws(() => energyMeasurement({ ...summary,converged:false },qe,input,sha,''), /not-converged/);
  assert.throws(() => energyMeasurement({ ...summary,stageConvergence:[] },qe,input,sha,''), /unverified/);
  assert.throws(() => energyMeasurement(summary,qe,input,'2'.repeat(64),''), /unverified/);
  assert.throws(() => energyMeasurement(summary,{ ...qe,modelIdentity:[] },input,sha,''), /missing-model/);
});
test('SCF output must match the measured energy and cell, with warnings distinct from failure', () => {
  const out = 'number of atoms/cell = 2\n! total energy = -2.0D0 Ry\n JOB DONE.\n';
  assert.deepEqual(checkScfOutput(out,-2,2), []);
  assert.deepEqual(checkScfOutput(out + 'Note: The following floating-point exceptions are signalling: IEEE_INVALID_FLAG\n' +
    'WARNING: integrated charge= 2.1\nc_bands: 2 eigenvalues not converged',-2,2),
    ['floating-point','charge-integral','diagonalization']);
  for (const text of [out.replace('DONE','FAILED'),out.replace('= 2','= 3'),out+'! total energy = NaN Ry\n',
    out+'Error in routine pw.x',out+'convergence NOT achieved',out+'! total energy = -3 Ry\n'])
    assert.throws(() => checkScfOutput(text,-2,2), /unverified/);
  assert.throws(() => checkScfOutput(out,-3,2), /unverified/);
});

test('comparison preserves mesh offsets, unrelated inputs and ambiguous assignments', () => {
  const changed = input.replace('= 50,','= 75,');
  assert.equal(qeInvariant(input,'cutoff'),qeInvariant(changed,'cutoff'));
  assert.notEqual(qeInvariant(input,'cutoff'),qeInvariant(changed.replace('450','550'),'cutoff'));
  assert.notEqual(qeInvariant(input,'charge'),qeInvariant(changed,'charge'));
  assert.equal(qeInvariant(input,'k-grid'),qeInvariant(input.replace('4 4 4','8 8 8'),'k-grid'));
  assert.notEqual(qeInvariant(input,'k-grid'),qeInvariant(input.replace('1 0 1','1 1 1'),'k-grid'));
  assert.equal(qeInvariant(input + changed,'cutoff'),input + changed);
  const generated = input.replaceAll(',', '');
  assert.equal(qeInvariant(generated,'cutoff'),qeInvariant(generated.replace('50\n','75\n'),'cutoff'));
  assert.equal(qeInvariant(generated,'density-cutoff'),qeInvariant(generated.replace('450','550'),'density-cutoff'));
});
const md = { syntheticData:false, timeUnits:'ps', source:{sha256:sha}, potential:{kind:'builtin',id:'lj-generic'},lammpsVersion:'test' };
const temperatures = [250,260,280,300].map((tempK,timePs) => ({tempK,timePs,step:timePs*100}));
function run(index:number, rows=temperatures):Sample {
  const id = 'md-comp-674106b2-0ae1-4d61-9423-332581a8c8b' + index;
  const script = [
    `print "PHYNITE_STAGE_BEGIN 001 ${id} velocity"`,
    `velocity all create 300 ${index} mom yes rot yes dist gaussian`,
    `print "PHYNITE_STAGE_END 001 ${id} velocity"`,
  ].join('\n');
  const values = mdMeasurement('tempK',rows,1,3,md,script,sha);
  return { ...values, id:String(index), status:'completed', diagnostic:'ready' };
}
test('window means require coverage and distinct seeds for statistical estimates', () => {
  assert.equal(run(1).value,280);
  assert.deepEqual(replicaEstimate([run(1),run(2),run(3)]),{mean:280,error:0});
  assert.equal(replicaEstimate([run(1),run(1),run(2)]),null);
  assert.equal(replicaEstimate([run(1),run(2)]),null);
  assert.throws(() => mdMeasurement('tempK',temperatures,1,4,md,'input',sha));
  assert.throws(() => mdMeasurement('pressureBar',temperatures,1,3,md,'input',sha));
  assert.throws(() => mdMeasurement('tempK',[...temperatures,temperatures[1]],1,3,md,'input',sha));
});
test('a final run 0 must not weight the last sample twice or mask conflicting observations', () => {
  const end = temperatures[3];
  const repeated = run(1,[temperatures[0],{step:1,timePs:0,tempK:100},...temperatures.slice(1),{...end}]);
  assert.equal(repeated.count,3);
  assert.equal(repeated.value,280);
  assert.deepEqual(replicaEstimate([repeated,run(2),run(3)]),{mean:280,error:0});
  assert.throws(() => run(1,[...temperatures,{...end,tempK:301}]),/missing-evidence/);
  assert.throws(() => run(1,[...temperatures,{...end,step:301}]),/missing-evidence/);
  assert.throws(() => run(1,[temperatures[0],end,end]),/missing-evidence/);
});
test('replicas require identical physical sampling times, a known solver and a generated seed', () => {
  const shifted = temperatures.map(row => row.timePs === 2 ? {...row,timePs:2.5} : row);
  assert.equal(replicaEstimate([run(1),run(2),run(3,shifted)]),null);
  for (const lammpsVersion of ['unknown',' Unknown ','',false]) {
    assert.throws(() => mdMeasurement('tempK',temperatures,1,3,{...md,lammpsVersion},'input',sha),/unverified/);
  }
  for (const kind of ['editable','block-composed']) {
    const manual = `# Begin ${kind} LAMMPS input\nvelocity all create 300 123 mom yes`;
    assert.equal(mdMeasurement('tempK',temperatures,1,3,md,manual,sha).seed,undefined);
  }
});
test('unavailable data and incompatible models never receive deltas or leak private fields', () => {
  const select = { metric:'tempK' as const, studyId:'manual', projectId:'project', tolerance:1, baselineId:'1' };
  const rows = [run(1),{ ...run(2),value:282 },{ ...run(3),invariant:'different' },{ ...run(4),status:'failed' as const }];
  const result = compareSamples(select,rows);
  assert.deepEqual(result.runs.map(row => row.delta),[0,2,null,null]);
  assert.equal(result.runs[2].diagnostic,'incompatible');
  assert.equal(result.runs[3].value,null);
  assert.doesNotMatch(JSON.stringify(result),/seed|velocity|sha256|invariant|input/i);
  assert.throws(() => compareSamples(select,[run(1),run(1)]));
  assert.throws(() => compareSamples({ ...select,tolerance:0 },rows));
  assert.equal(diagnosticFor('Slurm job exceeded memory limit'),'memory');
  assert.equal(diagnosticFor('qsub failed'),'scheduler');
  assert.equal(diagnosticFor('No suitable UPF'),'missing-model');
});
test('a declared thermostat study checks the exact temperature and retains pressure, damping and initial seed', () => {
  const input = (temperature:number, kind='npt') => [
    'velocity all create 300 137 mom yes rot yes dist gaussian',
    `print "PHYNITE_STAGE_BEGIN 002 stage-2 ${kind}"`,
    'timestep 0.001',
    `fix ph002_int all ${kind} temp ${temperature} ${temperature} 0.1` + (kind === 'npt' ? ' iso 3 3 1' : ''),
    'run 20000',
    'unfix ph002_int',
    `print "PHYNITE_STAGE_END 002 stage-2 ${kind}"`,
  ].join('\n');
  const measure = (script:string,target?:number) => mdMeasurement('tempK',temperatures,1,3,md,script,sha,'target-temperature',target);
  for (const kind of ['nvt','npt']) {
    const baseline = measure(input(300,kind),300), variant = measure(input(350,kind),350);
    assert.equal(baseline.invariant,variant.invariant);
    assert.equal(variant.seed,undefined);
    assert.notEqual(baseline.invariant,measure(input(350,kind).replace('137','409'),350).invariant);
    assert.notEqual(baseline.invariant,measure(input(350,kind).replace(' 0.1',' 0.2'),350).invariant);
  }
  assert.notEqual(measure(input(300),300).invariant,measure(input(350).replace('iso 3 3','iso 4 4'),350).invariant);
  assert.notEqual(mdMeasurement('tempK',temperatures,1,3,md,input(300),sha).invariant,mdMeasurement('tempK',temperatures,1,3,md,input(350),sha).invariant);
  assert.throws(() => measure(input(300)),/stale/);
  assert.throws(() => measure(input(300),301),/stale/);
  assert.throws(() => measure(input(300).replace('temp 300 300','temp 300 400'),300),/stale/);
  assert.throws(() => measure(input(300)+'\n'+input(300),300),/stale/);
  assert.throws(() => measure('# Begin editable LAMMPS input\n'+input(300),300),/stale/);
});

test('replica study checks the recorded seed before accepting the executed velocity command', () => {
  const input = 'velocity all create 300 137 mom yes rot yes dist gaussian\nrun 20000';
  const measure = (script:string,seed?:number) => mdMeasurement('tempK',temperatures,1,3,md,script,sha,'velocity-seed',seed);
  assert.equal(measure(input,137).seed,137);
  assert.throws(() => measure(input,138),/stale/);
  assert.throws(() => measure(input),/stale/);
  assert.throws(() => measure('run 100\n'+input,137),/stale/);
  assert.throws(() => measure(input+'\nfix ph003_bath all langevin 300 300 0.1 777 zero yes',137),/stale/);
});

test('implicit QE Bravais cells use only exact, counted, known species positions', () => {
  const raw = '&system\n  ibrav=2, celldm(1)=10.20,\n  nat=2, ntyp=1,\n  ecutwfc=12.0\n/\nATOMIC_POSITIONS (alat)\n Si 0 0 0\n Si 0.25 0.25 0.25\nK_POINTS\n2\n';
  const retained = { ...qe, executedStructure:[{inputFile:'inputs/scf.in',inputSha256:sha,status:'retained-input-only'}],
    modelIdentity:[{...qe.modelIdentity[0],atomicLabel:'Si'}] };
  const measure = (text:string) => energyMeasurement(summary,retained,text,sha,'cutoff',12);
  assert.equal(measure(raw).value,-13.605693122990);
  for (const bad of ['nat=1','nat=3','nat=2, nat=2','nat=0']) assert.throws(() => measure(raw.replace('nat=2',bad)), /unverified/);
  for (const bad of ['Ge 0 0 0','Si NaN 0 0', 'Si 0 0 0 1', 'Si 0 0']) assert.throws(() => measure(raw.replace('Si 0 0 0',bad)), /unverified/);
  assert.throws(() => measure(raw.replace('ibrav=2','ibrav=0')), /unverified/);
  assert.throws(() => measure(raw.replace('alat','crystal_sg')), /unverified/);
  assert.throws(() => energyMeasurement(summary,{...retained,executedStructure:retained.executedStructure.concat(retained.executedStructure)},raw,sha,''),/unverified/);
});

test('the study value must match the executed QE input before masking variation', () => {
  assert.equal(qeInvariant(input.replace('50,','5.D1,'),'cutoff',50), qeInvariant(input,'cutoff',50));
  assert.throws(() => qeInvariant(input,'cutoff',60),/stale/);
  assert.throws(() => qeInvariant(input,'density-cutoff',50),/stale/);
  assert.throws(() => qeInvariant(input+'other=2, ecutwfc=50','cutoff',50),/stale/);
  assert.throws(() => qeInvariant(input,'k-grid',6),/stale/);
  assert.throws(() => qeInvariant(input.replace('4 4 4','4 4 5'),'k-grid',4),/stale/);
  assert.notEqual(qeInvariant(input.replace('4 4 4','4 4 1'),'k-grid',4),qeInvariant(input,'k-grid',4));
  assert.throws(() => mdMeasurement('tempK',temperatures,1,3,{...md,potential:{kind:'builtin'}},'run 1',sha),/missing-model/);
});

test('generated final force retally keeps the original step once and rejects real changes', () => {
  const end = {step:10, timePs:0.01, tempK:70, pressureBar:0.16296905592062708};
  const script = [
    'dump_modify phynite first yes',
    'print "PHYNITE_CLOCK_BEGIN 0002 dynamics $(step:%.0f) $(time:%.17g) $(dt:%.17g)"',
    'run 0 post no',
    'print "PHYNITE_CLOCK_END 0002 dynamics $(step:%.0f) $(time:%.17g) $(dt:%.17g)"',
    'write_restart final.restart',
  ].join('\n');
  const start = {...end, timePs:0,step:0,pressureBar:0.1};
  const retry = {...end,pressureBar:0.1629690559206358};
  const measure = (last=retry, text=script) => mdMeasurement('pressureBar',[start,end,last],0,0.01,md,text,sha);
  assert.equal(measure().count,2);
  assert.equal(measure().repeatedSamples,1);
  assert.equal(measure().value, (start.pressureBar + end.pressureBar)/2);
  assert.throws(() => measure({...retry,step:11}),/missing-evidence/);
  assert.throws(() => measure({...retry,tempK:70.00001}),/missing-evidence/);
  assert.throws(() => measure(retry,'run 0'),/missing-evidence/);
  assert.throws(() => measure(retry,script + '\nrun 1'),/missing-evidence/);
  assert.throws(() => measure(retry,script.replace('END 0002','END 0001')),/missing-evidence/);
});
