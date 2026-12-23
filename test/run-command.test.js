'use strict';
// public/run-command.js: what a click on a suggested command does. Real: the
// file, the finder and xterm's buffer. Fake: the typing (prompt-typing.test.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { Terminal } = require('@xterm/xterm');
const CommandFind = require('../public/command-find');
const { historyCodeText } = require('../public/history-text');

const FILE = path.join(__dirname, '..', 'public', 'run-command.js');
const later = () => new Promise((done) => setTimeout(done, 5));

async function setup(text, { typed = { typed: true, why: '' }, type = 'claude' } = {}) {
  const seen = { typed: [], sent: [], notes: [], tips: [], shown: [] };
  const terminal = new Terminal({ cols: 60, rows: 10, allowProposedApi: true });
  await new Promise((done) => terminal.write(text, done));
  const entry = { terminal, session: { sessionId: 's1', type } };
  const listeners = {};
  const ctx = {
    console, isMac: false, setTimeout: (fn, ms) => { seen.timer = ms; seen.free = fn; },
    openSessions: new Map([['s1', entry]]), sessionMap: new Map(), historySessionId: 's1', historyCodeText,
    isOwnedElsewhere: () => false, openSessionHere: (session) => seen.shown.push(session.sessionId), showCopyNote: (note) => seen.notes.push(note),
    document: { getElementById: () => ({ addEventListener: (name, fn) => { listeners[name] = fn; } }), createElement: () => ({}) },
    window: {
      CommandFind,
      PromptTyping: {
        typeCommand: async (target, command) => { seen.typed.push([target.id, command]); return typed; },
        sendCommand: async (_target, command) => { seen.sent.push(command); return true; },
      },
    },
  };
  vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), ctx, { filename: FILE });
  const provider = ctx.window.RunCommand.createProvider(terminal, { getEntry: () => entry, tooltip: { show: (_e, ...text) => seen.tips.push(text), hide() {} } });
  const links = (y = 1) => { let answer; provider.provideLinks(y, (list) => { answer = list; }); return answer; };
  return { ...seen, seen, ctx, entry, terminal, links, listeners, api: ctx.window.RunCommand };
}

test('a click types what the tooltip showed and does not send it, Ctrl+click sends it', async () => {
  const page = await setup('  ! npm test');
  const [link] = page.links();
  link.hover({});
  assert.deepEqual(page.tips[0], ['! npm test', 'Click puts it at the prompt \u00b7 Ctrl+click sends it too']);
  link.activate({});
  link.activate({}); // the second half of a double click
  await later();
  assert.deepEqual([page.typed, page.sent], [[['s1', 'npm test']], []]);
  page.seen.free();
  link.activate({ ctrlKey: true });
  await later();
  assert.deepEqual([page.typed.length, page.sent], [2, ['npm test']]);
});

test('one that cannot be typed says why, on the tooltip and on a click', async () => {
  const page = await setup('  ! npm\u200b test');
  const [link] = page.links();
  link.hover({});
  assert.equal(page.tips[0][0], '! npm<U+200B> test');
  link.activate({ ctrlKey: true });
  await later();
  assert.deepEqual(page.typed, []);
  for (const text of [page.tips[0][1], page.notes[0]]) assert.match(text, /cannot be put at the prompt.*U\+200B/);
  assert.equal(await page.api.put({ id: 's1', entry: page.entry }, 'a\nb'), false, 'whoever calls');
  assert.deepEqual(page.typed, []);
});

test('nothing is typed when the screen has changed since, or a part was selected', async () => {
  const page = await setup('  ! npm test');
  const [link] = page.links();
  page.terminal.hasSelection = () => true;
  link.activate({});
  page.terminal.hasSelection = () => false;
  await new Promise((done) => page.terminal.write('\r  ! npm toast', done));
  link.activate({});
  await later();
  assert.deepEqual(page.typed, []);
  assert.match(page.notes[0], /screen has changed/);
});

test('one on several rows is typed by Ctrl+click and not sent', async () => {
  const page = await setup('  ! gcloud projects add-iam-policy-binding harbor-1-abc\r\n  --member=user:someone');
  page.links(2)[0].activate({ ctrlKey: true });
  await later();
  assert.deepEqual([page.typed.length, page.sent.length], [1, 0]);
  assert.match(page.notes[0], /not sent/);
});

test('no link leaves the row to the other ones, and a plain terminal has none', async () => {
  assert.equal((await setup('  hello')).links(), undefined);
  assert.equal((await setup('  ! npm test', { type: 'terminal' })).links(), undefined);
});

test('the reason of a session that takes nothing is said', async () => {
  const page = await setup('  ! npm test', { typed: { typed: false, why: 'Session is working.' } });
  page.links()[0].activate({ ctrlKey: true });
  await later();
  assert.deepEqual([page.notes, page.sent], [['Nothing was typed. Session is working.'], []]);
});

test('the button of a code block: typed without its prompt sign, and the session comes on screen', async () => {
  const page = await setup('');
  const press = async (text, lang) => {
    const pre = { textContent: text, firstElementChild: { className: `language-${lang}` } };
    const button = { offsetParent: {}, closest: () => ({ querySelector: () => pre }) };
    page.listeners.click({ target: { closest: () => button } });
    await later();
    page.seen.free?.();
  };
  await press('$ gcloud auth login\n', 'bash');
  assert.deepEqual([page.typed, page.sent, page.shown], [[['s1', 'gcloud auth login']], [], ['s1']]);
  await press('a\nb\n', 'bash');
  assert.match(page.notes[0], /several lines/);
  page.ctx.openSessions.clear();
  await press('ls', 'bash');
  assert.match(page.notes[1], /not open/);
  assert.equal(page.typed.length, 1);
});
