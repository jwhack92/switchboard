'use strict';
// A terminal that went to another page beside one that never did, with invented output of all
// kinds (test-support/carried-terminals.js): every cell, color, link, the cursor, the modes, and
// all that is printed afterwards. The seeds are always the same.
// More of them: CARRY_ROUNDS=20000 node --test test/terminal-carry-random.test.js

const test = require('node:test');
require('../test-support/quick-timers').quickTurns({ resting: [1000] }); // before xterm; what packs the lines later need not come
const assert = require('node:assert/strict');

const { planOf, differenceOf, differenceInOrder, smallest, openPage, run, linesOf, stateOf } = require('../test-support/carried-terminals');
const TerminalCarry = require('../public/terminal-carry');

const rounds = (usual) => Math.ceil(usual * (Number(process.env.CARRY_ROUNDS) || 1000) / 1000);

/** What is wrong, with as few steps as show it. */
async function sameFor(count, options) {
  for (let seed = 1; seed <= count; seed++) {
    const plan = planOf(seed, options);
    if (!await differenceOf(plan)) continue;
    const small = await smallest(plan);
    assert.fail(`${JSON.stringify(await differenceOf(small))}\nwith ${JSON.stringify(small)}`);
  }
}

test('a page that is loaded again has the terminal as it was, and it goes on the same', () => sameFor(rounds(150)));
test('so it is after 500 more', () => sameFor(rounds(15), { after: 1000 }));
test('with what the console of Windows draws again, also in the middle of a drawing', () => sameFor(rounds(60), { isWindows: true, steps: 25, after: 25 }));
test('after a crash it is the same too, whenever the page had told main of it before', () => sameFor(rounds(150), { kind: 'crash' }));
test('so it is when much was printed, and 500 more after it', () => sameFor(rounds(15), { kind: 'crash', steps: 300, after: 1000 }));
test('after a crash with what the console of Windows draws again, also in the middle of a drawing', () => sameFor(rounds(80), { kind: 'crash', isWindows: true, steps: 25, after: 25 }));
test('in a narrower window every line is there with its colors and links, and the cursor at its character', () => sameFor(rounds(200), { isText: true }));
test('in a narrower window, on Windows', () => sameFor(rounds(40), { isText: true, isWindows: true, steps: 25 }));

test('all is there once, whatever comes in between, and main keeps nothing of it', async () => {
  for (let seed = 1; seed <= rounds(120); seed++) {
    const steps = [];
    const found = await differenceInOrder(seed, { isWindows: seed % 2 === 0, tell: (name, id) => steps.push(`${name} ${id}`) });
    assert.equal(found, null, `seed ${seed}: ${found && JSON.stringify(found).slice(0, 600)}\nafter ${steps.join(', ')}`);
  }
});

// --- Each of these was lost ---

const LINK = '\x1b]8;id=a;https://example.invalid/a\x07';
for (const [what, before, after] of [
  ['a link that is open', [LINK, 'the '], ['quay', '\x1b]8;;\x07', ' and more']],
  ['a character that is half there', ['e'], ['\u0301', '\u{1f468}']],
  ['an emoji whose parts come one by one', ['\u{1f468}\u200d'], ['\u{1f469}\u200d\u{1f467}x']],
  ['tab stops', ['\x1b[3g\x1b[5G\x1bH\r'], ['\tx\ty']],
  ['the characters for lines', ['\x1b(0'], ['lqqk']],
  ['the other set of characters', ['\x1b)0\x0e'], ['lqqk\x0flqqk']],
  ['the cursor with rows counted from the region', ['one\r\ntwo\r\nthree', '\x1b[2;5r\x1b[?6h\x1b[2;3H'], ['x']],
  ['what is on the other screen', ['one', '\x1b[?1049h\x1b[2;4r\x1b[4:3;58;2;9;8;7mwave', LINK, 'link', '\x1b7'], ['\r\n\x1b8x', '\x1b[?1049l', 'two']],
  ['the cursor from before the other screen', ['one\x1b7\r\ntwo', '\x1b[?47h', 'there'], ['\x1b[?47l', '\x1b8', 'x']],
  ['a line that was longer than the terminal is now', ['the crates are on the quay', { size: [10, 5] }], [{ size: [40, 5] }, ' today']],
  ['a link that was on many lines before', [LINK, '\r\n'.repeat(90), { pack: true }], ['quay']],
  ['a link that was on in a row that a lower window does not have', ['one\r\ntwo\r\n\r\n\r\n', LINK, '\x1b[3;7H', { size: [40, 4] }], ['\x1b[2T', '\r\nthe quay\r\n']],
  ['the lines above a half drawing of the console', [...Array.from({ length: 12 }, (_, i) => `boat ${i} brings crates to the quay\r\n`), { size: [40, 9] }, '\x1b[?25l\x1b[Hboat 9 brings crates to the quay\x1b[K\r\nboat 10 brings'],
    [' crates to the quay\x1b[K\r\nboat 11 brings crates to the quay\x1b[K\r\n\x1b[K\x1b[?25h']],
]) {
  test(`it goes along: ${what}`, async () => {
    const plan = { cols: 40, rows: 6, scrollback: 200, isWindows: true, isSlow: true, after }; // fewer than 64 lines are never packed
    for (const kind of ['reload', 'move']) assert.equal(await differenceOf({ ...plan, kind, before }), null, kind);
    for (let at = 0; at <= before.length; at++) assert.equal(await differenceOf({ ...plan, kind: 'crash', before: [...before.slice(0, at), { tell: true }, ...before.slice(at)] }), null, `a crash, told after step ${at}`);
  });
}

for (const [what, before] of [
  ['the cursor at the beginning of a word in the middle of a line', ['$ the boat unloads its crates on the quay', '\x1b[16D']],
  ['the cursor in a line above others', ['> the boat unloads its crates\r\nand the gulls look on all day long', '\x1b[A\x1b[8G']],
  ['the cursor behind a full row', ['x'.repeat(36), '\x1b[2A']],
  ['a kind of underline and its color', ['\x1b[4:3m\x1b[58;2;9;8;7mwave\x1b[0m \x1b[4mplain\x1b[0m \x1b[58;5;3m\x1b[4:2mtwo']],
  ['a link', [`${LINK}the quay\x1b]8;;\x07 and the boat`]],
  ['the end of the last line, out of sight', ['the crates are on the quay today', { size: [20, 6] }]],
]) {
  test(`in a narrower window: ${what}`, async () => {
    assert.equal(await differenceOf({ cols: 60, rows: 6, scrollback: 50, kind: 'move', to: 12, toRows: 6, before }), null);
  });
}

// --- Another xterm ---

const PATHS = {
  '_bufferService': 'buffers isUserScrolling', '_bufferService.buffers': 'normal alt activateAltBuffer',
  '_bufferService.buffers.normal': 'lines ybase ydisp x y savedX savedY scrollTop scrollBottom tabs savedCurAttrData savedCharset markers',
  '_bufferService.buffers.normal.lines': 'get set length maxLength', '_bufferService.buffers.normal.savedCurAttrData': 'fg bg extended',
  '_bufferService.buffers.alt': 'lines ybase savedX tabs savedCurAttrData',
  '_inputHandler': '_curAttrData _parser', '_inputHandler._curAttrData': 'fg bg extended', '_inputHandler._curAttrData.extended': '_ext _urlId', '_inputHandler._parser': 'precedingJoinState',
  '_oscLinkService': 'getLinkData registerLink addLineToLink _dataByLinkId', '_charsetService': 'charset glevel _charsets',
  'coreService': 'decPrivateModes isCursorInitialized', 'coreService.decPrivateModes': 'origin',
};
const NAMES = ['_bufferService', '_inputHandler', '_oscLinkService', '_charsetService', 'coreService', ...Object.entries(PATHS).flatMap(([path, names]) => names.split(' ').map((name) => `${path}.${name}`))];

/** The object without what is at `path`. All else is read and written as it is. */
function without(object, [name, ...rest]) {
  return new Proxy(object, {
    has: (target, key) => (key !== name || rest.length > 0) && key in target,
    get(target, key) {
      if (key === name) return rest.length ? without(target[key], rest) : undefined;
      const value = target[key];
      return typeof value === 'function' && key !== 'constructor' ? value.bind(target) : value;
    },
    set(target, key, value) { target[key] = value; return true; },
  });
}
/** Does something while the terminal has no such name. */
function hiding(terminal, name, does) {
  const core = terminal._core;
  terminal._core = without(core, name.split('.'));
  try { return does(); } finally { terminal._core = core; }
}

const PRINTED = [...Array.from({ length: 60 }, (_, i) => `line ${i} \u6e2f\u53e3 \x1b[3${i % 8}mof the talk\x1b[0m\r\n`), `${LINK}the quay\x1b]8;;\x07 \x1b(0lqqk`];
const OPTIONS = { cols: 50, rows: 8, scrollback: 300 };

test('a name that xterm does not have any more: nothing is taken, and the terminal goes as text', async (t) => {
  const { warn } = console;
  t.after(() => { console.warn = warn; });
  console.warn = () => {};
  const from = openPage(OPTIONS);
  t.after(from.close);
  await run(from, PRINTED);
  assert.ok(from.toHandOver(from.entry).rows, 'as it is, all is known');
  for (const name of NAMES) {
    const taken = hiding(from.terminal, name, () => { try { return TerminalCarry.take(from.entry); } catch { return null; } });
    assert.equal(taken, null, name);
    const handed = hiding(from.terminal, name, () => from.toHandOver(from.entry));
    // xterm's own addon and its public modes read these, and have the new name when there is one. Without a text main sends what it kept.
    if (/^(?:_inputHandler|_inputHandler\._curAttrData|coreService|coreService\.decPrivateModes)$/.test(name)) { assert.equal(handed, null, name); continue; }
    const { rows, text } = handed;
    assert.equal(rows, undefined, name);
    const to = openPage(OPTIONS);
    await to.write(text);
    assert.deepEqual(linesOf(to).texts, linesOf(from).texts, name);
    to.close();
  }
});

test('the page to come does not have a name: the terminal is empty or whole, never half filled', async (t) => {
  const { warn } = console;
  t.after(() => { console.warn = warn; });
  console.warn = () => {};
  const from = openPage(OPTIONS);
  t.after(from.close);
  await run(from, PRINTED);
  const { rows } = structuredClone(from.toHandOver(from.entry));
  for (const name of NAMES) {
    if (name.endsWith('_charsetService.charset')) continue; // not there before the first one is used
    const to = openPage({ ...OPTIONS, cols: 80 });
    to.terminal.resize(OPTIONS.cols, OPTIONS.rows);
    const empty = stateOf(to);
    assert.equal(hiding(to.terminal, name, () => TerminalCarry.give(to.entry, rows)), false, name);
    assert.deepEqual(stateOf(to), empty, name);
    hiding(to.terminal, name, () => to.on.rows('s', structuredClone(rows)));
    await to.write('');
    assert.deepEqual(linesOf(to).texts, linesOf(from).texts, name);
    to.close();
  }
});

test('on a page, a scroll area that is another one means text too', () => {
  const page = openPage(OPTIONS);
  const core = page.terminal._core;
  assert.ok(TerminalCarry.take(page.entry));
  core._viewport = { queueSync() {} };
  assert.ok(TerminalCarry.take(page.entry));
  core._viewport = {};
  assert.equal(TerminalCarry.take(page.entry), null);
  delete core._viewport;
  core.element = {};
  assert.equal(TerminalCarry.take(page.entry), null, 'it has another name');
  delete core.element;
  page.close();
});
