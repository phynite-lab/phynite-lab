import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { printStartBanner } from '../packages/phynite-lab/lib/start-banner.mjs';

const address = 'http://127.0.0.1:65535';
const moduleUrl = new URL('../packages/phynite-lab/lib/start-banner.mjs', import.meta.url).href;

// Give each terminal profile its own stdout and environment. No global changes
// in the test runner, and a real pipe exercises the launcher's log format.
function banner(columns?: number, { rows = 24, open = false, env = {} }: { rows?: number; open?: boolean; env?: Record<string, string | undefined> } = {}) {
  const script = `
    import { printStartBanner } from ${JSON.stringify(moduleUrl)};
    if (${columns !== undefined}) Object.defineProperties(process.stdout, {
      isTTY: { value: true }, columns: { value: ${columns} }, rows: { value: ${rows} },
    });
    printStartBanner('${address}', { open: ${open} });
  `;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8', env: { NODE_ENV: 'test', TERM: 'xterm-256color', ...env },
  });
  assert.equal(child.status, 0, child.stderr);
  return child.stdout;
}

test('startup output remains machine-readable for pipes and opt-outs', () => {
  const plain = `Phynite Lab is running at ${address}\n`;
  assert.equal(banner(), plain);
  for (const env of [{ TERM: 'dumb' }, { NO_COLOR: '1' }, { FORCE_COLOR: '0' }, { NODE_DISABLE_COLORS: '1' }]) {
    assert.equal(banner(80, { env }), plain);
  }
});

test('interactive banner fits desktop, narrow and short terminals with one intact loopback address', () => {
  for (const columns of [24, 40, 55, 56, 79, 80, 120]) {
    const raw = banner(columns, { open: true });
    assert.ok(raw.includes('\x1b[33mWeb interface:'));
    assert.ok(raw.includes('\x1b[1m' + address + '\x1b[0m'));
    const text = stripVTControlCharacters(raw);
    assert.equal(text.split(address).length, 2);
    assert.ok(text.split('\n').every(line => line.length < columns), `Overflow at ${columns} columns`);
    if (columns >= 56) {
      assert.ok(raw.includes('\x1b[36m████'));
      assert.ok(raw.includes('\x1b[90m╚═'));
    } else assert.match(text, /Phynite Lab/);
    assert.match(text, /Opening your browser/);
  }
  const manual = stripVTControlCharacters(banner(80, { rows: 12 }));
  assert.match(manual, /Phynite Lab/);
  assert.match(manual, /Open the URL above/);
  assert.doesNotMatch(manual, /Opening your browser/);
});

test('invalid origins and accidental secrets are never echoed', () => {
  for (const value of ['https://example.test', 'http://127.0.0.1:65536', address + '?token=private', address + '\x1b[2J', 'http://user:private@127.0.0.1:3000']) {
    assert.throws(() => printStartBanner(value), { message: 'The startup banner requires a loopback HTTP origin.' });
  }
});
