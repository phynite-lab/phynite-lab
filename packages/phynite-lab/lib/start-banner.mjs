// Two terminal columns per square pixel. The mark follows the occupied cells of
// public/brand/phynite-mark-dark.png on its 5 × 3 grid (00100, 01110, 11101).
const mark = [
  '        ████╗',
  '        ████║',
  '    ████████████╗',
  '    ████████████║',
  '████████████╔═══████╗',
  '████████████║   ████║',
  '╚═══════════╝   ╚═══╝',
];
const name = [
  '██████╗ ██╗  ██╗██╗  ██╗███╗  ██╗██╗████████╗███████╗',
  '██╔══██╗██║  ██║╚██╗██╔╝████╗ ██║██║╚══██╔══╝██╔════╝',
  '██████╔╝███████║ ╚███╔╝ ██╔██╗██║██║   ██║   █████╗',
  '██╔═══╝ ██╔══██║  ██╔╝  ██║╚████║██║   ██║   ██╔══╝',
  '██║     ██║  ██║  ██║   ██║ ╚███║██║   ██║   ███████╗',
  '╚═╝     ╚═╝  ╚═╝  ╚═╝   ╚═╝  ╚══╝╚═╝   ╚═╝   ╚══════╝',
];
const lab = [
  '██╗      █████╗ ██████╗',
  '██║     ██╔══██╗██╔══██╗',
  '██║     ███████║██████╔╝',
  '██║     ██╔══██║██╔══██╗',
  '███████╗██║  ██║██████╔╝',
  '╚══════╝╚═╝  ╚═╝╚═════╝',
];
const paint = (code, text) => `\x1b[${code}m${text}\x1b[0m`;

function artwork(columns, rows) {
  if (columns < 56 || rows < 21) {
    if (columns < 27 || rows < 10) return [paint(36, 'Phynite Lab')];
    return ['      ██', '    ██████    Phynite Lab', '  ██████  ██'].map(line => paint(36, line));
  }
  const lines = columns >= 80
    ? [...name, ...lab].map((line, i) => (mark[i - 2] ?? '').padEnd(24) + line)
    : [...name, ...mark.map((line, i) => (lab[i] ?? '').padEnd(29) + line)];
  return lines.map(line => '  ' + line.replace(/█+|[^█ ]+/gu, run => paint(run.startsWith('█') ? 36 : 90, run)));
}

export function printStartBanner(url, { open = false } = {}) {
  // Never print extra URL components, credentials, or terminal control bytes.
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(url) || !URL.canParse(url)) {
    throw new Error('The startup banner requires a loopback HTTP origin.');
  }
  const { isTTY, columns, rows } = process.stdout;
  const { NO_COLOR, NODE_DISABLE_COLORS, FORCE_COLOR, TERM } = process.env;
  if (!isTTY || NO_COLOR || NODE_DISABLE_COLORS || FORCE_COLOR === '0' || TERM === 'dumb' || !columns) {
    console.log(`Phynite Lab is running at ${url}`);
    return;
  }
  const label = paint(33, 'Web interface:');
  const address = paint(1, url);
  const location = columns > 22 + url.length ? `  ${label}      ${address}` : `${label}\n${address}`;
  const opening = 'Opening your browser… If it stays closed, visit the URL above.';
  const hint = open ? (columns > opening.length + 2 ? opening : 'Opening your browser…') : 'Open the URL above in your browser.';
  const lines = ['', ...artwork(columns, rows), '', location];
  if (columns > hint.length + 2) lines.push('', '  ' + paint(90, hint));
  console.log(lines.join('\n'));
}
