'use strict';

// Stands in for claude while memory is measured (memory.js): the stand-in of
// the smoke check, and the typed line "print <MB>" makes it print that much, as
// a session does that has worked for hours: paragraphs, colours, diffs, frames,
// empty lines, a few wide characters, and now and then a status line that is
// drawn anew. "printed <MB>" comes at the end.

require('../smoke/claude-standin');
const { seededRandom } = require('./data');

const WORDS = 'the invented boat unloads its crates at the quay and leaves with the next tide while a crane swings over harbor logs'.split(' ');
const random = seededRandom(7);
const pick = (n) => Math.floor(random() * n);
const words = (count) => Array.from({ length: count }, () => WORDS[pick(WORDS.length)]).join(' ');

const KINDS = [
  () => `\x1b[38;2;215;119;87m\u25cf\x1b[39m ${words(4 + pick(16))}`,
  () => `  ${words(3 + pick(18))}`,
  () => `  ${words(3 + pick(18))}`,
  () => '',
  () => `  \x1b[48;2;34;92;43m\x1b[38;2;248;248;242m${String(pick(900)).padStart(6)} + ${words(8).padEnd(80)}\x1b[49m\x1b[39m`,
  () => `  \x1b[2m\u23bf\x1b[22m  \x1b[1m${words(2)}\x1b[22m ${words(pick(9))} \x1b[36m${words(1)}.js\x1b[39m`,
  () => `\x1b[2m\u256d${'\u2500'.repeat(90)}\u256e\x1b[22m`,
  () => `  \u6e2f\u53e3 \u{1f6a2} ${words(pick(12))}`,
];
const status = (n) => `\x1b[?2026h\r\x1b[33m* Working\u2026\x1b[39m (${n}s)\x1b[K\x1b[?2026l\r\x1b[K`;

function print(mb) {
  let left = mb * 1024 * 1024;
  let n = 0;
  const more = () => {
    while (left > 0) {
      let text = status(++n);
      for (let i = 0; i < 40; i++) text += `${KINDS[pick(KINDS.length)]()}\r\n`;
      left -= Buffer.byteLength(text);
      if (!process.stdout.write(text)) { process.stdout.once('drain', more); return; }
    }
    process.stdout.write(`printed ${mb}\r\n> `);
  };
  more();
}

let typed = '';
process.stdin.on('data', (chunk) => {
  for (const ch of String(chunk)) {
    if (ch !== '\r') { typed += ch; continue; }
    const [, mb] = /^print (\d+)$/.exec(typed) || [];
    typed = '';
    if (mb) print(Number(mb));
  }
});
