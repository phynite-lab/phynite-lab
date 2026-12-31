import assert from 'node:assert/strict';
import test from 'node:test';
import { compileMd, prepareNodes } from '../lib/project-workflow-control-compiler.ts';
import { emptyProjectWorkflow, workflowFingerprints, type ProjectWorkflow } from '../lib/project-workflow.ts';
import { createSimulationComponentInstance, type MdSimulationComponentInstance } from '../lib/md-simulation-types.ts';
import { mdStudyMatches } from '../lib/md-parameter-study.ts';
import { createParameterStudy, previewParameterStudy, studyTemplates, type ParameterStudy, type StudyProvenance } from '../lib/workflow-parameter-study.ts';

const request: ParameterStudy = { name:'Ar replicas', question:'What is the uncertainty?', parameter:'velocity-seed', templateId:'md', values:[137,271,409] };
const point = { x:1050, y:100 };
const pipeline = { version:1, typeMap:{}, periodic:[true,true,true], frameRange:{start:2,stop:null,stride:3},
  modifiers:[{id:'rdf',type:'rdf',enabled:true,params:{cutoff:4.5,bins:200}}] };
function fixture() {
  const velocity = createSimulationComponentInstance('velocity');
  const bath = createSimulationComponentInstance('npt');
  velocity.config.velocitySeed = 42;
  bath.config.pressureBar = bath.config.pressureEndBar = 3;
  const components = [velocity,bath];
  const structure = { name:'Ar', lattice:{a:10,b:10,c:10,alpha:90,beta:90,gamma:90,periodic:[true,true,true]},
    atoms:[{species:'Ar',x:0,y:0,z:0},{species:'Ar',x:.5,y:.5,z:.5}] };
  const graph: ProjectWorkflow = { ...emptyProjectWorkflow('project_md'), nodes:[
    { id:'source',kind:'structure',name:'Ar',position:{x:0,y:0},resources:[],configuration:{structure} },
    { id:'md',kind:'md',name:'Simulation',position:{x:300,y:0},resources:[],configuration:{components,execution:{workflow:'stale'},result:{jobId:'old'}} },
    { id:'analysis',kind:'md-analysis',name:'RDF',position:{x:600,y:0},resources:[],configuration:{execution:{pipeline:structuredClone(pipeline),trajectoryId:'old'}} },
  ],edges:[{id:'src',source:'source',target:'md',port:'structure'},{id:'trajectory',source:'md',target:'analysis',port:'trajectory'}] };
  return { graph,components,velocity,bath,structure };
}

test('seed cases preserve the editor, compiler and OVITO pipeline while isolating prior jobs and template edits', async () => {
  const { graph, velocity, structure } = fixture();
  const before = structuredClone(graph);
  assert.deepEqual(studyTemplates(graph,'md').map(node => node.id),['md']);
  assert.equal(studyTemplates(graph).length,0);
  const preview = previewParameterStudy(graph,request);
  const result = await createParameterStudy(graph,request,point);
  assert.deepEqual(graph,before);
  assert.equal(result.targets.length,6);
  assert.equal(result.nodeIds.length,7);
  assert.equal(result.workflow.groups.length,3);
  const added = result.workflow.nodes.filter(node => result.nodeIds.includes(node.id));
  const cases = added.filter(node => node.kind === 'md');
  const reference = added.find(node => node.kind === 'structure')!;
  const prepared = prepareNodes(result.workflow,result.targets);
  const fingerprints = await workflowFingerprints(result.workflow);
  assert.equal(new Set(cases.map(node => fingerprints[node.id])).size,3);
  velocity.config.velocitySeed = 999;
  structure.lattice.a = 60;
  assert.equal((reference.configuration.structure as typeof structure).lattice.a,10);
  for (const [index,node] of cases.entries()) {
    const value = request.values[index], candidate = preview[index];
    assert.ok('workflow' in candidate);
    const compiled = compileMd(node);
    assert.deepEqual(prepared[node.id].mdWorkflow,compiled);
    assert.deepEqual(candidate.workflow,compiled);
    const expected = compileMd(before.nodes[1]);
    assert.ok(expected.steps[0].kind === 'velocity');
    expected.steps[0].params.velocitySeed = value;
    assert.deepEqual(compiled,expected);
    assert.equal(node.configuration.execution,undefined);
    assert.equal(node.configuration.result,undefined);
    const recorded = node.configuration.parameterStudy as StudyProvenance;
    assert.equal(recorded.studyId,result.studyId);
    assert.equal(recorded.question,request.question);
    assert.equal(recorded.parameter,'velocity-seed');
    assert.equal(recorded.value,value);
    assert.equal(recorded.stage?.original,42);
    assert.match(recorded.sourceSha256,/^[a-f0-9]{64}$/);
    assert.match(recorded.templateSha256,/^[a-f0-9]{64}$/);
    assert.ok(mdStudyMatches(node,recorded.parameter,value,recorded.stage?.id));
    assert.ok(result.workflow.edges.some(edge => edge.source === reference.id && edge.target === node.id));
    const analysis = added.find(other => other.groupId === node.groupId && other.kind === 'md-analysis')!;
    assert.ok(result.workflow.edges.some(edge => edge.source === node.id && edge.target === analysis.id && edge.port === 'trajectory'));
    assert.deepEqual(analysis.configuration.execution,{ name:analysis.name,computeTarget:'personal',pipeline });
  }
  (cases[0].configuration.components as MdSimulationComponentInstance[])[0].config.velocitySeed = 999;
  assert.equal(mdStudyMatches(cases[0],request.parameter,137,velocity.id),false);
  assert.ok(mdStudyMatches(cases[1],request.parameter,271,velocity.id));
});

test('an NPT study changes the two thermostat targets, retaining the pressure, seed and project potential identity', async () => {
  const { graph,components,structure } = fixture();
  structure.atoms[0].species = 'Cu';
  graph.nodes[1].resources = [{kind:'potential',id:'potential_asset',sha256:'a'.repeat(64)}];
  components.forEach(item => { item.config.potentialAssetId = 'potential_asset'; });
  const values = [270.25,300,324];
  const result = await createParameterStudy(graph,{...request,parameter:'target-temperature',values},point);
  const nodes = result.workflow.nodes.filter(node => result.targets.includes(node.id) && node.kind === 'md');
  for (const [index,node] of nodes.entries()) {
    const original = compileMd(graph.nodes[1]);
    const stage = original.steps[1];
    assert.ok(stage.kind === 'npt');
    stage.params.tempStartK = stage.params.tempEndK = values[index];
    assert.deepEqual(compileMd(node),original);
    assert.deepEqual(node.resources,graph.nodes[1].resources);
    const recorded = node.configuration.parameterStudy as StudyProvenance;
    assert.equal(recorded.unit,'K');
    assert.equal(recorded.stage?.original,300);
  }
});

test('ambiguous or inapplicable MD axes, missing potential bindings, overrides and model substitutions are rejected', () => {
  const check = (mutate:(setup:ReturnType<typeof fixture>) => void, error:RegExp, parameter:ParameterStudy['parameter']='velocity-seed') => {
    const setup = fixture();
    mutate(setup);
    assert.throws(() => previewParameterStudy(setup.graph,{...request,parameter}),error);
  };
  check(({ velocity }) => { velocity.selected = false; },/Velocity initialization/);
  check(({ components }) => components.reverse(),/before dynamics/);
  check(({ components }) => components.push(createSimulationComponentInstance('velocity')),/exactly one/);
  check(({ components }) => components.push(createSimulationComponentInstance('langevin')),/Langevin/);
  check(({ velocity }) => { velocity.config.manualBody = 'run 100'; },/manual/);
  check(({ bath }) => { bath.config.mode = 'manual'; },/manual/);
  check(({ velocity }) => { velocity.config.tempStartK = 0; },/floor/);
  check(({ bath }) => { bath.config.tempEndK = 400; },/equal start/,'target-temperature');
  check(({ components }) => components.push(createSimulationComponentInstance('nvt')),/exactly one/,'target-temperature');
  check(({ structure }) => { structure.lattice.periodic[2] = false; },/periodicity/);
  check(({ structure }) => { structure.atoms[0].species = 'Si'; },/potential/);
  check(({ components }) => components.forEach(item => { item.config.potentialAssetId = 'missing'; }),/potential/);
  check(({ graph }) => { delete graph.nodes[2].configuration.execution; },/OVITO/);
  const { graph } = fixture();
  for (const value of [0,-1,2.5,2147483647,271]) {
    assert.throws(() => previewParameterStudy(graph,{...request,values:[value,271]}),/whole numbers|distinct/);
  }
  for (const value of [0,-1,100001,3.1234567890123]) {
    assert.throws(() => previewParameterStudy(graph,{...request,parameter:'target-temperature',values:[value,300]}),/temperatures/);
  }
});
