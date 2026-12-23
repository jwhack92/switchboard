'use strict';

// The text of a full screen, for full-screens.js here and stops.js of the bench: what programs
// draw in a day of work, in many colors, and with characters of which each has to be measured.

const COLUMNS = 150;
const WORDS = 'const boat = harbor.open(crate, 42); // The tide "turns" at 07:15 - [x] Update src/pier/index.js +18 -3 return { lantern: true } && await quay?.load() Zebra JKQVWXY 6890 #@$%^*~|<>'.split(' ');
// Boxes, bullets, arrows, a check, letters with accents: what Claude Code and other programs draw with.
const MARKS = [...'─│╭╮╰╯├┤┬┴┼═║●○◆▪▸▾✓✗→←↑↓…·«»äöüßéèàçñø█▌░▒'];
// As a theme has them: some colors for code, and the grounds of added and removed lines.
const COLORS = [[215, 119, 87], [177, 185, 249], [78, 186, 101], [255, 107, 128], [255, 193, 7], [153, 153, 153], [102, 217, 239], [249, 38, 114], [166, 226, 46], [230, 219, 116], [174, 129, 255], [248, 248, 242]];
const GROUNDS = ['', '', '', '', '', '48;2;34;92;43;', '48;2;122;41;54;'];

/** One line: words in colors of their own, as code and diffs have them, and some marks between them. */
function coloredLine(n) {
  let text = `\x1b[2m${String(n).padStart(7)}\x1b[0m `;
  const ground = GROUNDS[n % GROUNDS.length];
  for (let at = 8, i = 0; ; i++) {
    const seed = n * 31 + i * 17;
    const word = i % 5 === 4 ? MARKS[(seed * 7) % MARKS.length].repeat(3) : WORDS[seed % WORDS.length];
    at += word.length + 1;
    if (at > COLUMNS) return text;
    text += `\x1b[${ground}${seed % 9 ? '' : '1;'}38;2;${COLORS[(seed * 3) % COLORS.length].join(';')}m${word}\x1b[0m `;
  }
}

module.exports = { coloredLine };
