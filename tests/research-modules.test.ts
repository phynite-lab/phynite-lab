import assert from 'node:assert/strict';
import test from 'node:test';
import { availableNodeKinds, disabledModules, installableComponent, installedModule, isolationBlocksSetup, macePrerequisite, localModuleMissing, moduleIds, moduleNodes, moduleReadiness, readyModules, runtimeModules, missingLibraries, verifiedMdSelection, verifiedQeSelection, type ClusterInventory, type ModuleRuntimeState } from '../lib/research-modules.ts';
import { workflowKinds } from '../lib/project-workflow.ts';

const host = (solver: string[], transportAvailable = false): ModuleRuntimeState => ({
  capabilities: { solver },
  runtime: { installed: {}, downloadAvailable: true, availableComponents: ['md', 'dft'], transportAvailable },
});
const kinds = (state: ModuleRuntimeState | null, hidden = '') => [...availableNodeKinds(state, disabledModules(hidden))].sort();

test('the catalog owns every current node once and never offers legacy nodes', () => {
  assert.deepEqual(moduleIds.flatMap(id => moduleNodes[id]).sort(), workflowKinds.filter(kind => kind !== 'legacy' && kind !== 'tool').sort());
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
  ready.runtime.transportChecking = true;
  assert.equal(localModuleMissing({ ...node, kind: 'btp2' }, ready), false);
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

test('runtimes list only installed engines, independent of new-node preferences and install progress', () => {
  const state = host([]);
  assert.deepEqual(runtimeModules(null), []);
  assert.deepEqual(runtimeModules(state), []);
  state.runtime.progress = { component: 'md', state: 'downloading' };
  assert.deepEqual(runtimeModules(state), []);
  state.runtime.progress.state = 'failed';
  assert.deepEqual(runtimeModules(state), []);
  state.runtime.installed.md = { version: 'existing' };
  assert.deepEqual(runtimeModules(state), ['lammps', 'ovito']);
  assert.deepEqual(kinds(state), kinds(null));
  const ready = host(['qe', 'md-analysis'], true);
  assert.deepEqual(runtimeModules(ready), ['qe', 'btp', 'ovito']);
  assert.deepEqual(kinds(ready, 'qe,ovito'), kinds(null));
  assert.deepEqual(runtimeModules(ready), ['qe', 'btp', 'ovito']);
});

test('reinstall is explicit, requires a managed install and rechecks host eligibility', () => {
  const state = host(['qe']);
  assert.equal(installableComponent('qe', state, 'reinstall'), null);
  state.runtime.installed.dft = { version: 'existing' };
  assert.equal(installableComponent('qe', state), null);
  assert.equal(installableComponent('qe', state, 'reinstall'), 'dft');
  state.runtime.installed.md = { version: 'existing' };
  assert.equal(installableComponent('ovito', state, 'reinstall'), 'md');
  assert.equal(installableComponent('lammps', state, 'reinstall'), 'md');
  state.runtime.progress = { component: 'md', state: 'installing' };
  assert.equal(installableComponent('qe', state, 'reinstall'), null);
  state.runtime.progress.state = 'failed';
  assert.equal(installableComponent('ovito', state), null);
  assert.equal(installableComponent('ovito', state, 'reinstall'), 'md');
  state.runtime.requirements = { md: { compatible: false } };
  assert.equal(installableComponent('lammps', state, 'reinstall'), null);
  state.runtime.downloadAvailable = false;
  assert.equal(installableComponent('qe', state, 'reinstall'), null);
});

test('Compute and Add node agree when a dependency is disabled or not yet validated', () => {
  const state = host(['qe', 'md-analysis'], true);
  state.runtime.installed.md = { version: 'existing' };
  assert.deepEqual(readyModules(null, new Set()), []);
  assert.deepEqual(runtimeModules(state), ['qe', 'btp', 'lammps', 'ovito']);
  assert.deepEqual(readyModules(state, new Set()), ['qe', 'btp', 'ovito']);
  assert.deepEqual(readyModules(state, disabledModules('qe')), ['ovito']);
  assert.deepEqual(readyModules(state, disabledModules('qe,ovito')), []);
  assert.deepEqual(kinds(state, 'qe,ovito'), kinds(null));
});

test('QE setup can finish missing libraries without replacing an installed or detected solver', () => {
  const state = host(['qe']);
  const item = { installed: true, elements: 1, totalElements: 1, downloadBytes: 100 };
  state.pseudopotentials = {
    version: 'fixture', source: 'fixture', libraries: { precision: item, efficiency: { ...item, installed: false } },
    progress: { state: 'idle', downloadedBytes: 0, library: null },
  };
  state.runtime.downloadAvailable = false;
  assert.deepEqual(missingLibraries(state), ['efficiency']);
  assert.equal(installableComponent('qe', state), 'dft');
  state.runtime.progress = { state: 'verifying', component: 'dft', library: 'efficiency', tool: 'qe', totalBytes: 100, downloadedBytes: 100 };
  assert.equal(moduleReadiness('qe', state).status, 'installing');
  assert.equal(installableComponent('qe', state), null);
  state.runtime.progress.state = 'failed';
  assert.equal(installableComponent('qe', state), 'dft');
  assert.equal(moduleReadiness('qe', state).status, 'ready'); // Custom UPFs still work.
  state.pseudopotentials.libraries.efficiency.installed = true;
  assert.equal(installableComponent('qe', state), null);
  state.pseudopotentials.libraries.precision.installed = false;
  state.runtime.installed.dft = { version: 'fixture' };
  assert.equal(installableComponent('qe', state), 'dft');
  state.pseudopotentials.progress.state = 'downloading';
  assert.equal(installableComponent('qe', state), null);
});

test('only a verified current HPC profile unlocks remote QE without claiming a local solver', () => {
  const profile = {
    id: 'hpc1', name: 'Fixture', ownerId: 'owner', createdAt: '', updatedAt: '', scheduler: 'slurm' as const,
    connection: { host: 'cluster.test', port: 22, username: 'user', authKind: 'agent' as const },
    storage: { scratchRoot: '/scratch/test', purgeWavefunctions: true },
    runtime: { mpiLauncher: ['srun', '--ntasks={ranks}'], environmentModules: [] },
    profileSha256: 'b'.repeat(64), defaults: { nodes: 2, ranksPerNode: 4, memoryMiBPerNode: 1024, wallSeconds: 3600 },
  };
  const inventory: ClusterInventory = { clusters: [profile] };
  assert.equal(verifiedQeSelection(inventory, {}), undefined);
  const probe = { ok: true, latencyMs: 12, solvers: { qe: '/bin/pw.x' }, schedulers: { slurm: true }, scratchWritable: true,
    python: { packagesOk: true }, mpi: { srun: '/bin/srun' } };
  inventory.probes = { [profile.profileSha256]: probe };
  assert.equal(verifiedMdSelection(inventory, {}), undefined);
  const check = { id: 'check', state: 'ready' as const, transfer: 'verified', science: 'pending' };
  inventory.mdChecks = { [profile.profileSha256]: check };
  assert.equal(verifiedMdSelection(inventory, {}), undefined);
  check.science = 'verified';
  assert.equal(verifiedMdSelection(inventory, {})?.profileSha256, profile.profileSha256);
  assert.equal(verifiedMdSelection(inventory, {computeTarget: 'personal'}), undefined);
  assert.equal(availableNodeKinds(null, new Set(), false, true).has('md'), true);
  assert.equal(availableNodeKinds(null, new Set(['lammps']), false, true).has('md'), false);
  assert.equal(availableNodeKinds(null, new Set(), false, true).has('md-analysis'), false);
  const hpc = verifiedQeSelection(inventory, {});
  assert.equal(hpc?.clusterId, profile.id);
  assert.equal(hpc?.profileSha256, profile.profileSha256);
  assert.equal(verifiedQeSelection(inventory, { computeTarget: 'personal' }), undefined);
  assert.equal(verifiedQeSelection(inventory, { computeTarget: 'shared' }), undefined);
  assert.equal(verifiedQeSelection(inventory, { computeTarget: 'hpc', hpc: { ...hpc!, profileSha256: 'c'.repeat(64) } }), undefined);
  inventory.clusters.push({ ...profile, id: 'other' });
  assert.equal(verifiedQeSelection(inventory, {}), undefined);
  assert.equal(verifiedQeSelection(inventory, { computeTarget: 'hpc', hpc }), hpc);
  probe.scratchWritable = false;
  assert.equal(verifiedQeSelection(inventory, { computeTarget: 'hpc', hpc }), undefined);
  const local = host([]);
  const kinds = availableNodeKinds(local, new Set(), true);
  assert.ok(kinds.has('scf'));
  assert.ok(!kinds.has('btp2') && !kinds.has('md'));
  assert.deepEqual(readyModules(local, new Set()), []);
  assert.ok(!availableNodeKinds(local, new Set(['qe']), true).has('scf'));
});


test('a failed OS isolation check blocks solver installs but preserves independent SSSP setup', () => {
  const state = host([]);
  state.runtime.isolation = { available: false, reason: 'No sandbox' };
  for (const id of ['qe', 'ovito', 'lammps'] as const) {
    assert.ok(isolationBlocksSetup(id, state));
    assert.equal(installableComponent(id, state), null);
  }
  state.runtime.availableComponents = ['dft'];
  assert.equal(isolationBlocksSetup('ovito', state), false);
  state.runtime.isolation.available = true;
  assert.equal(installableComponent('qe', state), 'dft');
  state.runtime.isolation.available = false;
  const item = { installed: true, elements: 1, totalElements: 1, downloadBytes: 100 };
  state.pseudopotentials = {
    version: 'fixture', source: 'fixture', libraries: { precision: item, efficiency: { ...item, installed: false } },
    progress: { state: 'idle', downloadedBytes: 0, library: null },
  };
  assert.equal(installableComponent('qe', state), null);
  state.capabilities = { solver: ['qe'] };
  assert.equal(isolationBlocksSetup('qe', state), false);
  assert.equal(installableComponent('qe', state), 'dft');
  assert.ok(readyModules(state, new Set()).includes('qe'));
  state.runtime.installed.dft = { version: 'existing' };
  assert.equal(installableComponent('qe', state, 'reinstall'), null);
  assert.equal(installableComponent('qe', state), 'dft');
});

test('MACE distinguishes system QE, missing managed Python and both supported interpreter names', () => {
  assert.equal(macePrerequisite(null), 'checking');
  assert.equal(macePrerequisite(host([])), 'missing-qe');
  const state = host(['qe']);
  assert.equal(macePrerequisite(state), 'system-qe');
  state.runtime.installed.dft = { executables: { 'pw.x': 'bin/pw.x' } };
  assert.equal(macePrerequisite(state), 'missing-python');
  for (const name of ['python', 'python3']) {
    state.runtime.installed.dft = { executables: { [name]: 'bin/python' } };
    assert.equal(macePrerequisite(state), 'managed');
  }
});

test('transport installs independently on qualified hosts and requires QE for execution', () => {
  const state = host([]);
  const runtime = state.runtime;
  const library = { installed: false, elements: 0, totalElements: 103, downloadBytes: 500 };
  state.pseudopotentials = { libraries: { efficiency: library, precision: library }, version: '1.3.0', source: 'fixture',
    progress: { state: 'idle', library: null, downloadedBytes: 0 } };
  runtime.isolation = { available: true };
  runtime.requirements = { transport: { compatible: true } };
  runtime.availableComponents = ['transport'];
  assert.equal(installableComponent('btp', state), null);
  runtime.availableComponents.push('dft');
  assert.equal(installableComponent('btp', state), 'transport');
  assert.equal(kinds(state).includes('btp2'), false);
  runtime.transportChecking = true;
  state.capabilities = { solver: ['qe', 'md-simulation'] };
  assert.equal(moduleReadiness('btp', state).status, 'checking');
  assert.equal(installableComponent('btp', state), null);
  assert.equal(kinds(state).includes('btp2'), false);
  assert.equal(kinds(state).includes('scf'), true);
  assert.equal(kinds(state).includes('md'), true);
  delete runtime.transportChecking;
  state.capabilities = { solver: [] };
  runtime.installed.dft = {};
  runtime.progress = { tool: 'btp', component: 'transport', state: 'downloading' };
  assert.equal(installableComponent('btp', state), null);
  runtime.progress.state = 'failed';
  assert.equal(installableComponent('btp', state), 'transport');
  runtime.isolation.available = false;
  assert.equal(installableComponent('btp', state), null);
  runtime.isolation.available = true;
  runtime.requirements.transport.compatible = false;
  assert.equal(installableComponent('btp', state), null);
  runtime.transportAvailable = true;
  state.capabilities = { solver: ['qe'] };
  assert.equal(kinds(state).includes('btp2'), true);
  assert.equal(kinds(state, 'btp').includes('btp2'), false);
  assert.equal(installableComponent('btp', state), null);
});
