import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import type { PhyniteSession } from '../app/auth-client.ts';
import { connectedIdentity, resolveProfile } from '../lib/account-settings.ts';
import { accountPhoto, refreshPhotoOnReturn, subscribeToPhoto } from '../lib/account-photo.ts';

const cloud = {
  accountId: 'owner', provider: 'google', authenticated: true, research: true,
  user: { id: 'owner', email: 'nara@example.test', name: 'Nara Aditya' },
};
const device: PhyniteSession = {
  mode: 'local', cloud, user: { id: 'device', name: 'Local Researcher', email: '', groups: [], isDeveloper: false },
};

test('Google identity supersedes saved device names and photos without changing research metadata', () => {
  const identity = connectedIdentity(device);
  assert.equal(identity.photoOwner, 'owner');
  assert.equal(identity.email, 'nara@example.test');
  assert.equal(resolveProfile('', identity).displayName, 'Nara Aditya');
  const offline = connectedIdentity({ ...device, cloud: undefined });
  const previous = { ...resolveProfile('', offline), displayName: 'Old nickname', avatarDataUrl: 'data:image/png;base64,AAAA', institution: 'Lab' };
  for (const settings of [resolveProfile(JSON.stringify(previous), identity), resolveProfile('', identity, previous)]) {
    assert.equal(settings.displayName, 'Nara Aditya');
    assert.equal(settings.institution, 'Lab');
    assert.equal(settings.avatarDataUrl, undefined);
  }
  assert.equal(resolveProfile('', offline, previous).displayName, 'Old nickname');
  assert.equal(previous.avatarDataUrl, 'data:image/png;base64,AAAA');
  assert.equal(device.user.id, 'device');
});

test('an explicit local name survives profile and cache reads when the Google name changes', () => {
  const identity = connectedIdentity(device);
  const profile = {
    ...resolveProfile('', identity), displayName: 'Nara A.', displayNameSource: 'custom' as const,
    institution: 'Materials Lab',
  };
  const updated = connectedIdentity({ ...device, cloud: { ...cloud, user: { ...cloud.user, name: 'New Google name' } } });
  for (const account of [identity, updated]) {
    assert.equal(resolveProfile('', account, profile).displayName, 'Nara A.');
    assert.equal(resolveProfile(JSON.stringify(profile), account).displayName, 'Nara A.');
    const renamed = resolveProfile('', account, { ...profile, displayName: 'N. Aditya' });
    assert.equal(renamed.displayName, 'N. Aditya');
    assert.equal(renamed.institution, profile.institution);
    assert.equal(account.email, cloud.user.email);
  }
  assert.equal(device.cloud?.user?.name, 'Nara Aditya');
});

test('a stale name cannot override Google with an invalid source or an unbound identity', () => {
  const identity = connectedIdentity(device);
  const profile = { ...resolveProfile('', identity), displayNameSource: 'custom' as const, displayName: 'Nara A.' };
  for (const displayNameSource of [true, 'old', undefined, null]) {
    assert.equal(resolveProfile(JSON.stringify({ ...profile, displayNameSource }), identity).displayName, identity.name);
  }
  assert.equal(resolveProfile('', identity, { ...profile, displayName: '  ' }).displayName, identity.name);
  const mismatch = connectedIdentity({ ...device, cloud: { ...cloud, accountId: 'other' } });
  assert.notEqual(resolveProfile('', mismatch, profile).displayName, profile.displayName);
});

test('missing Google names fall back to the email handle, never an old nickname or a repeated email', () => {
  for (const name of ['', cloud.user.email]) {
    const identity = connectedIdentity({ ...device, cloud: { ...cloud, user: { ...cloud.user, name } } });
    assert.equal(resolveProfile('{"version":1,"displayName":"Previous"}', identity).displayName, 'Nara');
  }
});

test('the Research photo is only requested for a bound, signed-in Research identity', () => {
  for (const patch of [{ authenticated: false }, { research: false }, { accountId: 'another' },
    { user: undefined }, { provider: 'other' }]) {
    assert.equal(connectedIdentity({ ...device, cloud: { ...cloud, ...patch } }).photoOwner, '');
  }
  assert.equal(connectedIdentity({ ...device, cloud: { ...cloud, accountId: 'another' } }).name, '');
  assert.equal(connectedIdentity(null).photoOwner, '');
});

function photoRequests(t: TestContext) {
  const events = new EventTarget();
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window');
  Object.defineProperty(globalThis, 'window', { configurable: true, value: events });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'window', original);
    else Reflect.deleteProperty(globalThis, 'window');
  });
  const replies: Array<(value: Response) => void> = [];
  const fetch = t.mock.method(globalThis, 'fetch', () => new Promise<Response>(resolve => replies.push(resolve)));
  return {
    fetch, focus: () => events.dispatchEvent(new Event('focus')),
    reply: async (index: number, photo: string, userId = 'owner') => {
      replies[index](Response.json({ photo, userId }));
      await setImmediate();
    },
  };
}

const png = 'data:image/png;base64,iVBORw0KGgo=';
const jpg = 'data:image/jpeg;base64,/9j/';
test('one in-memory read is shared, a photo edit supersedes a slow response, and logout releases it', async t => {
  const { fetch, reply, focus } = photoRequests(t);
  const updates: string[] = [];
  const stop = subscribeToPhoto('owner', () => updates.push(accountPhoto('owner')));
  const stopSecond = subscribeToPhoto('owner', () => {});
  focus();
  assert.equal(fetch.mock.callCount(), 1);
  assert.deepEqual(fetch.mock.calls[0].arguments, ['/api/local/cloud/photo', {
    method: 'GET', cache: 'no-store', credentials: 'same-origin',
  }]);
  refreshPhotoOnReturn('owner');
  focus();
  await reply(1, jpg);
  await reply(0, png);
  assert.deepEqual(updates, [jpg]);
  stopSecond();
  assert.equal(accountPhoto('owner'), jpg);
  stop();
  focus();
  assert.equal(accountPhoto('owner'), '');
  assert.equal(fetch.mock.callCount(), 2);
});

test('a response for another login, an untrusted image or an old subscription cannot replace the avatar', async t => {
  const { fetch, reply, focus } = photoRequests(t);
  subscribeToPhoto('', () => {})();
  assert.equal(fetch.mock.callCount(), 0);
  subscribeToPhoto('owner', () => {})();
  const stop = subscribeToPhoto('owner', () => {});
  await reply(0, png);
  await reply(1, png, 'other');
  assert.equal(accountPhoto('owner'), '');
  for (const invalid of ['https://example.test/photo', 'data:image/svg+xml;base64,QUJD', png + 'a'.repeat(300_000)]) {
    refreshPhotoOnReturn('owner');
    focus();
    await reply(fetch.mock.callCount() - 1, invalid);
    assert.equal(accountPhoto('owner'), '');
  }
  stop();
});
