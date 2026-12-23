'use strict';
// "Replace in the files of a folder" with real files and the real git: the list for it
// (workers/find-in-files.js), the thread that writes (workers/replace-in-files.js) and
// main's half (replace-in-files.js) with windows that the test plays.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { execFileSync } = require('child_process');

const { createFinder } = require('../workers/find-in-files');
const { createReplaceInFiles, cleanReplace } = require('../replace-in-files');
const { readForReplace, writeOver } = require('../replace-in-files-disk');
const { initRepo } = require('../test-support/git-repo');

const outer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-replace-')));
test.after(() => fs.rmSync(outer, { recursive: true, force: true }));
const posix = { skip: process.platform === 'win32' && 'no rights and links as here' };

function tree(name, files) {
  const root = path.join(outer, name);
  fs.mkdirSync(root, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}
const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd: root, stdio: 'pipe' });
function repo(name, files) {
  const root = tree(name, files);
  initRepo(root);
  git(root, 'add', '-f', '.');
  return root;
}
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8');
const names = (root) => fs.readdirSync(root).filter((name) => name !== '.git').sort();

/** The list a page would have: { files: [{ path, sum, matches, lines, editor }], done }. */
async function list(root, words, { limits, unsaved = [], ...switches } = {}) {
  const heard = [];
  const finder = createFinder({ post: (message) => heard.push(message), limits });
  await finder.find({ id: 1, root, words, replace: true, unsaved, ...switches });
  return { files: heard.filter(({ type }) => type === 'lines').flatMap(({ files }) => files), done: heard.find(({ type }) => type === 'done'), heard };
}

/** A window: texts are what it has typed and not saved. */
function createWindow(texts = {}) {
  const page = Object.assign(new EventEmitter(), { texts, isDestroyed: () => false, isCrashed: () => false, isLoading: () => false, asked: 0 });
  page.setMaxListeners(30);
  page.send = (_channel, what, token, data) => {
    page.asked += 1;
    if (page.deaf) return;
    let answer;
    if (what === 'texts') answer = Object.entries(page.texts).map(([filePath, text]) => ({ filePath, text }));
    else {
      answer = page.texts[data.filePath] === data.text && !page.refuses;
      if (answer) {
        let { text } = data;
        for (const { from, to, insert } of [...data.edits].reverse()) text = text.slice(0, from) + insert + text.slice(to);
        page.texts[data.filePath] = text;
      }
    }
    page.ipc['replace-in-editors-answer']({ sender: page }, token, answer);
  };
  return { webContents: page };
}

function main(windows = [createWindow()], options = {}) {
  const ipc = {};
  for (const { webContents } of windows) webContents.ipc = ipc;
  const part = createReplaceInFiles({ log: { warn() {}, error() {} }, windows: () => windows, ...options });
  part.registerIpc({ on: (name, fn) => { ipc[name] = fn; }, handle: (name, fn) => { ipc[name] = fn; } });
  const sender = windows[0].webContents;
  return {
    part, sender,
    replace: (root, words, by, files, switches) => ipc['replace-in-files']({ sender }, { id: 1, root, words, by, files, ...switches }),
    undo: (id) => ipc['replace-in-files-undo']({ sender }, id),
    stop: (id) => ipc['replace-in-files-stop']({ sender }, id),
  };
}
const states = ({ files }) => Object.fromEntries(files.map(({ path: file, state }) => [file, state]));

test('all of them, in tracked and new files, and Undo takes it back to the letter', async () => {
  const files = { 'src/a.js': '\uFEFFold Old\r\n  old\n', 'b.txt': 'old', '.gitignore': '*.log\n' };
  const root = repo('all', files);
  tree('all', { 'new.txt': 'old\n', 'x.log': 'old\n' });
  const found = await list(root, 'old');
  assert.deepEqual(found.files.map(({ path: file, matches }) => [file, matches]), [['b.txt', 1], ['src/a.js', 3], ['new.txt', 1]]);
  assert.deepEqual(found.heard.filter(({ type }) => type === 'names'), [], 'no names of files in this list');
  const app = main();
  const answer = await app.replace(root, 'old', 'newer', found.files);
  assert.deepEqual(states(answer), { 'b.txt': 'done', 'src/a.js': 'done', 'new.txt': 'done' });
  assert.deepEqual([read(root, 'src/a.js'), read(root, 'b.txt'), read(root, 'x.log')], ['\uFEFFnewer newer\r\n  newer\n', 'newer', 'old\n']);
  assert.deepEqual(answer.files.map(({ again }) => again.matches), [0, 0, 0]);
  assert.equal(answer.files.some((file) => 'undo' in file), false, 'the old texts stay in main');
  const back = await app.undo(answer.undo);
  assert.deepEqual([states(back), back.undo], [{ 'b.txt': 'done', 'src/a.js': 'done', 'new.txt': 'done' }, null]);
  assert.deepEqual([read(root, 'src/a.js'), read(root, 'b.txt'), read(root, 'new.txt')], [files['src/a.js'], 'old', 'old\n']);
  assert.match((await app.undo(answer.undo)).error, /cannot be taken back/);
  assert.deepEqual(names(root), ['.gitignore', 'b.txt', 'new.txt', 'src', 'x.log'], 'nothing is left beside them');
});

test('a file that a session wrote after the search is left alone, and has a new list', async () => {
  const root = tree('changed', { 'a.txt': 'old\n', 'b.txt': 'old\n', 'c.txt': 'old\n' });
  const found = await list(root, 'old');
  fs.writeFileSync(path.join(root, 'a.txt'), 'old and old\n');
  fs.rmSync(path.join(root, 'c.txt'));
  const app = main();
  const answer = await app.replace(root, 'old', 'new', found.files);
  assert.deepEqual(states(answer), { 'a.txt': 'changed', 'b.txt': 'done', 'c.txt': 'gone' });
  assert.equal(read(root, 'a.txt'), 'old and old\n');
  const { again } = answer.files.find(({ path: file }) => file === 'a.txt');
  assert.equal(again.matches, 2);
  assert.deepEqual(states(await app.replace(root, 'old', 'new', [again])), { 'a.txt': 'done' });
  assert.equal(read(root, 'a.txt'), 'new and new\n');
});

test('a file that is written between the look at it and the rename is left alone', () => {
  const root = tree('between', { 'a.txt': 'old' });
  const was = readForReplace(root, 'a.txt', 1000);
  fs.writeFileSync(path.join(root, 'a.txt'), 'by a session');
  assert.throws(() => writeOver(was, 'new'), { code: 'changed' });
  assert.deepEqual([read(root, 'a.txt'), names(root)], ['by a session', ['a.txt']]);
});

test('Undo leaves a file alone that was written since, and takes the others back', async () => {
  const root = tree('undo', { 'a.txt': 'old', 'b.txt': 'old' });
  const app = main();
  const { undo } = await app.replace(root, 'old', 'new', (await list(root, 'old')).files);
  fs.writeFileSync(path.join(root, 'a.txt'), 'new, and more');
  const back = await app.undo(undo);
  assert.deepEqual(states(back), { 'a.txt': 'changed', 'b.txt': 'done' });
  assert.deepEqual([read(root, 'a.txt'), read(root, 'b.txt')], ['new, and more', 'old']);
});

test('two replaces in a file are taken back one after the other', async () => {
  const root = tree('twice', { 'a.txt': 'one one' });
  const app = main();
  const [file] = (await list(root, 'one')).files;
  const first = await app.replace(root, 'one', 'two', [{ ...file, nth: 0 }]);
  assert.equal(read(root, 'a.txt'), 'two one');
  const second = await app.replace(root, 'one', 'two', [first.files[0].again]);
  assert.equal(read(root, 'a.txt'), 'two two');
  assert.deepEqual(states(await app.undo(first.undo)), { 'a.txt': 'changed' }, 'not over the later one');
  await app.undo(second.undo);
  assert.equal(read(root, 'a.txt'), 'two one');
});

test('binary, large, not UTF-8, ignored and linked files are not in the list, and are refused when named', async () => {
  const root = tree('left', { 'ok.txt': 'old', 'pic.dat': 'old\0', 'big.txt': 'old '.repeat(1000), 'node_modules/m/a.js': 'old', '.git/config': 'old' });
  fs.writeFileSync(path.join(root, 'latin.txt'), Buffer.from([0x6F, 0x6C, 0x64, 0xE9]));
  tree('elsewhere', { 'secret.txt': 'old' });
  const linked = process.platform !== 'win32';
  if (linked) {
    fs.symlinkSync(path.join(outer, 'elsewhere', 'secret.txt'), path.join(root, 'file-link.txt'));
    fs.symlinkSync(path.join(root, 'ok.txt'), path.join(root, 'inner-link.txt'));
    fs.symlinkSync(path.join(outer, 'elsewhere'), path.join(root, 'folder-link'));
  }
  const found = await list(root, 'old', { limits: { fileBytes: 2000 } });
  assert.deepEqual(found.files.map(({ path: file }) => file), ['ok.txt']);
  assert.deepEqual([found.done.large, found.done.odd], [1, 1], 'and it is said of the two that could have it');
  const named = ['pic.dat', 'latin.txt', '../elsewhere/secret.txt', '.git/config', 'none.txt', ...(linked ? ['file-link.txt', 'inner-link.txt', 'folder-link/secret.txt'] : [])];
  const answer = await main().replace(root, 'old', 'new', named.map((file) => ({ path: file, sum: 'x' })));
  assert.deepEqual(states(answer), {
    'pic.dat': 'binary', 'latin.txt': 'encoding', '../elsewhere/secret.txt': 'outside', '.git/config': 'outside', 'none.txt': 'gone',
    ...(linked ? { 'file-link.txt': 'outside', 'inner-link.txt': 'outside', 'folder-link/secret.txt': 'outside' } : {}),
  });
  assert.equal(fs.readFileSync(path.join(outer, 'elsewhere', 'secret.txt'), 'utf8'), 'old');
});

test('the rights of a file stay, a protected one is not replaced, and a second name of it keeps the old text', posix, async () => {
  const root = tree('rights', { 'run.sh': 'old', 'hard.txt': 'old', 'locked.txt': 'old' });
  fs.chmodSync(path.join(root, 'run.sh'), 0o775);
  tree('second', {});
  fs.linkSync(path.join(root, 'hard.txt'), path.join(outer, 'second', 'name.txt'));
  fs.chmodSync(path.join(root, 'locked.txt'), 0o444);
  const answer = await main().replace(root, 'old', 'new', (await list(root, 'old')).files);
  assert.equal(fs.statSync(path.join(root, 'run.sh')).mode & 0o777, 0o775);
  assert.deepEqual([read(root, 'run.sh'), read(root, 'hard.txt'), fs.readFileSync(path.join(outer, 'second', 'name.txt'), 'utf8')], ['new', 'new', 'old']);
  // Nothing is protected from root.
  if (process.getuid() !== 0) assert.deepEqual([states(answer)['locked.txt'], read(root, 'locked.txt')], ['protected', 'old']);
});

test('text that is not saved: listed from the editor, changed there, taken back there; the disk stays', async () => {
  const root = tree('editor', { 'a.txt': 'disk old\r\n', 'b.txt': 'old' });
  const file = path.join(root, 'a.txt');
  const windows = [createWindow(), createWindow({ [file]: 'typed old, old\n' })];
  const app = main(windows);
  const unsaved = await app.part.unsavedTexts();
  assert.deepEqual(unsaved, [{ filePath: file, text: 'typed old, old\n' }], 'nothing that a thread cannot be given');
  const found = await list(root, 'old', { unsaved });
  assert.deepEqual(found.files.map(({ path: one, matches, editor }) => [one, matches, editor]), [['a.txt', 2, true], ['b.txt', 1, undefined]]);
  const answer = await app.replace(root, 'old', 'new', found.files);
  assert.deepEqual(states(answer), { 'a.txt': 'done', 'b.txt': 'done' });
  assert.deepEqual([windows[1].webContents.texts[file], read(root, 'a.txt'), read(root, 'b.txt')], ['typed new, new\n', 'disk old\r\n', 'new']);
  await app.undo(answer.undo);
  assert.deepEqual([windows[1].webContents.texts[file], read(root, 'b.txt')], ['typed old, old\n', 'old']);
});

test('text that was typed after the search, in two editors, or in an editor that refuses, is left alone', async () => {
  const root = tree('typed', { 'a.txt': 'old' });
  const file = path.join(root, 'a.txt');
  const { files } = await list(root, 'old');
  const windows = [createWindow(), createWindow({ [file]: 'old, typed' })];
  const app = main(windows);
  const answer = await app.replace(root, 'old', 'new', files);
  assert.deepEqual([states(answer), read(root, 'a.txt'), answer.undo], [{ 'a.txt': 'changed' }, 'old', null]);
  windows[1].webContents.refuses = true;
  assert.deepEqual(states(await app.replace(root, 'old', 'new', [answer.files[0].again])), { 'a.txt': 'changed' });
  windows[0].webContents.texts[file] = 'another old';
  assert.deepEqual(states(await app.replace(root, 'old', 'new', files)), { 'a.txt': 'several' });
  assert.equal(read(root, 'a.txt'), 'old');
});

test('a window that does not answer stops it before the first file', async () => {
  const root = tree('deaf', { 'a.txt': 'old' });
  const windows = [createWindow(), createWindow()];
  windows[1].webContents.deaf = true;
  const answer = await main(windows, { windowMs: 20 }).replace(root, 'old', 'new', (await list(root, 'old')).files);
  assert.match(answer.error, /does not answer/);
  assert.equal(read(root, 'a.txt'), 'old');
});

test('what a replace puts in is listed again when it has the words; the same text is no change', async () => {
  const root = tree('again', { 'a.txt': 'foo foo\nfoo' });
  const app = main();
  const { files } = await list(root, 'foo');
  const answer = await app.replace(root, 'foo', 'foobar', [{ ...files[0], nth: 0 }]);
  assert.deepEqual(answer.files[0].again.lines.map(({ line, column, nth }) => [line, column, nth]), [[1, 1, 0], [1, 8, 1], [2, 1, 2]]);
  const same = await app.replace(root, 'foo', 'foo', [answer.files[0].again]);
  assert.deepEqual([states(same), same.undo], [{ 'a.txt': 'same' }, null]);
});

test('matches over the limit of the list are counted, and replaced with the others', async () => {
  const root = tree('many', { 'a.txt': 'old\n'.repeat(30), 'b.txt': 'old\n'.repeat(5) });
  const found = await list(root, 'old', { limits: { linesPerFile: 10, lines: 12 } });
  assert.deepEqual(found.files.map(({ matches, lines, cut }) => [matches, lines.length, cut]), [[30, 10, true], [5, 2, true]]);
  assert.deepEqual(found.done.limits, ['lines']);
  const answer = await main().replace(root, 'old', 'new', found.files);
  assert.deepEqual(answer.files.map(({ count }) => count), [30, 5]);
  assert.equal(read(root, 'a.txt') + read(root, 'b.txt'), 'new\n'.repeat(35));
});

test('an expression: git is not asked, and $1 is filled in', async () => {
  const root = repo('regex', { 'a.js': 'require("fs"); require("path");\r\n', 'b.js': 'none' });
  const found = await list(root, 'require\\("(\\w+)"\\)', { regex: true });
  assert.deepEqual(found.files[0].lines.map(({ groups }) => groups[1]), ['fs', 'path']);
  await main().replace(root, 'require\\("(\\w+)"\\)', "from('$1')", found.files, { regex: true });
  assert.equal(read(root, 'a.js'), "from('fs'); from('path');\r\n");
  assert.match((await list(root, '(', { regex: true })).done.error, /Unterminated group/);
});

test('an expression without end runs in the thread only, and is stopped', async () => {
  const root = tree('forever', { 'a.txt': 'old', 'b.txt': `${'a'.repeat(40)}!`, 'c.txt': 'old' });
  const files = ['a.txt', 'b.txt', 'c.txt'].map((file) => ({ path: file, sum: require('../replace-in-files-match').sumOf(fs.readFileSync(path.join(root, file))) }));
  const app = main(undefined, { stopMs: 50, fileMs: 60000 });
  let ticks = 0;
  const beat = setInterval(() => { ticks += 1; }, 10);
  const running = app.replace(root, 'old|^(a+)+$', 'new', files, { regex: true });
  // By its time, and not by its text: Windows renames nothing over a file that is being read.
  const first = path.join(root, 'a.txt');
  const was = fs.statSync(first).mtimeMs;
  let ended = null;
  running.then((answer) => { ended = answer; }, (err) => { ended = err; });
  while (fs.statSync(first, { throwIfNoEntry: false })?.mtimeMs === was && !ended) await new Promise((resolve) => setTimeout(resolve, 50));
  if (ended) { clearInterval(beat); assert.fail(`it ended before it was stopped: ${ended.message || JSON.stringify(ended)}`); }
  const before = ticks;
  // However busy the computer is: with the expression in this thread there would be no tick at all.
  while (ticks - before <= 3) await new Promise((resolve) => setTimeout(resolve, 10));
  app.stop(1);
  const answer = await running;
  clearInterval(beat);
  assert.deepEqual([states(answer), answer.stopped, answer.left, read(root, 'c.txt')], [{ 'a.txt': 'done' }, true, 2, 'old']);
  await app.undo(answer.undo);
  assert.equal(read(root, 'a.txt'), 'old', 'what was done can be taken back');

  const late = await main(undefined, { fileMs: 300 }).replace(root, '^(a+)+$', 'new', files.slice(1, 2), { regex: true });
  assert.match(late.error, /too long/);
});

test('a file that was made a moment ago is in the list, which a search takes from the one before', async () => {
  const root = tree('fresh', { 'a.txt': 'old' });
  const heard = [];
  const finder = createFinder({ post: (message) => heard.push(message) });
  await finder.find({ id: 1, root, words: 'old' });
  tree('fresh', { 'b.txt': 'old' });
  heard.length = 0;
  await finder.find({ id: 2, root, words: 'old', replace: true });
  assert.deepEqual(heard.filter(({ type }) => type === 'lines').flatMap(({ files }) => files.map((file) => file.path)), ['a.txt', 'b.txt']);
});

test('what cannot be written stays, is named, and can be tried again', posix, async () => {
  const root = tree('failing', { 'a.txt': 'old' });
  const { full, stat } = readForReplace(root, 'a.txt', 100);
  const taken = path.join(root, `.a.txt.${process.pid}-0.tmp`);
  fs.writeFileSync(taken, 'of somebody');
  assert.throws(() => writeOver({ full, stat }, 'new'), { code: 'failed' });
  assert.deepEqual([read(root, 'a.txt'), fs.readFileSync(taken, 'utf8')], ['old', 'of somebody'], 'a file that is there is not ours');
});

test('a page that is gone takes its undo along, and what is no request is none', async () => {
  const root = tree('gone', { 'a.txt': 'old' });
  const app = main();
  const { undo } = await app.replace(root, 'old', 'new', (await list(root, 'old')).files);
  app.sender.emit('did-navigate');
  assert.match((await app.undo(undo)).error, /cannot be taken back/);
  assert.equal(app.sender.listenerCount('destroyed'), 0);
  const good = { id: 1, root, words: 'x', by: '', files: [{ path: 'a', sum: 's' }] };
  assert.ok(cleanReplace(good));
  for (const wrong of [null, { ...good, by: 'a\nb' }, { ...good, by: 1 }, { ...good, files: [] }, { ...good, files: [{ path: 1, sum: 's' }] }, { ...good, files: [{ path: 'a' }] }, { ...good, files: [{ path: 'a', sum: 's', nth: 'x' }] }, { ...good, root: 'x' }]) {
    assert.equal(cleanReplace(wrong), null);
  }
});

test('an expression never cuts a letter that takes two places', async () => {
  const root = tree('halves', { 'a.txt': 'a😀b\n', 'b.txt': '-😀\n' });
  const app = main();
  const found = await list(root, 'a.', { regex: true });
  await app.replace(root, 'a.', '[$&]', found.files, { regex: true });
  assert.equal(read(root, 'a.txt'), '[a😀]b\n');
  // "\-" is no expression with the flag u, so this one sees halves.
  const half = await list(root, '\\-.', { regex: true });
  const answer = await app.replace(root, '\\-.', '$&x', half.files, { regex: true });
  assert.deepEqual([states(answer), read(root, 'b.txt')], [{ 'b.txt': 'halved' }, '-😀\n']);
});

test('a file is written only when its new list is made: an expression can take forever on the new text', async () => {
  const root = tree('order', { 'a.txt': 'old\n' });
  const found = await list(root, 'old');
  const posted = [];
  const order = [];
  const { createReplacer } = require('../workers/replace-in-files');
  const { exec } = RegExp.prototype;
  const replacer = createReplacer({ post: (message) => posted.push(message), write: () => order.push('write') });
  RegExp.prototype.exec = function (text) { if (text === 'new') order.push('list'); return exec.call(this, text); };
  try { await replacer.replace({ root, words: 'old', by: 'new', files: found.files }); } finally { RegExp.prototype.exec = exec; }
  assert.deepEqual([order, posted.map(({ type, state }) => state || type)], [['list', 'write'], ['writing', 'done', 'done']]);
});

test('Stop while the windows are still asked: no file is written', async () => {
  const root = tree('early', { 'a.txt': 'old' });
  const { files } = await list(root, 'old');
  const win = createWindow();
  win.webContents.deaf = true;
  const app = main([win], { windowMs: 60000 });
  const answer = app.replace(root, 'old', 'new', files);
  app.stop(1);
  win.webContents.ipc['replace-in-editors-answer']({ sender: win.webContents }, 1, []);
  const { files: none, stopped, left } = await answer;
  assert.deepEqual([none, stopped, left, read(root, 'a.txt')], [[], true, 1, 'old']);
});

test('an Undo that could not begin can be tried again', async () => {
  const root = tree('later', { 'a.txt': 'old' });
  const win = createWindow();
  const app = main([win], { windowMs: 20 });
  const { undo } = await app.replace(root, 'old', 'new', (await list(root, 'old')).files);
  win.webContents.deaf = true;
  const failed = await app.undo(undo);
  assert.match(failed.error, /does not answer/);
  assert.equal(failed.undo, undo);
  win.webContents.deaf = false;
  assert.deepEqual([states(await app.undo(undo)), read(root, 'a.txt')], [{ 'a.txt': 'done' }, 'old']);
});

test('typed text counts too when the file is reached through a folder that became a link', posix, async () => {
  const root = repo('linked', { 'a/x.txt': 'old\n', 'b/x.txt': 'old\n' });
  fs.rmSync(path.join(root, 'a'), { recursive: true });
  fs.symlinkSync('b', path.join(root, 'a'));
  const file = path.join(root, 'b', 'x.txt');
  const win = createWindow({ [file]: 'typed old\n' });
  const found = await list(root, 'old', { unsaved: [{ filePath: file, text: 'typed old\n' }] });
  assert.ok(found.files.length && found.files.every(({ editor }) => editor));
  await main([win]).replace(root, 'old', 'new', found.files);
  assert.deepEqual([win.webContents.texts[file], read(root, 'b/x.txt')], ['typed new\n', 'old\n']);
});
