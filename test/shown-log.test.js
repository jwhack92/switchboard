const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { shownLine, registerShownLog } = require('../shown-log');
const { layerKeys } = require('../test-support/layer-keys');

// A question or a notice is one line in main.log: when, which kind, from where.
// What it said is never in it.

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const SECRET = 'Stop “Pay the invoice of Miller”?';

test('main writes the kind, the window and the place, and nothing a page made up', () => {
  assert.equal(shownLine('question', 'sidebar.js:120', 3), '[shown] question, window 3, from sidebar.js:120');
  assert.equal(shownLine('message', '', null), '[shown] message');
  assert.equal(shownLine('fault notice stop-failed', undefined, 1), '[shown] fault notice stop-failed, window 1');
  assert.equal(shownLine('question', SECRET, 1), '[shown] question, window 1', 'a place that is none is left out');
  assert.equal(shownLine('question', 'a.js:1\n[error] x', 1), '[shown] question, window 1');
  for (const kind of [SECRET, `question ${SECRET}`, 'fault notice Pay Miller', '', null, {}, ['question']]) assert.equal(shownLine(kind, '', 1), null);
});

test('the call of the page goes to the log', () => {
  const lines = [];
  let heard;
  registerShownLog({ ipcMain: { on: (channel, fn) => { heard = [channel, fn]; } }, log: { info: (line) => lines.push(line) }, registry: { windowIdOf: (e) => e.id } });
  assert.equal(heard[0], 'shown');
  heard[1]({ id: 2 }, 'question before a quit');
  heard[1]({ id: 2 }, SECRET);
  assert.deepEqual(lines, ['[shown] question before a quit, window 2']);
});

/** The page's half and some of its scripts, with a page that has as much as they need. */
function page(files) {
  const sent = [];
  const element = () => new Proxy({ style: {}, classList: { add() {}, remove() {}, toggle() {} }, dataset: {}, isConnected: true }, {
    get: (own, name) => (name in own ? own[name] : () => element()),
    set: (own, name, value) => { own[name] = value; return true; },
  });
  const window = { api: { logShown: (...args) => sent.push(args) }, addEventListener() {} };
  const context = vm.createContext({
    window, performance, console, setTimeout: () => 1, clearTimeout() {},
    document: { createElement: element, getElementById: element, addEventListener() {}, removeEventListener() {}, body: element(), activeElement: null, querySelector: () => null },
    ...layerKeys(),
    activeSessionId: null, openSessions: new Map(), holdDialogKeys: () => ({ release() {} }),
  });
  for (const file of ['public/shown-log.js', ...files]) vm.runInContext(read(file), context, { filename: path.join(__dirname, '..', file) });
  return { sent, run: (code) => vm.runInContext(code, context, { filename: '/app/public/asks.js' }) };
}

test('questions and messages in the page: the kind, and who asked', () => {
  const { sent, run } = page(['public/dialogs.js']);
  run(`confirmDialog(${JSON.stringify(SECRET)}, { title: ${JSON.stringify(SECRET)}, danger: true })`);
  assert.deepEqual(sent, [['question before something is stopped or lost', 'asks.js:1']]);
  run('\nalertDialog("the second waits for its turn")');
  assert.equal(sent.length, 1, 'what is not on screen yet is not said to be');
  assert.ok(!JSON.stringify(sent).includes('Miller'));
});

test('a line in the status bar', () => {
  const { sent, run } = page(['public/status-note.js']);
  run(`showStatusNote({ key: 'archive:Miller', text: ${JSON.stringify(SECRET)} }); showStatusNote({ text: 'x', error: true });`);
  assert.deepEqual(sent, [['status line', 'asks.js:1'], ['status line, an error', 'asks.js:1']]);
});

test('a page whose main has no such call still asks', () => {
  const { run } = page([]);
  run('window.api = {}; logShown("question")');
});

test('every kind the page names is one main knows', () => {
  const dir = path.join(__dirname, '..', 'public');
  const named = fs.readdirSync(dir).filter((file) => file.endsWith('.js') && !file.endsWith('-bundle.js') && file !== 'shown-log.js')
    .flatMap((file) => [...read(`public/${file}`).matchAll(/logShown(?:\?\.)?\((.*)$/gm)].flatMap(([, rest]) => [...rest.matchAll(/'([a-z][a-z, ]+)'/g)].map((m) => m[1])));
  assert.ok(named.length >= 12, String(named));
  for (const kind of named) assert.ok(shownLine(kind, '', 1), kind);
  const kinds = Object.keys(require('../public/main-fault-notice').NOTICE_KINDS);
  for (const kind of kinds) assert.ok(shownLine(`fault notice ${kind}`, '', 1), kind);
});
