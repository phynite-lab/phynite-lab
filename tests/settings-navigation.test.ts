import test from 'node:test';
import assert from 'node:assert/strict';
import { localSetupDestination, legacyAccountDestination, searchSettingsSections, searchSettingsControls, settingsSections } from '../app/account-navigation.ts';
import { displayDuration, displayQuanta, measuredComputeSeconds, recordedCpuSeconds, recordedRunSeconds } from '../lib/usage-display.ts';

test('settings search finds researcher tasks in either language and requires each term', () => {
  assert.deepEqual(searchSettingsSections('vram').map(item => item.id), ['compute']);
  assert.deepEqual(searchSettingsSections('kuota').map(item => item.id), ['storage']);
  assert.deepEqual(searchSettingsSections('email hasil').map(item => item.id), ['notifications']);
  assert.deepEqual(searchSettingsSections('compute storage'), []);
});

test('local Settings has one personal destination, including searches for the former profile', () => {
  const local = searchSettingsSections('', 'local');
  assert.deepEqual(local.filter(item => item.group === 'personal').map(item => [item.id, item.href]), [['account', '/account']]);
  assert.ok(!local.some(item => item.href === '/billing' || item.href === '/account/account'));
  for (const query of ['profile', 'profil riset', 'Google', 'nama tampilan', 'account', 'akun']) {
    assert.deepEqual(searchSettingsSections(query, 'local').map(item => item.href), ['/account'], query);
  }
  assert.deepEqual(searchSettingsSections('', 'hosted').filter(item => item.group === 'personal').map(item => item.href), ['/account', '/account/account']);
});

test('local personal settings link to their exact controls on Account', () => {
  for (const [query, anchor] of [
    ['display name', 'research-identity'], ['nama tampilan', 'research-identity'],
    ['photo', 'profile-photo'], ['foto profil', 'profile-photo'], ['institution', 'research-identity'],
    ['bidang riset', 'research-identity'], ['monitoring', 'monitoring'], ['pemantauan', 'monitoring'],
    ['billing', 'account-billing'], ['saldo', 'account-billing'], ['login', 'account-identity'],
  ]) {
    assert.deepEqual(searchSettingsControls(query, 'local').map(item => item.href), [`/account#${anchor}`], query);
  }
  assert.deepEqual(searchSettingsControls('username', 'local'), []);
  assert.deepEqual(searchSettingsControls('username', 'hosted').map(item => item.href), ['/account#sign-in-details']);
  assert.deepEqual(searchSettingsControls('saldo', 'hosted').map(item => item.href), ['/billing#payments']);
  assert.deepEqual(searchSettingsControls('monitoring', 'hosted'), []);
});

test('local aliases preserve fragments without intercepting hosted Account bookmarks', () => {
  for (const [section, hash] of [['account', '#cloud'], ['account', '#monitoring'], ['profile', '#profile-photo'], ['profile', '']]) {
    assert.deepEqual(legacyAccountDestination(section, hash, 'local'), { pathname: '/account', hash });
    assert.equal(legacyAccountDestination(section, hash, 'hosted'), null);
  }
  for (const section of ['subscription', 'billing']) {
    assert.deepEqual(legacyAccountDestination(section, '', 'local'), { pathname: '/account', hash: '#account-billing' });
  }
  assert.deepEqual(legacyAccountDestination('subscription', '#payments'), { pathname: '/billing', hash: '#payments' });
});

test('legacy settings links preserve intended destination and fragments', () => {
  assert.deepEqual(legacyAccountDestination('computer'), { pathname: '/account/compute', hash: '#your-computer' });
  assert.deepEqual(legacyAccountDestination('computer', '#worker'), { pathname: '/account/compute', hash: '#worker' });
  assert.deepEqual(legacyAccountDestination('preferences', '#notifications'), { pathname: '/account/notifications', hash: '#notifications' });
  assert.deepEqual(legacyAccountDestination('preferences'), { pathname: '/account/appearance', hash: '' });
});

test('local settings search links directly to external agents and preserves legacy routes', () => {
  assert.equal(searchSettingsControls('quota', 'local').some(item => item.href === '/account/storage#local-storage'), true);
  assert.equal(searchSettingsControls('quota').some(item => item.href === '/account/storage#cloud-storage'), true);
  assert.equal(searchSettingsControls('md simulation', 'local').some(item => item.href.includes('?workload')), false);
  assert.ok(settingsSections.some(item => item.id === 'account'));
  assert.ok(!settingsSections.some(item => item.href.includes('ai-providers')));
  for (const query of ['skill', 'codex', 'claude', 'antigravity']) {
    assert.deepEqual(searchSettingsControls(query, 'local').map(item => item.href), ['/account/ai-agents#external-skills']);
    assert.deepEqual(searchSettingsControls(query, 'hosted'), []);
  }
  const agents = { pathname: '/account/ai-agents', hash: '#external-skills' };
  assert.deepEqual(legacyAccountDestination('ai-providers'), agents);
  assert.deepEqual(legacyAccountDestination('privacy', '#external-skills'), agents);
  assert.equal(legacyAccountDestination('privacy', '#current-session'), null);
  assert.deepEqual(searchSettingsSections('agen ai', 'local').map(item => item.id), ['ai-agents']);
  assert.deepEqual(searchSettingsSections('agents', 'hosted'), []);
});

test('settings list Skills and leave Tools in the workspace', () => {
  for (const term of ['tools', 'modul', 'ovito', 'install quantum espresso']) {
    assert.deepEqual(searchSettingsSections(term, 'local'), []);
  }
  for (const [query, href] of [['custom guide', '/account/skills'], ['skill', '/account/skills']]) {
    assert.deepEqual(searchSettingsSections(query, 'local').map(entry => entry.href), [href]);
    assert.deepEqual(searchSettingsSections(query, 'hosted'), []);
  }
});

test('local hardware settings contain no module installers or database credentials', () => {
  for (const query of ['Materials Project', 'API key', 'kunci database', 'sssp', 'pustaka', 'mlip', 'lammps', 'ovito', 'pseudopotential', 'worker connection']) {
    assert.deepEqual(searchSettingsControls(query, 'local'), [], query);
  }
  for (const query of ['ram', 'parallel jobs', 'memori']) {
    assert.deepEqual(searchSettingsControls(query, 'local').map(item => item.href), ['/account/compute#compute-defaults']);
  }
  assert.equal(localSetupDestination('#materials-project'), '/workspace?view=materials&tab=materials-project');
  assert.equal(localSetupDestination('#pseudopotentials'), '/workspace?view=modules&module=qe#pseudopotentials');
  assert.equal(localSetupDestination('#mlip'), '/workspace?view=modules&module=qe#mlip');
  assert.equal(localSetupDestination('#runtime'), '/workspace?view=modules');
  assert.equal(localSetupDestination('#cloud-compute'), '/workspace?view=compute&source=cloud');
  assert.equal(localSetupDestination('#hpc-clusters'), null);
});

test('run and solver time remain distinct and incomplete history is unavailable', () => {
  const run = { startedAt: '2026-10-28T00:00:00Z', completedAt: '2026-10-28T02:00:00Z', computeSeconds: 3600 };
  assert.equal(recordedRunSeconds(run), 7200);
  assert.equal(measuredComputeSeconds(run), 3600);
  assert.equal(recordedRunSeconds({ startedAt: run.startedAt }), null);
  assert.equal(recordedRunSeconds({ startedAt: run.completedAt, completedAt: run.startedAt }), null);
  assert.equal(recordedRunSeconds({ startedAt: 'invalid', completedAt: run.completedAt }), null);
  assert.equal(measuredComputeSeconds({}), null);
  assert.equal(measuredComputeSeconds({ computeSeconds: 0 }), 0);
  assert.equal(displayQuanta(undefined), '—');
  assert.equal(displayQuanta(0), '0 Q');
});

test('short recorded durations remain visible and missing values stay unavailable', () => {
  assert.equal(displayDuration(12, 'en'), '12 sec');
  assert.equal(displayDuration(90, 'en'), '1.5 min');
  assert.equal(displayDuration(5400, 'en'), '1.5 hr');
  assert.equal(displayDuration(null), '—');
  assert.equal(displayDuration(NaN), '—');
});

test('draft and unfinished jobs never turn missing CPU allocation into zero hours', () => {
  assert.equal(recordedCpuSeconds({ totalRuns: 2, measuredRuns: 0, unmeasuredRuns: 1, unmeasuredCpuRuns: 1, allocatedCpuSeconds: 0 }), null);
  assert.equal(recordedCpuSeconds({ totalRuns: 1, measuredRuns: 0, unmeasuredRuns: 0, unmeasuredCpuRuns: 0, allocatedCpuSeconds: 0 }), null);
  assert.equal(recordedCpuSeconds({ totalRuns: 2, measuredRuns: 1, unmeasuredRuns: 1, unmeasuredCpuRuns: 1, allocatedCpuSeconds: 3600 }), 3600);
  assert.equal(recordedCpuSeconds({ totalRuns: 0, measuredRuns: 0, unmeasuredRuns: 0, unmeasuredCpuRuns: 0, allocatedCpuSeconds: 0 }), 0);
});
