'use strict';

// Stands in for claude in stops.js: the stand-in of the smoke check, with what a day leaves in a
// terminal: a long scrollback and a full screen of colored text, some hundred different characters.
// full.json in the run folder says which sessions go on printing, and with how many lines each begins: { <session>: { prints, lines } }.
// With a kind as well, the lines are those of after-a-crash.js.
// The typed line "flood <n>" prints n lines at once.

const fs = require('fs');
const path = require('path');
const { coloredLine } = require('../smoke/full-text');

const [runDir, , ...args] = process.argv.slice(2);
require('../smoke/claude-standin');

const FIRST_LINES = 6000;
const PRINT_EVERY_MS = 100;

const id = args[args.indexOf('--resume') + 1];
const { prints, kind, lines: first = FIRST_LINES } = (args.includes('--resume') && JSON.parse(fs.readFileSync(path.join(runDir, 'full.json'), 'utf8'))[id]) || {};
let n = 0;
const lines = (count) => Array.from({ length: count }, () => coloredLine(++n)).join('\r\n') + '\r\n';
if (args.includes('--resume')) process.stdout.write(`${kind ? require('./after-a-crash').textOf(kind, 1, first) : lines(first)}> `);
if (prints) {
  let full = false;
  process.stdout.on('drain', () => { full = false; });
  setInterval(() => { if (!full) full = !process.stdout.write(lines(3)); }, PRINT_EVERY_MS);
}

let typed = '';
process.stdin.on('data', (chunk) => {
  for (const ch of String(chunk)) {
    if (ch !== '\r') { typed += ch; continue; }
    const count = Number(/flood (\d+)$/.exec(typed)?.[1] || 0);
    typed = '';
    if (count) process.stdout.write(`${lines(count)}flooded\r\n> `);
  }
});
