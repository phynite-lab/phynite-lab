import test from 'node:test';
import assert from 'node:assert/strict';
import { directoryItems, watchDirectories } from '../lib/workspace-directory.ts';
import type { Incoming } from '../lib/live-layout.ts';

const project = { name: 'Si', code: '123456789ABC', updatedAt: '2026-12-01T00:00:00.000Z' };

test('aggregate selection excludes owned projects only in their actual workspace', () => {
  const directory = new Map([['a', [project]], ['b', [project]], ['c', [project]]]);
  const spaces = [{ id:'a', name:'A' }, { id:'b', name:'B' }];
  assert.deepEqual(directoryItems(directory, spaces, [{ workspace:'a', code:project.code }]),
    [{ ...project, workspaceId:'b', workspaceName:'B' }]);
});

test('bounded directory readers never connect to all or personal and discard revoked teams', () => {
  const channels = new Map<string, (frame: Incoming) => void>();
  let accessible: string[] = [];
  let revocations = 0;
  const close = watchDirectories(['all', 'personal', 'a', 'b', 'c'], directory => {
    accessible = [...directory.keys()].filter(id => !!directory.get(id));
  }, (join, receive) => {
    assert.equal(join.host, false);
    assert.equal(join.code, '000000000000');
    channels.set(join.workspace, receive);
    return { close: () => channels.delete(join.workspace), publish: () => {} };
  }, () => { revocations++; });
  assert.deepEqual([...channels.keys()], ['a','b']);
  channels.get('b')!({ type:'projects', projects:[project] });
  assert.deepEqual([...channels.keys()], ['a','c']);
  channels.get('a')!({ type:'closed', code:4003 });
  const late = channels.get('c')!;
  close();
  late({ type:'projects', projects:[project] });
  late({ type:'closed', code:4003 });
  assert.equal(revocations,1);
  assert.deepEqual(accessible, ['b']);
  assert.equal(channels.size, 0);
});
