'use strict';
// file-by-hand.js, main's side of making, renaming, moving, copying in and
// binning files in a project, on real files; and the names of public/file-names.js.
// The page's side runs in the real app: scripts/smoke/by-hand.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { doByHand } = require('../file-by-hand');
const { nameProblem } = require('../public/file-names');

const top = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-by-hand-')));
test.after(() => fs.rmSync(top, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

let projects = 0;
/** A project of its own with these files ({ path: text }, a path that ends in / is a folder), and `outside` next to it. */
function project(files = {}) {
  const dir = path.join(top, String(++projects));
  const root = path.join(dir, 'project');
  const outside = path.join(dir, 'outside');
  for (const folder of [root, outside]) fs.mkdirSync(folder, { recursive: true });
  const at = (...rel) => path.join(root, ...rel);
  for (const [rel, text] of Object.entries(files)) {
    if (rel.endsWith('/')) { fs.mkdirSync(at(rel), { recursive: true }); continue; }
    fs.mkdirSync(path.dirname(at(rel)), { recursive: true });
    fs.writeFileSync(at(rel), text);
  }
  const binned = [];
  const shell = { trashItem: async (file) => { binned.push(file); fs.rmSync(file, { recursive: true }); } };
  return {
    root, outside, at, binned, shell,
    act: (rel, action, value, more) => doByHand(root, rel, action, value, { shell, ...more }),
    read: (...rel) => fs.readFileSync(at(...rel), 'utf8'),
    list: (rel = '') => fs.readdirSync(at(rel)).sort(),
  };
}
const refused = (code, message = /./) => (err) => { assert.equal(err.code, code, err.message); assert.match(err.message, message); return true; };

/** A link, or null where the system does not allow one. */
function link(target, file, type) {
  try { fs.symlinkSync(target, file, type === 'dir' && process.platform === 'win32' ? 'junction' : type); return file; } catch (err) {
    if (err.code === 'EPERM') return null;
    throw err;
  }
}

const NAMES = ['two words.md', 'Größe Übersicht.txt', 'cafe\u0301.txt', '🚢 harbor.md', '日本語.md', "it's $HOME & (1).txt", '.env', '-rf'];

test('names with spaces, umlauts and emoji: made, renamed, moved, put back, copied in and binned', async () => {
  for (const name of NAMES) {
    const p = project({ 'folder/': '' });
    const made = await p.act('', 'create-file', name);
    assert.equal(made.relativePath, name);
    fs.writeFileSync(p.at(name), name);

    const moved = await p.act(name, 'move', { folder: 'folder' });
    assert.equal(moved.newRelativePath, path.join('folder', name));
    assert.equal(moved.newFilePath, p.at('folder', name));
    const renamed = await p.act(moved.newRelativePath, 'rename', `x ${name}`);
    const back = await p.act(renamed.newRelativePath, 'put-back', { to: renamed.relativePath, id: renamed.id });
    await p.act(back.newRelativePath, 'put-back', { to: moved.relativePath, id: moved.id });
    assert.equal(p.read(name), name);
    assert.deepEqual(p.list('folder'), []);

    fs.writeFileSync(path.join(p.outside, name), 'from outside');
    const { copied } = await p.act('folder', 'copy-in', { sources: [path.join(p.outside, name)] });
    assert.deepEqual(copied, [path.join('folder', name)]);
    assert.equal(p.read('folder', name), 'from outside');

    const { id } = await p.act(name, 'look');
    await p.act(name, 'trash', id);
    assert.deepEqual(p.binned, [p.at(name)]);
  }
});

test('a path of 260 characters and more', async () => {
  const deep = Array.from({ length: 6 }, (_, i) => `${i} ${'ü'.repeat(58)}`).join(path.sep);
  const p = project({ [`${deep}/a.md`]: 'text', 'there/': '' });
  assert.ok(p.at(deep, 'a.md').length > 380);
  const file = path.join(deep, 'a.md');
  const renamed = await p.act(file, 'rename', `${'b'.repeat(100)}.md`);
  const moved = await p.act(renamed.newRelativePath, 'move', { folder: '' });
  await p.act(moved.newRelativePath, 'put-back', { to: file, id: moved.id });
  await p.act(deep, 'create-folder', 'new 🚢');
  await p.act(path.join(deep, 'new 🚢'), 'create-file', 'b.md');
  await p.act('there', 'copy-in', { sources: [p.at(deep.split(path.sep)[0])] });
  assert.equal(p.read('there', deep, 'a.md'), 'text');
  assert.deepEqual(p.list(path.join('there', deep)), ['a.md', 'new 🚢']);
  const found = await p.act(deep.split(path.sep)[0], 'look');
  assert.deepEqual([found.files, found.folders], [2, 6]);

  await assert.rejects(p.act('', 'create-file', 'x'.repeat(256)), refused('name', /too long/));
});

test('nothing is put over what is there', async () => {
  const p = project({ 'a.md': 'a', 'b.md': 'b', 'docs/a.md': 'other', 'docs/sub/': '', 'sub/x': '' });
  await assert.rejects(p.act('a.md', 'rename', 'b.md'), refused('taken', /“b\.md” is already there/));
  await assert.rejects(p.act('a.md', 'move', { folder: 'docs' }), refused('taken'));
  // On Linux a rename would replace an empty folder without a word.
  await assert.rejects(p.act('sub', 'move', { folder: 'docs' }), refused('taken'));
  await assert.rejects(p.act('', 'create-file', 'a.md'), refused('taken'));
  await assert.rejects(p.act('', 'create-folder', 'docs'), refused('taken'));
  assert.deepEqual([p.read('a.md'), p.read('b.md'), p.read('docs', 'a.md')], ['a', 'b', 'other']);

  const source = path.join(p.outside, 'a.md');
  fs.writeFileSync(source, 'new');
  assert.deepEqual((await p.act('docs', 'copy-in', { sources: [source] })).taken, [source]);
  assert.equal(p.read('docs', 'a.md'), 'other');

  // The user chose to have both.
  assert.deepEqual((await p.act('docs', 'copy-in', { sources: [source], keepBoth: true })).copied, [path.join('docs', 'a (2).md')]);
  assert.equal((await p.act('a.md', 'move', { folder: 'docs', keepBoth: true })).newRelativePath, path.join('docs', 'a (3).md'));
  assert.equal((await p.act('sub', 'move', { folder: 'docs', keepBoth: true })).newRelativePath, path.join('docs', 'sub (2)'));
  assert.equal(p.read('docs', 'a.md'), 'other');
});

test('a link that leads nowhere holds its name too', async (t) => {
  const p = project({ 'a.md': 'a' });
  if (!link(p.at('nowhere'), p.at('b.md'))) return t.skip('no links here');
  await assert.rejects(p.act('a.md', 'rename', 'b.md'), refused('taken'));
  await assert.rejects(p.act('', 'create-file', 'b.md'), refused('taken'));
  const source = path.join(p.outside, 'b.md');
  fs.writeFileSync(source, 'b');
  assert.deepEqual((await p.act('', 'copy-in', { sources: [source] })).taken, [source]);
  assert.equal(fs.existsSync(p.at('nowhere')), false);
});

test('nothing leaves the project, also not through a link', async (t) => {
  const p = project({ 'a.md': 'a', 'docs/': '' });
  const secret = path.join(p.outside, 'secret.txt');
  fs.writeFileSync(secret, 'secret');
  const out = path.join('..', 'outside');
  for (const call of [
    ['a.md', 'move', { folder: out }], ['a.md', 'move', { folder: p.outside }], ['a.md', 'rename', path.join(out, 'a.md')], ['a.md', 'rename', '..'],
    [out, 'create-file', 'x'], [out, 'create-folder', 'x'], [out, 'copy-in', { sources: [p.at('a.md')] }],
    [path.join(out, 'secret.txt'), 'rename', 'x'], [path.join(out, 'secret.txt'), 'move', { folder: '' }], [path.join(out, 'secret.txt'), 'look'],
    ['a.md', 'put-back', { to: path.join(out, 'a.md'), id: (await p.act('a.md', 'look')).id }],
    ['', 'rename', 'x'], ['.', 'move', { folder: 'docs' }], ['', 'trash', 'x'],
  ]) await assert.rejects(p.act(...call), undefined, JSON.stringify(call));

  if (!link(p.outside, p.at('door'), 'dir')) return t.skip('no links here');
  await assert.rejects(p.act('a.md', 'move', { folder: 'door' }), /outside the project/);
  await assert.rejects(p.act('door', 'create-file', 'x'), /outside the project/);
  await assert.rejects(p.act('door', 'copy-in', { sources: [p.at('a.md')] }), /outside the project/);
  await assert.rejects(p.act(path.join('door', 'secret.txt'), 'move', { folder: '' }), /outside the project/);
  assert.deepEqual(fs.readdirSync(p.outside), ['secret.txt']);

  // The link itself is an item of the project, and what it leads to is not touched or counted.
  await p.act('door', 'move', { folder: 'docs' });
  const found = await p.act(path.join('docs', 'door'), 'look');
  assert.deepEqual([found.isFolder, found.files], [false, 0]);
  await p.act('docs', 'look').then(({ files }) => assert.equal(files, 1));
});

test('a folder does not go into itself, and a move to where it is does nothing', async () => {
  const p = project({ 'a/b/c.md': '', 'ab/': '' });
  await assert.rejects(p.act('a', 'move', { folder: 'a' }), /into itself/);
  await assert.rejects(p.act('a', 'move', { folder: path.join('a', 'b') }), /into itself/);
  await assert.rejects(p.act('a', 'move', { folder: path.join('a', 'b', 'c.md') }), /not a folder/);
  assert.equal((await p.act('a', 'move', { folder: '' })).cancelled, true);
  assert.equal((await p.act('a', 'move', { folder: 'ab' })).newRelativePath, path.join('ab', 'a'), 'a name that starts the same is another folder');
  const own = await p.act(path.join('ab', 'a'), 'copy-in', { sources: [p.at('ab')] });
  assert.match(own.errors.join(), /into itself/);
});

test('what is gone meanwhile is said, and nothing else is touched', async () => {
  const p = project({ 'a.md': 'a', 'docs/x': '' });
  const seen = await p.act('a.md', 'look');
  const moved = await p.act('a.md', 'move', { folder: 'docs' });
  await assert.rejects(p.act('a.md', 'rename', 'b.md'), refused('gone', /“a\.md” is not there any more/));
  await assert.rejects(p.act('a.md', 'trash', seen.id), refused('gone'));

  // A session put another file there: that one is not taken back, nor binned.
  fs.renameSync(p.at('docs', 'a.md'), p.at('kept.md'));
  fs.writeFileSync(p.at('docs', 'a.md'), 'another');
  await assert.rejects(p.act(moved.newRelativePath, 'put-back', { to: 'a.md', id: moved.id }), refused('changed'));
  await assert.rejects(p.act(moved.newRelativePath, 'trash', seen.id), refused('changed'));
  assert.deepEqual(p.binned, []);
  assert.equal(p.read('docs', 'a.md'), 'another');

  fs.rmSync(p.at('docs'), { recursive: true });
  for (const call of [['kept.md', 'move', { folder: 'docs' }], ['docs', 'create-file', 'x'], ['docs', 'create-folder', 'x'], ['docs', 'copy-in', { sources: [p.at('kept.md')] }]]) {
    await assert.rejects(p.act(...call), refused('gone', /“docs” is not there any more/), call[1]);
  }
  assert.deepEqual(p.list(), ['kept.md']);
});

test('taking back waits for a free place', async () => {
  const p = project({ 'a.md': 'mine' });
  const { newRelativePath, id } = await p.act('a.md', 'rename', 'b.md');
  fs.writeFileSync(p.at('a.md'), 'a session');
  await assert.rejects(p.act(newRelativePath, 'put-back', { to: 'a.md', id }), refused('taken'));
  assert.deepEqual([p.read('a.md'), p.read('b.md')], ['a session', 'mine']);
  fs.unlinkSync(p.at('a.md'));
  await p.act(newRelativePath, 'put-back', { to: 'a.md', id });
  assert.equal(p.read('a.md'), 'mine');
});

test('the recycle bin: only after a look, and a refusal says that all is still there', async () => {
  const p = project({ 'docs/a': '', 'docs/deep/b': '', 'docs/deep/c': '' });
  const { isFolder, files, folders, more, id } = await p.act('docs', 'look');
  assert.deepEqual({ isFolder, files, folders, more }, { isFolder: true, files: 3, folders: 1, more: false });
  await assert.rejects(p.act('docs', 'trash'), /Nobody was asked/);
  // What Electron says on Windows of a folder with a file in use, and of a file another program holds.
  for (const text of ['Failed to perform delete operation', 'Operation was aborted']) {
    p.shell.trashItem = async () => { throw new Error(text); };
    await assert.rejects(p.act('docs', 'trash', id), refused('failed', /could not be moved.*still where it was\. Another program may have it open/));
  }
  assert.equal(p.list('docs').length, 2);
});

test('folders come in whole, links in them stay out, and one that fails does not stop the others', async () => {
  const p = project({ 'in/': '' });
  const from = (...rel) => path.join(p.outside, ...rel);
  fs.mkdirSync(from('box', 'empty'), { recursive: true });
  fs.writeFileSync(from('box', 'a.md'), 'a');
  fs.writeFileSync(from('b.md'), 'b');
  const linked = link(from('b.md'), from('box', 'link'));
  const answer = await p.act('in', 'copy-in', { sources: [from('gone.md'), from('box'), from('b.md'), from('b.md'), 'relative.md'] });
  assert.deepEqual(answer.copied, [path.join('in', 'box'), path.join('in', 'b.md')]);
  assert.deepEqual(answer.errors, ['“gone.md” is not there any more.']);
  assert.equal(answer.leftOut, linked ? 1 : 0);
  assert.deepEqual(p.list(path.join('in', 'box')), ['a.md', 'empty']);
  assert.equal(fs.readFileSync(from('b.md'), 'utf8'), 'b', 'the source stays');
});

test('a system that refuses is said in plain words, and an action nobody knows is refused', async (t) => {
  const p = project({ 'a.md': '' });
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(new Error('EBUSY: resource busy'), { code: 'EBUSY' }); });
  const began = performance.now();
  await assert.rejects(p.act('a.md', 'rename', 'b.md'), refused('EBUSY', /“a\.md”: another program has it open\./));
  assert.ok(performance.now() - began < 5000, 'somebody waits for this answer');
  for (const action of ['toString', '__proto__', 'delete', undefined]) await assert.rejects(p.act('a.md', action), /Unknown file action/);
});

test('which names are refused, and which only until the next letter', () => {
  const said = (name, platform) => { const found = nameProblem(name, platform); return found && [found.text, !!found.soon]; };
  for (const name of [...NAMES, 'aux2', 'console.md', 'a.b.c', 'com', 'com10', ' x']) assert.equal(said(name, 'win32'), null, name);
  for (const name of ['CON', 'aux.txt', 'nul.tar.gz', 'Com1', 'lpt9.md', 'com\u00b9', 'CONOUT$', 'aux .txt']) {
    assert.match(said(name, 'win32')[0], /keeps the name/, name);
    assert.equal(said(name, 'linux'), null, name);
  }
  for (const char of '<>:"|?*') {
    assert.deepEqual(said(`a${char}b`, 'win32'), [`Windows does not allow ${char} in a name.`, false]);
    assert.equal(said(`a${char}b`, 'darwin'), null);
  }
  assert.deepEqual(said('notes.', 'win32'), ['On Windows a name cannot end with a dot or a space.', true]);
  assert.equal(said('notes.', 'linux'), null);
  for (const name of ['', '  ', '.', '..', 'a/b', 'a\\b', 'a\nb', 'a\0b', undefined]) assert.ok(said(name, 'linux'), JSON.stringify(name));
  assert.equal(said('ü'.repeat(255), 'win32'), null);
  assert.match(said('ü'.repeat(128), 'linux')[0], /too long/);
  assert.match(said('a'.repeat(256), 'win32')[0], /too long/);
});

test('main refuses a name that Windows does not take before it touches the disk', async () => {
  const p = project({ 'a.md': '' });
  await assert.rejects(p.act('a.md', 'rename', 'nul', { platform: 'win32' }), refused('name'));
  await assert.rejects(p.act('', 'create-file', 'a:b', { platform: 'win32' }), refused('name'));
  await assert.rejects(p.act('', 'create-folder', 'x.', { platform: 'win32' }), refused('name'));
  assert.deepEqual(p.list(), ['a.md']);
});

test('another file with the number of a deleted one is not binned or taken back', async (t) => {
  // ext4 gives the number of a deleted file to the next one.
  const p = project({ 'a.md': 'mine', 'docs/': '' });
  const { newRelativePath, id } = await p.act('a.md', 'move', { folder: 'docs' });
  const file = p.at(newRelativePath);
  const { ino } = fs.lstatSync(file);
  await new Promise((resolve) => setTimeout(resolve, 50)); // the clock of the disk is coarse
  fs.unlinkSync(file);
  fs.writeFileSync(file, 'a session');
  if (fs.lstatSync(file).ino !== ino) return t.skip('this disk gives a new number');
  await assert.rejects(p.act(newRelativePath, 'trash', id), refused('changed'));
  await assert.rejects(p.act(newRelativePath, 'put-back', { to: 'a.md', id }), refused('changed'));
  assert.deepEqual([p.binned, p.read(newRelativePath)], [[], 'a session']);
});

test('a recycle bin that says yes and takes nothing is no success', async () => {
  const p = project({ 'a.md': 'a' });
  const { id } = await p.act('a.md', 'look');
  await assert.rejects(p.act('a.md', 'trash', id, { shell: { trashItem: async () => {} } }), refused('failed', /still where it was/));
  // Something new of the same name is another item: the old one did go.
  const shell = { trashItem: async (file) => { fs.renameSync(file, path.join(p.outside, 'a.md')); fs.writeFileSync(file, 'new'); } };
  assert.equal((await p.act('a.md', 'trash', id, { shell })).filePath, p.at('a.md'));
});

test('on Windows an item with a dot or space at the end of its path does not go to the bin: its neighbor would', async () => {
  const p = project({ 'notes.': 'a', notes: 'b', 'docs./a.md': 'c' });
  for (const rel of ['notes.', path.join('docs.', 'a.md')]) {
    const { id } = await p.act(rel, 'look');
    await assert.rejects(p.act(rel, 'trash', id, { platform: 'win32' }), refused('name', /ends with a dot or a space/), rel);
    assert.deepEqual(p.binned, []);
  }
  await p.act('notes.', 'trash', (await p.act('notes.', 'look')).id, { platform: 'linux' });
  assert.deepEqual(p.binned, [p.at('notes.')]);
});

test('a folder does not go into itself under another spelling of its path, and a whole disk not at all', async (t) => {
  const p = project({ 'in/x.md': 'x' });
  // What only lists where it would go: a copy without end stops at once.
  t.mock.method(fs.promises, 'mkdir', (dir) => { throw Object.assign(new Error(`it began to copy to ${dir}`), { code: 'TEST', path: dir }); });
  assert.match((await p.act('in', 'copy-in', { sources: [path.parse(p.root).root] })).errors.join(), /whole disk/);

  // A drive letter of its own (subst) or a short name: the system says another path than the project has.
  const other = link(path.dirname(p.root), path.join(p.outside, 'S'), 'dir');
  if (!other) return t.skip('no links here');
  const { realpath } = fs.promises;
  t.mock.method(fs.promises, 'realpath', async (file) => (file === p.root ? path.join(other, 'project') : realpath(file)));
  assert.match((await p.act('in', 'copy-in', { sources: [p.root] })).errors.join(), /into itself/);
});

test('nor when only the system knows what a drive letter stands for', async (t) => {
  // S: is a folder inside the one that is copied: the way up from S: ends below it.
  const p = project({ 'in/x.md': 'x' });
  t.mock.method(fs.promises, 'mkdir', (dir) => { throw Object.assign(new Error(`it began to copy to ${dir}`), { code: 'TEST', path: dir }); });
  const elsewhere = path.join(p.outside, 'S');
  fs.mkdirSync(elsewhere);
  const { realpathSync } = fs;
  let says = () => p.at('in');
  t.mock.method(realpathSync, 'native', () => says());
  t.mock.method(fs, 'realpathSync', (file) => (file === p.root ? elsewhere : realpathSync(file)));
  assert.match((await p.act('', 'copy-in', { sources: [p.root] })).errors.join(), /into itself/);
  // A drive that does not say it, and a folder above that may not be looked at: the copy begins.
  says = () => { throw Object.assign(new Error('no'), { code: 'EISDIR' }); };
  const { lstatSync } = fs;
  t.mock.method(fs, 'lstatSync', (file, ...rest) => {
    if (file === top) throw Object.assign(new Error('no'), { code: 'EPERM', path: file });
    return lstatSync(file, ...rest);
  });
  assert.match((await p.act('', 'copy-in', { sources: [p.root] })).errors.join(), /it began to copy/);
});

test('two renames are taken back also when a name was that of a file that had just gone', async (t) => {
  // NTFS gives the name's new file the time of the old one, for 15 seconds.
  const p = project({ 'c.md': 'old' });
  await new Promise((resolve) => setTimeout(resolve, 50));
  fs.writeFileSync(p.at('a.md'), 'mine');
  const time = (rel) => fs.lstatSync(p.at(rel), { bigint: true }).birthtimeNs;
  const born = time('a.md');
  const first = await p.act('a.md', 'rename', 'b.md');
  fs.unlinkSync(p.at('c.md'));
  const second = await p.act('b.md', 'rename', 'c.md');
  if (time('c.md') === born) return t.skip('this disk keeps the time with the file');
  assert.equal(second.id, first.id);
});

test('a copy that breaks off names the file, and says that a part is there', async (t) => {
  const p = project({ 'in/': '' });
  const box = path.join(p.outside, 'box');
  fs.mkdirSync(path.join(box, 'deep'), { recursive: true });
  fs.writeFileSync(path.join(box, 'deep', 'locked.db'), 'x');
  const { copyFile } = fs.promises;
  let code = 'EBUSY';
  t.mock.method(fs.promises, 'copyFile', async (from, to, mode) => {
    if (path.basename(from) === 'locked.db') throw Object.assign(new Error(code), { code, path: from, dest: to });
    return copyFile(from, to, mode);
  });
  const { copied, errors } = await p.act('in', 'copy-in', { sources: [box] });
  assert.deepEqual(copied, []);
  assert.deepEqual(errors, [`“${path.join('box', 'deep', 'locked.db')}”: another program has it open. Only a part of the folder was copied.`]);
  code = 'ENOENT'; // a file that went while its folder was copied: the folder is still there
  assert.match((await p.act('in', 'copy-in', { sources: [box], keepBoth: true })).errors[0], /locked\.db” is not there any more/);
});

test('a rename waits for a program that holds the file for a moment, and looks at the folders anew', async (t) => {
  const { renameSync } = fs;
  const held = Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
  const p = project({ 'a.md': 'a', 'b.md': 'b' });
  let refused = 2;
  t.mock.method(fs, 'renameSync', (...args) => { if (refused-- > 0) throw held; return renameSync(...args); });
  await p.act('a.md', 'rename', 'c.md');
  assert.deepEqual(p.list(), ['b.md', 'c.md']);
  // While it waits another file gets the name.
  refused = 1;
  t.mock.method(fs, 'renameSync', (...args) => {
    if (refused-- > 0) { fs.writeFileSync(p.at('d.md'), 'new'); throw held; }
    return renameSync(...args);
  });
  await assert.rejects(p.act('b.md', 'rename', 'd.md'), (err) => err.code === 'taken');
  assert.equal(p.read('d.md'), 'new');
});

test('files of OneDrive, which Windows lists as links, are copied; a real link is not', async (t) => {
  const p = project();
  fs.mkdirSync(path.join(p.outside, 'cloud', 'deep'), { recursive: true });
  fs.writeFileSync(path.join(p.outside, 'cloud', 'deep', 'a.md'), 'a');
  const isLinked = link(p.root, path.join(p.outside, 'cloud', 'out'), 'dir');
  const { readdir } = fs.promises;
  t.mock.method(fs.promises, 'readdir', async (...args) => (await readdir(...args)).map((entry) => ({ name: entry.name, isSymbolicLink: () => true, isDirectory: () => false, isFile: () => false })));
  const answer = await p.act('', 'copy-in', { sources: [path.join(p.outside, 'cloud')] });
  assert.deepEqual([answer.errors, answer.leftOut], [[], isLinked ? 1 : 0]);
  assert.equal(p.read('cloud', 'deep', 'a.md'), 'a');
});
