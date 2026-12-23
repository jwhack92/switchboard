'use strict';

// Lines with a number each, of many kinds, and what is left of them in the text of a
// terminal (text-kept.js). The stand-in prints them after "lines <count> <ms>"; in a
// plain terminal this file is the program:  node numbered.js <from> <count> <ms>
//
// Line n begins with "#n:" and ends with "~", so it is known again however the terminal
// breaks it. Spaces are not compared: a line that was broken at another width has
// others at the break.
//
// The console of Windows loses a letter itself: when a program has just filled a row to
// its last column and the console gets another size, what is printed next stands over that
// letter, on its own screen too.

const WORDS = 'the boat unloads its crates while a gull looks on and nobody counts them'.split(' ');
const words = (n, count) => Array.from({ length: count }, (_, i) => WORDS[(n * 7 + i * 5) % WORDS.length]).join(' ');

/** What stands in line n, without colours. */
function contentOf(n) {
  if (n % 23 === 0) return words(n, 60);                    // longer than any window is wide
  if (n % 11 === 0) return `\u6e2f\u53e3 \u{1f6a2} ${words(n, 9)} caf\xe9`;
  if (n % 5 === 0) return '';
  return words(n, 3 + n % 14);
}

/** Line n as it is printed. */
function lineOf(n) {
  const color = n % 3 === 0 ? [`\x1b[38;2;${n % 256};120;200m`, '\x1b[0m'] : n % 7 === 0 ? ['\x1b[1;48;5;24m', '\x1b[22;49m'] : ['', ''];
  return `#${n}:${color[0]}${contentOf(n)}${color[1]}~`;
}

// Not between the two halves of one character: as bytes they would be two broken ones. And the
// console of Windows 10 prints the rest of a frame's mark that comes in two pieces as text.
const INSIDE = process.platform === 'win32' ? /[\ud800-\udbff]$|\x1b(?:\[(?:\?\d*)?)?$/ : /[\ud800-\udbff]$/; // eslint-disable-line no-control-regex

const bare = (text) => text.replace(/\s+/g, '');

/** All of `count` lines, cut anywhere as a pipe does, also in the middle of a colour, and part of it in frames (DECSET 2026). */
function piecesOf(from, count) {
  let text = '';
  for (let n = from; n < from + count; n++) {
    const line = `${lineOf(n)}\r\n`;
    text += n % 40 === 0 ? `\x1b[?2026h${line}\x1b[?2026l` : line;
  }
  const pieces = [];
  for (let at = 0, i = from; at < text.length; i++) {
    const size = 40 + (i * 397) % 1500;
    let end = at + size;
    while (end < text.length && INSIDE.test(text.slice(end - 10, end))) end++;
    pieces.push(text.slice(at, end));
    at = end;
  }
  return pieces;
}

/** Prints them, one piece every `ms`, and says how far it is. */
function print(from, count, ms, done = () => {}) {
  const pieces = piecesOf(from, count);
  const next = () => {
    if (!pieces.length) { process.stdout.write(`printed to ${from + count - 1}.\r\n`); done(); return; }
    // Each by itself, also without a pause: Node cuts what is longer than 8,192 characters there, in a mark too.
    for (const piece of pieces.splice(0, ms ? 1 : pieces.length)) process.stdout.write(piece);
    setTimeout(next, ms);
  };
  next();
}

/** What stands around the first character that is another one, and what should. */
function differs(is, wanted) {
  let at = 0;
  while (at < is.length && is[at] === wanted[at]) at++;
  const around = (text) => JSON.stringify(text.slice(Math.max(0, at - 20), at + 20));
  return `after ${at} characters it has ${around(is)} and not ${around(wanted)}`;
}

const cellsOf = (char) => (/[\u6e2f\u53e3\u{1f6a2}]/u.test(char) ? 2 : 1); // the wide ones in contentOf()

/**
 * Is one letter of line n missing, and nothing else, that stood in the last column of a full
 * row at one of these widths? Then { letter, width }. Where the same letter stands there
 * twice, it can be either.
 */
function lostAtEdge(n, content, widths) {
  const printed = [...`#${n}:${contentOf(n)}`], is = `#${n}:${content}`;
  let cells = 0;
  for (const [at, letter] of printed.entries()) {
    cells += cellsOf(letter);
    const width = letter === ' ' ? 0 : widths.find((one) => cells % one === 0);
    if (width && bare(printed.toSpliced(at, 1).join('')) === is) return { letter, width };
  }
  return null;
}

/**
 * Looks for the lines in the text of a terminal: { first, last, wrong, notes }. wrong says what
 * is not as it was printed: a line that is missing, there twice, or another one.
 * wiped: the last lines there were when a program cleared its screen, where what stood
 * above it stays. The lines before that, `atMost` of them, are gone rightly.
 * widths: those the console had, for the letter it loses itself. notes has the lines, by
 * their number, where that is let through.
 */
function look(text, { wiped = [], atMost = 0, widths = [], platform = process.platform } = {}) {
  const found = [...bare(text).matchAll(/#(\d+):([^#~]*)~/g)].map(([, n, content]) => ({ n: Number(n), content }));
  const at = found.findIndex(({ n }, i) => i && n !== found[i - 1].n + 1 && !(wiped.includes(n - 1) && n > found[i - 1].n && n - 1 - found[i - 1].n <= atMost));
  const notes = new Map();
  const changed = found.find(({ n, content }) => {
    if (content === bare(contentOf(n))) return false;
    const lost = platform === 'win32' && lostAtEdge(n, content, widths);
    if (lost) notes.set(n, `line ${n} has lost the "${lost.letter}" in the last of ${lost.width} columns: ${differs(content, bare(contentOf(n)))}`);
    return !lost;
  });
  const around = (n) => { const from = text.indexOf(`#${n}:`); return JSON.stringify(text.slice(from, from + 600)); };
  return {
    first: found[0]?.n ?? null,
    last: found.at(-1)?.n ?? null,
    wrong: at > 0 ? `after line ${found[at - 1].n} comes line ${found[at].n}: ${around(found[at - 1].n)}` : changed ? `line ${changed.n} is another one: ${differs(changed.content, bare(contentOf(changed.n)))}` : '',
    notes,
  };
}

/** Where the text of before is no longer in the one of now, both without spaces: '' or what follows there in each. */
function parted(before, now, around = 80) {
  if (now.includes(before)) return '';
  let same = 0, more = before.length;
  while (more - same > 1) { const half = (same + more) >> 1; if (now.includes(before.slice(0, half))) same = half; else more = half; }
  const at = now.indexOf(before.slice(0, same)) + same;
  const from = Math.max(0, same - around);
  return `${JSON.stringify(before.slice(from, same))} was followed by ${JSON.stringify(before.slice(same, same + around))} and is now by ${JSON.stringify(now.slice(at, at + around))}`;
}

module.exports = { lineOf, contentOf, piecesOf, print, look, bare, parted };

if (require.main === module) print(...process.argv.slice(2).map(Number));
