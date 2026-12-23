'use strict';
// test-support/windows-console.js: a model of the console of Windows, programs on it in a random
// order, and the terminal of the page beside it, which gets its sizes earlier than the console.
//
//   planOf(seed, options)    { seed, build, cols, rows, steps }, build being 10 or 11 (of Windows)
//                            isUsual: windows as people have them, the console a moment behind, each drawing in one
//                            piece. No program clears the screen in just that moment, unless isHasty.
//   faultOf(plan)            null when all is right after things came to rest, else { kind, ... }
//   smallest(plan)           the plan without the steps that the fault does not need
//
// What comes from the comments and the recorded cases (test/console-redraw.test.js, test/replaced-screen.test.js):
//   - it gets a size later than the page, and draws its whole screen for it from the first cell on; for sizes
//     that come close together it draws once, for the last
//   - a drawing: the cursor hidden, ESC[H, each row with ESC[K unless it is full, the cursor by its number.
//     Windows 10 hides it with ESC[25l, without the question mark
//   - Windows 11, a line longer than the row: a new line, back to the end of the full row by its number, the
//     last character once more, and on from there. A row that it fills with blanks, and one that is one short
//     of full, ends with ESC[row;1H and a line feed
//   - Windows 10 ends each row it has wrapped with a new line, as if the program had, and does not say that
//     a program goes to the other screen: it draws that over the normal one
//   - at another width it wraps its lines anew; with more rows the new ones are empty, at the bottom
// GUESS marks what nobody has recorded.
//
// The truth is the text of the model: what went up out of its screen, and its screen. A line that stands
// there whole has to be in the page once, and none may be there twice. A line that a program wiped is in neither.
//
// It must stay free of node:test. test/windows-console-random.test.js has the seeds.

const { openPage, carry } = require('./carried-terminals');
const { createRandom } = require('../scripts/random-user/steps');
const { createSessionHandover } = require('../session-handover');
const TerminalQueue = require('../public/terminal-queue');

const E = '\x1b';
const SCROLLBACK = 3000;
const WORDS = 'the while and boat a nobody unloads gull counts its looks them crates on quay tide mast lamp rope'.split(' ');

class WindowsConsole {
  constructor({ build, cols, rows }) {
    Object.assign(this, { build, cols, rows, x: 0, y: 0, above: [], out: [], other: null });
    this.screen = this.empty();
    this.say(`${build === 11 ? `${E}[?25l${E}[2J${E}[m` : `${E}[25l${E}[2J${E}[m`}${E}[H${Array(rows).fill('').join('\r\n')}${E}[H${E}[?25h`);
  }

  row() { return { cells: [], goesOn: false }; }
  empty() { return Array.from({ length: this.rows }, () => this.row()); }
  say(text) { this.out.push(text); }

  down() {
    if (this.y < this.rows - 1) { this.y++; return; }
    const gone = this.screen.shift();
    if (!this.other) this.above.push(gone);
    this.screen.push(this.row());
  }

  text(row) { return Array.from(row.cells, (cell) => cell || ' ').join(''); }

  print(text) {
    let said = '';
    for (const char of text) {
      if (this.x === this.cols) {
        const full = this.screen[this.y];
        full.goesOn = true;
        this.down();
        this.x = 0;
        said += '\r\n';
        if (this.build === 11) said += `${E}[${this.screen.indexOf(full) + 1 || 1};${this.cols}H${full.cells.at(-1)}`;
      }
      this.screen[this.y].cells[this.x++] = char;
      said += char;
    }
    this.say(said);
  }

  /** ends: 'blanks' for a row that it fills with them. */
  newLine(ends) {
    const row = this.screen[this.y];
    row.goesOn = false;
    const at = `${E}[${this.y + 1};`;
    // GUESS: not in the first row. It is recorded in the last one only, and ESC[1;1H is how a drawing begins.
    const isByNumber = this.build === 11 && this.y > 0;
    if (isByNumber && ends === 'blanks' && this.x < this.cols && row.cells.length <= this.x) this.say(`${' '.repeat(this.cols - this.x)}${at}1H\n`);
    else if (isByNumber && this.x === this.cols - 1) this.say(`${at}1H\n`);
    else this.say('\r\n');
    this.x = 0;
    this.down();
  }

  goTo(y, x) { this.y = Math.min(y, this.rows - 1); this.x = Math.min(x, this.cols - 1); this.say(`${E}[${this.y + 1};${this.x + 1}H`); }
  eraseRow() { const row = this.screen[this.y]; if (this.x < this.cols) row.cells.length = Math.min(row.cells.length, this.x); row.goesOn = false; this.say(`${E}[K`); }
  eraseBelow() { this.eraseRow(); this.out.pop(); for (let y = this.y + 1; y < this.rows; y++) this.screen[y] = this.row(); this.say(`${E}[J`); }

  /** The whole screen. */
  draw() {
    let text = `${this.build === 11 ? `${E}[?25l` : `${E}[25l`}${E}[H`;
    this.screen.forEach((row, y) => {
      const all = this.text(row).trimEnd();
      const isFull = row.goesOn || all.length === this.cols;
      text += isFull ? all.padEnd(this.cols) : `${all}${E}[K`;
      if (y < this.rows - 1 && !(row.goesOn && this.build === 11)) text += '\r\n';
    });
    this.say(`${text}${E}[${this.y + 1};${Math.min(this.x, this.cols - 1) + 1}H${E}[?25h`);
  }

  /** What a program does between the two comes as one drawing. */
  drawn(does) {
    const { out } = this;
    this.out = [];
    does();
    this.out = out;
    this.draw();
  }

  clear() { this.screen = this.empty(); this.x = this.y = 0; }

  resize(cols, rows) {
    const wrapped = (screen, x, y) => {
      const lines = [];
      let cursor = null;
      screen.forEach((row, i) => {
        if (!i || !screen[i - 1].goesOn) lines.push([]);
        const line = lines.at(-1);
        if (i === y) cursor = { line: lines.length - 1, at: line.length + x };
        const cells = Array.from(row.cells, (cell) => cell || ' ');
        if (row.goesOn) while (cells.length < this.cols) cells.push(' ');
        line.push(...cells);
      });
      const next = [];
      let at = { x: 0, y: 0 };
      lines.forEach((line, i) => {
        const first = next.length;
        do next.push({ cells: line.splice(0, cols), goesOn: line.length > 0 }); while (line.length);
        if (i !== cursor.line) return;
        const isEnd = cursor.at > 0 && cursor.at % cols === 0 && first + cursor.at / cols === next.length; // behind a full row
        at = { x: isEnd ? cols : cursor.at % cols, y: first + Math.floor(cursor.at / cols) - (isEnd ? 1 : 0) };
        while (at.y >= next.length) next.push(this.row());
      });
      while (next.length > rows && next.length - 1 > at.y && !next.at(-1).cells.length) next.pop();
      const over = Math.max(0, Math.min(next.length - rows, at.y)); // GUESS: what stands below a cursor on the first row is cut
      const gone = next.splice(0, over);
      next.length = Math.min(next.length, rows);
      while (next.length < rows) next.push(this.row());
      return { screen: next, x: at.x, y: at.y - over, gone };
    };
    const { gone, ...now } = wrapped(this.screen, this.x, this.y);
    if (!this.other) this.above.push(...gone);
    if (this.other) {
      const { gone: goneToo, ...under } = wrapped(this.other.screen, this.other.x, this.other.y);
      this.above.push(...goneToo);
      this.other = under;
    }
    Object.assign(this, { cols, rows }, now);
  }

  leave() {
    this.other = { screen: this.screen, x: this.x, y: this.y };
    if (this.build === 11) this.say(`${E}[?1049h`);
    this.clear();
  }
  back() { // GUESS: Windows 11 draws the normal screen again as well
    if (this.build === 11) this.say(`${E}[?1049l`);
    Object.assign(this, this.other, { other: null });
    this.draw();
  }

  all() { const { screen } = this.other || this; return [...this.above, ...screen].map((row) => this.text(row)); }
}

// --- What programs print ---

const lineOf = (n, length) => {
  let text = `#${n}:`;
  for (let i = n * 7; text.length < length - 1; i += 1 + (i % 5)) text += `${WORDS[(i * 13 + n) % WORDS.length]} `;
  return `${text.slice(0, Math.max(length - 1, 6)).trimEnd()}~`;
};

const PROGRAMS = {
  /** Lines with a number, each its own. */
  print(on, { lengths, isOpen = false }) {
    if (on.other) return;
    this.toNewRow(on);
    lengths.forEach((length, i) => {
      on.print(lineOf(++this.count, length));
      if (!isOpen || i < lengths.length - 1) on.newLine(length % 11 === 3 ? 'blanks' : '');
    });
  },
  /** Where nothing stands: below a box or a status. */
  toNewRow(on) {
    if (this.below) { on.goTo(Math.min(on.y + this.below, on.rows - 1), 0); on.eraseBelow(); }
    if (on.x || on.screen[on.y].cells.length) on.newLine();
    this.below = 0;
    this.status = 0;
  },
  /** PowerShell: with each key the prompt again, from the row it begins in, by its number. */
  key(on, { length }) {
    if (on.other || this.below || this.status) return;
    let y = on.y;
    while (y > 0 && on.screen[y - 1].goesOn) y--;
    const text = on.text(on.screen[y]);
    if (!text.startsWith('> ')) { if (on.x || text) on.newLine(); y = on.y; }
    if (y === 0 && on.above.at(-1)?.goesOn) return;
    on.say(`${E}[?25l`);
    on.goTo(y, 0);
    on.print(`> ${'node numbered.js --with all the crates of the quay '.repeat(4)}`.slice(0, length));
    if (on.x < on.cols) on.eraseRow();
    on.say(`${E}[?25h`);
  },
  /** The user clears the screen of a shell: the prompt stands on top. */
  cls(on) {
    if (on.other) return;
    on.drawn(() => { on.clear(); on.print('> '); });
    this.below = 0;
    this.status = 0;
  },
  /** Some rows, and at the next time up again and over them. */
  progress(on, { count }) {
    if (on.other) return;
    if (this.status) on.goTo(Math.max(0, on.y - this.status + 1), 0); else this.toNewRow(on);
    for (let i = 0; i < count; i++) {
      on.print(`status ${++this.told} of the crates`.slice(0, on.cols - 1));
      on.eraseRow();
      if (i < count - 1) on.newLine();
    }
    this.status = count;
  },
  /** Clears the screen and draws a box with a cursor in it. isDraft: that row takes two. */
  box(on, { isDraft, isApart }) {
    if (on.other) return;
    const rows = ['', '-'.repeat(on.cols - 1), `> look at ${isDraft ? `${'the crates on the quay '.repeat(20)}`.slice(0, on.cols + 5) : ''}`.trimEnd(), '-'.repeat(on.cols - 1), '  status'];
    const does = () => {
      rows.forEach((row, i) => { if (i) on.newLine(); on.print(row); });
      const y = Math.max(0, on.y - 2);
      on.goTo(y, Math.min(on.screen[y].cells.length, on.cols - 1));
    };
    on.drawn(() => { on.clear(); if (!isApart) does(); });
    if (isApart) does();
    this.below = 2;
    this.status = 0;
  },
  /** The box as it is: its last row again, below the cursor, by its number, and back to where it was. */
  spin(on) {
    if (on.other || this.below !== 2 || on.y + 2 >= on.rows) return;
    const { x, y } = on;
    on.say(`${E}[?25l`);
    on.goTo(y + 2, 0);
    on.print(`  status ${++this.told}`);
    on.eraseRow();
    on.goTo(y, x);
    on.say(`${E}[?25h`);
  },
  aside(on) {
    if (on.other) return;
    on.leave();
    on.drawn(() => { for (let i = 1; i < on.rows; i++) { on.print(`page row ${i}`.slice(0, on.cols - 1)); on.newLine(); } });
  },
  back(on) { if (on.other) on.back(); },
};

// --- A plan and its run ---

function planOf(seed, { build = seed % 2 ? 11 : 10, count = 24, without = [], isUsual = false, isHasty = false } = {}) {
  const random = createRandom(seed);
  const pick = (n) => Math.floor(random() * n);
  const size = () => (isUsual ? [60 + pick(140), 15 + pick(45)] : [24 + pick(70), 6 + pick(18)]);
  const [cols, rows] = size();
  let last = [cols, rows];
  const next = () => { last = pick(3) ? size() : [last[0] + (pick(2) ? 0 : pick(9) - 4), last[1] + pick(5) - 2].map((n, i) => Math.max(n, [24, 6][i])); return last; };
  const STEPS = {
    print: () => ({ print: { lengths: Array.from({ length: 1 + pick(pick(3) ? 5 : 30) }, () => 8 + pick(pick(3) ? 30 : 220)), isOpen: !pick(6) } }),
    key: () => ({ key: { length: 3 + pick(pick(4) ? 18 : 120) } }),
    cls: () => ({ cls: {} }),
    progress: () => ({ progress: { count: 1 + pick(4) } }),
    box: () => ({ box: { isDraft: !pick(2), isApart: !pick(4) } }),
    spin: () => ({ spin: {} }),
    aside: () => ({ aside: {} }),
    back: () => ({ back: {} }),
    size: () => ({ size: next() }),
    told: () => ({ told: true }),
    read: () => ({ read: pick(3) ? 0 : 1 + pick(40) }),
    reload: () => ({ reload: { isAsked: !pick(2) } }),
    move: () => ({ move: next() }),
  };
  const OFTEN = { print: 6, key: 3, cls: 1, progress: 2, box: 2, spin: 3, aside: 1, back: 2, size: 6, told: 5, read: 5, reload: 1, move: 1 };
  // Most plans have only some kinds of programs, or a screen is never in one state for long.
  const kinds = Object.keys(OFTEN).filter((kind) => !without.includes(kind) && (!['spin', 'cls', 'key', 'progress', 'box', 'aside', 'reload', 'move'].includes(kind) || pick(2)));
  const bag = kinds.flatMap((kind) => Array(OFTEN[kind]).fill(kind));
  const first = { print: { lengths: Array.from({ length: 5 + pick(40) }, () => 8 + pick(pick(4) ? 30 : 150)) } };
  let steps = Array.from({ length: 4 + pick(count) }, () => STEPS[bag[pick(bag.length)]]());
  if (isUsual) { // after a new size at most one thing comes before the console has it
    steps = steps.filter((step) => !step.told && !('read' in step));
    const isSize = (step) => step?.size || step?.move || step?.reload;
    steps = steps.flatMap((step, i) => (isSize(steps[i - 1]) && !isSize(step) && (isHasty || !(step.box || step.cls || step.aside || step.back)) && !pick(3) ? [step, { told: true }, { read: 0 }] : [...(isSize(steps[i - 1]) ? [{ told: true }, { read: 0 }] : []), step, ...(isSize(step) ? [] : [{ read: 0 }])]));
    steps.push({ told: true }, { read: 0 });
  }
  return { seed, build, cols, rows, steps: [first, { read: 0 }, ...steps] };
}

const bare = (text) => text.replace(/\s+/g, '');
const LINE = /#(\d+):[^#~]*~/g;
const rowsOf = ({ buffer: { normal } }) => Array.from({ length: normal.length }, (_, y) => normal.getLine(y).translateToString(true));

function difference(page, on, when) {
  const { normal } = page.terminal.buffer;
  const rows = rowsOf(page.terminal);
  const times = new Map();
  for (const [line] of bare(rows.join('')).matchAll(LINE)) times.set(line, (times.get(line) || 0) + 1);
  for (const [line] of bare(on.all().join('')).matchAll(LINE)) if (!times.has(line)) return { kind: 'missing', when, line };
  for (const [line, count] of times) if (count > 1) return { kind: 'twice', when, line };
  if (on.other) return null; // the page has no other one with Windows 10, and nothing of it matters after the way back
  const was = [on.y + 1, Math.min(on.x, on.cols - 1) + 1].join(';');
  const is = [normal.cursorY + 1, Math.min(normal.cursorX, page.terminal.cols - 1) + 1].join(';');
  if (was !== is) return { kind: 'cursor', when, was, is };
  const y = on.screen.findIndex((row, i) => on.text(row).trimEnd() !== (rows[normal.baseY + i] || '').trimEnd());
  return y < 0 ? null : { kind: 'screen', when, row: y + 1, was: on.text(on.screen[y]).trimEnd(), is: rows[normal.baseY + y] };
}

async function faultOf(plan, tell = () => {}) {
  const { build, cols, rows, steps } = plan;
  const on = new WindowsConsole(plan);
  const program = { ...PROGRAMS, count: 0, told: 0, below: 0, status: 0 };
  const open = (size) => ({ ...size, scrollback: SCROLLBACK, isWindows: true });
  let page = openPage(open({ cols, rows }));
  TerminalQueue.attach(page.terminal);
  const pages = [page];
  const session = { outputBuffer: [], isPlainTerminal: true, rendererAttached: true };
  const handover = createSessionHandover({ platform: 'linux' });
  handover.note(session, '');
  const toConsole = []; // sizes on the way there
  /** What the console said, or a size that main announces, on the way to the page. A number: so many characters, else all. */
  const read = (most) => {
    let left = most || Infinity;
    while (on.out.length && left > 0) {
      const one = on.out.shift();
      if (typeof one !== 'string') { page.on.size('s', ...one.expect); continue; }
      const text = one.slice(0, left);
      if (text.length < one.length) on.out.unshift(one.slice(text.length));
      left -= text.length;
      tell('reads', text);
      if (text) page.writeNow(text);
    }
  };
  const take = () => { // the console gets what is on the way, and draws for the last of it
    if (!toConsole.length) return;
    const size = toConsole.splice(0).at(-1);
    on.resize(...size);
    on.draw();
  };
  const nudge = (size) => { on.out.push({ expect: size }); on.resize(...size); on.draw(); };
  const go = async (to, size) => {
    page = await carry(page, session, handover, { kind: to, ...open(size) });
    TerminalQueue.attach(page.terminal);
    pages.push(page);
  };
  const STEPS = {
    size(to) { if (page.terminal.cols === to[0] && page.terminal.rows === to[1]) return; page.terminal.resize(...to); toConsole.push(to); },
    told: take,
    read,
    async reload({ isAsked }) {
      const size = { cols: page.terminal.cols, rows: page.terminal.rows };
      await go('reload', size);
      if (!isAsked) return; // a plain terminal
      take();
      nudge([size.cols + 1, size.rows]);
      nudge([size.cols, size.rows]);
    },
    async move([toCols, toRows]) {
      if (page.terminal.buffer.active.type !== 'normal') return; // its program draws it again for that size
      read(0); // main waits for the page to have all of it before it asks for the terminal
      await go('move', { cols: toCols, rows: toRows });
      if (page.terminal.cols !== toCols || page.terminal.rows !== toRows) page.terminal.resize(toCols, toRows);
      toConsole.push([toCols, toRows]);
    },
  };
  const rest = () => { take(); read(0); };
  try {
    for (const step of [...steps, { back: {} }]) {
      const [[name, how]] = Object.entries(step);
      tell(name, how);
      if (STEPS[name]) await STEPS[name](how); else program[name](on, how);
    }
    rest();
    let found = difference(page, on, 'at rest');
    if (found) return found;
    // A page that still takes the console for one of another size shows it now: at a prompt, and with more than a screen.
    const more = Array.from({ length: on.rows + 5 }, (_, i) => (i % 6 === 4 ? 2 * on.cols + 9 : 25 + (i % 3)));
    for (const lengths of [[20, 3 * on.cols - 7, 30], more]) {
      program.print(on, { lengths });
      program.key(on, { length: 5 });
      program.key(on, { length: 9 });
      read(0);
      found = difference(page, on, 'after more lines');
      if (found) break;
    }
    return found && { build, ...found };
  } finally { for (const one of pages) one.close(); }
}

/** Without the steps that a fault of this kind does not need, and with the short lines that show it. */
async function smallest(plan, find = faultOf) {
  const first = await find(plan);
  if (!first) return plan;
  let best = plan;
  const holds = async (next) => { try { return (await find(next))?.kind === first.kind; } catch { return false; } };
  for (let isChanged = true; isChanged;) {
    isChanged = false;
    const attempt = async (steps) => { if (!await holds({ ...best, steps })) return false; best = { ...best, steps }; isChanged = true; return true; };
    for (let size = Math.ceil(best.steps.length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
      for (let at = 0; at < best.steps.length;) if (!await attempt([...best.steps.slice(0, at), ...best.steps.slice(at + size)])) at += size;
    }
    for (let i = 0; i < best.steps.length; i++) {
      const swap = (step) => attempt([...best.steps.slice(0, i), step, ...best.steps.slice(i + 1)]);
      for (let size = Math.ceil((best.steps[i].print?.lengths.length || 0) / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
        for (let at = 0; at < best.steps[i].print.lengths.length;) {
          const { print } = best.steps[i];
          if (print.lengths.length <= 1 || !await swap({ print: { ...print, lengths: [...print.lengths.slice(0, at), ...print.lengths.slice(at + size)] } })) at += size;
        }
      }
      for (let at = 0; at < (best.steps[i].print?.lengths.length || 0); at++) {
        const { print } = best.steps[i];
        if (print.lengths[at] !== 20) await swap({ print: { ...print, lengths: print.lengths.with(at, 20) } });
      }
      if (best.steps[i].print?.isOpen) await swap({ print: { lengths: best.steps[i].print.lengths } });
      if (best.steps[i].read) await swap({ read: 0 });
    }
  }
  return best;
}

module.exports = { WindowsConsole, planOf, faultOf, smallest };
