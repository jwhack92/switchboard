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
  const screen = { cursorX: 0, cursorY: 0, baseY: 0, rows: [], getLine: (y) => (y in screen.rows ? { translateToString: (trim, from = 0, to) => (trim ? screen.rows[y].trimEnd() : screen.rows[y]).slice(from, to) } : undefined) };
  /** What stands in the terminal, with the cursor behind the last row. */
  const shows = (...rows) => Object.assign(screen, { rows, cursorY: rows.length - 1, cursorX: rows.at(-1).length });
  const entry = { closed: false, session: { sessionId: 'new' }, terminal: { buffer: { active: screen }, onWriteParsed: (fn) => { draw = fn; return { dispose() { draw = null; } }; } } };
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
  return { api: window.RunInTerminal, sent, notes, opened, state, entry, openSessions, shows, draw: () => draw?.(), wait: (ms) => t.mock.timers.tick(ms) };
}
const settle = () => new Promise(setImmediate);

test('a command is one line, without the sign of the prompt before it', (t) => {
  const { commandIn } = boot(t).api;
  for (const [text, command] of [
    ['npm run build', 'npm run build'], ['  $ docker compose up -d \n', 'docker compose up -d'], ['! gcloud auth login', 'gcloud auth login'],
    ['PS C:\\work> git status', 'git status'], ['`npm ci`', 'npm ci'], ['$HOME/bin/tool', '$HOME/bin/tool'], ['echo `date` `whoami`', 'echo `date` `whoami`'],
  ]) assert.equal(commandIn(text), command, text);
  // The prompt of cmd ends without a blank. A command that starts with a path and writes into a file has none.
  for (const [text, command] of [
    ['C:\\work>git status', 'git status'], ['C:\\Program Files> dir', 'dir'], ['PS C:\\> dir', 'dir'], ['ann@pier:~/work$ make', 'make'], ['(venv) $ pip list', 'pip list'],
    ...['C:\\tools\\run.exe > out.txt', 'C:\\tools\\run.exe>out.txt', 'C:\\tools\\run >out.txt', 'C:\\tools\\run 2>out.txt', 'scp a ann@pier:b'].map((one) => [one, one]),
  ]) assert.equal(commandIn(text), command, text);
  for (const text of ['', '  ', 'one\ntwo', 'one\rtwo', 'rm \u202e-rf', 'echo \x1b[201~', 'echo "open', 'echo a \\', undefined]) assert.equal(commandIn(text), '', JSON.stringify(text));
});

test('it waits for the prompt of the shell, types the command there and ends no line', async (t) => {
  const page = boot(t);
  const done = page.api.putIntoNew('/work/harbor', 'npm test');
  await settle();
  assert.deepEqual([page.opened, page.sent], [['/work/harbor'], []]);
  page.shows('$ ');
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
  page.shows('$ '); // its prompt was there before anybody listened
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

test('a profile that asks something gets no command for an answer: one key would be enough for it', async (t) => {
  const page = boot(t);
  const put = async (...rows) => {
    page.shows(...rows);
    const done = page.api.putIntoNew('/work', 'yarn build');
    await settle();
    page.wait(10000);
    await done;
    return page.sent.splice(0).length;
  };
  for (const rows of [
    ['Update now? [y/n] '], ['Would you like to update? [Y/n]'], ['Go on (yes/no) '], ['Name: '], ['Which one? '], ['[R] Run once  [?] Help (default is "D"): '],
    ['Press any key to continue . . . '], ['Press any key to go on', ''],
  ]) {
    assert.equal(await put(...rows), 0, rows[0]);
    assert.match(page.notes.pop() || '', /asks something/, rows[0]);
  }
  for (const rows of [['$ '], ['PS C:\\work> '], ['C:\\work>'], ['Update now? [y/n] n', '~/work \u276f '], ['Is it you?', '']]) assert.equal(await put(...rows), 1, rows.join('|'));
  assert.deepEqual(page.notes, []);
});

test('a greeting is no prompt: what a slow profile asks after it would get the command', async (t) => {
  const page = boot(t);
  page.shows('PowerShell 7.5.4', '');
  const done = page.api.putIntoNew('/work', 'yarn build');
  await settle();
  page.draw(); page.wait(3000);
  await settle();
  assert.deepEqual(page.sent, []);
  page.shows('PowerShell 7.5.4', 'Update now? [y/n] ');
  page.draw(); page.wait(400);
  await done;
  assert.deepEqual([page.sent, page.notes.length], [[], 1]);
});
