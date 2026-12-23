'use strict';
// public/run-in-terminal.js: which selection is a command for a terminal of its own, and
// that it is typed there and never run.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');

const FILE = 'public/run-in-terminal.js';

function boot(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const sent = [], notes = [], opened = [], state = { typed: 0, opens: true };
  let draw = null;
  const entry = { closed: false, session: { sessionId: 'new' }, terminal: { buffer: { active: { cursorX: 0, cursorY: 0, baseY: 0 } }, onWriteParsed: (fn) => { draw = fn; return { dispose() { draw = null; } }; } } };
  const openSessions = new Map([['new', entry]]);
  const window = {
    CommandFind: require('../public/command-find'), PromptTyping: { typedAt: () => state.typed }, api: { sendInput: (id, data) => sent.push([id, data]) },
  };
  load(fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8'), {
    file: FILE,
    globals: {
      window, openSessions, setTimeout, clearTimeout, showCopyNote: (note) => notes.push(note),
      launchTerminalSession: async (project) => { opened.push(project.projectPath); return state.opens ? 'new' : undefined; },
    },
  });
  return { api: window.RunInTerminal, sent, notes, opened, state, entry, openSessions, draw: () => draw?.(), wait: (ms) => t.mock.timers.tick(ms) };
}
const settle = () => new Promise(setImmediate);

test('a command is one line, without the sign of the prompt before it', (t) => {
  const { commandIn } = boot(t).api;
  for (const [text, command] of [
    ['npm run build', 'npm run build'], ['  $ docker compose up -d \n', 'docker compose up -d'], ['! gcloud auth login', 'gcloud auth login'],
    ['PS C:\\work> git status', 'git status'], ['`npm ci`', 'npm ci'], ['$HOME/bin/tool', '$HOME/bin/tool'], ['echo `date` `whoami`', 'echo `date` `whoami`'],
  ]) assert.equal(commandIn(text), command, text);
  for (const text of ['', '  ', 'one\ntwo', 'one\rtwo', 'rm \u202e-rf', 'echo \x1b[201~', 'echo "open', 'echo a \\', undefined]) assert.equal(commandIn(text), '', JSON.stringify(text));
});

test('it waits for the prompt of the shell, types the command there and ends no line', async (t) => {
  const page = boot(t);
  const done = page.api.putIntoNew('/work/harbor', 'npm test');
  await settle();
  assert.deepEqual([page.opened, page.sent], [['/work/harbor'], []]);
  page.draw(); page.wait(300);
  page.draw(); page.wait(300);
  await settle();
  assert.deepEqual(page.sent, [], 'it still draws');
  page.wait(100);
  await done;
  assert.deepEqual(page.sent, [['new', 'npm test']]);
});

test('a shell that says nothing gets it after a while; one that has ended, did not open, or is typed into gets nothing', async (t) => {
  const page = boot(t);
  const put = async (before = () => {}) => {
    const done = page.api.putIntoNew('/work', 'ls');
    await settle();
    before();
    page.wait(10000);
    await done;
    return page.sent.splice(0).length;
  };
  assert.equal(await put(), 1);
  page.entry.terminal.buffer.active.cursorX = 2; // its prompt was there before anybody listened
  const quick = page.api.putIntoNew('/work', 'ls');
  await settle();
  page.wait(400);
  await quick;
  assert.equal(page.sent.splice(0).length, 1);
  assert.equal(await put(() => { page.state.typed = 5; }), 0);
  assert.match(page.notes[0], /you were typing there/);
  page.state.typed = 0;
  assert.equal(await put(() => { page.entry.closed = true; }), 0);
  page.entry.closed = false;
  page.state.opens = false;
  assert.equal(await put(), 0);
});
