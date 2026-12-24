'use strict';
// A session that moves between windows keeps every piece of its output, once and
// in order. session-handover.js is main's half, public/session-snapshot.js the
// page's. The page's own code runs here on the real xterm; the windows and the
// messages between the processes are fakes.

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Terminal } = require('@xterm/xterm');
const { SerializeAddon } = require('@xterm/addon-serialize');

const { cut, load, peek, ROOT } = require('../test-support/source-cut');
const { createSessionHandover, RECENT_MAX, MOVING_MAX } = require('../session-handover');
const { noteScreen } = require('../screen-switch');
const ScrollbackPack = require('../public/scrollback-pack');
const TerminalText = require('../public/terminal-text');
const TerminalCarry = require('../public/terminal-carry');
const ConsoleRedraw = require('../public/console-redraw');
const createCrashCopy = require('../public/crash-copy');
const { keepOutput, keepSize, sizeMark, SIZE_KEY } = require('../output-tail');

const plainTerminal = () => ({ outputBuffer: [], isPlainTerminal: true, projectPath: '/proj', rendererAttached: true });
const texts = (messages) => messages.map(([text]) => text);
const marks = (messages) => messages.map(([, mark]) => mark);

/** What a page tells of a terminal with nothing above the screen (public/crash-copy.js). */
const told = (mark) => ({ isNew: true, had: 0, gone: 0, same: 0, pieces: [], lengths: [], text: 'TOLD', isHalf: false, mark,
  rows: { cols: 80, rows: 24, bytes: new Uint8Array(2), at: new Uint32Array(1), lengths: new Uint32Array([80]), wrapped: new Uint8Array(1), some: [], more: [], links: [] } });

function print(handover, session, ...pieces) {
  for (const piece of pieces) { handover.note(session, piece); session.outputBuffer.push(piece); }
}

// --- main's half ---

test('a window that opens a session gets the snapshot and what came after it, then the snapshot is used up', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, '1', '2', '3');
  assert.equal(h.begin(s, { sessionId: 's', windowId: 1, snapshot: { text: 'OLD12', mark: 2 } }), null);
  assert.equal(s.rendererAttached, false);
  print(h, s, '4');
  assert.deepEqual(h.attach(s), [['OLD1234', 4]]);
  assert.equal(s.rendererAttached, true);
  assert.deepEqual(h.pageLoaded(1), [], 'the page is not told again');
  h.isIn(s, s.given.round);
  assert.deepEqual(texts(h.attach(s)), ['OLD1234'], 'until that page has told what is in its terminal');
  h.isIn(s, s.given.round);
  assert.equal(h.copied(s, told(4)), true);
  assert.equal(s.copy.text, 'TOLD', 'from then on it is that');
});

test('a page that has told nothing for long tells again: what main lets go of goes in one step', () => {
  const h = createSessionHandover();
  const s = { ...plainTerminal(), pty: { position: 0 } };
  h.starts(s);
  const piece = 'x'.repeat(40);
  const many = Math.floor(MOVING_MAX / piece.length);
  for (let i = 0; i < many; i++) { s.pty.position += piece.length; h.note(s, piece); }
  assert.equal(s.recentOutput.length, many);
  let steps = 0;
  for (const list of [s.recentOutput, s.recentEnds]) list.shift = function shift() { steps++; return Array.prototype.shift.call(this); };
  assert.equal(h.copied(s, told(many)), true);
  assert.equal(s.recentOutput.length, Math.floor(RECENT_MAX / piece.length));
  assert.equal(s.recentSize, s.recentOutput.length * piece.length);
  assert.deepEqual([s.recentEnds.length, s.recentEnds.at(-1)], [s.recentOutput.length, many * piece.length]);
  assert.ok(steps < 10, `${steps} steps, and each moves all that is behind it`);
});

test('without a snapshot main replays its buffer, and only the last message carries the number', () => {
  const h = createSessionHandover();
  const s = { ...plainTerminal(), isPlainTerminal: false, altScreen: true };
  print(h, s, '1', '2');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: null });
  const sent = h.attach(s);
  assert.deepEqual(texts(sent), ['\x1b[?1049h', '1', '2']);
  assert.deepEqual(marks(sent), [undefined, undefined, 2]);
});

test('a snapshot that is not one of this terminal is not used', () => {
  // The same id started again: the numbers begin at 1 again.
  for (const snapshot of [{ text: 'X', mark: 9 }, { text: 'X', mark: 0 }, { text: 'X' }, { mark: 1 }, 'X', undefined]) {
    const h = createSessionHandover();
    const s = plainTerminal();
    print(h, s, '1', '2');
    h.begin(s, { sessionId: 's', windowId: 1, snapshot });
    assert.deepEqual(texts(h.attach(s)), ['1', '2'], JSON.stringify(snapshot));
  }
});

test('an old copy (OSC 52) is not replayed, one printed during the move is', () => {
  const OLD = '\x1b]52;c;b2xk\x07', NEW = '\x1b]52;c;bmV3\x07';
  const replay = (before, during, snapshot = null, more = {}) => {
    const h = createSessionHandover();
    const s = { ...plainTerminal(), ...more };
    print(h, s, ...before);
    h.begin(s, { sessionId: 's', windowId: 1, snapshot });
    print(h, s, ...during);
    const first = texts(h.attach(s)).join('');
    print(h, s, 'live');
    return [first, texts(h.attach(s)).join('')];
  };
  // No page had a snapshot to give: the buffer is replayed.
  assert.deepEqual(replay(['a' + OLD, 'b'], ['c', NEW + 'd']), ['abc' + NEW + 'd', 'abcdlive'], 'and the next time that one is old too');
  assert.deepEqual(replay(['a\x1b]5', '2;c;b2', 'xk\x1b', '\\b'], [NEW]), ['ab' + NEW, 'ablive'], 'spread over chunks');
  assert.deepEqual(replay(['a' + OLD + NEW.slice(0, 9)], [NEW.slice(9), 'b']), ['a' + NEW + 'b', 'ablive'], 'one that the move cut in two was never made');
  assert.deepEqual(replay([OLD + 'a'], [NEW], null, { isPlainTerminal: false, altScreen: true })[0], '\x1b[?1049ha' + NEW);
  // With one: all that came after it is news to the new window.
  assert.equal(replay([OLD + 'a', NEW], ['b' + NEW], { text: 'TEXT', mark: 1 })[0], 'TEXT' + NEW + 'b' + NEW);
});

test('a question the terminal has answered is not asked again by a replay, one printed during the move is', () => {
  const asked = ['\x1b[c', '\x1b[>0c', '\x1b[6n', '\x1b[?6n', '\x1b[?2026$p', '\x1b[>0q', '\x1bP$qm\x1b\\', '\x1b]11;?\x07', '\x1b]10;?;?\x1b\\', '\x1b]4;1;?\x07'];
  for (const question of asked) {
    const h = createSessionHandover();
    const s = plainTerminal();
    print(h, s, 'a' + question.slice(0, 2), question.slice(2) + 'b');
    assert.equal(texts(h.attach(s)).join(''), 'ab', JSON.stringify(question));
    h.begin(s, { sessionId: 's', windowId: 1, snapshot: null });
    print(h, s, question);
    assert.equal(texts(h.attach(s)).join(''), 'ab' + question);
  }
  const h = createSessionHandover();
  const s = plainTerminal();
  const other = '\x1b[31mred\x1b[0m\x1b[2 q\x1b[>4;1m\x1b[?25l\x1b]0;What is 11;?\x07';
  print(h, s, other);
  assert.equal(texts(h.attach(s)).join(''), other, 'the rest stays');
});

test('what was printed before a full-screen program is replayed onto the normal screen', async () => {
  const h = createSessionHandover();
  const s = { ...plainTerminal(), isPlainTerminal: false, altScreen: true };
  print(h, s, 'early\r\n', '\x1b[?1049h\x1b[Hfull screen');
  const terminal = new Terminal({ cols: 40, rows: 5, allowProposedApi: true });
  await new Promise((done) => terminal.write(texts(h.attach(s)).join('') + '\x1b[?1049l', done));
  assert.equal(terminal.buffer.active.getLine(0).translateToString(true), 'early');
});

test('a replay that begins after a program switched the mouse and the paste marks on has both, and neither once they are off', async () => {
  const drawn = async (s, h) => {
    const terminal = new Terminal({ cols: 40, rows: 5, allowProposedApi: true });
    await new Promise((done) => terminal.write(texts(h.attach(s)).join(''), done));
    const { mouseTrackingMode, bracketedPasteMode, applicationCursorKeysMode } = terminal.modes;
    return [mouseTrackingMode, terminal._core.coreMouseService.activeEncoding, bracketedPasteMode, applicationCursorKeysMode];
  };
  const printed = (s, h, text) => { print(h, s, text); noteScreen(s, text); };
  for (const isPlainTerminal of [false, true]) {
    const h = createSessionHandover();
    const s = { ...plainTerminal(), isPlainTerminal };
    printed(s, h, '\x1b[?1h\x1b[?1000;1006h\x1b[?2004');
    printed(s, h, 'h\x1b[?1002h');
    s.outputBuffer.length = 0; // more was printed than main keeps
    printed(s, h, 'text \x1b[3');
    assert.deepEqual(await drawn(s, h), ['drag', 'SGR', true, true]);
    assert.ok(texts(h.attach(s)).join('').endsWith('\x1b[3'), 'the half sequence stays the last');
    printed(s, h, '1m\x1b[?1l\x1b[?1000l\x1b[?1006l\x1b[?2004l');
    s.outputBuffer.length = 0;
    assert.deepEqual(await drawn(s, h), ['none', 'DEFAULT', false, false]);
    printed(s, h, '\x1b[?1003h\x1bc');
    s.outputBuffer.length = 0;
    assert.deepEqual(await drawn(s, h), ['none', 'DEFAULT', false, false], 'a full reset ends them too');
  }
});

test('a move takes along how the mouse is reported, the shape of the cursor and the title', async () => {
  const from = page();
  const { terminal } = Object.assign(from.open('s'), { outputMark: 1, ptyTitle: 'Invented task' });
  await new Promise((done) => terminal.write('\x1b[?1002h\x1b[?1006h\x1b[4 qtext', done));
  const { text } = await from.context.snapshotSession('s');
  const to = new Terminal({ allowProposedApi: true });
  let title = '';
  to.onTitleChange((said) => { title = said; });
  await new Promise((done) => to.write(text, done));
  assert.equal(to._core.coreMouseService.activeEncoding, 'SGR');
  assert.equal(to._core.coreService.decPrivateModes.cursorStyle, 'underline');
  assert.equal(title, 'Invented task');
});

test('a move of a move keeps the copies of both, also when more is printed than the buffer keeps', () => {
  const NEW = '\x1b]52;c;bmV3\x07';
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, 'a' + NEW);
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: null });
  print(h, s, NEW + 'b');
  h.begin(s, { sessionId: 's', windowId: 2, snapshot: null });
  // Just after another size (_suppressBuffer) main keeps what is printed as well.
  s._suppressBuffer = true;
  print(h, s, '\r$ ');
  s._suppressBuffer = false;
  print(h, s, NEW + 'c');
  assert.equal(texts(h.attach(s)).join(''), 'a' + NEW + 'b\r$ ' + NEW + 'c');

  h.begin(s, { sessionId: 's', windowId: 1, snapshot: null });
  print(h, s, 'x', NEW, 'y');
  s.outputBuffer.splice(0, s.outputBuffer.length - 2); // the oldest were dropped
  assert.equal(texts(h.attach(s)).join(''), NEW + 'y');
});

test('the history of a session that ended on its way has no old copy in it, but the one it made last', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, 'a\x1b]52;c;b2xk\x07b');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: null });
  print(h, s, '\x1b]52;c;bmV3\x07c');
  s.exited = true;
  assert.deepEqual(h.lastOutput('s', 1), { history: 'ab\x1b]52;c;bmV3\x07c' });
  assert.deepEqual(h.lastOutput('s', 1), { history: '', wentOn: true }, 'once');
  assert.equal(h.lastOf(s).history, 'ab\x1b]52;c;bmV3\x07c', 'the page can crash with it: the next one asks for it like this');
});

test('the page of the new window is told when it has loaded, and again after a reload, until it opens the session', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, '1');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: { text: 'OLD1', mark: 1 } });
  h.pageGone(1, [s]); // the first page of a window also begins with a did-navigate
  const adopt = { sessionId: 's', projectPath: '/proj', isPlainTerminal: true };
  assert.deepEqual(h.pageLoaded(1), [adopt]);
  assert.deepEqual(h.pageLoaded(2), []);
  h.pageGone(1, [s]);
  s.realSessionId = 's-new'; // re-keyed meanwhile
  assert.deepEqual(h.pageLoaded(1), [{ ...adopt, sessionId: 's-new' }]);
  assert.deepEqual(h.attach(s), [['OLD1', 1]]);
});

test('a loaded page is told at once, one that has crashed when it is back', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  h.pageLoaded(1);
  assert.equal(h.begin(s, { sessionId: 's', windowId: 1, snapshot: null }).sessionId, 's');
  h.pageGone(1);
  assert.equal(h.begin(s, { sessionId: 's', windowId: 1, snapshot: null }), null);
  assert.equal(h.pageLoaded(1).length, 1);
});

test('the new window is closed before it opened the session: whoever opens it next gets the snapshot', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, '1');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: { text: 'OLD1', mark: 1 } });
  h.windowGone(1);
  print(h, s, '2');
  assert.deepEqual(h.attach(s), [['OLD12', 2]]);
});

test('moved on before the first window opened it: the first snapshot goes along, only the last window is told', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, '1');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: { text: 'OLD1', mark: 1 } });
  h.begin(s, { sessionId: 's', windowId: 2, snapshot: null });
  print(h, s, '2');
  assert.deepEqual(h.pageLoaded(1), []);
  assert.equal(h.pageLoaded(2).length, 1);
  assert.deepEqual(h.attach(s), [['OLD12', 2]]);
});

test('what is kept is bounded, and a move under way keeps more', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  const piece = 'x'.repeat(64 * 1024);
  for (let i = 0; i < 40; i++) h.note(s, piece);
  assert.ok(s.recentSize <= RECENT_MAX && s.recentSize > RECENT_MAX - 2 * piece.length);
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: { text: '', mark: 40 } });
  for (let i = 0; i < 30; i++) h.note(s, piece);
  assert.equal(h.attach(s)[0][0].length, 30 * piece.length, 'all of it, though more than is kept otherwise');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: { text: '', mark: 70 } });
  for (let i = 0; i < 200; i++) h.note(s, piece);
  assert.ok(s.recentSize <= MOVING_MAX);
});

// --- The page's half, on the real xterm ---

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

/** A page: app.js's terminal-data listener, the write buffer and the snapshot code. */
/** carry: its terminals are handed over as they are (terminal-carry.js), and not as text. */
/** redraw: as on Windows (console-redraw.js). */
function page({ cols = 150, rows = 30, carry = false, redraw = false } = {}) {
  const sessions = new Map();
  let onData = null;
  let onBegins = null;
  let onSent = null;
  let onRows = null;
  let onSize = null;
  const context = load(
    cut('public/terminal-manager.js', '// --- Terminal write buffering ---', '// --- Raw output recorder')
      + cut('public/terminal-manager.js', 'function windowIsHidden() {', '// --- Terminal lifecycle helpers ---')
      + cut('public/terminal-manager.js', '// What a running session printed before', '// --- Stale-row repaint ---')
      + cut('public/app.js', 'window.api.onHistoryBegins(', "// A session's id can change under us")
      + read('public/session-snapshot.js'),
    { file: 'public/session-snapshot.js', globals: {
      console, setTimeout, clearTimeout,
      ...(carry && { TerminalCarry }), ...(redraw && { ConsoleRedraw }), isPaneShown: () => false,
      openSessions: sessions, activeSessionId: null, gridViewActive: false,
      document: { visibilityState: 'visible', hidden: false, addEventListener() {} },
      isAtBottom: () => true, scheduleSettledRepaint() {}, recordRaw() {}, noteOutputForCheck() {},
      requestAnimationFrame: (fn) => setTimeout(fn, 1), cancelAnimationFrame: clearTimeout,
      window: { api: { onTerminalData: (fn) => { onData = fn; }, onHistoryBegins: (fn) => { onBegins = fn; }, onHistorySent: (fn) => { onSent = fn; }, onHistoryRows: (fn) => { onRows = fn; }, onConsoleSize: (fn) => { onSize = fn; }, resizeTerminal: (...args) => p.told.push(args), historyIn: (id, round) => p.isIn(round), holdOutput: async (id) => p.hold(id), moveSession: (...args) => { p.asked.push(args); return p.answer(); } } },
    } },
  );
  const p = {
    context, sessions, asked: [], told: [], answer: async () => ({ ok: true }), hold() {}, isIn() {},
    open(id) {
      const terminal = new Terminal({ cols, rows, scrollback: 10000, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
      const serializeAddon = new SerializeAddon();
      terminal.loadAddon(serializeAddon);
      if (carry) { ScrollbackPack.attach(terminal); TerminalText.attach(serializeAddon); }
      if (redraw) assert.equal(ConsoleRedraw.attach(terminal), true);
      const entry = { session: { sessionId: id }, terminal, serializeAddon, closed: false };
      sessions.set(id, entry);
      context.takeHistorySizes(entry);
      terminal.onResize(() => context.tellSize(entry));
      return entry;
    },
    /** What teardownSessionView does: the view goes, and the output not yet written with it. */
    close(id) {
      sessions.delete(id);
      peek(context, 'terminalWriteBuffers').delete(id);
    },
    receive: (...args) => onData(...args),
    begins: (id) => onBegins(id, SIZE_KEY),
    allSent: (id, round) => onSent(id, round),
    rows: (id, rows) => onRows(id, rows),
    consoleSize: (id, cols, rows) => onSize(id, cols, rows),
    async lines(id) {
      context.flushTerminalBuffer(id);
      const { terminal } = sessions.get(id);
      await new Promise((done) => terminal.write('', done));
      const buffer = terminal.buffer.active;
      return Array.from({ length: buffer.length }, (_, i) => buffer.getLine(i).translateToString(true)).filter(Boolean);
    },
  };
  return p;
}

test('a snapshot has everything that has arrived in it, and says how far it reaches', async () => {
  const p = page();
  const entry = p.open('s');
  p.receive('s', 'first\r\n', 1);
  p.receive('s', 'LAST CHUNK', 2);
  const taking = p.context.snapshotSession('s');
  p.receive('s', ' and one that came later', 3);
  p.context.flushTerminalBuffer('s');
  const snapshot = await taking;
  assert.equal(snapshot.mark, 2);
  assert.match(snapshot.text, /first\r\nLAST CHUNK$/);
  assert.equal(entry.outputMark, 3);
});

test('a long line that was wrapped before the window got wider reads the same in a window of any width', async () => {
  const words = Array.from({ length: 60 }, (_, i) => `word${i}`).join(' ') + ' ----';
  const from = page({ cols: 100, rows: 20 });
  const { terminal } = from.open('s');
  from.receive('s', `${words}\r\nnext \u6f22\u5b57 ${'\u5bbd'.repeat(70)}\r\n`, 1);
  await from.lines('s');
  terminal.resize(131, 20); // the old lines keep their length
  from.receive('s', `${words}\r\n`, 2);
  const { text } = await from.context.snapshotSession('s');
  const whole = (lines) => lines.join('').replace(/\s/g, '');
  const wanted = whole(await from.lines('s'));
  for (const cols of [131, 100, 150, 83, 60]) {
    const to = page({ cols, rows: 24 });
    to.open('s');
    to.receive('s', text, 1);
    assert.equal(whole(await to.lines('s')), wanted, `${cols} columns`);
  }
});

test('a line that is half printed goes on behind its last character, in a window of any width', async () => {
  const words = 'the boat unloads its crates while a gull looks on and nobody counts them, and so it goes on all day long in the harbor of the town';
  for (const carry of [false, true]) for (const at of [40, 59, 60, 61, 90, 120]) for (const cols of [30, 40, 59, 60, 61, 90, 100, 130]) {
    const from = page({ cols: 100, rows: 12, carry });
    from.open('s');
    from.receive('s', words.replace(/ /g, '.').slice(0, at), 1);
    const { rows, text } = structuredClone(await from.context.snapshotSession('s', carry ? from.context.toHandOver : undefined));
    const to = page({ cols, rows: 12, carry });
    Object.assign(to.open('s'), { history: {}, fitted: true });
    if (carry) to.rows('s', { ...rows, moved: true });
    to.receive('s', text + words.replace(/ /g, '.').slice(at), 1);
    assert.equal((await to.lines('s')).join(''), words.replace(/ /g, '.'), JSON.stringify({ carry, at, cols }));
  }
});

test('no snapshot of a session this page does not show, of one that has ended, or before the first output', async () => {
  const p = page();
  assert.equal(await p.context.snapshotSession('s'), null);
  const entry = p.open('s');
  assert.equal(await p.context.snapshotSession('s'), null);
  p.receive('s', 'x', 1);
  entry.closed = true;
  assert.equal(await p.context.snapshotSession('s'), null);
});

test('the terminal is disposed of while the snapshot is taken: the move goes on without one', async (t) => {
  const p = page();
  const entry = p.open('s');
  p.receive('s', 'x', 1);
  entry.terminal.write = () => {}; // never calls back
  t.mock.timers.enable({ apis: ['setTimeout'] });
  p.context.setTimeout = setTimeout; // the mocked one
  const taking = p.context.snapshotSession('s');
  t.mock.timers.tick(5000);
  assert.equal(await taking, null);
});

test('a move is asked for once at a time, and one that fails leaves the session as it was', async (t) => {
  const p = page();
  t.mock.method(console, 'error', () => {});
  p.open('s');
  p.receive('s', 'x', 1);
  await Promise.all([p.context.moveSessionTo('s', null), p.context.moveSessionTo('s', null)]);
  assert.equal(p.asked.length, 1);
  assert.deepEqual([p.asked[0][0], p.asked[0][1], p.asked[0][2].mark], ['s', null, 1]);
  p.answer = async () => { throw new Error('no'); };
  await p.context.moveSessionTo('s', 2, { x: 1, y: 2 });
  assert.equal(p.sessions.has('s'), true);
  p.answer = async () => ({ ok: true });
  await p.context.moveSessionTo('s', 2);
  assert.equal(p.asked.length, 3, 'and can be asked for again');
});

test('more than is usually kept is printed while the text of the terminal is made: no line is missing', async () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  const from = page();
  const entry = from.open('s');
  let printed = 0;
  const output = () => { const data = `${++printed} `.padEnd(148, '.') + '\r\n'; return [data, h.note(s, data)]; };
  for (let i = 0; i < 100; i++) from.receive('s', ...output());

  const serialize = entry.serializeAddon.serialize.bind(entry.serializeAddon);
  entry.serializeAddon.serialize = () => {
    const text = serialize();
    for (let size = 0; size < 1.3 * RECENT_MAX; size += 150) output();
    return text;
  };
  from.hold = () => h.hold(s);
  from.answer = async () => { h.begin(s, { sessionId: 's', windowId: 2, snapshot: from.asked[0][2] }); };
  await from.context.moveSessionTo('s', null);

  const to = page();
  to.open('s');
  for (const [data, mark] of h.attach(s)) to.receive('s', data, mark);
  const numbers = (await to.lines('s')).map((line) => parseInt(line, 10));
  assert.deepEqual(numbers, Array.from({ length: printed }, (_, i) => i + 1));
});

test('a snapshot that ends inside an escape sequence: the new window gets the whole sequence', async () => {
  for (const [pieces, wanted] of [
    [['ok \x1b[3', '1mRED\x1b[0m'], 'ok RED'],
    [['x \x1b]0;My ti', 'tle\x07done'], 'x done'],
    [['x \x1b', ']0;My', ' title\x07done'], 'x done'],
  ]) {
    for (let reach = 1; reach < pieces.length; reach++) {
      const h = createSessionHandover();
      const s = plainTerminal();
      const from = page();
      from.open('s');
      print(h, s, ...pieces.slice(0, reach));
      pieces.slice(0, reach).forEach((piece, i) => from.receive('s', piece, i + 1));
      const snapshot = await from.context.snapshotSession('s');
      print(h, s, ...pieces.slice(reach));
      h.begin(s, { sessionId: 's', windowId: 2, snapshot });
      const to = page();
      to.open('s');
      for (const [data, mark] of h.attach(s)) to.receive('s', data, mark);
      assert.deepEqual(await to.lines('s'), [wanted], JSON.stringify(pieces.slice(0, reach)));
    }
  }
});

test('a page that gets all of a session has its cursor as it was, shown or hidden, on both screens', async () => {
  for (const alt of [false, true]) for (const hidden of [false, true]) for (const moved of [false, true]) {
    const h = createSessionHandover();
    const s = { ...plainTerminal(), isPlainTerminal: false, altScreen: alt };
    const from = page();
    from.open('s');
    const printed = `${alt ? '\x1b[?1049h' : ''}\x1b[?25l> box\x1b[2D${hidden ? '' : '\x1b[?25h'}`;
    print(h, s, printed);
    from.receive('s', printed, 1);
    const snapshot = moved ? await from.context.snapshotSession('s') : null;
    h.begin(s, { sessionId: 's', windowId: 2, snapshot });
    assert.equal(h.hasAll(s), true);
    const to = page();
    const { terminal } = to.open('s');
    for (const [data, mark] of h.attach(s)) to.receive('s', data, mark);
    assert.deepEqual(await to.lines('s'), ['> box']);
    const { active } = terminal.buffer;
    assert.deepEqual([terminal._core.coreService.isCursorHidden, active.type, active.cursorX], [hidden, alt ? 'alternate' : 'normal', 3], JSON.stringify({ alt, hidden, moved }));
  }
});

test('a page that takes a session over in the middle of a frame ends with the screen of one that had it all along', async () => {
  const talk = Array.from({ length: 30 }, (_, i) => `line ${i}`).join('\r\n');
  const box = (text) => `${'\u2500'.repeat(60)}\r\n> ${text}\r\n${'\u2500'.repeat(60)}`;
  const FRAMES = [
    [`${talk}\r\n${box('one')}`, `\x1b[?2026h\x1b[?25l\r\x1b[2A\x1b[J\x1b[1manswer\x1b[22m\r\n${box('two')}\x1b[1A\x1b[6G\x1b[?25h\x1b[?2026l`],
    [`\x1b[?1049h\x1b[H${box('one')}`, `\x1b[?25l\x1b[H\x1b[2J${box('two')}\x1b[7m status \x1b[0m\x1b[2;6H\x1b[?25h`],
    // What a snapshot has no words for: the program is asked to draw all of it again.
    [talk, '\x1b[?25l\x1b[1;7r\x1b[7;1Hone\r\ntwo\x1b[r\x1b[9;5H\x1b[?25h', true],
    [talk, '\x1b7\x1b[1;1Hone\x1b8 two', true],
    [talk, '\x1b(0lqqk\x1b(B two', true],
  ];
  for (const [before, frame, lacks] of FRAMES) for (const moved of [false, true]) for (let at = 0; at <= frame.length; at += 7) {
    const h = createSessionHandover();
    const s = { ...plainTerminal(), isPlainTerminal: false };
    const from = page({ cols: 60, rows: 12 });
    const to = page({ cols: 60, rows: 12 });
    const live = from.open('s').terminal;
    for (const piece of [before, frame.slice(0, at)]) { noteScreen(s, piece); print(h, s, piece); from.receive('s', piece, s.outputMark); }
    h.begin(s, { sessionId: 's', windowId: 2, snapshot: moved ? await from.context.snapshotSession('s') : null });
    const hasAll = h.hasAll(s);
    const { terminal } = to.open('s');
    for (const [data, mark] of h.attach(s)) to.receive('s', data, mark);
    for (const each of [from, to]) { each.receive('s', frame.slice(at), 3); await each.lines('s'); }
    const screen = ({ buffer: { active }, _core }) => [textOf({ buffer: { active } }), active.type, active.cursorX, active.cursorY, _core.coreService.isCursorHidden];
    if (hasAll) assert.deepEqual(screen(terminal), screen(live), JSON.stringify([moved, frame.slice(0, at)]));
    else assert.ok(moved && lacks, JSON.stringify([moved, frame.slice(0, at)]));
  }
});

test('a page gets less than all when main has dropped output, or when nobody knows the sizes it was made for', () => {
  const h = createSessionHandover();
  const s = { ...plainTerminal(), isPlainTerminal: false };
  print(h, s, 'end');
  s.outputDropped = true;
  assert.equal(h.hasAll(s), false);
  assert.equal(texts(h.attach(s)).at(-1), '\x1b[?25l', 'the program draws itself again and shows the cursor where it is');
  h.begin(s, { sessionId: 's', windowId: 2, snapshot: { text: 'all of it', mark: 1 } });
  assert.equal(h.hasAll(s), true, 'the page it comes from had all');
  const back = { ...plainTerminal(), isPlainTerminal: false }; // a session that went on without the app
  h.resume(back, { screen: 'SCREEN', isWhole: true });
  assert.equal(h.hasAll(back), false);
  h.attach(back);
  assert.equal(h.hasAll(back), false, 'nor has a page that is loaded again');
});

test('Windows: after a crash the long lines in the first rows of what main still has are whole', async () => {
  const wide = `the first row of a long line, ${'on and '.repeat(20)}`.slice(0, 59) + '>';
  const long = (n) => `${n} ${wide.slice(0, 57 - `${n}`.length)}~>\r\n\x1b[11;60H> and the end of ${n}\r\n`; // as the console of Windows prints it in its last row
  const whole = (n) => `${n} ${wide.slice(0, 57 - `${n}`.length)}~> and the end of ${n}`;
  for (const platform of ['win32', 'linux']) {
    const h = createSessionHandover({ platform });
    const s = { ...plainTerminal(), isPlainTerminal: false, outputBufferSize: 0 };
    keepSize(s, 60, 12);
    for (let n = 1; n <= 40; n++) { h.note(s, long(n)); keepOutput(s, long(n), 1000); }
    assert.ok(s.outputDropped && s.sizeBefore);
    const p = page({ cols: 60, rows: 12, redraw: true });
    p.open('s');
    for (const [data, mark] of h.attach(s)) p.receive('s', data, mark);
    await p.lines('s');
    const { active } = p.sessions.get('s').terminal.buffer;
    let text = '';
    for (let y = 0; y < active.length; y++) { const line = active.getLine(y); text += `${line.isWrapped ? '' : '\n'}${line.translateToString(true)}`; }
    const got = text.split('\n').map((line) => line.trim()).filter(Boolean);
    const first = Number(/^\d+/.exec(got[0])?.[0]);
    const all = Array.from({ length: 41 - first }, (_, i) => whole(first + i));
    if (platform === 'win32') assert.deepEqual(got, all);
    else assert.notDeepEqual(got, all, 'no other console goes there by the number of the row');
  }
});

test('a Claude session opened while a sequence is half printed: the hidden cursor does not cut it in two', async () => {
  for (const moved of [true, false]) {
    const h = createSessionHandover();
    const s = { ...plainTerminal(), isPlainTerminal: false, outputDropped: true };
    print(h, s, 'ok ');
    if (moved) h.begin(s, { sessionId: 's', windowId: 2, snapshot: { text: 'ok ', mark: 1, sizesUnknown: true } });
    print(h, s, '\x1b', '[3');
    const to = page();
    to.open('s');
    const sent = h.attach(s);
    assert.ok(texts(sent).join('').includes('\x1b[?25l'));
    assert.deepEqual(marks(sent).filter(Boolean), [3]);
    assert.equal(sent.at(-1)[1], 3);
    print(h, s, '1mRED');
    for (const [data, mark] of [...sent, ['1mRED', 4]]) to.receive('s', data, mark);
    assert.deepEqual(await to.lines('s'), ['ok RED'], 'moved: ' + moved);
  }
});

test('the start of a sequence is not put before output that no longer follows it', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, '\x1b]0;My ti');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: { text: 'OLD', mark: 1 } });
  h.note(s, 'tle\x07' + 'x'.repeat(MOVING_MAX));
  h.note(s, 'later');
  assert.deepEqual(texts(h.attach(s)), ['OLDlater']);
});

test('a move that is never asked for: the session goes back to keeping little', (t) => {
  t.mock.timers.enable({ apis: ['Date'] });
  const h = createSessionHandover();
  const s = plainTerminal();
  const piece = 'x'.repeat(64 * 1024);
  h.hold(s);
  for (let i = 0; i < 40; i++) h.note(s, piece);
  assert.equal(s.recentSize, 40 * piece.length);
  t.mock.timers.tick(60000);
  h.note(s, piece);
  assert.ok(s.recentSize <= RECENT_MAX);
});

test('main.js keeps more output from the moment a page says it will take a snapshot', () => {
  const s = plainTerminal();
  const held = [], isIn = [], flushed = [], readable = [];
  let ask = null, say = null;
  load(cut('main.js', "ipcMain.handle('hold-output'", '// A page goes, by a reload'), { file: 'main.js', globals: {
    ipcMain: { handle: (_channel, fn) => { ask = fn; }, on: (_channel, fn) => { say = fn; } },
    registry: { windowIdOf: (event) => event.window, isOwner: (_id, window) => window === 1 },
    resolveLiveSession: (id) => ({ id, session: id === 's' ? s : null }),
    sessionOutput: { flush: (session) => { if (!held.includes(session)) flushed.push(session); } },
    sessionHandover: { hold: (session) => held.push(session), isIn: (session, round) => isIn.push([session, round]) },
    sessionAnswer: { output: (session) => readable.push(session) },
  } });
  ask({}, 's');
  ask({}, 'gone');
  assert.deepEqual(held, [s]);
  assert.deepEqual(flushed, [s], 'what waits for a bundle goes to the page first: its snapshot has to have it');
  say({ window: 2 }, 's', 4); // it has gone to another window meanwhile
  say({ window: 1 }, 'gone', 5);
  say({ window: 1 }, 's', 6);
  assert.deepEqual(isIn, [[s, 6]]);
  assert.deepEqual(readable, [s], 'only what is in its own window can be read there');
  assert.match(read('preload.js'), /holdOutput: \(sessionId\) => ipcRenderer\.invoke\('hold-output', sessionId\)/);
});

test('a page that goes hands over its terminals, and the next one gets them with what came after', () => {
  const h = createSessionHandover();
  const s = { ...plainTerminal(), rendererAttached: true };
  print(h, s, 'one ', 'two ');
  assert.equal(h.isShown(s), true, 'also one of which main has it all: it knows no place one had scrolled to');
  assert.equal(h.leave(s, { text: 'x', mark: 3 }), false, 'a number it never sent');
  assert.equal(h.leave(s, { text: 'ZERO one two ', mark: 2 }), true);
  assert.equal(s.rendererAttached, false);
  print(h, s, 'three');
  assert.equal(texts(h.attach(s)).join(''), 'ZERO one two three');
  assert.equal(h.leave({ ...s, move: {} }, { text: '', mark: 1 }), false, 'one on its way to a window has its snapshot');
  assert.equal(h.isShown(s), false, 'the page has not said that it is in');
  h.isIn(s, s.given.round);
  assert.equal(h.isShown(s), true);
  assert.equal(h.isShown({ ...s, exited: true }), false);
});

test('the text a page leaves comes with the size of the terminal, as what main has kept does', () => {
  const h = createSessionHandover();
  const s = { ...plainTerminal(), isPlainTerminal: false };
  print(h, s, 'drawn before ');
  keepSize(s, 170, 54);
  print(h, s, 'drawn at 170 ');
  assert.equal(h.leave(s, { text: 'ALL OF IT ', mark: 2, size: 'what a page says is not taken' }), true);
  print(h, s, 'and after');
  assert.equal(h.hasAll(s), true);
  assert.equal(texts(h.attach(s)).join(''), `${sizeMark(170, 54)}ALL OF IT and after`);
});

test('a session whose window is gone is shown by nobody', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  h.windowGone(1, [s, undefined]);
  assert.equal(s.rendererAttached, false);
});

test('main.js asks a page that goes for its own sessions, for none at a quit, and takes no text from another window', () => {
  const on = {};
  let quits = false;
  const left = [];
  const sessions = new Map([['a', {}], ['b', {}]]);
  load(cut('main.js', "ipcMain.on('text-wanted'", '// Move without dragging:'), { file: 'main.js', globals: {
    ipcMain: { on: (channel, fn) => { on[channel] = fn; } },
    sessionRestore: { isFrozen: () => quits }, activeSessions: sessions,
    registry: { windowIdOf: (event) => event.window, sessionsOwnedBy: (id) => (id === 1 ? ['a', 'gone'] : ['b']), isOwner: (id, window) => (id === 'a') === (window === 1) },
    resolveLiveSession: (id) => ({ id, session: sessions.get(id) || null }),
    sessionHandover: { isShown: () => true, leave: (session, snapshot) => { left.push([session, snapshot]); return true; } },
  } });
  const ask = (channel, window, ...args) => { const event = { window }; on[channel](event, ...args); return event.returnValue; };
  assert.deepEqual([...ask('text-wanted', 1)], ['a']);
  ask('leave-text', 2, 'a', { text: 'not theirs', mark: 1 });
  ask('leave-text', 1, 'gone', { text: '', mark: 1 });
  ask('leave-text', 1, 'a', { text: 'mine', mark: 1 });
  assert.equal(ask('text-left', 1), true, 'the page waits for this one');
  assert.deepEqual(left.map(([, { text }]) => text), ['mine']);
  quits = true;
  assert.deepEqual([...ask('text-wanted', 1)], []);
});

test('a page that goes before it had all of it in its terminal: the next one gets the same, and what came since', () => {
  const rows = { cols: 80, rows: 24, at: [1] };
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, 'one ', 'two ');
  h.leave(s, { text: 'ONE two ', mark: 2, rows });
  const wanted = (more, why) => {
    assert.equal(texts(h.attach(s)).join(''), `ONE two ${more}`, why);
    assert.deepEqual(h.rowsOf(s.given.snapshot), { ...rows, moved: false });
  };
  wanted('');
  const { round } = s.given;
  print(h, s, 'three ');
  h.pageGone(1, [s]); // reloaded twice, or it crashed
  wanted('three ', 'reloaded again');
  h.isIn(s, round);
  assert.ok(s.given, 'the word of the page before says nothing of this one');
  print(h, s, 'four ');
  wanted('three four ', 'another window opened it meanwhile');
  h.begin(s, { sessionId: 's', windowId: 2, snapshot: null });
  wanted('three four ', 'it moves on, and the page had nothing to give');
  h.isIn(s, s.given.round);
  h.pageGone(2, [s]);
  assert.equal(texts(h.attach(s)).join(''), 'ONE two three four ', 'it crashed before it told anything itself');
  assert.deepEqual(h.rowsOf(s.given.snapshot), { ...rows, moved: false });
  h.isIn(s, s.given.round);
  assert.equal(s.given, null);
});

test('a page that goes before it had what main alone has: the next one gets that, although main keeps less since', () => {
  const h = createSessionHandover();
  const s = { ...plainTerminal(), outputBufferSize: 0 };
  const out = (text) => { keepOutput(s, text, s.rendererAttached ? RECENT_MAX : MOVING_MAX); h.note(s, text); };
  h.attach(s);
  h.pageGone(1, [s]); // it crashed, and the session printed on
  const lines = Array.from({ length: 40000 }, (_, i) => `line ${i} of the harbor\r\n`);
  for (const line of lines) out(line);
  assert.equal(texts(h.attach(s)).join(''), lines.join(''));
  const { round } = s.given;
  out('one more\r\n');
  h.pageGone(1, [s]); // loaded again before that was in its terminal
  assert.ok(texts(h.attach(s)).join('') === `${lines.join('')}one more\r\n`, 'nothing is missing');
  h.isIn(s, round);
  assert.ok(s.given, 'the word of the page before');
  h.isIn(s, s.given.round);
  assert.equal(s.given, null);
  assert.ok(s.recentSize <= RECENT_MAX, `${s.recentSize} characters are kept for nobody`);
});

test('a session that ends on its way leaves its lines too', () => {
  const h = createSessionHandover();
  const s = plainTerminal();
  print(h, s, 'one ');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: { text: 'after', mark: 1, rows: { cols: 80 } } });
  print(h, s, ' two');
  s.exited = true;
  assert.deepEqual(h.lastOutput('s', 1), { history: 'after two', rows: { cols: 80, moved: true } });
});

// --- Both halves: a terminal that prints without a pause while it is moved about ---

/** A generator of the same numbers every time. */
function dice(seed) {
  let x = seed;
  return (n) => { x = (x * 1103515245 + 12345) % 2147483648; return Math.floor((x / 2147483648) * n); };
}

test('every line is there once and in order, however the moves, slow pages, reloads and closed windows fall', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const roll = dice(seed);
    const h = createSessionHandover();
    const s = { ...plainTerminal(), isPlainTerminal: seed % 3 > 0 };
    let printed = 0;
    let rest = ''; // of a line that was cut in two, anywhere
    let snapshots = 0;
    let shownIn = null; // the window main sends the output to
    // One window: its page, and the messages on their way to it.
    const makeWindow = (id) => ({ id, page: page(), queue: [] });
    const windows = [makeWindow(1)];
    const send = (win, message) => win.queue.push(message);
    const deliver = (win, count) => { for (const [data, mark] of win.queue.splice(0, count)) if (win.page.sessions.has('s')) win.page.receive('s', data, mark); };
    const attach = (win) => {
      win.page.close('s');
      win.page.open('s');
      shownIn = win;
      for (const message of h.attach(s)) send(win, message);
      if (roll(4)) deliver(win, Infinity);
    };
    const output = () => {
      const line = rest || `\x1b[1;31mline ${++printed}\x1b[0m\r\n`;
      const data = rest || line.slice(0, 1 + roll(line.length));
      rest = rest ? '' : line.slice(data.length);
      const mark = h.note(s, data);
      s.outputBuffer.push(data);
      if (s.rendererAttached) send(shownIn, [data, mark]);
    };

    attach(windows[0]);
    for (let step = 0; step < 60; step++) {
      for (let i = roll(4); i > 0; i--) output();
      if (shownIn) deliver(shownIn, roll(5));
      const what = roll(8);
      if (what === 0 && shownIn && s.rendererAttached) {
        // A move. More is printed while the snapshot is taken and on its way.
        const from = shownIn;
        const taking = from.page.context.snapshotSession('s');
        output();
        deliver(from, 1);
        const snapshot = await taking;
        if (snapshot) snapshots++;
        output();
        const to = makeWindow(windows.length + 1);
        windows.push(to);
        shownIn = to;
        h.begin(s, { sessionId: 's', windowId: to.id, snapshot });
        // 'release-session' comes behind all that was sent before it.
        deliver(from, Infinity);
        from.page.close('s');
        const fate = roll(4);
        if (fate === 0) { h.windowGone(to.id); attach(from); continue; } // closed while it loads, opened again where it was
        for (let i = roll(6); i > 0; i--) output(); // it loads
        if (fate === 1) { h.pageLoaded(to.id); output(); h.pageGone(to.id, [s]); to.page = page(); }
        assert.equal(h.pageLoaded(to.id).length, 1);
        attach(to);
      } else if (what === 1 && s.rendererAttached && seed % 2) { // main replays all here, which would mend a hole
        // The page reloads. What was on its way to it goes with it.
        h.pageGone(shownIn.id, [s]);
        shownIn.queue.length = 0;
        output();
        shownIn.page = page();
        attach(shownIn);
      }
    }
    if (rest) output();
    deliver(shownIn, Infinity);
    assert.ok(snapshots > 0);
    const wanted = Array.from({ length: printed }, (_, i) => `line ${i + 1}`);
    assert.deepEqual(await shownIn.page.lines('s'), wanted, 'seed ' + seed);
  }
});

test('the same when the terminals go as they are: slow pages, two reloads at once, a crash and a closed window', async () => {
  const COLS = 40;
  const size = (roll) => ({ cols: COLS - 10 + roll(30), rows: 5 + roll(20), carry: true });
  let carried = 0, twice = 0;
  for (let seed = 1; seed <= 25; seed++) {
    const roll = dice(seed);
    const h = createSessionHandover();
    const s = plainTerminal();
    let printed = 0, rest = '';
    let shown = null; // { id, page, queue }
    const open = (id) => {
      shown = { id, page: page(size(roll)), queue: [] };
      const { page: now } = shown;
      const entry = now.open('s');
      entry.history = {};
      if (roll(2)) entry.fitted = true;
      now.isIn = (round) => h.isIn(s, round);
      const messages = h.attach(s);
      const rows = h.rowsOf(s.given?.snapshot);
      if (rows) { shown.queue.push(() => now.rows('s', rows)); carried++; }
      for (const [data, mark] of messages) shown.queue.push(() => now.receive('s', data, mark));
      const round = s.given?.round;
      shown.queue.push(() => { now.allSent('s', round); now.context.endHistory(entry, () => {}); });
    };
    const deliver = (count) => { for (const message of shown.queue.splice(0, count)) message(); };
    const output = () => {
      const line = rest || `\x1b[1;3${1 + roll(6)}mline ${++printed}${' of a day in the harbor'.repeat(roll(3))}\x1b[0m\r\n`;
      const data = rest || line.slice(0, 1 + roll(line.length));
      rest = rest ? '' : line.slice(data.length);
      const mark = h.note(s, data);
      s.outputBuffer = ['main has let go of the rest']; // so that it could not mend a hole
      const { page: now, queue } = shown;
      if (s.rendererAttached) queue.push(() => now.receive('s', data, mark));
    };
    /** What leave-text.js does. The messages on their way go with the page. */
    const leave = async () => {
      const { page: now } = shown;
      const { outputMark: mark } = now.sessions.get('s');
      if (!h.isShown(s) || !mark) { twice++; return; }
      now.context.flushTerminalBuffer('s');
      await new Promise((done) => now.sessions.get('s').terminal.write('', done));
      h.leave(s, { ...now.context.toHandOver(now.sessions.get('s')), mark });
    };

    open(1);
    output();
    deliver(Infinity);
    for (let step = 0; step < 40; step++) {
      for (let i = roll(12); i > 0; i--) output();
      deliver(roll(6));
      const what = roll(5);
      if (what === 0) { await leave(); h.pageGone(shown.id, [s]); output(); open(shown.id); } // and some of that is delivered, or none
      if (what === 1 && s.rendererAttached) {
        const { page: from, id } = shown;
        const taking = from.context.snapshotSession('s', from.context.toHandOver);
        output();
        const snapshot = await taking; // null from a page that has not got its text yet
        output();
        h.begin(s, { sessionId: 's', windowId: id + 1, snapshot });
        output();
        if (roll(3) === 0) h.windowGone(id + 1, [s]);
        open(id + 1);
      }
      if (what === 2) await new Promise((done) => setTimeout(done));
    }
    if (rest) output();
    deliver(Infinity);
    const { terminal } = shown.page.sessions.get('s');
    shown.page.context.flushTerminalBuffer('s');
    await new Promise((done) => terminal.write('', done));
    await new Promise((done) => terminal.write('', done));
    let text = '';
    for (let y = 0; y < terminal.buffer.active.length; y++) { const line = terminal.buffer.active.getLine(y); text += (line.isWrapped ? '' : '\n') + line.translateToString(true); }
    const found = [...text.matchAll(/line (\d+)/g)].map(([, n]) => Number(n));
    assert.deepEqual(found, Array.from({ length: printed }, (_, i) => i + 1), 'seed ' + seed);
  }
  assert.ok(carried > 100 && twice > 10, `${carried} went as they are, ${twice} pages went before they had it`);
});

test('what a page can not put in as it is comes as text', async () => {
  const from = page({ cols: 60, rows: 10, carry: true });
  const { terminal } = Object.assign(from.open('s'), { outputMark: 1 });
  await new Promise((done) => terminal.write('one\r\n'.repeat(200) + '> half a line', done));
  const { rows, text } = structuredClone(await from.context.snapshotSession('s', from.context.toHandOver));
  for (const fails of [false, true]) {
    const to = page({ cols: 80, rows: 24, carry: true });
    const entry = to.open('s');
    entry.history = {};
    // In the middle of it: some lines are in the terminal already.
    if (fails) { const { lines } = entry.terminal._core.buffers.normal; const { set } = lines; let left = 9; lines.set = function (...args) { if (left-- === 0) { lines.set = set; throw new Error('another xterm'); } return set.apply(this, args); }; }
    to.context.console = { warn() {} };
    to.rows('s', rows);
    to.receive('s', text, 1);
    assert.deepEqual(await to.lines('s'), [...Array(200).fill('one'), '> half a line'], fails ? 'as text' : 'as they are');
    assert.equal(entry.terminal.cols, 60);
  }
});

test('a frame that is half drawn is one when the lines go as they are, too, and also for the page after the next', async () => {
  for (const [printed, isHalf] of [['whole', false], ['\x1b[1;7r\x1b[7;1Hone', false], ['\x1b[4;9H\x1b7\x1b[1;1Hone', false], ['one\r\n\x1b[?1049htwo\x1b[?1049l', false], ['\x1b(0lqqk', true], ['\x1b[?1049h\x1b[2;5rone', true]]) {
    const h = createSessionHandover();
    const s = { ...plainTerminal(), isPlainTerminal: false };
    const from = page({ carry: true });
    from.open('s');
    noteScreen(s, printed);
    print(h, s, printed);
    from.receive('s', printed, 1);
    await from.lines('s');
    const taken = from.context.toHandOver(from.sessions.get('s'));
    assert.ok(taken.rows);
    h.leave(s, { ...taken, mark: 1 });
    // Another window takes it before the first has it all: main asks before it gives.
    for (const nth of [1, 2]) {
      assert.equal(h.hasAll(s), !isHalf, JSON.stringify([printed, nth]));
      assert.equal(texts(h.attach(s)).join('').endsWith('\x1b[?25l'), isHalf, 'the cursor is hidden only when the program draws again');
    }
  }
  const h = createSessionHandover();
  const s = { ...plainTerminal(), isPlainTerminal: false, outputDropped: true };
  print(h, s, 'end');
  h.leave(s, { text: 'all of it', mark: 1 });
  h.attach(s);
  assert.equal(h.hasAll(s), true, 'the next page gets all as well, though main has dropped some');
});

test('Windows: a page that goes between a new size and the drawing of the console for it changes nothing', async () => {
  const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i} of the talk`);
  const full = (n) => `line ${n} ${'of crates on the quay '.repeat(9)}`.slice(0, 59) + '>';
  const long = (n, rows) => [full(n), '\r', '\n', `\x1b[${rows - 1};60H`, '>', `the end of line ${n}`, '\r\n'];
  const drawing = (rows, height) => `\x1b[?25l\x1b[H${[...rows, ...Array(height - rows.length).fill('')].map((row) => `${row}\x1b[K`).join('\r\n')}\x1b[${rows.length};${rows.at(-1).length + 1}H\x1b[?25h`;
  const SCENES = {
    'taller, with more printed before it draws': [lines(1, 30).join('\r\n'), [60, 11], '\r\n', lines(31, 33).join('\r\n'), drawing(lines(26, 33), 11), '\r\n', lines(34, 50).join('\r\n')],
    'long lines at the size of before': [`${lines(1, 30).join('\r\n')}\r\n`, ...long(31, 8), [60, 14], ...long(32, 8), ...long(33, 8), ...long(34, 8), 'line 35'],
    'two sizes': [`${lines(1, 30).join('\r\n')}\r\n`, [60, 10], [60, 16], ...long(31, 8), drawing([...lines(26, 30), full(31), 'the end of line 31', ''], 10), ...long(32, 10), ...long(33, 10)],
    'no new size': [`${lines(1, 30).join('\r\n')}\r\n`, ...long(31, 8), drawing(['another program', 'draws its own screen'], 8), 'more\r\n'],
  };
  const start = (options) => { const p = page({ carry: true, redraw: true, ...options }); p.open('s').history = {}; return p; };
  const step = async (p, what) => { if (Array.isArray(what)) p.sessions.get('s').terminal.resize(...what); else { p.receive('s', what, 1); await p.lines('s'); } };
  const stateOf = async (p) => { const all = await p.lines('s'); const { cursorX, cursorY, length } = p.sessions.get('s').terminal.buffer.active; return { all, cursorX, cursorY, length }; };
  for (const [name, steps] of Object.entries(SCENES)) {
    const stayed = start({ cols: 60, rows: 8 });
    for (const what of steps) await step(stayed, what);
    const wanted = await stateOf(stayed);
    for (let at = 1; at < steps.length; at++) {
      let p = start({ cols: 60, rows: 8 });
      for (const what of steps.slice(0, at)) await step(p, what);
      const { rows, text } = structuredClone(p.context.toHandOver(p.sessions.get('s')));
      p = start({ cols: 80, rows: 24 });
      p.rows('s', rows);
      p.receive('s', text, 1);
      for (const what of steps.slice(at)) await step(p, what);
      assert.deepEqual(await stateOf(p), wanted, `${name}, after step ${at}`);
    }
  }
});

test('Windows: a crash, whenever the page has told of its terminal before, and whatever the console draws since', async () => {
  const lines = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => `line ${from + i} of the talk`);
  const full = (n) => `line ${n} ${'of crates on the quay '.repeat(9)}`.slice(0, 59) + '>';
  const long = (n, rows) => [full(n), '\r', '\n', `\x1b[${rows - 1};60H`, '>', `the end of line ${n}`, '\r\n'];
  const draws = (rows, height) => ['\x1b[?25l\x1b[H', [...rows, ...Array(height - rows.length).fill('')].map((row) => `${row}\x1b[K`).join('\r\n'), `\x1b[${rows.length};${rows.at(-1).length + 1}H\x1b[?25h`];
  const SCENES = {
    'taller, with more printed before it draws': [lines(1, 30).join('\r\n'), [60, 11], '\r\n', lines(31, 33).join('\r\n'), ...draws(lines(26, 33), 11), '\r\n', lines(34, 50).join('\r\n')],
    'long lines at the size of before': [`${lines(1, 30).join('\r\n')}\r\n`, ...long(31, 8), [60, 14], ...long(32, 8), ...long(33, 8), 'line 34'],
    'two sizes': [`${lines(1, 30).join('\r\n')}\r\n`, [60, 10], [60, 16], ...long(31, 8), ...draws([...lines(26, 30), full(31), 'the end of line 31', ''], 10), ...long(32, 10)],
  };
  const start = (size) => { const p = page({ carry: true, redraw: true, ...size }); p.open('s').history = {}; return p; };
  const stateOf = async (p) => { const all = await p.lines('s'); const { cursorX, cursorY, length } = p.sessions.get('s').terminal.buffer.active; return { all, cursorX, cursorY, length }; };
  for (const [name, steps] of Object.entries(SCENES)) {
    let wanted = null;
    for (let told = 0; told < steps.length; told++) {
      for (let crash = told; crash < steps.length; crash++) {
        const h = createSessionHandover();
        const s = { ...plainTerminal(), outputBufferSize: 0 };
        keepSize(s, 60, 8);
        h.starts(s);
        let p = start({ cols: 60, rows: 8 });
        const does = async (what) => {
          if (Array.isArray(what)) { p.sessions.get('s').terminal.resize(...what); keepSize(s, ...what); return; }
          p.receive('s', what, h.note(s, what));
          await p.lines('s');
        };
        for (const [at, what] of steps.entries()) {
          await does(what);
          const entry = p.sessions.get('s');
          if (at === told) {
            let taken = false, clock = 0, due = null;
            const copies = createCrashCopy({
              send: (_id, message) => { taken = true; assert.equal(h.copied(s, structuredClone(message)), true); },
              isOpen: () => true, isInFrame: () => false, flush: (id) => p.context.flushTerminalBuffer(id), take: p.context.toHandOver,
              pack: ScrollbackPack, linksOf: TerminalCarry.linksOfCells, now: () => clock, setTimer: (fn) => { due = fn; },
            });
            copies.attach(Object.assign(entry, { history: null }));
            copies.noteChange(entry);
            clock = 2000;
            due();
            await p.lines('s');
            assert.ok(taken, 'also in the middle of a drawing');
          }
          if (at !== crash) continue;
          h.pageGone(1, [s]);
          p = start({ cols: 80, rows: 24 });
          p.begins('s');
          const messages = h.attach(s);
          const rows = h.rowsOf(s.given?.snapshot);
          if (rows) p.rows('s', structuredClone(rows));
          for (const [text, mark] of messages) p.receive('s', text, mark);
          await p.lines('s');
          h.isIn(s, s.given?.round);
        }
        const is = await stateOf(p);
        if (!wanted) { const stayed = p; p = start({ cols: 60, rows: 8 }); for (const what of steps) await does(what); wanted = await stateOf(p); p = stayed; }
        assert.deepEqual(is, wanted, `${name}, told after step ${told}, crashed after step ${crash}`);
      }
    }
  }
});

/** What the console of Windows sends after a new size: its whole screen, from the first cell on. */
const consoleDraws = (lines, rows) => `\x1b[?25l\x1b[H${[...lines.slice(-(rows - 1)), ''].map((line) => `${line}\x1b[K`).join('\r\n')}\x1b[?25h`;

test('Windows: main hears of a size only when the lines of a terminal are in, and what the console draws for it takes none away', async () => {
  const lines = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`);
  for (const isShown of [false, true]) {
    const from = page({ cols: 146, rows: 54, carry: true, redraw: true });
    from.open('s');
    from.receive('s', `${lines.join('\r\n')}\r\n`, 1);
    await from.lines('s');
    const { rows, text } = structuredClone(from.context.toHandOver(from.sessions.get('s')));
    const to = page({ cols: 80, rows: 24, carry: true, redraw: true });
    Object.assign(to.context, { isPaneShown: () => isShown, safeFit: (one) => one.terminal.resize(89, 38) });
    const entry = Object.assign(to.open('s'), { history: {} });
    entry.terminal.resize(89, 38); // it was on screen for a moment, before its lines came
    assert.deepEqual(to.told, []);
    to.begins('s');
    to.rows('s', rows);
    to.receive('s', sizeMark(146, 54) + text, 1);
    to.allSent('s', 1);
    await new Promise((done) => { to.context.endHistory(entry, done); });
    assert.deepEqual(to.told, isShown ? [['s', 89, 38]] : [], 'behind the others it keeps the size of its console');
    if (isShown) to.receive('s', consoleDraws(lines, 38), 2);
    assert.deepEqual(await to.lines('s'), lines);
  }
});

test('Windows: a program that main makes draw itself again, one column wider and back, has each line once', async () => {
  // As recorded (seed 9 of --text-kept): the console draws for a size it is told again, for one column more, and for the first one.
  const full = (n, cols) => `line ${n} ${'of crates on the quay '.repeat(9)}`.slice(0, cols - 1) + '~';
  const before = Array.from({ length: 60 }, (_, i) => (i % 4 ? `line ${i + 1} is one of the shorter ones` : full(i + 1, 60)));
  const p = page({ cols: 60, rows: 12, redraw: true });
  p.open('s');
  p.receive('s', `${before.join('\r\n')}\r\n`, 1);
  await p.lines('s');
  const drawing = (cols) => `\x1b[?25l\x1b[H${[...before.slice(-11).map((line) => line.padEnd(line.length === 60 ? cols : 0)), ''].map((line) => `${line}${line.length < cols ? '\x1b[K' : ''}`).join('\r\n')}\x1b[?25h`;
  for (const cols of [60, 61, 60]) p.consoleSize('s', cols, 12);
  for (const cols of [60, 61, 60]) p.receive('s', drawing(cols), 2);
  assert.deepEqual((await p.lines('s')).map((line) => line.trimEnd()), before);
  p.receive('s', 'after it\r\n', 3);
  assert.deepEqual((await p.lines('s')).at(-1), 'after it');
});

test('Windows: what is printed at the width of before while a session goes to a narrower window is all there, once', async () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1} of the talk`);
  const full = (n) => `line ${n} ${'of crates on the quay '.repeat(9)}`.slice(0, 59) + '>';
  const end = (n) => `the end of line ${n}`;
  // The console has 60 columns and 8 rows until it hears of 40: it ends a full row, and goes back to its last column.
  const long = (n) => `${full(n)}\r\n\x1b[7;60H>${end(n)}\r\n`;
  const row = (n) => [full(n).slice(0, 40), full(n).slice(40) + end(n)];
  const LATER = Array.from({ length: 14 }, (_, i) => 31 + i); // more than a screen: what the console draws in the end does not have them all
  const part = full(30).slice(0, 23);
  for (const [name, before, whole] of [
    ['between two lines', '', ''],
    ['in the middle of a row', part, `${full(30).slice(23)}\r\n\x1b[7;60H>${end(30)}`],
    ['in the middle of a row that is longer than the new one', full(30).slice(0, 47), `${full(30).slice(47)}\r\n\x1b[7;60H>${end(30)}`],
    ['at the end of a full row', full(30), `\r\n\x1b[7;60H>${end(30)}`],
    ['behind its return', `${full(30)}\r`, `\n\x1b[7;60H>${end(30)}`],
    ['behind its new line', `${full(30)}\r\n`, `\x1b[7;60H>${end(30)}`],
  ]) {
    const from = page({ cols: 60, rows: 8, carry: true, redraw: true });
    from.open('s').history = {};
    from.receive('s', `${lines.join('\r\n')}\r\n`, 1);
    await from.lines('s');
    // It went back to the end of a full row before, so this page knows its console does that.
    from.receive('s', long(29), 1);
    from.receive('s', before, 1);
    await from.lines('s');
    const { rows, text } = structuredClone(from.context.toHandOver(from.sessions.get('s')));
    const to = page({ cols: 40, rows: 8, carry: true, redraw: true });
    const entry = Object.assign(to.open('s'), { history: {}, fitted: true });
    to.rows('s', { ...rows, moved: true });
    to.receive('s', text, 1);
    if (whole) to.receive('s', `${whole}\r\n`, 1);
    for (const n of LATER) to.receive('s', long(n), 1);
    await to.lines('s');
    const drawn = [...LATER.slice(-3).flatMap(row), ''];
    to.receive('s', `\x1b[?25l\x1b[H${drawn.map((one) => `${one}\x1b[K`).join('\r\n')}\x1b[K\x1b[?25h`, 1);
    const wanted = [...lines, full(29), end(29), ...(whole ? [full(30), end(30)] : []), ...LATER.flatMap((n) => [full(n), end(n)])];
    assert.equal((await to.lines('s')).join('').replace(/\s/g, ''), wanted.join('').replace(/\s/g, ''), name);
    assert.equal(entry.terminal.cols, 40);
  }
});

test('a size that was not told while the text was on the way is told when no text with a size came', async () => {
  const p = page({ cols: 80, rows: 24 });
  const entry = Object.assign(p.open('s'), { history: {} });
  entry.terminal.resize(130, 40);
  p.receive('s', 'text', 1);
  p.allSent('s');
  await new Promise((done) => { p.context.endHistory(entry, done); });
  assert.deepEqual(p.told, [['s', 130, 40]]);
  // It did not run: main starts it, and there is nothing to wait for.
  const other = Object.assign(p.open('new'), { history: {} });
  other.terminal.resize(130, 40);
  p.context.historyOver(other);
  assert.deepEqual([p.told.at(-1), other.history], [['new', 130, 40], null]);
  p.context.historyOver(other);
  assert.equal(p.told.length, 2);
});

test('Windows: a terminal that comes as text has nothing under way, however it came to its size', async () => {
  const from = page({ cols: 60, rows: 8, carry: true, redraw: true });
  from.open('s');
  const talk = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
  from.receive('s', talk.join('\r\n'), 1);
  await from.lines('s');
  const { rows, text } = structuredClone(from.context.toHandOver(from.sessions.get('s')));
  const to = page({ cols: 80, rows: 24, carry: true, redraw: true });
  to.context.console = { warn() {} };
  const { terminal } = Object.assign(to.open('s'), { history: {} });
  to.context.TerminalCarry = { ...TerminalCarry, give: () => { throw new Error('another xterm'); } };
  to.rows('s', rows);
  to.receive('s', text, 1);
  assert.deepEqual(await to.lines('s'), talk);
  assert.deepEqual(ConsoleRedraw.stateOf(terminal).sizes.map(({ cols, rows: height }) => [cols, height]), [[60, 8]]);
});

// --- The page takes a session over (app.js) ---

const ADOPT = "/** The banner an adopt shows when the session it was carrying is already gone. */";

/** app.js's adopt code on fakes. `answers`: what main says to each open-terminal, in order. */
function adopting(answers, { meta = null, known = [], fitted: [cols, rows] = [130, 40] } = {}) {
  const log = [];
  const sessions = new Map();
  const context = load(cut('public/app.js', ADOPT, 'window.api.onAdoptSession(adoptSession);'), { file: 'public/app.js', globals: {
    console, window: { api: {
      getSessionMeta: async () => meta,
      resizeTerminal: (...args) => log.push(['resize', ...args]),
      openTerminal: async (id, projectPath, isNew, options) => {
        log.push(['open', id, projectPath, { ...options }]);
        const answer = answers.shift();
        return typeof answer === 'function' ? answer() : answer;
      },
    } },
    openSessions: sessions, sessionMap: new Map(known.map((id) => [id, { sessionId: id, projectPath: '/known' }])),
    sessionOwners: new Map(), myWindowId: 2,
    pendingSessions: new Map(), encodeProjectPath: (projectPath) => projectPath.replaceAll('/', '-'),
    createTerminalEntry: (session) => {
      const entry = { session, closed: false, terminal: { cols: 80, rows: 24, write: (text) => log.push(['write', text]) } };
      sessions.set(session.sessionId, entry);
      return entry;
    },
    releaseSessionView: (id) => { log.push(['release', id]); sessions.delete(id); },
    showSession: (id) => log.push(['show', id]),
    endHistory: (entry, done) => done(),
    fitForHistory: (entry) => { Object.assign(entry.terminal, { cols, rows }); log.push(['fit']); },
    loadProjects() {}, pollActiveSessions() {},
  } });
  return { log, sessions, context, adopt: (message) => context.adoptSession(message) };
}
const MESSAGE = { sessionId: 's1', projectPath: '/proj', isPlainTerminal: true };
const wrote = (h) => h.log.filter(([what]) => what === 'write').map(([, text]) => text);

test('adopt: the session is opened as one that must exist, and nothing is written by the page itself', async () => {
  const h = adopting([{ ok: true }]);
  await h.adopt(MESSAGE);
  assert.deepEqual(h.log.filter(([what]) => what === 'open'), [['open', 's1', '/proj', { adopt: true }]]);
  assert.deepEqual(wrote(h), []);
  assert.equal(h.sessions.get('s1').session.type, 'terminal');
});

test('adopt: a terminal that could not be taken over does not wait for its history', async () => {
  for (const answer of [{ ok: false, error: 'x' }, { ok: false, exited: true, history: '' }, () => { throw new Error('no answer'); }, { ok: true }]) {
    let entry = null;
    const h = adopting([() => { entry = h.sessions.get('s1'); assert.ok(entry.history); return typeof answer === 'function' ? answer() : answer; }]);
    h.context.console = { error() {} };
    await h.adopt(MESSAGE);
    if (answer.ok) assert.ok(entry.history, 'endHistory() ends it');
    else assert.equal(entry.history, null);
  }
});

test('adopt of a session this window has no row for: it gets one, that ends with it', async () => {
  const meta = { sessionId: 's1', projectPath: '/proj', isPlainTerminal: false, exited: false };
  const message = { ...MESSAGE, isPlainTerminal: false };
  const h = adopting([{ ok: true }], { meta });
  await h.adopt(message);
  const { session, projectPath, folder, exited } = h.context.pendingSessions.get('s1');
  assert.equal(session, h.context.sessionMap.get('s1'));
  assert.deepEqual([projectPath, folder, session.summary, exited], ['/proj', '-proj', 'New session', undefined]);

  const ended = adopting([{ ok: false, exited: true, history: '' }], { meta });
  await ended.adopt(message);
  assert.equal(ended.context.pendingSessions.get('s1').exited, true, 'it does not count as running');

  // The new id came between the two questions, and the page was not told of it.
  const rekeyed = adopting([{ ok: false, rekeyedTo: 's2' }, { ok: true }], { meta });
  rekeyed.context.window.api.getSessionMeta = async (sessionId) => ({ ...meta, sessionId });
  await rekeyed.adopt(message);
  assert.deepEqual([...rekeyed.context.pendingSessions.keys()], ['s2'], 'no row is left for the old id');

  const known = adopting([{ ok: true }], { known: ['s1'] });
  await known.adopt(message);
  assert.equal(known.context.pendingSessions.size, 0);
  const terminal = adopting([{ ok: true }], { meta: { ...meta, isPlainTerminal: true } });
  await terminal.adopt(MESSAGE);
  assert.equal(terminal.context.pendingSessions.size, 0, 'main lists the plain terminals itself');
});

test('adopt of a session that ended on the way: its history, then the banner; the exit code when it is known', async () => {
  const h = adopting([{ ok: false, exited: true, history: 'HISTORY' }]);
  await h.adopt(MESSAGE);
  assert.equal(wrote(h).length, 2);
  assert.equal(wrote(h)[0], 'HISTORY');
  assert.match(wrote(h)[1], /the session ended while it moved/);
  assert.equal(h.sessions.get('s1').closed, true);

  const code = adopting([() => { code.sessions.get('s1').exitBanner = 'exited (code 3)'; return { ok: false, exited: true, history: 'HISTORY' }; }]);
  await code.adopt(MESSAGE);
  assert.deepEqual(wrote(code), ['HISTORY', 'exited (code 3)']);

  // A clean exit has taken the view away again before the answer came.
  const clean = adopting([() => { clean.sessions.delete('s1'); return { ok: false, exited: true, history: 'HISTORY' }; }]);
  await clean.adopt(MESSAGE);
  assert.equal(wrote(clean)[0], 'HISTORY');
});

test('adopt while this page opens the session already, after a reload: it is shown, not opened a second time', async () => {
  const h = adopting([]);
  h.sessions.set('s1', { closed: false, terminal: {} });
  h.context.sessionMap.set('s1', { sessionId: 's1' });
  await h.adopt(MESSAGE);
  assert.deepEqual(h.log, [['show', 's1'], ['fit']]);
});

test('adopt of a session that is re-keyed meanwhile: opened under its new id, also when this page heard of it first', async () => {
  const h = adopting([() => {
    const entry = h.sessions.get('s1'); // what onSessionForked does
    h.sessions.delete('s1');
    h.sessions.set('s2', entry);
    return { ok: false, rekeyedTo: 's2' };
  }, { ok: true }]);
  await h.adopt(MESSAGE);
  assert.deepEqual(h.log.filter(([what]) => what === 'open').map(([, id]) => id), ['s1', 's2']);
});

// --- The end of a drag (session-drag.js) ---

test('a drop is reported at once, and the session is moved to where it was dropped, unless that is its own window', async () => {
  for (const [drop, wanted] of [
    [{ ok: true, targetWindowId: 2, point: { x: 1, y: 2 } }, [['s1', 2, { x: 1, y: 2 }]]],
    [{ ok: true, targetWindowId: null, point: { x: 1, y: 2 } }, [['s1', null, { x: 1, y: 2 }]]],
    [{ ok: true, noop: true }, []],
    [{ ok: false, error: 'no drag in progress' }, []],
  ]) {
    const moves = [];
    const context = load(cut('public/session-drag.js', 'async function onPointerUp(e) {', 'function onPointerCancel(e) {'), { file: 'public/session-drag.js', globals: {
      console, pending: null, active: { sessionId: 's1', pointerId: 5 }, finish() {},
      window: { api: { sessionDragEnd: async () => drop } },
      moveSessionTo: async (...args) => { moves.push(args); },
    } });
    await context.onPointerUp({ pointerId: 5 });
    assert.deepEqual(moves, wanted);
  }
});

test('every way to move a session goes through the snapshot, and the page loads it', () => {
  for (const file of ['public/app.js', 'public/session-drag.js']) assert.ok(!read(file).includes('api.moveSession('), file);
  const html = read('public/index.html');
  assert.ok(html.indexOf('session-snapshot.js') > html.indexOf('terminal-manager.js'));
  assert.ok(html.indexOf('session-snapshot.js') < html.indexOf('session-drag.js'));
});

// --- The width of the terminal the history is written into ---

test('adopt: the terminal is shown and has its real size before main is asked for the history', async () => {
  const h = adopting([{ ok: true }]);
  await h.adopt({ ...MESSAGE, isPlainTerminal: false });
  assert.deepEqual(h.log.map(([what]) => what), ['show', 'fit', 'open', 'resize']);
  assert.deepEqual(h.log.at(-1), ['resize', 's1', 130, 40], 'xterm reports a size once, and that was before the session was opened');
});

test('adopt of a plain terminal: main is told its size once, as each time can make the shell print its prompt again', async () => {
  const h = adopting([{ ok: true }]);
  await h.adopt(MESSAGE);
  assert.ok(!h.log.some(([what]) => what === 'resize'), 'xterm has reported it when it was fitted');
  const same = adopting([{ ok: true }], { fitted: [80, 24] });
  await same.adopt(MESSAGE);
  assert.deepEqual(same.log.at(-1), ['resize', 's1', 80, 24], 'the size of a new xterm is not reported');
});

test('adopt of a session that ended: its history too is written at the real width', async () => {
  const h = adopting([{ ok: false, exited: true, history: 'HISTORY' }]);
  await h.adopt(MESSAGE);
  const at = h.log.findIndex(([, text]) => text === 'HISTORY');
  assert.deepEqual(h.log.slice(at - 2, at).map(([what]) => what), ['show', 'fit']);
});

test('a line of a wide terminal is one line in the other window too, also when that is narrower', async () => {
  const from = page({ cols: 150 });
  from.open('s');
  const line = 'word '.repeat(24) + 'end'; // 123 characters
  from.receive('s', line + '\r\n$ ', 1);
  const { text } = await from.context.snapshotSession('s');

  // As createTerminalEntry makes it, 80 columns wide, then fitted, then written.
  const to = page({ cols: 80, rows: 24 });
  const entry = to.open('s');
  to.context.safeFit = (e) => { e.terminal.resize(130, 40); e.fitted = true; };
  to.context.fitForHistory(entry);
  to.receive('s', text, 1);
  assert.deepEqual(await to.lines('s'), [line, '$ ']);
});

test('a pane that can not be measured gets the size of a terminal that was', () => {
  const p = page({ cols: 80, rows: 24 });
  const other = p.open('other');
  other.terminal.resize(130, 40);
  const entry = p.open('s');
  p.context.safeFit = () => {};
  p.context.fitForHistory(entry);
  assert.equal(entry.terminal.cols, 80, 'the other one was never fitted either');
  other.fitted = true;
  p.context.fitForHistory(entry);
  assert.deepEqual([entry.terminal.cols, entry.terminal.rows], [130, 40]);
});

const textOf = ({ buffer: { active: b } }) => Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join('\n').trimEnd();
const wait = (terminal) => new Promise((done) => terminal.write('', done));

/** What main kept, in a page that loads the session anew. `late`: main's answer comes before the text of it. */
async function loadedAnew(session, { cols, rows, late = false }) {
  const p = page({ cols: 80, rows: 24 });
  const entry = p.open('s');
  p.context.activeSessionId = 's';
  p.context.safeFit = (e) => { assert.equal(e.history, null); e.terminal.resize(cols, rows); };
  entry.history = {};
  const answered = new Promise((done) => { if (late) p.context.endHistory(entry, done); else setTimeout(() => p.context.endHistory(entry, done), 5); });
  p.begins('s');
  for (const message of createSessionHandover().attach(session)) p.receive('s', ...message);
  p.allSent('s');
  await answered;
  return entry.terminal;
}

test('a page that is loaded again has every line as it was, though the terminal had other sizes meanwhile', async () => {
  // The Windows console: after a new size it draws its whole screen again. What
  // it prints meanwhile can be on its way when the page has the new size already.
  let seed = 7;
  const random = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let round = 0; round < 25; round++) {
    const live = page({ cols: 80, rows: 24 }).open('s').terminal;
    const screen = page({ cols: 80, rows: 24 }).open('s').terminal; // the console's own
    const main = { outputBuffer: [], outputBufferSize: 0, altScreen: false, isPlainTerminal: round % 5 === 4 };
    // Of a plain terminal main does not keep the drawing after a new size.
    const print = (text, kept = true) => { if (kept) keepOutput(main, text, 256 * 1024); live.write(text); screen.write(text); };
    let printed = 0;
    for (let step = 0; step < 12; step++) {
      await Promise.all([wait(live), wait(screen)]);
      const [cols, rows] = [60 + random(100), 10 + random(45)];
      live.resize(cols, rows);
      if (random(2)) print(`line ${++printed} on its way\r\n`);
      keepSize(main, cols, rows);
      await wait(screen);
      screen.resize(cols, rows);
      const { baseY } = screen.buffer.active;
      const drawn = Array.from({ length: rows }, (_, y) => screen.buffer.active.getLine(baseY + y).translateToString(true));
      const at = screen.buffer.active.cursorY + 1;
      print(`\x1b[H${drawn.join('\x1b[K\r\n')}\x1b[K\x1b[${at};1H`, !main.isPlainTerminal);
      for (let n = random(60); n > 0; n--) print(`line ${++printed} of the run\r\n`);
    }
    await wait(live);
    const anew = await loadedAnew(main, { cols: live.cols, rows: live.rows, late: round % 2 === 1 });
    const lines = (terminal) => new Set(textOf(terminal).match(/line \d+ /g));
    const there = lines(anew);
    const lost = [...lines(live)].filter((line) => !there.has(line));
    assert.deepEqual(lost, [], `round ${round}`);
    assert.deepEqual([anew.cols, anew.rows], [live.cols, live.rows]);
  }
});

test('a size that the new window gives a session on its way does not hide what was printed meanwhile', () => {
  const h = createSessionHandover();
  const s = { ...plainTerminal(), outputBufferSize: 0 };
  print(h, s, 'seen \x1b]52;c;b2xk\x07');
  h.begin(s, { sessionId: 's', windowId: 1, snapshot: null });
  print(h, s, 'unseen \x1b]52;c;bmV3\x07', ' \x1b[3');
  keepSize(s, 130, 40);
  assert.equal(texts(h.attach(s)).join(''), `seen unseen \x1b]52;c;bmV3\x07 ${sizeMark(130, 40)}\x1b[3`, 'the copy that no page has made yet is still in it');
});

test('the first line of a short session is still there when its terminal got more rows', async () => {
  const main = { outputBuffer: [], outputBufferSize: 0, altScreen: false };
  const lines = ['ready', ...Array.from({ length: 40 }, (_, i) => `line ${i + 1}`)];
  keepSize(main, 100, 26);
  keepOutput(main, lines.join('\r\n'), 256 * 1024);
  keepSize(main, 100, 51); // the console knows only the screen of 26 rows
  keepOutput(main, `\x1b[H${lines.slice(-26).join('\x1b[K\r\n')}${'\r\n\x1b[K'.repeat(25)}\x1b[26;9H`, 256 * 1024);
  assert.equal(textOf(await loadedAnew(main, { cols: 100, rows: 51 })), lines.join('\n'));
});

test('a size is taken only from what main kept, and only a possible one', async () => {
  const p = page({ cols: 80, rows: 24 });
  const entry = p.open('s');
  p.receive('s', `a program prints ${sizeMark(150, 40)}it`, 1);
  assert.deepEqual(await p.lines('s'), ['a program prints it']);
  assert.equal(entry.terminal.cols, 80);
  entry.history = {};
  p.receive('s', '\x1b[=40;150t', 2);
  await p.lines('s');
  p.begins('s');
  p.receive('s', `\x1b[=40;150t\x1b[=40;150;0t\x1b[=40;150;${SIZE_KEY + 1}t${sizeMark(0, 0)}${sizeMark(9999, 9999)}`, 3);
  await p.lines('s');
  assert.deepEqual([entry.terminal.cols, entry.history.sized], [80, undefined], 'a program can print what looks like one');
  p.receive('s', sizeMark(150, 40), 4);
  await p.lines('s');
  assert.deepEqual([entry.terminal.cols, entry.terminal.rows, entry.history.sized], [150, 40, true]);
});

test('a page that is never told that all has been sent gives the terminal its own size all the same', async () => {
  const p = page({ cols: 80, rows: 24 });
  let limits = [];
  Object.assign(p.context, {
    activeSessionId: 's', safeFit: (e) => e.terminal.resize(130, 40),
    setTimeout: (fn, ms) => { if (ms !== 5000) return setTimeout(fn, ms); limits.push(fn); return fn; },
    clearTimeout: (id) => { limits = limits.filter((fn) => fn !== id); clearTimeout(typeof id === 'function' ? undefined : id); },
  });
  const entry = p.open('s');
  let ended = 0;
  const sizes = [];
  const open = async () => {
    entry.history = {};
    p.begins('s');
    p.receive('s', `${sizeMark(100, 30)}text`, 1);
    p.context.endHistory(entry, (hasSize) => { ended++; sizes.push(hasSize); });
    await p.lines('s');
  };
  await open();
  assert.deepEqual([entry.terminal.cols, ended, limits.length], [100, 0, 1]);
  limits[0]();
  await p.lines('s');
  assert.deepEqual([entry.terminal.cols, entry.history, ended], [130, null, 1]);
  await open();
  p.allSent('s');
  await p.lines('s');
  assert.deepEqual([ended, limits], [2, []]);
  assert.deepEqual(sizes, [false, true], 'what came of it can end at a size of long ago');
});

test('a session that opens behind another tells its size once its fit is over, if it is still there', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const told = [];
  const openSessions = new Map();
  const { askForRedraw } = load(cut('public/terminal-manager.js', '/**\n * Main asks a running Claude session to draw', '/**\n * Gives a terminal that has just been shown'), { file: 'public/terminal-manager.js', globals: {
    setTimeout, UNSEEN_FIT_MS: 1000, openSessions, window: { api: { resizeTerminal: (...args) => told.push(args) } },
  } });
  const open = (sessionId, more = {}) => {
    const entry = { closed: false, terminal: { cols: 80, rows: 24 }, session: { sessionId, ...more } };
    openSessions.set(sessionId, entry);
    askForRedraw(entry);
    return entry;
  };
  const one = open('s');
  open('shell', { type: 'terminal' });
  open('ended').closed = true;
  open('moved');
  openSessions.delete('moved');
  Object.assign(one.terminal, { cols: 130, rows: 40 }); // the fit
  assert.deepEqual(told, []);
  t.mock.timers.tick(1000);
  assert.deepEqual(told, [['s', 130, 40]]);
});

test('main.js tells a page what was moved to it once it has loaded, each time until the session is open', () => {
  const handover = createSessionHandover();
  const s = plainTerminal();
  handover.begin(s, { sessionId: 's', windowId: 4, snapshot: null });
  const sent = [];
  let loaded = null;
  load(cut('main.js', "win.webContents.on('did-finish-load', () => {", '// Surface renderer errors in the main log.'), { file: 'main.js', globals: {
    sessionHandover: handover, sessionOutside: { windowLoaded() {} },
    win: { id: 4, webContents: { on: (_name, fn) => { loaded = fn; }, executeJavaScript: async () => {}, send: (...args) => sent.push(args) } },
  } });
  loaded();
  handover.pageGone(4, [s]);
  loaded();
  handover.attach(s);
  loaded();
  assert.deepEqual(sent.map(([channel, message]) => [channel, message.sessionId]), [['adopt-session', 's'], ['adopt-session', 's']]);
});

test('once a window has opened the session, no more than usual is kept of it', () => {
  // The limit stayed up for the rest of the 30 seconds, and a session that is
  // moved again within them never came down.
  const h = createSessionHandover();
  const s = plainTerminal();
  const piece = 'x'.repeat(64 * 1024);
  const fill = () => { for (let size = 0; size < 2 * RECENT_MAX; size += piece.length) h.note(s, piece); };
  for (const windowId of [1, 2]) {
    h.hold(s);
    fill();
    assert.ok(s.recentSize > RECENT_MAX, 'more, while a page takes the snapshot');
    h.begin(s, { sessionId: 's', windowId, snapshot: { text: 'ALL', mark: s.outputMark } });
    h.attach(s);
    h.isIn(s, s.given.round);
    fill();
    assert.ok(s.recentSize <= MOVING_MAX);
    h.copied(s, told(s.outputMark)); // from now on a crash leaves what the page has told
    h.note(s, piece);
    assert.ok(s.recentSize <= RECENT_MAX, `${s.recentSize} characters are kept`);
  }
});

test('the screen of a terminal that another process keeps: its text with the number of the last byte in it', () => {
  const handover = createSessionHandover();
  const session = { pty: { position: 0 }, outputBuffer: [] };
  const print = (text) => { session.pty.position += Buffer.byteLength(text); return handover.note(session, text); };
  print('ab');
  const mark = print('\u00e9\x1b[3');
  print('1mred');
  assert.deepEqual(handover.screenOf(session, { text: 'ab\u00e9', mark }), { text: 'ab\u00e9\x1b[3', at: 7 });
  assert.equal(handover.screenOf(session, { text: 'x', mark: 99 }), null, 'of another terminal');
  assert.equal(handover.screenOf(session, null), null);
  for (let i = 0; i < 3; i++) print('x'.repeat(200 * 1024));
  assert.equal(handover.screenOf(session, { text: 'ab', mark }), null, 'where it ended is no longer known');
  const own = { pty: {}, outputBuffer: [] };
  const last = handover.note(own, 'text');
  assert.equal(handover.screenOf(own, { text: 'text', mark: last }), null, 'a terminal of the app has no numbers');
});

test('one that went on without the app: text cut at the front gets the switches it can no longer hold, once, and no old question', () => {
  const handover = createSessionHandover();
  const session = { altScreen: true, outputMark: 3 };
  handover.resume(session, { older: 'line \x1b[6n\x1b]52;c;c2VjcmV0\x07end', isWhole: false });
  const text = handover.textOf(session);
  assert.ok(text.startsWith('\x1b[?1049h'), JSON.stringify(text));
  assert.ok(text.includes('line end') && !text.includes('c2VjcmV0') && !text.includes('\x1b[6n'));
  handover.resume(session, { older: 'whole', isWhole: true });
  assert.equal(handover.textOf(session), 'whole');
});

test('one that went on and has printed nothing since: its window gets a number with the screen, so that what it reads there counts', () => {
  const handover = createSessionHandover();
  const session = { pty: { position: 40 }, outputBuffer: [], isPlainTerminal: false };
  handover.resume(session, { screen: 'the screen of then', isWhole: true });
  const pieces = handover.attach(session);
  const mark = pieces.at(-1)[1];
  assert.ok(pieces.map(([text]) => text).join('').includes('the screen of then'));
  assert.ok(mark > 0 && mark === session.outputMark, String(mark));
  assert.deepEqual(handover.screenOf(session, { text: 'drawn', mark }), { text: 'drawn', at: 40 }, 'and the next quit can keep what it shows');
  handover.note(session, 'more');
  assert.equal(session.outputMark, mark + 1);
});

test('a session that ended while its page was down, or before that hung page did, has the lines the page had told of and all since', () => {
  for (const isGone of [true, false]) {
    const h = createSessionHandover();
    const s = { ...plainTerminal(), rendererAttached: true };
    h.starts(s);
    h.note(s, 'one ');
    s.copy = { base: { text: 'one ', mark: 1, begun: '', isHalf: false }, mark: 1, sizes: [] };
    h.note(s, 'two ');
    if (isGone) h.pageGone(1, [s]);
    h.note(s, 'three');
    s.exited = true;
    assert.deepEqual(h.lastOf(s), { history: 'one two three' });
  }
});
