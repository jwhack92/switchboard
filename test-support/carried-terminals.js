'use strict';
// test-support/carried-terminals.js: invented output for two terminals, one of which goes to
// another page on the way (public/terminal-carry.js), and what is different in it afterwards.
//
// The way is the real one: the page's half is session-snapshot.js, main's is session-handover.js,
// and between them everything is copied, as between the processes. Only the windows are missing.
//
//   planOf(seed, options)    { seed, cols, rows, scrollback, before, after }: lists of steps. A step is a
//                            piece of output, { size: [cols, rows] }, { scroll: lines } or { pack: true }
//   differenceOf(plan)       null when nothing is different, else { when, where, was, is }
//                            kind: 'reload' or 'move', or 'crash': then nothing is handed over, and there is what the
//                            page told main before (public/crash-copy.js), at each step { tell: true }, and the output since
//   smallest(plan)           the plan with everything taken out that the difference does not need
//
// It must stay free of node:test. test/terminal-carry-random.test.js has the seeds.

const fs = require('fs');
const path = require('path');
const { isDeepStrictEqual } = require('util');
const { Terminal } = require('@xterm/xterm');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { UnicodeGraphemesAddon } = require('./graphemes');
const { createRandom } = require('../scripts/random-user/steps');
const pack = require('../public/scrollback-pack');
const lineEnds = require('../public/line-ends');
const terminalText = require('../public/terminal-text');
const TerminalCarry = require('../public/terminal-carry');
const ConsoleRedraw = require('../public/console-redraw');
const ReplacedScreen = require('../public/replaced-screen');
const createCrashCopy = require('../public/crash-copy');
const { createSessionHandover, MOVING_MAX } = require('../session-handover');
const { SIZE_KEY, sizeMark, keepOutput, keepSize } = require('../output-tail');

const source = fs.readFileSync(path.join(__dirname, '..', 'public', 'session-snapshot.js'), 'utf8');
const E = '\x1b';
const link = (uri, id = '') => `${E}]8;${id};${uri}\x07`;
// What a program prints, and what it does to the terminal. A sequence is cut in two at times.
const TEXT = ['the boat unloads ', 'x', 'crates', '\u2500'.repeat(30), '\u2022 ', '\u6e2f\u53e3', '\u6e2f', '\u{1f6a2}', '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', '\u{1f1e9}\u{1f1ea}', '\u2764\ufe0f', 'e\u0301', 'n\u0303\u0323', '        ', '\xe9\xff', 'lqqk', '\t', '\t\t', '\u0301', '\u200d', '\ufe0f'];
const ENDS = ['\r\n', '\r\n', '\r\n', '\n', '\r', '\b', '\r\n\r\n'];
const LOOKS = [0, 0, 1, 2, 3, 4, 7, 8, 9, 22, 24, 27, 31, 39, 42, 49, 53, 94, 101, '4:2', '4:3', '4:4', '4:5', '38;5;200', '48;5;120', '38;2;12;200;7', '48;2;0;0;0', '58;2;9;8;7', '58;5;3', 59].map((n) => `${E}[${n}m`);
const LINKS = [link('https://example.invalid/a'), link('https://example.invalid/b', 'id=quay'), link(''), link('')];
const MOVES = [`${E}[4C`, `${E}[3D`, `${E}[2A`, `${E}[B`, `${E}[H`, `${E}[3;7H`, `${E}[99;99H`, `${E}[12G`, `${E}M`, `${E}D`, `${E}7`, `${E}8`, `${E}[s`, `${E}[u`, `${E}[3I`, `${E}[Z`];
const ERASES = [`${E}[K`, `${E}[1K`, `${E}[2K`, `${E}[J`, `${E}[1J`, `${E}[2J`, `${E}[5X`, `${E}[3P`, `${E}[3@`, `${E}[2L`, `${E}[2M`, `${E}[3S`, `${E}[2T`, `${E}[3b`];
const NO_WRAP = `${E}[?7l`;
const RARE = [`${E}[3J`, `${E}[2;6r`, `${E}[3;5r`, `${E}[r`, `${E}H`, `${E}[g`, `${E}[3g`, `${E}(0`, `${E}(B`, `${E})0`, '\x0e', '\x0f', `${E}[4h`, `${E}[4l`, `${E}[?6h`, `${E}[?6l`, NO_WRAP, `${E}[?7h`,
  `${E}[?1049h`, `${E}[?1049h`, `${E}[?1049l`, `${E}[?1049l`, `${E}[?47h`, `${E}[?47l`, `${E}[?2004h`, `${E}[?1h`, `${E}[?25l`, `${E}[?25h`, `${E}[4 q`, `${E}[1"q`, `${E}[?K`, `${E}[!p`, `${E}[?1003h${E}[?1006h`, `${E}]2;the quay\x07`];

function planOf(seed, { steps = 60, after = 60, sizes = true, isWindows = false, kind = 'reload', isText = false } = {}) {
  const isCrash = kind === 'crash';
  const random = createRandom(seed);
  const pick = (n) => Math.floor(random() * n);
  const from = (list) => list[pick(list.length)];
  const size = () => ({ size: [4 + pick(80), 2 + pick(16)] });
  // Most plans have only some of the rare ones: with all of them a screen is seldom in one state for long.
  const rare = Array.from({ length: 1 + pick(5) }, () => from(RARE)).map((one) => (isCrash && one === NO_WRAP ? `${E}[?7h` : one)); // after a crash the pieces come joined, and there xterm itself makes something else of that
  const step = () => {
    const n = random();
    if (n < 0.42) return from(TEXT).repeat(1 + pick(3));
    if (n < 0.58) return from(ENDS);
    if (n < 0.72) return from(LOOKS);
    if (n < 0.76) return from(LINKS);
    if (n < 0.82) return from(MOVES);
    if (n < 0.87) return from(ERASES);
    if (n < 0.92) return from(rare);
    if (n < 0.95) return Array.from({ length: 1 + pick(40) }, (_, i) => `line ${i} ${from(TEXT)}\r\n`).join('');
    if (n < 0.97) return { pack: true };
    if (n < 0.985) return { scroll: 5 - pick(60) };
    return sizes ? size() : from(TEXT);
  };
  // The console of Windows gets a new size, prints on at the old one, and draws its screen again.
  let cols = 4 + pick(80), rows = 2 + pick(16);
  const first = { cols, rows };
  const said = [];
  const say = (count) => Array.from({ length: count }, () => { said.push(`boat ${said.length} brings ${said.length * 7} crates to the quay`); return `${said.at(-1)}\r\n`; }).join('');
  const draw = () => {
    const shown = said.slice(-(rows - 1));
    const [begin, end] = pick(2) ? [`${E}[?25l${E}[H`, `${E}[?25h`] : [`${E}[25l${E}[H`, `${E}[?25h`];
    return `${begin}${shown.map((line) => `${line}${E}[K\r\n`).join('')}${E}[K${end}`;
  };
  const onWindows = () => {
    const steps = [say(1 + pick(20))];
    if (pick(3)) [cols, rows] = [24 + pick(60), 3 + pick(14)];
    steps.push(pick(4) ? { size: [cols, rows] } : { expect: [cols + 1, rows] }, say(pick(4)), draw());
    if (pick(3)) return steps;
    if (pick(2)) steps.splice(2, 1);
    return [...steps, `${E}[25l${E}[H${E}[J${E}[?25h`, say(pick(3)), draw()]; // less or vim, and back
  };
  const list = (count) => Array.from({ length: 1 + pick(count) }, () => (isWindows && !pick(5) ? onWindows() : [step()])).flat().filter((one) => one !== '').flatMap((one) => {
    if (typeof one !== 'string' || one.length < 2 || pick(6)) return [one];
    let at = 1 + pick(one.length - 1);
    if (/[\ud800-\udbff]/.test(one[at - 1])) at++; // a terminal is never sent half of one
    return [one.slice(0, at), one.slice(at)].filter(Boolean);
  });
  const [before, later] = [list(steps), list(after)];
  // Up to three times, at any point. What only the page is told of (expect) goes to main at once: see LOST in terminal-copy.js.
  if (isCrash) {
    for (let i = pick(4); i > 0; i--) before.splice(pick(before.length + 1), 0, { tell: true });
    for (let i = before.length - 1; i >= 0; i--) if (before[i].expect) before.splice(i + 1, 0, { tell: true });
  }
  // It goes in the middle of something: of a sequence, of a character made of several, of a drawing.
  const last = before.at(-1);
  if (typeof last === 'string' && last.length > 1 && pick(2)) {
    let at = 1 + pick(last.length - 1);
    if (/[\ud800-\udbff]/.test(last[at - 1])) at++;
    before.splice(-1, 1, last.slice(0, at));
    if (at < last.length) later.unshift(last.slice(at));
  }
  return { seed, ...(isText && { to: 3 + pick(30), toRows: 2 + pick(16) }), kind, isWindows, ...first, scrollback: from([20, 60, 400]), before, after: later };
}

/** A page of one terminal, with all that looks after it. isWindows: the two for the console of Windows too. */
function openPage({ cols, rows, scrollback, isWindows = false, repairs = {} }) {
  const terminal = new Terminal({ cols, rows, scrollback, allowProposedApi: true, logLevel: 'off', windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  terminal.loadAddon(new UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  const serializeAddon = new SerializeAddon();
  terminal.loadAddon(serializeAddon);
  terminalText.attach(serializeAddon);
  if (!pack.attach(terminal) || !lineEnds.attach(terminal)) throw new Error('this is another xterm');
  if (isWindows && (!ReplacedScreen.attach(terminal) || !ConsoleRedraw.attach(terminal))) throw new Error('this is another xterm');
  const entry = { terminal, serializeAddon, session: { sessionId: 's' }, history: {}, outputMark: 1, fitted: true };
  terminal.onTitleChange((title) => { entry.ptyTitle = title; });
  terminal.parser.registerCsiHandler({ prefix: '=', final: 't' }, ([rowsOf, colsOf, key]) => { if (key === SIZE_KEY && entry.history) terminal.resize(colsOf, rowsOf); return true; });
  const on = {};
  const globals = {
    window: { api: { onHistoryRows: (does) => { on.rows = does; }, onConsoleSize: (does) => { on.size = does; } } }, openSessions: new Map([['s', entry]]), flushTerminalBuffer() {}, readBeforeSize() {},
    writeInPieces: (to, text, then) => { for (let at = 0; at < text.length; at += 100) to.write(text.slice(at, at + 100)); to.write('', then); },
    takeOldSize: (_entry, colsOf, rowsOf) => terminal.resize(colsOf, rowsOf),
    TerminalCarry, ...(isWindows && { ConsoleRedraw, ReplacedScreen }), lineEnds, ...repairs,
  };
  const page = new Function(...Object.keys(globals), `${source}\nreturn { toHandOver, asText };`)(...Object.values(globals));
  // What it tells main in between: tell() is the moment when it is due, and `send` gets the message.
  let clock = 0, due = null, told = () => {};
  const copies = createCrashCopy({
    send: (_id, message) => told(structuredClone(message)), isOpen: () => !entry.isGone, isInFrame: () => false, flush() {}, take: page.toHandOver,
    pack, linksOf: TerminalCarry.linksOfCells, now: () => clock, setTimer: (fn) => { due = fn; return 1; },
  });
  copies.attach(entry);
  async function tell(send) {
    told = send;
    copies.noteChange(entry);
    clock += 1e6;
    for (let i = 0; i < 40 && due; i++) { const fn = due; due = null; fn(); await new Promise((done) => { terminal.write('', done); }); clock += 1e6; }
  }
  return { entry, terminal, on, tell, again: () => copies.again(entry), ...page, write: (data) => new Promise((done) => { terminal.write(data, done); }), writeNow: (data) => terminal._core._writeBuffer.writeSync(data), close: () => { entry.isGone = true; terminal.dispose(); } };
}

const packAll = () => { for (let i = 0; i < 6; i++) pack.work(); };

/** One terminal through a list of steps. say: is told of each piece of output. */
async function run(page, steps, say = () => {}) {
  for (const step of steps) {
    if (typeof step === 'string') { say(step); page.writeNow(step); }
    else if (step.size) page.terminal.resize(...step.size);
    else if (step.scroll) page.terminal.scrollLines(step.scroll);
    else if (step.pack) packAll();
    else if (step.expect) page.on.size('s', ...step.expect);
  }
}

/** The terminal in another page, by way of main. kind: 'reload', 'move' or 'crash'. */
async function carry(from, session, handover, { kind = 'reload', ...sizes }) {
  const snapshot = kind === 'crash' ? null : structuredClone({ ...from.toHandOver(from.entry), mark: session.outputMark });
  if (kind === 'crash') {
    handover.pageGone(1, [session]);
  } else if (kind === 'reload') {
    session.lastSize = sizeMark(from.terminal.cols, from.terminal.rows);
    if (!handover.leave(session, snapshot)) throw new Error('main did not take it');
  } else {
    handover.begin(session, { sessionId: 's', windowId: 2, snapshot });
  }
  const to = openPage(sizes);
  const messages = handover.attach(session);
  const rows = handover.rowsOf(session.given.snapshot);
  if (kind === 'crash') to.hadCopy = !!rows;
  to.wentAs = rows && to.terminal.cols >= rows.cols ? 'lines' : 'text';
  if (rows) to.on.rows('s', structuredClone(rows));
  for (const [data] of messages) await to.write(data);
  handover.isIn(session, session.given.round);
  to.entry.history = null;
  return to;
}

const plainRows = (rows) => rows && { bytes: rows.bytes.join(), lengths: rows.lengths.join(), some: rows.some };
function redrawOf(terminal) {
  const state = ConsoleRedraw.stateOf(terminal);
  return state?.before ? { ...state, before: { ...state.before, lines: plainRows(state.before.lines) } } : state;
}
/** The screens that replaced-screen.js remembers, as text: the numbers of their links are others here. */
function replacedOf(terminal) {
  const { screens, before, ...rest } = ReplacedScreen.stateOf(terminal) || {};
  return screens ? { ...rest, before: plainRows(before), screens: screens.map(({ rows, ...one }) => ({ ...one, ...plainRows(rows) })) } : null;
}

/** Everything there is to know of a terminal. A link counts by where it leads: its number is another one in each. */
function stateOf({ terminal, entry }) {
  const core = terminal._core;
  const { buffers, isUserScrolling } = core._bufferService;
  const uriOf = (id) => (id ? core._oscLinkService.getLinkData(id)?.uri || 'gone' : null);
  const styleOf = (attrs) => ({ fg: attrs.fg >>> 0, bg: attrs.bg >>> 0, ext: attrs.extended.ext, link: uriOf(attrs.extended.urlId) });
  const bufferOf = (buffer) => ({
    ...Object.fromEntries(['ybase', 'ydisp', 'x', 'y', 'savedX', 'savedY', 'scrollTop', 'scrollBottom'].map((name) => [name, buffer[name]])),
    tabs: Object.keys(buffer.tabs).filter((x) => buffer.tabs[x] && x < terminal.cols).join(), savedStyle: styleOf(buffer.savedCurAttrData), savedCharset: buffer.savedCharset || null,
    lines: Array.from({ length: buffer.lines.length }, (_, i) => {
      const line = buffer.lines.get(i);
      const cells = (line._read ? line._read(function () { return this._data.slice(0, this.length * 3); }, []) : line._data.slice(0, line.length * 3)).join();
      const isStyled = (x) => (line._read ? line._read(function () { return this._data[x * 3 + 2]; }, []) : line._data[x * 3 + 2]) & 0x10000000;
      const isCombined = (x) => (line._read ? line._read(function () { return this._data[x * 3]; }, []) : line._data[x * 3]) & 0x200000;
      return { length: line.length, isWrapped: !!line.isWrapped, text: line.translateToString(true), cells,
        combined: Object.fromEntries(Object.entries(line._combined).filter(([x]) => isCombined(x))),
        extended: Object.fromEntries(Object.entries(line._extendedAttrs).filter(([x]) => isStyled(x)).map(([x, one]) => [x, [one.ext, uriOf(one.urlId)]])) };
    }),
  });
  const { decPrivateModes, modes, isCursorHidden } = core.coreService;
  return {
    cols: terminal.cols, rows: terminal.rows, type: terminal.buffer.active.type, isUserScrolling,
    modes: { ...modes, ...decPrivateModes }, isCursorHidden, mouse: terminal.modes.mouseTrackingMode, encoding: core.coreMouseService?.activeEncoding, title: entry.ptyTitle || '',
    style: styleOf(core._inputHandler._curAttrData), charset: core._charsetService.charset || null, glevel: core._charsetService.glevel,
    redraw: redrawOf(terminal), replaced: replacedOf(terminal),
    joins: core._inputHandler._parser.precedingJoinState,
    normal: bufferOf(buffers.normal), alt: bufferOf(buffers.alt),
  };
}

/** The first thing in which two of them differ. */
function firstDifference(was, is, where = '') {
  if (isDeepStrictEqual(was, is)) return null;
  if (was === 'gone' && typeof is === 'string') return null; // it knows the address for longer: no harm
  if (was && is && typeof was === 'object' && typeof is === 'object') {
    let isEqual = true;
    for (const name of new Set([...Object.keys(was), ...Object.keys(is)])) {
      const found = firstDifference(was[name], is[name], `${where}.${name}`);
      if (found) return found;
      isEqual &&= name in was && name in is;
    }
    if (isEqual) return null;
  }
  return { where, was, is };
}

/** The color of the underline. One of the 256 leaves what was there before it in the other bits. */
function colorOf({ bg, extended: { underlineColor } }) {
  const mode = bg & 0x10000000 ? underlineColor & 0x3000000 : 0;
  return mode === 0x3000000 ? underlineColor : mode ? mode | (underlineColor & 0xff) : -1;
}

/**
 * What was printed, whatever the width: each line with the rows it goes on in, as [character, look],
 * and where the cursor is in it. A cell nobody wrote in counts as a blank, and those at the end not at all.
 */
function linesOf({ terminal }) {
  const core = terminal._core;
  const buffer = core._bufferService.buffers.normal;
  const uriOf = (id) => (id && core._oscLinkService.getLinkData(id)?.uri) || '';
  const lines = [];
  let cursor = null;
  const onScreen = new Set();
  const [, stood = 0] = lineEnds.stateOf(terminal).stood.find(([row]) => row === buffer.ybase + buffer.y) || [];
  const cursorX = buffer.x >= terminal.cols ? Math.max(buffer.x, stood) : buffer.x;
  for (let y = 0; y < buffer.lines.length; y++) {
    const line = buffer.lines.get(y);
    if (!line.isWrapped || !lines.length) lines.push([]);
    const cells = [];
    const at = lines.at(-1).length;
    const api = terminal.buffer.normal.getLine(y);
    for (let x = 0; x < line.length; x++) {
      if (y >= buffer.ybase) onScreen.add(`${lines.length - 1}:${at + cells.length}`);
      if (y === buffer.ybase + buffer.y && x === Math.min(cursorX, line.length)) cursor = { line: lines.length - 1, at: at + cells.length };
      const cell = api.getCell(x);
      if (!cell || cell.getWidth() === 0) continue;
      const chars = cell.getChars();
      const isBlank = !chars || chars === ' ';
      const on = (is) => (chars && is ? 1 : 0);
      const { extended } = cell;
      const isUnder = cell.isUnderline() && !!chars;
      const look = [cell.getBgColorMode(), cell.getBgColor(), on(cell.isInverse()), !isBlank && [cell.getFgColorMode(), cell.getFgColor(), cell.isBold(), cell.isItalic(), cell.isDim(), cell.isBlink(), cell.isInvisible()], on(cell.isStrikethrough()), on(cell.isOverline()),
        isUnder && !uriOf(extended.urlId) ? [extended.underlineStyle || 1, extended.underlineStyle ? colorOf(cell) : -1] : 0, (chars && cell.bg & 0x10000000 && uriOf(extended.urlId)) || ''].flat(2).join();
      cells.push([chars || ' ', look, isBlank, !chars]);
    }
    if (y >= buffer.ybase) onScreen.add(`${lines.length - 1}:${at + cells.length}`);
    if (y === buffer.ybase + buffer.y && cursorX >= line.length) cursor = { line: lines.length - 1, at: at + cells.length };
    // Blanks count when the line goes on behind them; those nobody wrote do not.
    const goesOn = buffer.lines.get(y + 1)?.isWrapped;
    while (cells.length && cells.at(-1)[goesOn ? 3 : 2]) cells.pop();
    if (cursor?.line === lines.length - 1 && !cursorX && !goesOn && cells.length && y === buffer.ybase + buffer.y) cursor = null; // after a return: in the last row of its line
    if (goesOn && cursor?.line === lines.length - 1 && cursor.at > at + cells.length) cursor = null; // where nothing is and more comes
    lines.at(-1).push(...cells);
  }
  for (const cells of lines) while (cells.length && cells.at(-1)[2]) cells.pop();
  // From the end, for a full terminal holds fewer of the lines when they take more rows.
  const texts = lines.map((cells) => cells.map(([chars]) => chars).join(''));
  while (texts.length && !texts.at(-1)) texts.pop();
  if (cursor && cursor.line >= texts.length) return { texts, looks: lines.slice(0, texts.length).map((cells) => cells.map(([, look]) => look)), cursor: { below: cursor.line - texts.length }, isOnScreen: () => true };
  const isIn = cursor && cursor.line < texts.length && cursor.at <= lines[cursor.line].length;
  return { texts, looks: lines.slice(0, texts.length).map((cells) => cells.map(([, look]) => look)), cursor: isIn ? { fromEnd: texts.length - cursor.line, at: cursor.at } : null, isOnScreen: ({ fromEnd, at }) => onScreen.has(`${texts.length - fromEnd}:${at}`) };
}

/** The way as text, into a window of another width: every line, how it looks, and the cursor in it. */
async function differenceAsText(plan) {
  const own = openPage({ ...plan, scrollback: 3000 });
  const session = { outputBuffer: [], isPlainTerminal: true, rendererAttached: true };
  const handover = createSessionHandover({ platform: 'linux' });
  let other = null;
  try {
    try { await run(own, plan.before, (data) => handover.note(session, data)); } catch { return null; }
    if (own.terminal.buffer.active.type !== 'normal') return null; // its program draws it again for that size
    if (!session.outputMark) handover.note(session, '');
    other = await carry(own, session, handover, { kind: 'move', cols: plan.to, rows: plan.toRows, scrollback: 3000, isWindows: plan.isWindows });
    if (other.terminal.cols !== plan.to) return null;
    const [was, is] = [linesOf(own), linesOf(other)];
    const { y, ybase } = other.terminal._core._bufferService.buffers.normal;
    const isAbove = y === 0 && ybase > 0; // what is below its place fills the lower screen: it is as near as it can be
    for (const which of ['texts', 'looks', 'cursor']) {
      if (which === 'cursor' && (!was.cursor || (!was.cursor.below && was.cursor.below !== 0 && !is.isOnScreen(was.cursor)))) continue; // with fewer rows it can be above the screen
      const found = firstDifference(was[which], is[which], `.${which}`);
      // A gap in a color goes as spaces, and one at the end of a row was none before.
      const hasGround = /\x1b\[(?:4[0-9]|10)/.test(plan.before.join(''));
      if (which === 'cursor' && ((hasGround && !is.cursor) || isAbove)) continue;
      const bare = (texts) => texts.map((text) => text.replaceAll(' ', '')).join('\n');
      if (found && which !== 'cursor' && hasGround && bare(was.texts) === bare(is.texts)) return null;
      if (found) return { when: 'as text', ...found };
    }
    return null;
  } finally { own.close(); other?.close(); }
}

/** After a new size a character whose parts came before and after it is two, where main had to say the size: LOST in terminal-copy.js. */
const partHere = ({ terminal }) => { terminal._core._inputHandler._parser.precedingJoinState = 0; };
/** And the place one had scrolled to is that of the last time. */
const withoutPlace = ({ isUserScrolling: _, normal, alt, ...state }) => ({ ...state, normal: { ...normal, ydisp: 0 }, alt: { ...alt, ydisp: 0 } });

async function differenceOf(plan) {
  if (plan.to) return differenceAsText(plan);
  const own = openPage(plan);
  let other = openPage(plan);
  const opened = [own, other];
  const session = { outputBuffer: [], outputBufferSize: 0, isPlainTerminal: true, rendererAttached: true };
  const handover = createSessionHandover({ platform: 'linux' });
  const isCrash = plan.kind === 'crash';
  const read = isCrash ? (page) => withoutPlace(stateOf(page)) : stateOf;
  const compare = (when) => { const found = firstDifference(read(own), read(other)); return found && { when, ...found }; };
  try {
    const say = (data) => { const mark = handover.note(session, data); if (isCrash) { keepOutput(session, data, MOVING_MAX); other.entry.outputMark = mark; } };
    // xterm itself fails at times, with a scroll region in a low terminal. There is nothing to compare then.
    const fails = async (page, step) => { try { await run(page, [step]); return false; } catch { return true; } };
    if (isCrash) { keepSize(session, plan.cols, plan.rows); handover.starts(session); other.entry.history = null; other.entry.outputMark = 0; }
    const tells = plan.before.findLastIndex((step) => step.tell);
    for (const [i, step] of plan.before.entries()) {
      if (step.tell) continue;
      if (await fails(own, step)) return null;
      if (isCrash && step.size && i > tells) partHere(own);
    }
    for (const step of plan.before) {
      await run(other, [step], say);
      if (isCrash && step.size) keepSize(session, ...step.size);
      if (step.tell) { let isTaken = true; await other.tell((message) => { isTaken = handover.copied(session, message); }); if (!isTaken) throw new Error('main did not take it'); }
    }
    if (!session.outputMark) say('');
    // Before it told anything there is only its output, from the size on that it began with.
    const first = isCrash && !session.copy?.pieces ? { cols: plan.cols, rows: plan.rows } : { cols: 80, rows: 24 };
    const sizes = { ...first, scrollback: plan.scrollback, isWindows: plan.isWindows };
    other = await carry(other, session, handover, { kind: plan.kind, ...sizes });
    opened.push(other);
    if (isCrash) plan.onCrash?.(other.hadCopy);
    const found = compare('on arrival');
    if (found) return found;
    for (const [i, step] of plan.after.entries()) {
      if (await fails(own, step)) return null;
      await run(other, [step], say);
      if (i % 20 === 19 || i === plan.after.length - 1 || plan.isSlow) { const later = compare(`after ${i + 1} more`); if (later) return later; }
    }
    return null;
  } finally { for (const page of opened) page.close(); }
}

/** Takes out what the difference does not need: halves first, then single steps, and letters last. */
async function smallest(plan, differs = differenceOf) {
  const first = await differs(plan);
  let best = plan;
  const kindOf = (found) => found && found.where.replace(/\d+/g, 'N');
  const holds = async (next) => { try { return kindOf(await differs(next)) === kindOf(first); } catch { return false; } };
  for (let changed = true; changed;) {
    changed = false;
    for (const name of ['after', 'before']) {
      for (let size = Math.ceil(best[name].length / 2); size >= 1; size = size === 1 ? 0 : Math.ceil(size / 2)) {
        for (let at = 0; at < best[name].length;) {
          const next = { ...best, [name]: [...best[name].slice(0, at), ...best[name].slice(at + size)] };
          if (await holds(next)) { best = next; changed = true; } else at += size;
        }
      }
    }
  }
  return best;
}

module.exports = { planOf, differenceOf, smallest, openPage, carry, run, stateOf, linesOf, firstDifference };

/**
 * One session among windows, in an order that comes from the seed: it prints while its page is loaded
 * again, crashes, goes to another window or is closed, each at any point of the way, also while the
 * page tells main what is new in it. Beside it a terminal that never went anywhere. Null when all is
 * there once, and main keeps nothing at the end.
 */
class Unlucky extends Error {}
const KEPT = 200; // characters that main has itself: the rest is only in what a page handed over
async function differenceInOrder(seed, { count = 40, isWindows = false, tell = () => {} } = {}) {
  const random = createRandom(seed);
  const pick = (n) => Math.floor(random() * n);
  const { cols, rows, before: pieces } = planOf(seed, { steps: 400, sizes: false, kind: 'crash', isWindows });
  const own = openPage({ cols, rows, scrollback: 400, isWindows });
  const session = { outputBuffer: [], outputBufferSize: 0, isPlainTerminal: true, rendererAttached: false, lastSize: null };
  const h = createSessionHandover({ platform: 'linux' });
  keepSize(session, cols, rows);
  let owner = null; // the window main sends the output to
  const windows = [1, 2, 3].map((id) => ({ id, page: null, queue: [], said: [], isLoaded: false }));
  const load = (win) => { win.isLoaded = true; return h.pageLoaded(win.id); };
  for (const win of windows) load(win);
  const drop = (win) => { win.page?.close(); win.page = null; win.queue = []; win.said = []; };
  const open = (win) => {
    if (owner && owner !== win) drop(owner);
    drop(win);
    owner = win;
    const messages = h.attach(session);
    const { given } = session;
    const taken = h.rowsOf(given?.snapshot);
    // Lines bring their size with them, and what is remembered for it. Output alone begins at the size it was printed for.
    // Not in a window that is narrower than the lines: that gets text, see differenceAsText().
    const [, first] = taken ? [] : /^\x1b\[=(\d+;\d+);/.exec(messages[0]?.[0] || '') || [];
    const [height, width] = first ? first.split(';').map(Number) : [own.terminal.rows, own.terminal.cols];
    const page = win.page = openPage({ cols: width, rows: height, scrollback: 400, isWindows });
    page.entry.outputMark = 0;
    if (taken) win.queue.push(() => page.on.rows('s', structuredClone(taken)));
    for (const [data, mark] of messages) win.queue.push(() => print(page, data, mark));
    win.queue.push(async () => { await page.write(''); page.entry.history = null; if (given) h.isIn(session, given.round); });
  };
  const print = async (page, data, mark) => { await page.write(data); if (mark) page.entry.outputMark = mark; };
  const deliver = async (win, most) => { for (let i = 0; i < most && win.queue.length; i++) await win.queue.shift()(); };
  // What the page has told, on its way to main. Whatever else it sends comes behind that.
  const hear = (win, most = Infinity) => {
    for (let i = 0; i < most && win.said.length; i++) {
      const { page } = win;
      if (!h.copied(session, win.said.shift()) && owner === win) win.queue.push(() => page.again());
    }
  };
  const snapshotOf = async ({ page }) => {
    if (!page?.entry.outputMark) return null;
    await page.write('');
    return structuredClone({ ...page.toHandOver(page.entry), mark: page.entry.outputMark });
  };
  const leave = async (win) => { // a reload, or its window closes
    hear(win);
    if (owner === win && h.isShown(session)) { const snapshot = await snapshotOf(win); if (snapshot) h.leave(session, snapshot); }
    drop(win);
  };
  const STEPS = {
    async print() {
      const data = pieces.shift();
      if (typeof data !== 'string') return;
      try { own.writeNow(data); } catch { throw new Unlucky(); } // xterm itself fails at times
      keepOutput(session, data, session.rendererAttached ? KEPT : MOVING_MAX); // as keepPiece() in resize-redraw.js
      const mark = h.note(session, data);
      if (session.rendererAttached) { const { page } = owner; owner.queue.push(() => print(page, data, mark)); }
    },
    async deliver() { for (const win of windows) { await deliver(win, 1 + pick(4)); hear(win, pick(3)); } },
    async tell() { if (owner?.page) { const win = owner; await win.page.tell((message) => win.said.push(message)); } },
    async size() {
      if (!session.outputMark || !session.rendererAttached || !owner?.page || owner.queue.length || owner.page.entry.history) return;
      const next = [4 + pick(80), 2 + pick(16)];
      for (const page of [own, owner.page]) { page.terminal.resize(...next); partHere(page); }
      hear(owner);
      keepSize(session, ...next);
    },
    async open() { open(windows[pick(3)]); },
    async reload(win) { await leave(win); h.pageGone(win.id, owner === win ? [session] : []); win.isLoaded = false; },
    async crash(win) { drop(win); h.pageGone(win.id, owner === win ? [session] : []); h.pageGone(win.id, owner === win ? [session] : []); win.isLoaded = false; },
    async loaded(win) { if (!win.isLoaded && load(win).length) open(win); },
    async move() {
      const to = windows[pick(3)];
      if (to === owner) return;
      h.hold(session);
      // A page that hangs has nothing to give, and what is on its way to it stays there. (In a terminal that got narrower since, the lines go as text.)
      const hangs = !!owner?.page && !pick(4) && !((session.copy?.rows || session.copy?.base?.rows)?.cols > own.terminal.cols);
      if (owner && !hangs) await deliver(owner, Infinity); // the answer to hold() comes behind all that
      const snapshot = owner && !hangs && await snapshotOf(owner);
      if (owner && !hangs) hear(owner);
      if (snapshot && pick(2)) await STEPS.print(); // it goes on while the page asks
      const from = owner;
      owner = to;
      const adopt = h.begin(session, { sessionId: 's', windowId: to.id, snapshot: snapshot || null });
      if (from) drop(from);
      if (adopt && pick(3)) open(to);
    },
    async close(win) { await leave(win); h.windowGone(win.id, owner === win ? [session] : []); if (owner === win) owner = null; load(win); },
  };
  const OFTEN = { print: 24, deliver: 18, tell: 10, size: 3, open: 1, reload: 4, crash: 5, loaded: 8, move: 5, close: 2 };
  const bag = Object.entries(OFTEN).flatMap(([name, times]) => Array(times).fill(name));
  try {
    open(windows[0]);
    h.starts(session);
    await deliver(windows[0], Infinity);
    for (let i = 0; i < count; i++) {
      const name = bag[pick(bag.length)];
      const win = windows[pick(3)];
      tell(name, win.id);
      await STEPS[name](win);
      const isAsked = session.rendererAttached && owner?.queue.length === 0 && owner.page;
      if (isAsked) { const found = firstDifference(stateOf(own), stateOf(owner.page)); if (found) return { when: `after step ${i + 1}, ${name}`, ...found }; }
    }
    if (!owner?.page) open(windows[0]);
    await deliver(owner, Infinity);
    const found = !session.outputMark ? null : firstDifference(stateOf(own), stateOf(owner.page));
    if (found) return { when: 'at the end', ...found };
    const kept = { given: session.given, move: session.move, moves: windows.flatMap(({ id }) => h.pageLoaded(id)).length };
    return firstDifference({ given: null, move: null, moves: 0 }, kept, 'what main keeps');
  } catch (err) {
    if (err instanceof Unlucky) return null;
    throw err;
  } finally { own.close(); for (const win of windows) drop(win); }
}

module.exports.differenceInOrder = differenceInOrder;
