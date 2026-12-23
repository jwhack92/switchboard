'use strict';
// More detail in the log (log-detail.js), and that neither what the user typed nor what a
// session printed gets into it: here by what the code hands to the log, and in the real app
// by a smoke check (scripts/smoke/own-keys.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const util = require('util');
const acorn = require('acorn');
const EventEmitter = require('events');
const { createLogDetail, withoutContent, withoutFolders, fromPage, cleanMessage, LINES_IN_A_SECOND } = require('../log-detail');
const { sizeText } = require('../public/log-settings');
const { ROOT } = require('../test-support/source-cut');

function setup(file = path.join(os.tmpdir(), 'none', 'main.log')) {
  const lines = [];
  let time = 0;
  const log = { hooks: [], transports: { file: { level: 'info', getFile: () => ({ path: file }) } } };
  for (const level of ['debug', 'info', 'warn', 'error']) log[level] = (text) => { if (level !== 'debug' || log.transports.file.level === 'debug') lines.push(text); };
  const detail = createLogDetail({ log, now: () => time });
  return { detail, log, lines, at: (ms) => { time = ms; } };
}

test('it holds at once, and the level is the old one after it', () => {
  const { detail, log, lines } = setup();
  detail.trace('before');
  detail.set(true);
  detail.trace('while');
  detail.set(true);
  detail.set(false);
  detail.trace('after');
  assert.equal(log.transports.file.level, 'info');
  assert.deepEqual(lines, ['[detail] more detail from here on, until the app closes', 'while', '[detail] no more detail']);
});

test('a request is logged by its name and time, never with what it carried or answered', async () => {
  const { detail, lines, at } = setup();
  const handlers = {};
  const ipcMain = { handle: (channel, fn) => { handlers[channel] = fn; } };
  detail.wrapIpc(ipcMain);
  ipcMain.handle('save', async (_event, text) => { at(12); return `got ${text}`; });
  ipcMain.handle('now', (_event, text) => text);
  ipcMain.handle('bad', () => { throw new Error('secret'); });
  const event = { sender: { id: 3 } };
  assert.equal(await handlers.save(event, 'secret'), 'got secret', 'off: only passed on');
  detail.set(true);
  lines.length = 0;
  at(0);
  assert.equal(await handlers.save(event, 'secret'), 'got secret');
  assert.equal(handlers.now(event, 'secret'), 'secret');
  assert.throws(() => handlers.bad(event), /secret/);
  assert.deepEqual(lines, ['[ipc] save, page 3: answered in 12 ms', '[ipc] now, page 3: answered in 0 ms', '[ipc] bad, page 3: failed in 0 ms']);
});

test('threads and windows are said, and a flood is cut', () => {
  const { detail, lines, at } = setup();
  const app = new EventEmitter();
  const proc = new EventEmitter();
  detail.watch({ app, proc });
  detail.set(true);
  lines.length = 0;
  const worker = Object.assign(new EventEmitter(), { threadId: 4 });
  proc.emit('worker', worker);
  at(30);
  worker.emit('exit', 0);
  assert.equal(worker.listenerCount('error'), 0, 'its errors go where they went');
  app.emit('browser-window-focus', {}, { id: 2 });
  assert.deepEqual(lines, ['[thread] 4 started', '[thread] 4 ended with 0 after 30 ms', '[window] window 2 has the keyboard']);
  at(5000);
  lines.length = 0;
  for (let i = 0; i < LINES_IN_A_SECOND + 7; i++) detail.trace('x');
  assert.equal(lines.length, LINES_IN_A_SECOND);
  at(6000);
  detail.trace('y');
  assert.deepEqual(lines.slice(-2), ['[detail] 7 more lines in that second', 'y']);
});

test('what an error quotes of a text is taken out, and the rest of the line stays', () => {
  for (const text of ['my secret words', '{"a": secret}', '{"key":"value", secret and much more text behind it that is cut off', 'secret']) {
    let message = '';
    try { JSON.parse(text); } catch (err) { message = String(err); }
    assert.doesNotMatch(withoutContent(message), /secret|value/, message);
    assert.match(withoutContent(message), /^SyntaxError/);
  }
  const err = new SyntaxError('Unexpected token \'s\', "secret" is not valid JSON');
  const { data } = cleanMessage({ level: 'error', data: ['[x] "a name" failed:', err, 5] });
  assert.equal(data[0], '[x] "a name" failed:');
  assert.doesNotMatch(String(data[1]), /secret/);
  assert.equal(data[2], 5);
  const plain = new Error('ENOENT');
  assert.equal(cleanMessage({ level: 'error', data: [plain] }).data[0], plain);
  assert.equal(cleanMessage({ level: 'debug', data: ['x'.repeat(5000)] }).data[0].length, 1001);
  assert.equal(withoutContent('a\x1b[31mb'), 'a[31mb');
});

test('a quoted text with line breaks is taken out too', () => {
  for (const text of ['my secret\nwords', '{"a":\n secret}', '{"key":"value", "x":\n\n secret and much more text behind it', '[1,2,secret]\n\n']) {
    let err;
    try { JSON.parse(text); } catch (one) { err = one; }
    assert.doesNotMatch(withoutContent(err.message), /secret|words|value/, err.message);
    assert.doesNotMatch(util.inspect(cleanMessage({ level: 'error', data: [err] }).data[0]), /secret|words|value/);
  }
});

test('an error is logged without what a program was started with, printed or was given', () => {
  const started = Object.assign(new Error('spawn claude ENOENT'), { code: 'ENOENT', syscall: 'spawn claude', spawnargs: ['--', 'my secret'], cmd: 'claude "my secret"', stdout: 'a secret answer' });
  const [text] = cleanMessage({ level: 'error', data: [started] }).data;
  assert.doesNotMatch(util.inspect(text), /secret/);
  assert.match(text, /spawn claude ENOENT[^]*code: ENOENT, syscall: spawn claude/);
  let address;
  try { new URL('my secret'); } catch (err) { address = err; }
  assert.doesNotMatch(util.inspect(cleanMessage({ level: 'error', data: [address] }).data[0]), /secret/);
  const outer = new Error('not started', { cause: started });
  const [both] = cleanMessage({ level: 'error', data: [outer] }).data;
  assert.doesNotMatch(util.inspect(both), /secret/);
  assert.match(both, /not started[^]*\[cause\]: Error: spawn claude ENOENT/);
});

test('an address in a line has no name and password in it, whoever wrote the line', () => {
  const said = "fatal: unable to access 'https://me:p@ss@git.example/a/b.git/': refused";
  const clean = "fatal: unable to access 'https://git.example/a/b.git/': refused";
  assert.equal(withoutContent(said), clean);
  assert.match(cleanMessage({ level: 'warn', data: [new Error(said)] }).data[0], /access 'https:\/\/git\.example\/a/);
  assert.equal(withoutContent('ssh://git@host.example:22/x, https://token@host.example'), 'ssh://host.example:22/x, https://host.example');
  for (const same of ['https://host.example/@scope/name', 'https://host.example/?to=a@b', 'git@host.example:a/b', 'file:///home/a@b/c']) assert.equal(withoutContent(same), same);
});

test('of a path only the last name is kept', () => {
  for (const [said, kept] of [
    ["fatal: '/home/me/my work/repo-fix' already exists", "fatal: 'repo-fix' already exists"],
    ["ENOENT: no such file or directory, open 'C:\\Users\\me\\a b\\.x.part'", "ENOENT: no such file or directory, open '.x.part'"],
    ['This is inside another worktree: \\\\nas\\me\\repo', 'This is inside another worktree: repo'],
    ['What was made is still there: /home/me/repo\nIt has a link: a/b.', 'What was made is still there: repo\nIt has a link: a/b.'],
    ["cannot delete 'C:/work/repo/'", "cannot delete 'repo'"],
    ['see https://host.example/a/b and refs/heads/x', 'see https://host.example/a/b and refs/heads/x'],
  ]) assert.equal(withoutFolders(said), kept);
});

test('of an address the browser names only where it leads is kept', () => {
  assert.equal(fromPage("Loading the image 'https://me:pw@pictures.example/secret.png?x=secret' violates the following directive: \"img-src 'self' data:\"."),
    "Loading the image 'https://pictures.example/[address]' violates the following directive: \"img-src 'self' data:\".");
  assert.equal(fromPage("Failed to load 'data:text/html,secret'"), "Failed to load 'data:[text]'");
});

test('the size is that of both files, and is said with its limit', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-log-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const { detail, log } = setup(path.join(dir, 'main.log'));
  fs.writeFileSync(path.join(dir, 'main.log'), 'x'.repeat(100));
  assert.equal((await detail.state()).bytes, 100);
  fs.writeFileSync(path.join(dir, 'main.old.log'), 'x'.repeat(1024 * 1024 * 1.5));
  const state = await detail.state();
  assert.equal(state.most, 2 * log.transports.file.maxSize);
  assert.match(sizeText(state), /^Now 1\.5 MB, 8 MB at most\.$/);
  assert.match(sizeText({ bytes: 0, most: state.most }), /less than/);
});

// --- What the code hands to the log ---

// Names under which this code keeps what was typed or printed.
const CONTENT = new Set(['payload', 'data', 'text', 'prompt', 'initialPrompt', 'input', 'answer', 'stdout', 'stderr', 'output', 'outputBuffer', 'chunk', 'buffer', 'screen',
  'message', 'title', '_titleText', 'body', 'content', 'question', 'args', 'summary', 'query', 'selection', 'clipboard']);
// `file name`: why it may.
const HARMLESS = {
  'main.js data': 'what the updater says of a version',
  'main.js stderr': 'a scheduled run that failed; the settings say so',
  'main.js answer': 'the same',
  'main.js screen': 'the end of the /stats screen, when it could not be read',
  'main.js args': 'the arguments of a shell, and how many a run has',
  'main.js payload': 'its length, and the number of an OSC 9 command',
  'speech-ipc.js summary': 'why the program that sums up refused: its own words',
  'quit-question.js question': 'how many sessions it is about',
  'kept-screens.js answer': 'whether the pages were too late with their screens',
  'log-detail.js text': 'a line of trace(), whose callers are looked at too',
  'page-bundles.js stderr': 'of the program that builds the scripts',
  'main-stall.js text': 'made of the names of requests',
  'message-all.js text': 'how long the message is',
  'message-all.js screen': 'one word for what the prompt box was',
  'session-keep.js answer': 'the ID of a session, and why a file was not copied',
  'cli-status.js data': 'the ID of the session that the status file names',
};

test('no line of the log is made of what was typed or printed', () => {
  const found = new Set();
  const files = fs.readdirSync(ROOT).filter((name) => name.endsWith('.js'));
  for (const name of files) {
    const tree = acorn.parse(fs.readFileSync(path.join(ROOT, name), 'utf8'), { ecmaVersion: 'latest', allowHashBang: true, allowReturnOutsideFunction: true });
    const names = (node, use) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach((one) => names(one, use)); return; }
      if (node.type === 'Identifier') use(node.name);
      for (const [key, value] of Object.entries(node)) if (key !== 'type') names(value, use);
    };
    const walk = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(walk); return; }
      const { callee } = node;
      if (node.type === 'CallExpression' && callee.type === 'MemberExpression'
        && ((callee.object.name === 'log' && ['debug', 'info', 'warn', 'error'].includes(callee.property.name)) || (callee.object.name === 'logDetail' && callee.property.name === 'trace'))) {
        // err.message is the word for every error.
        names(node.arguments, (one) => { if (CONTENT.has(one) && one !== 'message') found.add(`${name} ${one}`); });
      }
      for (const [key, value] of Object.entries(node)) if (key !== 'type') walk(value);
    };
    walk(tree);
  }
  assert.ok(files.length > 100);
  assert.deepEqual([...found].filter((one) => !HARMLESS[one]), [], 'log its length, or say above why it is harmless');
  assert.deepEqual(Object.keys(HARMLESS).filter((one) => !found.has(one)), [], 'an exception that is gone leaves the list');
});
