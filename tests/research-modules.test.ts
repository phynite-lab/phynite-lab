import assert from 'node:assert/strict';
import test from 'node:test';
import { availableNodeKinds, disabledModules, installableComponent, installedModule, localModuleMissing, moduleIds, moduleNodes, moduleReadiness, type ModuleRuntimeState } from '../lib/research-modules.ts';
import { workflowKinds } from '../lib/project-workflow.ts';

const host = (solver: string[], transportAvailable = false): ModuleRuntimeState => ({
  capabilities: { solver },
  runtime: { installed: {}, downloadAvailable: true, availableComponents: ['md', 'dft'], transportAvailable },
});
const kinds = (state: ModuleRuntimeState | null, hidden = '') => [...availableNodeKinds(state, disabledModules(hidden))].sort();

test('the catalog owns every current node once and never offers legacy nodes', () => {
  assert.deepEqual(moduleIds.flatMap(id => moduleNodes[id]).sort(), workflowKinds.filter(kind => kind !== 'legacy').sort());
  assert.deepEqual(kinds(null), ['figure', 'structure', 'trajectory']);
  assert.deepEqual(kinds(host([]), 'unknown,phynite'), kinds(null));
});

test('an installed but unvalidated package is shown in Installed without unlocking nodes', () => {
  const state = host([]);
  state.runtime.installed.dft = { version: 'test' };
  assert.equal(installedModule('qe', state), true);
  assert.equal(moduleReadiness('qe', state).status, 'starting');
  assert.deepEqual(kinds(state), kinds(null));
});

test('MD and analysis worker capabilities expose separate sets of tools', () => {
  assert.deepEqual(kinds(host(['md-analysis'])), ['extract-frame', 'figure', 'md-analysis', 'structure', 'trajectory']);
  assert.deepEqual(kinds(host(['md-simulation'])), ['figure', 'md', 'structure', 'trajectory']);
  assert.equal(kinds(host(['md-simulation', 'md-analysis'])).length, 6);
});

test('transport needs both QE and the optional dependency, disabling QE hides transport', () => {
  assert.equal(kinds(host(['qe'])).length, 8);
  assert.deepEqual(kinds(host([], true)), kinds(null));
  const all = host(['qe', 'md-analysis', 'md-simulation'], true);
  assert.equal(kinds(all).length, 12);
  assert.equal(kinds(all, 'qe').length, 6);
  assert.equal(kinds(all, 'btp').length, 11);
  assert.deepEqual(kinds(all, 'ovito,lammps,qe'), kinds(null));
  assert.equal(kinds(all).length, 12);
});

test('an open project checks local worker support without hiding existing remote or disabled nodes', () => {
  const node = { id: 'scf', kind: 'scf' as const, name: 'SCF', configuration: {}, resources: [], position: { x: 0, y: 0 } };
  const absent = host([]);
  assert.equal(localModuleMissing(node, absent), true);
  assert.equal(localModuleMissing(node, absent, 'hpc'), false);
  assert.equal(localModuleMissing({ ...node, configuration: { computeTarget: 'shared' } }, absent), false);
  assert.equal(localModuleMissing({ ...node, kind: 'md' }, absent, 'hpc'), true);
  const ready = host(['qe']);
  assert.equal(availableNodeKinds(ready, disabledModules('qe')).has('scf'), false);
  assert.equal(localModuleMissing(node, ready), false);
  assert.equal(localModuleMissing({ ...node, kind: 'btp2' }, ready), true);
});

test('runtime install eligibility tracks the current manifest, progress and host state', () => {
  const state = host([]);
  assert.equal(installableComponent('qe', state), 'dft');
  assert.equal(installableComponent('ovito', state), 'md');
  assert.equal(installableComponent('btp', state), null);
  state.runtime.progress = { component: 'dft', state: 'installing' };
  assert.equal(installableComponent('lammps', state), null);
  state.runtime.progress.state = 'failed';
  assert.equal(installableComponent('qe', state), 'dft');
  state.runtime.requirements = { dft: { compatible: false } };
  assert.equal(installableComponent('qe', state), null);
  assert.equal(installableComponent('ovito', host(['md-analysis'])), null);
  state.runtime.availableComponents = [];
  assert.equal(installableComponent('ovito', state), null);
});
