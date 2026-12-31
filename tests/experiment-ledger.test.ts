import { groupMeasurements, studyReadings } from '../lib/memory-entries.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { experimentDiagnostic, matchedExperiments, ledgerExport, timing, type Ledger, type Experiment } from '../lib/experiment-ledger.ts';

const sample:Experiment = {id:'calc_1',kind:'CALCULATION',status:'COMPLETED',createdAt:'2026-01-10T10:00:00Z',
  startedAt:'2026-01-10T10:01:00Z',completedAt:'2026-01-10T10:01:12.500Z',compute:'slurm',name:'private sample',
  effectiveResources:{vcpus:4,memoryMiB:16384},inputSha256:'e'.repeat(64)};
const failed:Experiment = {...sample,id:'md_1',kind:'MD_SIMULATION',status:'FAILED',failureReason:'Lost atoms, PRIVATE /file'};
const context:Ledger = {project:{id:'prj_1',name:'private project'},generatedAt:sample.createdAt,events:[],runs:[sample,failed],totalRuns:2,totalEvents:0};

test('ledger filters select issues and machine destinations without guessing from completion',()=>{
  assert.equal(timing(sample),12.5);
  assert.equal(timing({...sample,startedAt:undefined}),null);
  assert.equal(timing({...sample,wallTimeSeconds:0}),0);
  assert.equal(timing({...sample,completedAt:sample.createdAt}),null);
  assert.deepEqual(matchedExperiments(context.runs,'issues','SLURM'),[failed]);
  assert.deepEqual(matchedExperiments(context.runs,'active',''),[]);
  assert.equal(experimentDiagnostic(sample),undefined);
  assert.equal(experimentDiagnostic({...sample,resultSummary:{converged:false}}),'not-converged');
  assert.equal(experimentDiagnostic(failed),'md-instability');
  assert.equal(experimentDiagnostic({...failed,failureCategory:'ATOM_OVERLAP'}),'atom-overlap');
});

test('downloads export only visible, unit-labelled run metadata and never notes or raw failure evidence',()=>{
  const json = ledgerExport([failed],context,'json');
  const csv = ledgerExport([{...failed,id:'=formula'}],context,'csv');
  assert.doesNotMatch(json+csv,/private|\/file|reason|sample/i);
  assert.match(csv,/"'=formula"/);
  const data = JSON.parse(json);
  assert.equal(data.totalRuns,2);
  assert.equal(data.exportedRuns,1);
  assert.equal(data.runs[0].inputSha256,sample.inputSha256);
  assert.equal(data.runs[0].memoryMiB,16384);
  assert.equal(data.runs[0].solverSeconds,null);
  assert.equal(data.runs[0].diagnostic,'md-instability');
});

test('concurrent completions and legacy measurements stay separate even at identical energies', () => {
  const first = { id: 'a', finishedAt: sample.completedAt, result: { energyEvPerAtom: -2 } };
  const second = { ...first, id: 'b' };
  const legacy = { id: 'c', finishedAt: first.finishedAt, metric: { name: 'energy', value: -2, tolerance: 0.001, unit: 'eV/atom' } };
  const linked = { ...legacy, id: 'd', sourceId: first.id };
  const missing = { ...legacy, id: 'e', sourceId: 'not-in-list' };
  assert.deepEqual(groupMeasurements([linked, legacy, second, first, missing]), [
    { row: legacy, comparisons: [] },
    { row: second, comparisons: [] },
    { row: first, comparisons: [linked] },
    { row: missing, comparisons: [] },
  ]);
});

test('memory keeps unrounded readings, localized labels and zero replica error in the filter', () => {
  const metrics = { tempK:'Temperature', pressureBar:'Pressure', potentialEnergyEv:'Potential energy', energy:'Energy' };
  const reading = { name:'tempK' as const, value:69.8271246208396, unit:'K' };
  assert.deepEqual(studyReadings(undefined, metrics), []);
  assert.deepEqual(studyReadings(reading, metrics), [{ label:'Latest temperature', value:reading.value, unit:'K' }]);
  assert.deepEqual(studyReadings({ ...reading, standardError:0 }, metrics), [
    { label:'Mean temperature', value:reading.value, unit:'K' },
    { label:'Standard error', value:0, unit:'K' },
  ]);
  const local = studyReadings({ ...reading, standardError:0.23 }, { ...metrics, tempK:'Suhu' }, (_, id) => id);
  assert.deepEqual(local.map(item => item.label), ['Rerata suhu', 'Galat baku']);
});
