'use strict';
// session-paste.js: what a picture or a file becomes for the terminal it is
// pasted into, and the folder the pictures are kept in.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { describeTerminal, pathInWsl, textForPaths, textForField, createPictureFolder, registerSessionPasteIpc, MAX_PICTURE_BYTES } = require('../session-paste');

const plain = (shell, args) => describeTerminal({ isPlainTerminal: true, shell, args });
const claude = (preLaunchCmd) => describeTerminal({ isPlainTerminal: false, shell: 'pwsh.exe', preLaunchCmd });
const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('rest')]);
/** The text without the space that ends it. */
const textOf = (paths, terminal, platform) => {
  const { text } = textForPaths(paths, terminal, platform);
  assert.equal(text.at(-1), ' ', 'the next paste must not run into it');
  return text.slice(0, -1);
};
const toArrayBuffer = (buffer) => new Uint8Array(buffer).buffer;

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'paste-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('the command in front of claude tells whether it runs in WSL or over SSH', () => {
  assert.deepEqual([claude('').wsl, claude('').ssh], [false, false]);
  assert.equal(claude('ssh host --').ssh, true);
  assert.equal(claude('C:\\Windows\\System32\\OpenSSH\\ssh.exe host').ssh, true);
  assert.equal(claude('wsl -d Ubuntu --').wsl, true);
  assert.equal(claude('wsl -d Ubuntu --').distro, 'Ubuntu');
  for (const other of ['ssh-agent bash -c', 'cat ~/.ssh/config &&', 'aws-vault exec profile --', undefined]) {
    assert.deepEqual([claude(other).wsl, claude(other).ssh], [false, false], String(other));
  }
  assert.equal(plain('wsl.exe', ['--cd', '/mnt/c/x', '-d', 'Debian']).distro, 'Debian');
});

test('a path is translated for WSL, and refused where the distribution does not see it', () => {
  assert.equal(pathInWsl('C:\\Users\\a b\\x.png', null), '/mnt/c/Users/a b/x.png');
  assert.equal(pathInWsl('\\\\wsl.localhost\\Ubuntu\\home\\me\\x', 'ubuntu'), '/home/me/x');
  assert.equal(pathInWsl('\\\\wsl$\\Debian\\home\\x', 'Ubuntu'), null);
  assert.equal(pathInWsl('\\\\server\\share\\x', 'Ubuntu'), null);
  const wsl = plain('wsl.exe', ['-d', 'Ubuntu']);
  assert.equal(textOf(['C:\\a b\\x', 'D:\\y'], wsl, 'win32'), "'/mnt/c/a b/x' '/mnt/d/y'");
  assert.match(textForPaths(['C:\\x', '\\\\server\\share\\x'], wsl, 'win32').error, /cannot reach/);
});

test('each shell of Windows gets its own quotes', () => {
  const text = (shell, file) => textOf([file], plain(shell), 'win32');
  assert.equal(text('C:\\WINDOWS\\system32\\cmd.exe', "C:\\R & D\\it's.png"), `"C:\\R & D\\it's.png"`);
  assert.equal(text('cmd.exe', 'C:\\%PATH%.png'), '^"C:\\^%^PATH^%^.png^"');
  assert.equal(text('C:\\x\\powershell.exe', "C:\\it's $x.png"), "'C:\\it''s $x.png'");
  assert.equal(text('C:\\x\\pwsh.exe', 'C:\\a\u2019; calc.png'), "'C:\\a\u2019\u2019; calc.png'");
  assert.equal(text('C:\\Program Files\\Git\\bin\\bash.exe', 'C:\\a b.png'), "'C:\\a b.png'");
});

test('fish and Nushell get theirs', () => {
  const text = (shell, file) => textOf([file], plain(shell), 'linux');
  assert.equal(text('/usr/bin/fish', "/a\\b's"), "'/a\\\\b\\'s'");
  assert.equal(text('/usr/bin/nu', '/a b'), "'/a b'");
  assert.equal(text('/usr/bin/nu', `/it's "x"`), `"/it's \\"x\\""`);
});

test('what a POSIX shell gets is read back as the same names', { skip: process.platform === 'win32' }, () => {
  const names = ['/a b', "/it's", '/$HOME `id` "q" \\ ! *', '/;rm -rf x', '/\u00e9\u2019'];
  const text = textOf(names, plain('/bin/sh'), 'linux');
  const out = execFileSync('/bin/sh', ['-c', `printf '%s\\n' ${text}`], { encoding: 'utf8' });
  assert.deepEqual(out.trimEnd().split('\n'), names);
});

test('at the prompt of Claude Code one pair of quotes stands around a path', () => {
  assert.equal(textOf(['C:\\a b\\x.png', 'C:\\y.png'], claude(), 'win32'), '"C:\\a b\\x.png" "C:\\y.png"');
  assert.equal(textOf(['/a b.png'], claude(), 'linux'), "'/a b.png'");
  assert.equal(textOf(["/it's.png"], claude(), 'linux'), `"/it's.png"`);
  assert.equal(textOf(['C:\\a b.png'], claude('wsl --'), 'win32'), "'/mnt/c/a b.png'");
});

test('a name with a line break or an escape is never typed: it would be a key', () => {
  for (const bad of ['/a\nrm x', '/a\r', '/a\x1b[201~', '/a\x03', '/a\x9b1']) {
    const made = textForPaths(['/fine', bad], plain('/bin/bash'), 'linux');
    assert.equal(made.text, undefined);
    assert.match(made.error, /control character/);
  }
  assert.ok(textForPaths([], plain('/bin/bash'), 'linux').error);
  assert.ok(textForPaths('x', plain('/bin/bash'), 'linux').error);
});

test('old pictures go, and only those this app made', async (t) => {
  const dir = tempDir(t);
  const now = new Date(2026, 11, 22, 8, 5, 9);
  const folder = createPictureFolder({ dir: path.join(dir, 'pictures'), now: () => now });
  assert.equal(await folder.clean(), 0, 'a folder that is not there is no fault');
  const old = await folder.save(PNG);
  const fresh = await folder.save(PNG);
  assert.match(path.basename(old), /^picture-20261222-080509-[0-9a-f]{8}\.png$/);
  const at = (days) => new Date(now - days * 86400000);
  fs.utimesSync(old, at(15), at(15));
  fs.utimesSync(fresh, at(13), at(13));
  const other = path.join(dir, 'pictures', 'holiday.png');
  fs.writeFileSync(other, '');
  fs.utimesSync(other, at(99), at(99));
  const folderOfThatName = path.join(dir, 'pictures', 'picture-20200101-000000-00000000.png');
  fs.mkdirSync(folderOfThatName);
  fs.utimesSync(folderOfThatName, at(99), at(99));
  assert.equal(await folder.clean(), 1);
  assert.deepEqual([old, fresh, other, folderOfThatName].map(fs.existsSync), [false, true, true, true]);
});

function handlers(session, { dir = os.tmpdir(), platform = 'win32' } = {}) {
  const map = {};
  registerSessionPasteIpc({ ipcMain: { handle: (name, fn) => { map[name] = (...args) => fn({}, ...args); } }, log: { error() {} }, dir, findSession: () => session, platform });
  return map;
}

test('a local Claude session gets the key of its platform, any other terminal a file', () => {
  const how = (terminalKind, platform) => handlers({ terminalKind }, { platform })['session-paste-how']('s');
  assert.deepEqual(how(claude(), 'win32'), { key: '\x1bv' });
  assert.deepEqual(how(claude(), 'linux'), { key: '\x16' });
  assert.deepEqual(how(claude(), 'darwin'), { key: '\x16' });
  for (const kind of [plain('cmd.exe'), claude('ssh h --'), claude('wsl --')]) assert.deepEqual(how(kind, 'win32'), { save: true });
});

test('an ended session gets nothing, and no file is made for it', async (t) => {
  const dir = tempDir(t);
  for (const session of [null, { exited: true, terminalKind: plain('/bin/sh') }]) {
    const h = handlers(session, { dir });
    assert.match(h['session-paste-how']('s').error, /ended/);
    assert.match(h['session-paste-paths']('s', ['/a']).error, /ended/);
    assert.match((await h['session-paste-picture']('s', toArrayBuffer(PNG))).error, /ended/);
  }
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('a picture is saved and its path given; what is none, or too large, is refused', async (t) => {
  const dir = tempDir(t);
  const save = handlers({ terminalKind: plain('/bin/sh') }, { dir, platform: 'linux' })['session-paste-picture'];
  const made = await save('s', toArrayBuffer(PNG));
  const [name] = fs.readdirSync(dir);
  assert.equal(made.text, `'${path.join(dir, name)}' `);
  assert.match(made.note, /14 days/);
  assert.deepEqual(fs.readFileSync(path.join(dir, name)), PNG);
  assert.match((await save('s', toArrayBuffer(Buffer.from('GIF89a')))).error, /format/);
  assert.match((await save('s', '/etc/passwd')).error, /format/);
  assert.match((await save('s', new ArrayBuffer(MAX_PICTURE_BYTES + 1))).error, /too large/);
  assert.equal(fs.readdirSync(dir).length, 1);
});

test('a picture that cannot be written says so', async (t) => {
  const file = path.join(tempDir(t), 'a-file');
  fs.writeFileSync(file, '');
  const made = await handlers({ terminalKind: plain('/bin/sh') }, { dir: file, platform: 'linux' })['session-paste-picture']('s', toArrayBuffer(PNG));
  assert.match(made.error, /could not be saved/);
});

test('on Windows a path has one kind of slash, also one that was put together with the name Git gives', () => {
  const at = (kind, file, platform = 'win32') => textForPaths([file], kind, platform).text;
  assert.equal(at(claude(), 'C:\\work\\harbor/src/tide table.js'), '"C:\\work\\harbor\\src\\tide table.js" ');
  assert.equal(at(plain('cmd.exe'), 'C:/work/harbor/a.js'), '"C:\\work\\harbor\\a.js" ');
  assert.equal(at(claude('wsl --'), 'C:\\work\\harbor/a.js'), "'/mnt/c/work/harbor/a.js' ");
  assert.equal(at(plain('/bin/sh'), '/work/a\\b/c.js', 'linux'), "'/work/a\\b/c.js' ", 'elsewhere the other one is part of a name');
});

test('over SSH it is said that the file is not there', async () => {
  const made = handlers({ terminalKind: claude('ssh h --') })['session-paste-paths']('s', ['C:\\x']);
  assert.equal(made.text, "'C:\\x' ");
  assert.match(made.note, /another one/);
});

test('for a session that is about to start, the settings of its folder say where the paths are read', async (t) => {
  const dir = tempDir(t);
  const map = {};
  registerSessionPasteIpc({
    ipcMain: { handle: (name, fn) => { map[name] = (...args) => fn({}, ...args); } }, log: { error() {} }, dir, platform: 'win32',
    findSession: () => null, settingsOf: (folder) => ({ preLaunchCmd: folder === 'C:\\wsl' ? 'wsl -d Ubuntu --' : '' }),
  });
  const paths = (projectPath) => map['session-paste-paths']({ projectPath }, ['C:\\a b\\c.txt']).text;
  assert.equal(paths('C:\\plain'), '"C:\\a b\\c.txt" ');
  assert.match(paths('C:\\wsl'), /\/mnt\/c\/a b\/c\.txt/);
  const inText = (projectPath, ...files) => map['session-paste-paths']({ projectPath, inText: true }, files).text;
  assert.equal(inText('C:\\plain', 'C:\\Plain\\src\\a.js', 'C:\\plain\\a b\\c.txt', 'C:\\plain2\\x.js'), '@src/a.js @"a b/c.txt" @C:\\plain2\\x.js ');
  assert.equal(inText('C:\\wsl', 'C:\\wsl\\x.js', 'C:\\other\\x.js'), '@x.js @/mnt/c/other/x.js ');
  assert.equal(inText('', 'C:\\a\\b.txt'), '@C:\\a\\b.txt ');
  assert.match((await map['session-paste-picture']({ projectPath: 'C:\\plain' }, toArrayBuffer(PNG))).text, /picture-.*\.png" $/);
});

test('in a text for Claude a file is @path, below the folder of the text where it is in it', () => {
  const at = (folder, ...files) => textForField(files, folder, { claude: true, shell: '', wsl: false, ssh: false }, 'linux');
  assert.equal(at('/w', '/w/src/a.js', '/w/größe', '/w/a (1).js', '/w', '/w/..x/y', '/v/z.js').text, '@src/a.js @"größe" @"a (1).js" @/w @..x/y @/v/z.js ');
  assert.equal(at('/w', '/w/say "hi".txt').text, `'/w/say "hi".txt' `, 'no @ can name it');
  assert.match(at('/w', '/w/a\nb').error, /line break/);
});
