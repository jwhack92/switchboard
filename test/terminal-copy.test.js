'use strict';
// What main has of a terminal when its page crashes (terminal-copy.js, public/crash-copy.js)
// is the terminal: cell by cell, on the real xterm, with invented output.

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Terminal } = require('@xterm/xterm');
const { SerializeAddon } = require('@xterm/addon-serialize');
const { UnicodeGraphemesAddon } = require('@xterm/addon-unicode-graphemes');

const { seededRandom } = require('../scripts/bench/data');
const { createSessionHandover, RECENT_MAX, MOVING_MAX } = require('../session-handover');
const { keepOutput, keepSize, sizeMark } = require('../output-tail');
const terminalCopy = require('../terminal-copy');
const pack = require('../public/scrollback-pack');
const terminalText = require('../public/terminal-text');
const lineEnds = require('../public/line-ends');
const carry = require('../public/terminal-carry');
const createCrashCopy = require('../public/crash-copy');

const LINK = 'https://example.invalid/a';
const PIECES = ['the boat unloads ', '\u2500'.repeat(30), '\u2022 ', '\u6e2f\u53e3', '\u{1f6a2}', '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}', 'e\u0301', '        ', '\x1b[4C', '\xe9\xff', '',
  '\x1b[31m', '\x1b[38;2;12;200;7m', '\x1b[48;5;120m', '\x1b[0m', '\x1b[1;3m', '\x1b[4:3m\x1b[58;2;9;8;7m', '\x1b[K', `\x1b]8;;${LINK}\x07link\x1b]8;;\x07`];
const RARE = ['\x1b[3J', '\x1b[2J\x1b[H', '\x1b[3L', '\x1b[2M', '\x1b[3S', '\x1bM\x1bM', '\x1b[H', '\x1b[?2004h\x1b[?1h', '\x1b[1;1Hover the first line'];

function open(t, { cols = 60, rows = 8, scrollback = 400 } = {}) {
  const terminal = new Terminal({ cols, rows, scrollback, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  terminal.loadAddon(new UnicodeGraphemesAddon());
  terminal.unicode.activeVersion = '15';
  const serializeAddon = new SerializeAddon();
  terminal.loadAddon(serializeAddon);
  terminalText.attach(serializeAddon);
  assert.equal(pack.attach(terminal), true);
  assert.equal(lineEnds.attach(terminal), true);
  t.after(() => terminal.dispose());
  return { terminal, serializeAddon, outputMark: 0, session: { sessionId: 's' } };
}
const write = ({ terminal }, data) => new Promise((done) => terminal.write(data, done));
const normal = ({ terminal }) => terminal._core.buffers.normal;
const settle = () => { for (let i = 0; i < 20; i++) pack.work(); };
const plain = () => ({ outputBuffer: [], outputBufferSize: 0, isPlainTerminal: true, rendererAttached: true });

function stateOf(entry) {
  const buffer = normal(entry);
  const links = entry.terminal._core._oscLinkService;
  return {
    ...Object.fromEntries(['ybase', 'ydisp', 'x', 'y', 'savedX', 'savedY', 'scrollTop', 'scrollBottom'].map((name) => [name, buffer[name]])),
    cols: entry.terminal.cols, rows: entry.terminal.rows, modes: { ...entry.terminal.modes },
    lines: Array.from({ length: buffer.lines.length }, (_, i) => {
      const line = buffer.lines.get(i);
      return { length: line.length, isWrapped: !!line.isWrapped, cells: line._data.join(), combined: { ...line._combined },
        extended: Object.entries(line._extendedAttrs).map(([x, one]) => [x, one.ext, one.urlId && links.getLinkData(one.urlId)?.uri]) };
    }),
  };
}

/** A page with its clock in hand. pass(): what is due is done, with what xterm does later. */
function pageOf(entry, send) {
  let time = 0;
  const timers = [];
  const copies = createCrashCopy({
    send: (id, message) => send(structuredClone(message)),
    isOpen: () => !entry.closed, isInFrame: () => !!entry.isInFrame, flush() {},
    take: (one, from) => { const { rows, text } = carry.take(one, from); return { rows, text, isHalf: false }; },
    pack, linksOf: carry.linksOfCells, now: () => time, setTimer: (fn, ms) => { timers.push({ fn, at: time + ms }); return timers.length; },
  });
  copies.attach(entry);
  return {
    ...copies, timers,
    async pass(ms = 4100) {
      time += ms;
      for (const one of timers.splice(0)) if (one.at <= time) one.fn(); else timers.push(one);
      await write(entry, '');
    },
  };
}

/** The terminal of the page that comes after a crash. */
async function after(t, h, s, options) {
  const to = open(t, options);
  const messages = h.attach(s);
  const rows = h.rowsOf(s.given?.snapshot);
  if (rows) { to.terminal.resize(rows.cols, rows.rows); assert.equal(carry.give(to, structuredClone(rows)), true); }
  to.terminal.parser.registerCsiHandler({ prefix: '=', final: 't' }, ([r, c]) => { to.terminal.resize(c, r); return true; });
  for (const [text, mark] of messages) { await write(to, text); if (mark) to.outputMark = mark; }
  h.isIn(s, s.given?.round);
  return to;
}

for (let seed = 1; seed <= 6; seed++) {
  test(`whatever was printed, sized and scrolled, the terminal is the same after a crash (${seed})`, async (t) => {
    const random = seededRandom(seed);
    const pick = (n) => Math.floor(random() * n);
    const h = createSessionHandover();
    const s = plain();
    keepSize(s, 60, 8);
    h.starts(s);
    let refused = 0, partly = 0;
    let one = open(t);
    const pageFor = (entry) => pageOf(entry, (message) => { if (!message.isNew && message.same) partly++; if (!h.copied(s, message)) { refused++; page.again(entry); } });
    let page = pageFor(one);
    const print = async () => {
      let text = '';
      for (let i = pick(60); i >= 0; i--) text += PIECES[pick(PIECES.length)].repeat(1 + pick(3)) + (pick(3) ? '' : '\r\n');
      if (!pick(6)) text += RARE[pick(RARE.length)];
      keepOutput(s, text, 1000);
      one.outputMark = h.note(s, text);
      await write(one, text);
    };
    for (let step = 0; step < 150; step++) {
      await print();
      if (!pick(3)) settle();
      if (!pick(9)) { one.terminal.resize(30 + pick(60), 4 + pick(14)); keepSize(s, one.terminal.cols, one.terminal.rows); }
      if (!pick(5)) one.terminal.scrollLines(-pick(200));
      if (!pick(5)) for (let y = pick(300); y < normal(one).ybase; y += 7) one.terminal.buffer.normal.getLine(y).getCell(0); // the search reads
      if (pick(2)) await page.pass();
      if (pick(12)) continue;
      one.terminal.scrollToBottom(); // the place is that of the last copy
      const was = stateOf(one);
      h.pageGone(1, [s]);
      const next = await after(t, h, s);
      next.terminal.scrollToBottom();
      assert.deepEqual(stateOf(next), was, `after step ${step}`);
      one = next;
      page = pageFor(one);
    }
    assert.equal(refused, 0);
    assert.ok(partly > 20, `${partly} went on from what main had`);
  });
}

test('only what is new goes to main, also in a full terminal, in one that is read, and after a wider window', async (t) => {
  const one = open(t, { scrollback: 5000 });
  const sent = [];
  const page = pageOf(one, (message) => sent.push(message));
  const print = async (from, count) => { one.outputMark++; await write(one, Array.from({ length: count }, (_, i) => `line ${from + i}\r\n`).join('')); settle(); await page.pass(); };
  const lines = () => sent.at(-1).pieces.reduce((sum, { at }) => sum + at.length, 0);
  await print(0, 5200);
  assert.equal(lines(), 5000);
  assert.ok(sent[0].pieces.every(({ at }) => at.length <= 500));
  await print(5200, 100);
  assert.deepEqual([sent.at(-1).had, sent.at(-1).gone, sent.at(-1).same, lines()], [5000, 100, 4900, 100]);
  one.terminal.scrollLines(-2500);
  one.terminal.buffer.normal.getLine(normal(one).ydisp).getCell(0);
  await print(5300, 100);
  assert.equal(lines(), 100, 'the lines one looks at are the same');
  one.terminal.resize(90, 8);
  await page.pass();
  assert.equal(lines(), 0);
  assert.deepEqual(sent.at(-1).lengths, [[90, 5000]]);
  assert.equal(page.timers.length, 0, 'and nothing runs when nothing is printed');
});

test('one that prints without a pause is told of every four seconds, and one that was quiet after 1.5', async (t) => {
  const one = open(t);
  const at = [];
  let time = 0;
  const page = pageOf(one, () => at.push(time));
  const print = async () => { one.outputMark++; await write(one, 'x\r\n'); time += 500; await page.pass(500); };
  for (let i = 0; i < 30; i++) await print();
  assert.deepEqual(at.slice(0, 3), [1500, 5500, 9500]);
  await page.pass(20000); // the last of it
  await page.pass(20000);
  const { length } = at;
  time = 100000;
  for (let i = 0; i < 4; i++) await print();
  assert.deepEqual(at.slice(length), [101500]);
});

test('where one has scrolled to and what one has cleared is so after a crash too, in a terminal that prints nothing more', async (t) => {
  const h = createSessionHandover();
  const s = plain();
  keepSize(s, 60, 8);
  h.starts(s);
  const one = open(t);
  let sent = 0;
  const page = pageOf(one, (message) => { sent++; assert.equal(h.copied(s, message), true); });
  const text = Array.from({ length: 300 }, (_, i) => `crate ${i}\r\n`).join('');
  one.outputMark = h.note(s, text);
  await write(one, text);
  settle();
  await page.pass();
  await page.pass();
  assert.deepEqual([sent, page.timers.length], [1, 0], 'at rest nothing runs');
  one.terminal.scrollLines(-120);
  await page.pass();
  const { ydisp } = normal(one);
  h.pageGone(1, [s]);
  const next = await after(t, h, s);
  assert.equal(normal(next).ydisp, ydisp);
  assert.ok(ydisp < normal(next).ybase);

  const again = pageOf(next, (message) => assert.equal(h.copied(s, message), true));
  await again.pass();
  next.terminal.options.scrollback = 0; // as Clear the scrollback does it
  next.terminal.options.scrollback = 400;
  again.noteCleared(next);
  await again.pass(1);
  h.pageGone(1, [s]);
  assert.equal(normal(await after(t, h, s)).ybase, 0, 'a moment after it');
});

test('a page waits with it in the middle of a frame, and a refused one is sent whole, later each time', async (t) => {
  const one = open(t);
  const sent = [];
  const page = pageOf(one, (message) => { sent.push(message); page.again(one); }); // at once: also then nothing is mixed up
  one.outputMark = 1;
  one.isInFrame = true;
  await write(one, 'half of a frame');
  await page.pass();
  await page.pass(200);
  assert.equal(sent.length, 0);
  one.isInFrame = false;
  await page.pass(200);
  assert.equal(sent.length, 1);
  await page.pass(1600);
  await page.pass(1600);
  assert.equal(sent.length, 2, 'after 1.5 s, and then not after 1.5 s again');
  await page.pass(1600);
  assert.deepEqual(sent.map(({ isNew }) => isNew), [true, true, true]);
});

test('a frame or a drawing that never ends is waited for, but not for ever', async (t) => {
  const one = open(t);
  let sent = 0;
  const page = pageOf(one, () => { sent++; });
  one.outputMark = 1;
  one.isInFrame = true;
  await write(one, 'half of a frame');
  await page.pass();
  for (let i = 0; i < 28; i++) await page.pass(100);
  assert.equal(sent, 0);
  for (let i = 0; i < 4; i++) await page.pass(100);
  assert.equal(sent, 1);
  assert.equal(page.timers.length, 0);
});

const LINES = (from, count) => ({ bytes: new Uint8Array(count).fill(from), at: new Uint32Array(count).map((_, i) => i), wrapped: new Uint8Array(count), some: [], more: [], links: [] });
const tail = () => ({ ...LINES(9, 2), lengths: new Uint32Array(2).fill(80), cols: 80, rows: 24, ybase: 0 });
const message = (more) => ({ isNew: false, had: 0, gone: 0, same: 0, pieces: [], lengths: [], rows: tail(), text: '', isHalf: false, mark: 1, ...more });

test('main puts the lines together, and takes nothing that does not fit', () => {
  const s = plain();
  s.outputMark = 9;
  const bytes = () => [...terminalCopy.snapshotOf(s.copy, 9).rows.bytes];
  assert.equal(terminalCopy.takeIn(s, message(), ''), false, 'it goes on from nothing');
  assert.equal(terminalCopy.takeIn(s, message({ isNew: true, pieces: [LINES(1, 3), LINES(2, 2)], lengths: [[80, 5]] }), ''), true);
  assert.deepEqual(bytes(), [1, 1, 1, 2, 2, 9, 9]);
  assert.equal(terminalCopy.takeIn(s, message({ had: 5, gone: 1, same: 3, pieces: [LINES(3, 1)], lengths: [[80, 3], [90, 1]], mark: 2 }), ''), true);
  assert.deepEqual(bytes(), [1, 1, 2, 3, 9, 9]);
  assert.deepEqual([...terminalCopy.snapshotOf(s.copy, 9).rows.lengths], [80, 80, 80, 90, 80, 80]);
  const { copy } = s;
  for (const wrong of [{ had: 5, same: 4 }, { had: 4, same: 9 }, { had: 4, same: 4, mark: 1 }, { had: 4, same: 4, lengths: [] }, { had: 4, gone: -1, same: 4 }, { had: 4, same: 4, pieces: [{}] }, { had: 4, same: 4, rows: null }, { had: 4, same: 4, rows: { ...tail(), lengths: new Uint32Array(9) } }, { had: 4, same: 4, text: null }]) {
    s.copy = copy;
    assert.equal(terminalCopy.takeIn(s, message({ mark: 3, lengths: [[80, wrong.same]], ...wrong }), ''), false, JSON.stringify(wrong));
    assert.equal(s.copy, null);
  }
});

test('the lines in main are deflated a moment later, and the same then', async () => {
  const s = plain();
  const bytes = new Uint8Array(50000).map((_, i) => i % 50);
  const big = { ...LINES(0, 500), bytes, at: new Uint32Array(500).map((_, i) => i * 100) };
  terminalCopy.takeIn(s, message({ isNew: true, pieces: [big, structuredClone(big)], lengths: [[80, 1000]] }), '');
  const until = Date.now() + 5000;
  while (terminalCopy.sizeOf(s.copy) > 20000 && Date.now() < until) await new Promise((done) => setTimeout(done, 5));
  assert.ok(terminalCopy.sizeOf(s.copy) < 20000);
  terminalCopy.takeIn(s, message({ had: 1000, gone: 1, same: 998, lengths: [[80, 998]], mark: 2 }), '');
  assert.deepEqual(Buffer.from(terminalCopy.snapshotOf(s.copy, 2).rows.bytes), Buffer.concat([bytes.subarray(100), bytes.subarray(0, 49900), new Uint8Array([9, 9])]));
});

test('all output since the copy is kept, up to a limit, and what was asked or copied before the crash is not asked or copied again', () => {
  const h = createSessionHandover();
  const s = plain();
  const note = (text) => h.note(s, text);
  note('one ');
  assert.equal(h.copied(s, message({ isNew: true, mark: 1 })), true);
  for (let i = 0; i < 100; i++) note('x'.repeat(10000));
  assert.equal(s.recentOutput.length, 100, 'more than usual');
  assert.equal(h.copied(s, message({ mark: 101 })), true);
  assert.ok(s.recentSize <= RECENT_MAX, 'without a next piece');
  note('y');
  note('\x1b[6n\x1b]52;c;b2xk\x07seen \x1b[3');
  keepSize(s, 90, 20);
  note('1mred');
  h.pageGone(1, [s]);
  note('\x1b[6nnews');
  assert.equal(h.hasAll(s), true);
  assert.deepEqual(h.attach(s).map(([text]) => text), [`yseen ${sizeMark(90, 20)}\x1b[31mred\x1b[6nnews`]);
  h.isIn(s, s.given.round);
  for (let i = 0; i < 600; i++) note('x'.repeat(10000));
  assert.ok(s.recentSize <= MOVING_MAX);
  assert.equal(h.hasAll(s), false, 'some of it is missing: the program draws itself again');
});

test('a page that hung so long that output is missing: what came last stands below its text, and on the right screen', () => {
  for (const altScreen of [false, true]) {
    const h = createSessionHandover();
    const s = { ...plain(), isPlainTerminal: false, altScreen, inputModes: [null, '2004'] };
    h.note(s, 'one');
    h.copied(s, message({ isNew: true }));
    for (let i = 0; i < 500; i++) h.note(s, 'x'.repeat(10000));
    h.pageGone(1, [s]);
    assert.equal(h.hasAll(s), false);
    const [[text]] = h.attach(s);
    assert.ok(text.startsWith(`${altScreen ? '\x1b[?1049h' : '\x1b[?1049l\x1b[r\x1b[0m\x1b[999H\r\n'}\x1b[?2004hxxx`), JSON.stringify(text.slice(0, 60)));
  }
});

test('a page that crashes before it has told anything: all output since the start is there', () => {
  const h = createSessionHandover();
  const s = plain();
  keepSize(s, 80, 24);
  h.starts(s);
  for (let i = 0; i < 100; i++) keepOutput(s, 'x'.repeat(10000), RECENT_MAX), h.note(s, 'x'.repeat(10000));
  h.pageGone(1, [s]);
  assert.equal(h.hasAll(s), true);
  assert.equal(h.attach(s).at(-1)[0].length, 1000000);
});

test('a second crash before the page has told anything leaves what the first one left', () => {
  const h = createSessionHandover();
  const s = plain();
  h.note(s, 'one');
  h.copied(s, message({ isNew: true, pieces: [LINES(1, 3)], lengths: [[80, 3]] }));
  h.pageGone(1, [s]);
  h.pageGone(1, [s]); // both events of a crash
  h.attach(s);
  assert.equal(h.copied(s, message({ isNew: true })), false, 'not before the page has it all');
  h.isIn(s, s.given.round);
  keepSize(s, 100, 30);
  h.note(s, 'two');
  h.pageGone(1, [s]);
  assert.deepEqual(h.attach(s).map(([text]) => text), [`${sizeMark(100, 30)}two`]);
  assert.equal(h.rowsOf(s.given.snapshot).at.length, 5);
});

test('a terminal that was closed and is opened again, and one of a page that hangs and is moved, have their lines', () => {
  for (const how of ['closed', 'moved']) {
    const h = createSessionHandover();
    const s = plain();
    h.note(s, 'one');
    h.copied(s, message({ isNew: true, pieces: [LINES(1, 3)], lengths: [[80, 3]] }));
    if (how === 'closed') s.rendererAttached = false; else h.begin(s, { sessionId: 's', windowId: 2, snapshot: null });
    h.note(s, 'two');
    assert.equal(h.hasAll(s), true);
    assert.equal(h.attach(s).at(-1)[0], 'two');
    const rows = h.rowsOf(s.given.snapshot);
    assert.deepEqual([rows.at.length, rows.moved], [5, how === 'moved']);
  }
});

test('a page that hangs before it has told anything: in the other window its output breaks where it was printed', () => {
  const h = createSessionHandover();
  const s = plain();
  keepSize(s, 80, 24);
  h.starts(s);
  h.note(s, 'one');
  keepSize(s, 100, 30);
  h.note(s, 'two');
  h.begin(s, { sessionId: 's', windowId: 2, snapshot: null });
  assert.deepEqual(h.attach(s).map(([text]) => text), [sizeMark(80, 24), `one${sizeMark(100, 30)}two`]);
});

test('what a page got as output is not asked or copied again after its crash, also when a half of that was the end', () => {
  const h = createSessionHandover();
  const s = plain();
  keepOutput(s, 'x'.repeat(2000), 1000);
  for (const text of ['one\x1b[6n', 'two\x1b]52;c;b2']) { keepOutput(s, text, 1000); h.note(s, text); }
  h.attach(s);
  h.isIn(s, s.given.round);
  keepOutput(s, 'xk\x07three', 1000);
  h.note(s, 'xk\x07three');
  h.pageGone(1, [s]);
  assert.match(h.attach(s).map(([text]) => text).join(''), /onetwothree$/);
});

test('the page and main.js are connected: only the page that shows a session tells of it', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
  assert.match(read('public/terminal-manager.js'), /window\.CrashCopy\?\.attach\(entry\);/);
  assert.match(read('public/terminal-menu.js'), /window\.CrashCopy\?\.noteCleared\(entry\);/);
  assert.ok(read('public/index.html').indexOf('session-snapshot.js"') < read('public/index.html').indexOf('crash-copy.js"'));
  assert.match(read('main.js'), /'copy-terminal'[\s\S]{0,200}registry\.isOwner\(id, registry\.windowIdOf\(event\)\) && !sessionHandover\.copied/);
});
