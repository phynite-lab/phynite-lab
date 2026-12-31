import test from 'node:test';
import assert from 'node:assert/strict';
import { installingTool, runtimeProgressDisplay } from '../lib/runtime-progress.ts';

test('download byte percentages never imply package extraction is complete', () => {
  const bytes = { downloadedBytes: 100, totalBytes: 100 };
  assert.deepEqual(runtimeProgressDisplay({ state: 'downloading', ...bytes }), { stage: 'downloading', downloadPercent: '100' });
  assert.deepEqual(runtimeProgressDisplay({ state: 'installing', phase: 'unpacking', ...bytes }), { stage: 'unpacking', downloadPercent: undefined });
  for (const state of ['installing', 'verifying', 'complete', 'failed']) {
    assert.deepEqual(runtimeProgressDisplay({ state, ...bytes }), { stage: state, downloadPercent: undefined });
  }
  assert.equal(runtimeProgressDisplay({ state: 'failed', phase: 'unpacking', ...bytes }).stage, 'failed');
  assert.equal(runtimeProgressDisplay({ state: 'downloading', downloadedBytes: 10, totalBytes: 0 }).downloadPercent, undefined);
});

test('partial transfers never round up to a completed download', () => {
  assert.equal(runtimeProgressDisplay({ state: 'downloading', downloadedBytes: 999, totalBytes: 1000 }).downloadPercent, '99');
});

test('stopping keeps the installer reserved until cancellation finishes', () => {
  assert.equal(installingTool({ state: 'cancelling' }), true);
  assert.equal(installingTool({ state: 'cancelled' }), false);
  for (const downloadedBytes of [-1, Infinity, NaN, 3.5, 101]) {
    assert.equal(runtimeProgressDisplay({ state: 'downloading', totalBytes: 100, downloadedBytes }).downloadPercent, undefined);
  }
  assert.equal(runtimeProgressDisplay({ state: 'downloading', totalBytes: 100, downloadedBytes: 29 }).downloadPercent, '29');
});
