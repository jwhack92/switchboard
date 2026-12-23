'use strict';
// open-outside.js: what the system may be asked to open. A program or a script
// must never be started, whatever its name, its link or its first bytes say.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createOpenOutside, openFolder, SHOWN_TYPES } = require('../open-outside');
const { manageProjectEntry } = require('../file-management');
const { cut, load } = require('../test-support/source-cut');

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-outside-')));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
const file = (name, content = 'text\n') => { const p = path.join(dir, name); fs.writeFileSync(p, content); return p; };

function make(more) {
  const calls = [];
  const shell = { openPath: async p => { calls.push(['open', p]); return ''; }, showItemInFolder: p => { calls.push(['show', p]); } };
  return { calls, outside: createOpenOutside({ shell, ...more }) };
}

test('text, pictures, PDF and office documents are opened', async () => {
  const { calls, outside } = make();
  for (const name of ['a.txt', 'B.MD', 'c.PNG', 'd.pdf', 'e.docx', 'my report.xlsx', 'run.log']) {
    const p = file(name);
    assert.equal(await outside.canOpen(p), true, name);
    assert.deepEqual(await outside.open(p), { ok: true }, name);
    assert.deepEqual(calls.pop(), ['open', p]);
  }
});

test('what can start something is not opened', async () => {
  const { calls, outside } = make();
  const names = ['a.exe', 'a.bat', 'a.cmd', 'a.com', 'a.ps1', 'a.vbs', 'a.js', 'a.mjs', 'a.ts', 'a.py', 'a.pyw', 'a.sh', 'a.command',
    'a.desktop', 'a.lnk', 'a.url', 'a.webloc', 'a.jar', 'a.msi', 'a.scr', 'a.reg', 'a.hta', 'a.chm', 'a.app', 'a.html', 'a.htm', 'a.svg',
    'a.xml', 'a.docm', 'a.xlsm', 'a.doc', 'a.xls', 'a.iso', 'a.zip', 'noextension', '.txt', 'a.txt.exe', 'a.txt.'];
  for (const name of names) {
    const answer = await outside.open(file(name));
    assert.equal(answer.ok, false, name);
    assert.match(answer.error, /Show in folder/);
    assert.equal(await outside.canOpen(path.join(dir, name)), false, name);
  }
  assert.deepEqual(calls, []);
  for (const type of ['.js', '.html', '.svg', '.exe', '.lnk']) assert.equal(SHOWN_TYPES.has(type), false);
});

test('a harmless name does not help a program', async () => {
  const { calls, outside } = make();
  for (const [name, content] of [['sh.txt', '#!/bin/sh\n'], ['win.pdf', 'MZ\x90'], ['elf.png', Buffer.from([0x7f, 0x45, 0x4c, 0x46, 2])],
    ['mac.log', Buffer.from([0xcf, 0xfa, 0xed, 0xfe])]]) {
    assert.equal((await outside.open(file(name, content))).ok, false, name);
  }
  assert.equal((await outside.open(file('empty.txt', ''))).ok, true);
  assert.equal(calls.length, 1);
});

test('the file behind a link counts, not the name of the link', { skip: process.platform === 'win32' && 'links need rights' }, async () => {
  const { calls, outside } = make();
  const bad = path.join(dir, 'readme-link.txt');
  fs.symlinkSync(file('behind.sh'), bad);
  const good = path.join(dir, 'odd.sh.link');
  fs.symlinkSync(file('behind.txt'), good);
  assert.equal((await outside.open(bad)).ok, false);
  assert.equal((await outside.open(good)).ok, true);
  assert.deepEqual(calls, [['open', path.join(dir, 'behind.txt')]], 'the real path is what is opened');
  assert.deepEqual(await outside.reveal(bad), { ok: true });
  assert.deepEqual(calls[1], ['show', bad]);
});

test('no folder, nothing missing, relative or on the network, and no page value that is no path', async () => {
  const { calls, outside } = make();
  fs.mkdirSync(path.join(dir, 'folder.txt'));
  for (const value of [path.join(dir, 'folder.txt'), path.join(dir, 'missing.txt'), 'a.txt', '../a.txt', '//server/share/a.txt', '\\\\server\\a.txt',
    'file:///a.txt', `${dir}/a.txt\0.exe`, '', null, undefined, 7, {}, ['/a.txt']]) {
    assert.equal((await outside.open(value)).ok, false, String(value));
  }
  for (const value of ['a.txt', '//server/share/a.txt', null, path.join(dir, 'missing.txt')]) {
    assert.equal((await outside.reveal(value)).ok, false, String(value));
  }
  assert.deepEqual(calls, []);
});

test('on Windows: no stream of a file, no device path, no link to a share', async () => {
  const asked = [];
  const fsp = {
    realpath: async p => { asked.push(p); return p.endsWith('share.txt') ? '\\\\server\\share\\a.txt' : p; },
    stat: async () => ({ isFile: () => true }),
    open: async () => ({ read: async buffer => ({ buffer, bytesRead: 0 }), close: async () => {} }),
  };
  const { calls, outside } = make({ platform: 'win32', fsp });
  assert.equal(await outside.canOpen('C:\\w\\a.txt'), true);
  for (const p of ['C:\\w\\a.exe:b.txt', '\\\\?\\C:\\w\\a.txt', '\\\\.\\pipe\\a.txt', 'C:a.txt', 'C:\\w\\share.txt', 'C:\\w\\a.exe ', 'C:\\w\\a.txt.']) {
    assert.equal((await outside.open(p)).ok, false, p);
  }
  assert.deepEqual(asked, ['C:\\w\\a.txt', 'C:\\w\\share.txt', 'C:\\w\\a.exe ', 'C:\\w\\a.txt.'], 'the others are not even looked at');
  assert.deepEqual(calls, []);
});

test('an error of the system is the answer', async () => {
  const outside = createOpenOutside({ shell: { openPath: async () => 'No application is set.' } });
  assert.deepEqual(await outside.open(file('x.txt')), { ok: false, error: 'No application is set.' });
});

test('macOS: a folder that is a program to the system is shown, not opened', async () => {
  const calls = [];
  const shell = { openPath: async p => { calls.push(['open', p]); return ''; }, showItemInFolder: p => { calls.push(['show', p]); } };
  const folder = (...parts) => { const p = path.join(dir, ...parts); fs.mkdirSync(p, { recursive: true }); return p; };
  const bundle = folder('Named otherwise', 'Contents');
  fs.writeFileSync(path.join(bundle, 'Info.plist'), '<plist/>');
  const programs = [folder('Tool.app'), folder('Tool.APP'), folder('Setup.pkg'), folder('Do it.workflow'), folder('Look.prefPane'), path.dirname(bundle)];
  const plain = [folder('src'), folder('site.com'), folder('app'), folder('contents of it'), folder('my.app.files')];
  for (const p of [...programs, ...plain]) assert.equal(await openFolder(p, { shell, platform: 'darwin' }), '');
  assert.deepEqual(calls, [...programs.map(p => ['show', p]), ...plain.map(p => ['open', p])]);
  calls.length = 0;
  // By the folder a link leads to. A junction needs no rights on Windows.
  const link = path.join(dir, 'link');
  fs.symlinkSync(programs[0], link, 'junction');
  await openFolder(link, { shell, platform: 'darwin' });
  for (const platform of ['win32', 'linux']) await openFolder(programs[0], { shell, platform });
  assert.deepEqual(calls, [['show', link], ['open', programs[0]], ['open', programs[0]]]);
  calls.length = 0;
  await manageProjectEntry(dir, 'Tool.app', 'open-folder', { shell, platform: 'darwin' });
  await manageProjectEntry(dir, 'src', 'open-folder', { shell, platform: 'darwin' });
  assert.deepEqual(calls, [['show', programs[0]], ['open', plain[0]]]);
});

test('main opens a folder for the page through the same rule, and nothing that is not a folder', async () => {
  const handlers = {};
  const asked = [];
  load(cut('main.js', "ipcMain.handle('open-path'", '// --- IPC: get-project-lists ---'), {
    file: 'main.js',
    globals: { ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, path, fs, folderAccess: { mustAnswer: async () => {} }, shell: {}, openFolder: async (folder) => { asked.push(folder); return ''; } },
  });
  assert.equal((await handlers['open-path'](null, dir)).ok, true);
  assert.equal((await handlers['open-path'](null, file('plain.txt'))).error, 'The folder “plain.txt” is not there any more. It may have been moved, renamed or deleted.');
  assert.deepEqual(asked, [dir]);
});

test('a file on a drive that does not answer: that is said, and not that it could start a program', async () => {
  const error = 'Drive N: cannot be reached. Check the network and try again.';
  const silent = async () => { throw Object.assign(new Error(error), { code: 'NOT_REACHABLE' }); };
  const outside = createOpenOutside({ platform: 'win32', shell: {}, fsp: { realpath: silent, lstat: silent } });
  assert.equal(await outside.canOpen('N:\\a.pdf'), false);
  assert.deepEqual(await outside.open('N:\\a.pdf'), { ok: false, error });
  assert.deepEqual(await outside.reveal('N:\\a.pdf'), { ok: false, error });
});
