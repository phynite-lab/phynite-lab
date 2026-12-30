import { canOpenLocalWorkspace, isSessionEndpoint } from '../lib/research-access.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import { localAppMode, localArtifactUrl } from '../lib/local-runtime.ts';

test('hosted builds cannot select local auth through the runtime mode flag', () => {
  const previous = { ...process.env };
  try {
    process.env.PHYNITE_APP_MODE = 'local';
    process.env.PHYNITE_BUILD_TARGET = 'hosted';
    assert.equal(localAppMode(), false);
    process.env.PHYNITE_BUILD_TARGET = 'local';
    delete process.env.PHYNITE_LOCAL_SERVICE_TOKEN;
    assert.throws(() => localAppMode(), /launcher|phynite-lab/);
    process.env.PHYNITE_LOCAL_SERVICE_TOKEN = 'local-service-test';
    process.env.PHYNITE_LOCAL_API_URL = 'https://remote.example';
    assert.throws(() => localAppMode(), /loopback/);
    process.env.PHYNITE_LOCAL_API_URL = 'http://127.0.0.1:49112';
    assert.equal(localAppMode(), true);
  } finally {
    for (const key of Object.keys(process.env)) if (!(key in previous)) delete process.env[key];
    Object.assign(process.env, previous);
  }
});

test('local artifact URLs are bound to the running core origin, path and ticket', () => {
  const ticket = `encoded.${'a'.repeat(64)}`;
  assert.ok(localArtifactUrl(`http://127.0.0.1:49112/__local/artifacts?ticket=${ticket}`, 'http://127.0.0.1:49112'));
  assert.equal(localArtifactUrl(`http://127.0.0.1:49113/__local/artifacts?ticket=${ticket}`, 'http://127.0.0.1:49112'), null);
  assert.equal(localArtifactUrl(`http://127.0.0.1:49112/private?ticket=${ticket}`, 'http://127.0.0.1:49112'), null);
});

test('Research requires an approved Google owner even when a local device identity exists', () => {
  const signedIn = { research: true, provider: 'google', accountId: 'owner', authenticated: true };
  assert.ok(canOpenLocalWorkspace(signedIn));
  assert.ok(canOpenLocalWorkspace({ research: false, authenticated: false }));
  for (const state of [undefined, null, {}, { ...signedIn, authenticated: false },
    { ...signedIn, provider: 'password' }, { ...signedIn, accountId: '' }, { ...signedIn, research: undefined }]) {
    assert.equal(canOpenLocalWorkspace(state), false);
  }
});

test('only session and Google device flow routes are reachable before sign-in', () => {
  assert.ok(isSessionEndpoint('GET', '/api/auth/session'));
  assert.equal(isSessionEndpoint('POST', '/api/auth/session'), false);
  for (const path of ['google/start', 'google/status', 'google/cancel', 'logout']) {
    assert.ok(isSessionEndpoint('POST', '/api/local/cloud/' + path));
    assert.equal(isSessionEndpoint('GET', '/api/local/cloud/' + path), false);
  }
  for (const path of ['login', 'google/access', 'google/start/other', 'monitor', 'open-research']) {
    assert.equal(isSessionEndpoint('POST', '/api/local/cloud/' + path), false);
  }
});
