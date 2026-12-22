'use strict';
// open-in-editor.js: which editors are found, and that the file is an argument
// of the program and nothing else.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { createOpenInEditor, CHOICE_KEY } = require('../open-in-editor');

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-editor-')));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

/** A computer with these files and nothing else. */
function make({ platform, files, env, fail = null }) {
  const started = [];
  const settings = new Map();
  const there = new Set(files);
  const gone = () => Object.assign(new Error('gone'), { code: 'ENOENT' });
  const editors = createOpenInEditor({
    platform, env, home: platform === 'win32' ? 'C:\\Users\\me' : '/home/me',
    getSetting: (key) => settings.get(key), setSetting: (key, value) => settings.set(key, value),
    fsp: {
      stat: async (file) => { if (!there.has(file)) throw gone(); return { isFile: () => true }; },
      access: async (file) => { if (!there.has(file)) throw gone(); },
      realpath: async (file) => { if (!there.has(file)) throw gone(); return file; },
    },
    spawn: (program, args, options) => {
      started.push({ program, args, options });
      const child = Object.assign(new EventEmitter(), { unref() {} });
      setImmediate(() => (fail ? child.emit('error', new Error(fail)) : child.emit('spawn')));
      return child;
    },
  });
  return { editors, started, settings };
}

const CODE = 'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe';
const NPP = 'C:\\Program Files\\Notepad++\\notepad++.exe';
const FILE = 'C:\\work\\a & b %PATH%.txt';
const WINDOWS = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', ProgramFiles: 'C:\\Program Files', Path: 'D:\\Tools\\Cursor\\bin;bin;\\\\nas\\bin' };

test('Windows: an installed editor is found, and gets the file at its line as one argument, without a shell', async () => {
  const { editors, started, settings } = make({ platform: 'win32', env: WINDOWS, files: [CODE, NPP, FILE] });
  assert.deepEqual(await editors.list(), { editors: [{ id: 'vscode', name: 'VS Code' }, { id: 'notepad++', name: 'Notepad++' }], chosen: null });
  assert.deepEqual(await editors.open({ filePath: FILE, line: 12, editor: 'vscode' }), { ok: true });
  assert.deepEqual(await editors.open({ filePath: FILE, line: 12, editor: 'notepad++' }), { ok: true });
  assert.deepEqual(started.map(({ program, args }) => [program, args]), [[CODE, ['--goto', `${FILE}:12`]], [NPP, ['-n12', FILE]]]);
  for (const { options } of started) assert.equal(options.shell, false);
  assert.equal(settings.get(CHOICE_KEY), 'notepad++');
  assert.equal((await editors.list()).chosen, 'notepad++', 'the choice is kept');
});

test('Windows: one elsewhere is found by its folder in PATH, never on the network', async () => {
  const cursor = 'D:\\Tools\\Cursor\\Cursor.exe';
  const { editors } = make({ platform: 'win32', env: WINDOWS, files: [cursor, '\\\\nas\\Code.exe', '\\\\nas\\bin\\Code.exe', 'D:\\Tools\\Cursor\\bin\\code.cmd'] });
  assert.deepEqual((await editors.list()).editors, [{ id: 'cursor', name: 'Cursor' }]);
});

test('a choice that is no longer installed is none', async () => {
  const { editors, settings } = make({ platform: 'win32', env: WINDOWS, files: [CODE] });
  settings.set(CHOICE_KEY, 'zed');
  assert.equal((await editors.list()).chosen, null);
  assert.match((await editors.open({ filePath: CODE, editor: 'zed' })).error, /no longer on this computer/);
});

test('without a line, and with a name that would be read as one, the name stays whole', async () => {
  const files = ['/usr/bin/code', '/w/a.txt', '/w/a:3', '/w/-x.txt'];
  const { editors, started } = make({ platform: 'linux', env: { PATH: '/usr/bin:relative' }, files });
  await editors.open({ filePath: '/w/a.txt', editor: 'vscode' });
  await editors.open({ filePath: '/w/a:3', line: 9, editor: 'vscode' });
  await editors.open({ filePath: '/w/a.txt', line: '9; rm', editor: 'vscode' });
  assert.deepEqual(started.map(({ args }) => args), [['/w/a.txt'], ['/w/a:3'], ['/w/a.txt']]);
});

test('what is no file here, an unknown editor and a workspace start nothing', async () => {
  const { editors, started } = make({ platform: 'win32', env: WINDOWS, files: [CODE, FILE, 'C:\\w\\x.code-workspace'] });
  for (const wanted of [undefined, {}, { filePath: FILE, editor: 'C:\\evil.exe' }, { filePath: '\\\\nas\\a.txt', editor: 'vscode' }, { filePath: '-a', editor: 'vscode' },
    { filePath: 'C:\\a.txt:hidden', editor: 'vscode' }, { filePath: 'C:\\gone.txt', editor: 'vscode' }, { filePath: 'C:\\w\\x.code-workspace', editor: 'vscode' }]) {
    const answer = await editors.open(wanted);
    assert.equal(answer.ok, false);
    assert.ok(answer.error);
  }
  assert.deepEqual(started, []);
});

test('an editor that does not start is said, and is not kept as the choice', async () => {
  const { editors, settings } = make({ platform: 'win32', env: WINDOWS, files: [CODE, FILE], fail: 'EACCES' });
  assert.deepEqual(await editors.open({ filePath: FILE, editor: 'vscode' }), { ok: false, error: 'VS Code did not start. EACCES' });
  assert.equal(settings.size, 0);
});

test('a real program gets the arguments as they are, and nothing of the terminal the app runs in', { skip: process.platform === 'win32' && 'needs a script' }, async () => {
  const out = path.join(dir, 'out');
  const program = path.join(dir, 'code');
  fs.writeFileSync(program, `#!/bin/sh\nprintf '%s\\n' "$@" "\${VSCODE_IPC_HOOK_CLI:-none}" > '${out}.new' && mv '${out}.new' '${out}'\n`, { mode: 0o755 });
  const file = path.join(dir, '$(touch pwned) `x`.txt');
  fs.writeFileSync(file, 'x');
  const editors = createOpenInEditor({ getSetting: () => null, setSetting() {}, home: dir, env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, VSCODE_IPC_HOOK_CLI: '/x' }, platform: 'linux' });
  assert.deepEqual(await editors.open({ filePath: file, line: 3, editor: 'vscode' }), { ok: true });
  for (let i = 0; i < 100 && !fs.existsSync(out); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(fs.readFileSync(out, 'utf8').trim().split('\n'), ['--goto', `${file}:3`, 'none']);
  assert.equal(fs.existsSync(path.join(dir, 'pwned')), false);
});
