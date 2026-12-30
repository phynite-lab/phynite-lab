import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { stripVTControlCharacters } from 'node:util';
import { printStartBanner } from '../packages/phynite-lab/lib/start-banner.mjs';

const address = 'http://127.0.0.1:65535';
const moduleUrl = new URL('../packages/phynite-lab/lib/start-banner.mjs', import.meta.url).href;

// Give each terminal profile its own stdout and environment. No global changes
// in the test runner, and a real pipe exercises the launcher's log format.
function banner(columns?: number, { rows = 24, open = false, foreground = false, env = {} }: { rows?: number; open?: boolean; foreground?: boolean; env?: Record<string, string | undefined> } = {}) {
  const script = `
    import { printStartBanner } from ${JSON.stringify(moduleUrl)};
    if (${columns !== undefined}) Object.defineProperties(process.stdout, {
      isTTY: { value: true }, columns: { value: ${columns} }, rows: { value: ${rows} },
    });
    printStartBanner('${address}', { open: ${open}, foreground: ${foreground} });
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
    assert.doesNotMatch(raw, /\x1b\[(?![012]m)|[╚═╔╗╝║]|Web interface/);
    assert.ok(raw.includes('\x1b[1m' + address + '\x1b[0m'));
    const text = stripVTControlCharacters(raw);
    assert.equal(text.split(address).length, 2);
    assert.ok(text.split('\n').every(line => line.length < columns), `Overflow at ${columns}`);
    if (columns >= 80) {
      assert.ok(text.includes('█████████   ███'));
      assert.ok(text.includes('█▄▀▀▄ █▄▀▀▄'));
    } else assert.match(text, /phynite-lab/);
    assert.match(text, /Opening in browser/);
    assert.doesNotMatch(text, /Ctrl\+C/);
  }
  const manual = stripVTControlCharacters(banner(80, { rows: 10, foreground: true }));
  assert.match(manual, /██████    phynite-lab/);
  assert.match(manual, /Open in browser/);
  assert.match(manual, /Ctrl\+C to stop/);
  assert.doesNotMatch(manual, /Opening in browser/);
});

test('the wide terminal mark has exactly the same pixels as the compact Phynite mark', () => {
  const rows = stripVTControlCharacters(banner(80)).split('\n').slice(1, 6);
  const pixels = rows.flatMap(line => ['▀█', '▄█'].map(fill =>
    Array.from(line.slice(2, 17), char => fill.includes(char) ? '1' : '0').join('')));
  const mask = ['00100', '01110', '11101'];
  assert.deepEqual(pixels.slice(1), mask.flatMap(row => Array(3).fill(row.replace(/./g, bit => bit.repeat(3)))));
});

test('invalid origins and accidental secrets are never echoed', () => {
  for (const value of ['https://example.test', 'http://127.0.0.1:65536', address + '?token=private', address + '\x1b[2J', 'http://user:private@127.0.0.1:3000']) {
    assert.throws(() => printStartBanner(value), { message: 'The startup banner requires a loopback HTTP origin.' });
  }
});
