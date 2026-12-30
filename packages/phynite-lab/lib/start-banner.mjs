// The 5 × 3 Phynite mark in public/brand/phynite-mark-dark.png.
// Half-blocks preserve square pixels in a two-to-one terminal cell.
const mark = [
  '      ▄▄▄',
  '      ███',
  '   █████████',
  '▄▄▄██████▀▀▀▄▄▄',
  '█████████   ███',
];
const wordmark = [
  '      █                  ▀   ▄              ▀█        █',
  '█▄▀▀▄ █▄▀▀▄ █   █ █▄▀▀▄ ▀█  ▀█▀▀ ▄▀▀▀▄       █   ▀▀▀▄ █▄▀▀▄',
  '█   █ █   █  █ █  █   █  █   █   █▄▄▄█ ▀▀▀▀  █  ▄▀▀▀█ █   █',
  '█▀▄▄▀ █   █   █   █   █ ▄█▄  ▀▄▄ ▀▄▄▄▄      ▄█▄ ▀▄▄▀█ █▀▄▄▀',
  '█           ▄█',
];
const paint = (code, text) => `\x1b[${code}m${text}\x1b[0m`;

function artwork(columns, rows) {
  // Keep the terminal's own foreground for contrast on dark and light themes.
  if (columns >= 80 && rows >= 12) {
    return mark.map((line, i) => '  ' + line.padEnd(18) + wordmark[i]);
  }
  if (columns >= 27 && rows >= 9) {
    return ['      ██', '    ██████    ' + paint(1, 'phynite-lab'), '  ██████  ██'];
  }
  return [paint(1, 'phynite-lab')];
}

export function printStartBanner(url, { open = false, foreground = false } = {}) {
  // Never print extra URL components, credentials, or terminal control bytes.
  if (!/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/?$/.test(url) || !URL.canParse(url)) {
    throw new Error('The startup banner requires a loopback HTTP origin.');
  }
  const { isTTY, columns, rows } = process.stdout;
  const { NO_COLOR, NODE_DISABLE_COLORS, FORCE_COLOR, TERM } = process.env;
  if (!isTTY || NO_COLOR || NODE_DISABLE_COLORS || FORCE_COLOR === '0' || TERM === 'dumb' || !columns) {
    console.log(`Phynite Lab is running at ${url}`);
    if (foreground) console.log('Press Ctrl+C to stop.');
    return;
  }
  const indent = columns > url.length + 2 ? '  ' : '';
  const address = indent + paint(1, url);
  const hint = open ? 'Opening in browser…' : 'Open in browser';
  const stop = 'Ctrl+C to stop';
  const lines = ['', ...artwork(columns, rows), ''];
  const width = Math.min(columns - 1, 79);
  const status = foreground ? hint + '    ' + stop : hint;
  if (width >= url.length + status.length + 6) {
    lines.push(address + ' '.repeat(width - indent.length - url.length - status.length) + paint(2, status));
  } else {
    lines.push(address, indent + paint(2, hint));
    if (foreground) lines.push(indent + paint(2, stop));
  }
  console.log(lines.join('\n') + '\n');
}
