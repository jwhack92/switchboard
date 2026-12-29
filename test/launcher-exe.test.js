'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { renewLauncher, MADE_OF } = require('../launcher-exe');

const ROOT = path.join(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');

/** A source folder. set(name, seconds): writes a file of that age. */
function make(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-exe é-'));
  t.after(() => fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.mkdirSync(path.join(root, 'build'));
  const h = { root, scripts, exe: path.join(scripts, 'Switchboard.exe'), said: [], builds: 0 };
  h.set = (name, seconds, text = 'old') => { fs.writeFileSync(path.join(scripts, name), text); fs.utimesSync(path.join(scripts, name), seconds, seconds); };
  for (const name of MADE_OF) h.set(name, 1000);
  const log = { info: (...a) => h.said.push(['info', a.join(' ')]), warn: (...a) => h.said.push(['warn', a.join(' ')]) };
  h.renew = (more) => renewLauncher({
    root, log, platform: 'win32',
    build: async ({ scripts: from, out }) => { h.builds += 1; assert.equal(from, scripts); fs.writeFileSync(out, 'new'); }, ...more,
  });
  h.names = () => fs.readdirSync(scripts).sort();
  return h;
}

test('launcher exe: one that is older than its source is made anew, once', async (t) => {
  const h = make(t);
  h.set('Switchboard.exe', 1000);
  assert.equal(await h.renew(), false, 'as old as its source');
  h.set('launcher.cs', 2000.5);
  assert.equal(await h.renew({ platform: 'linux' }), false);
  assert.equal(await h.renew(), true);
  assert.equal(read(h.exe), 'new');
  assert.equal(await h.renew(), false);
  assert.deepEqual([h.builds, h.said.length, h.said[0][0]], [1, 1, 'info']);
  h.set('launcher.rsp', 3000);
  assert.equal(await h.renew(), true, 'other options');
  assert.deepEqual(h.names(), ['Switchboard.exe', 'launcher.cs', 'launcher.rsp'], 'nothing is left beside it');
});

test('launcher exe: a source that changes while the compiler works is not taken for done', async (t) => {
  const h = make(t);
  h.set('Switchboard.exe', 500);
  assert.equal(await h.renew({ build: async ({ out }) => { fs.writeFileSync(out, 'new'); h.set('launcher.cs', 2000); } }), true);
  assert.equal(await h.renew(), true);
});

test('launcher exe: where there is none, none is made, and a source that is not there stops nothing', async (t) => {
  const h = make(t);
  assert.equal(await h.renew(), false);
  assert.deepEqual([h.builds, h.said, h.names()], [0, [], ['launcher.cs', 'launcher.rsp']]);
  h.set('Switchboard.exe', 500);
  fs.rmSync(path.join(h.scripts, 'launcher.cs'));
  assert.equal(await h.renew(), false);
  assert.deepEqual([h.builds, h.said.length, read(h.exe)], [0, 1, 'old']);
});

test('launcher exe: what the compiler refuses leaves the old one, and is tried again at the next start', async (t) => {
  const h = make(t);
  h.set('Switchboard.exe', 500);
  const refuse = async ({ out }) => { h.builds += 1; fs.writeFileSync(out, 'half'); throw Object.assign(new Error('launcher.cs(1,1): error CS1002'), { code: 1 }); };
  assert.equal(await h.renew({ build: refuse }), false);
  assert.match(h.said[0].join(), /^warn,.*CS1002/);
  assert.deepEqual([read(h.exe), fs.statSync(h.exe).mtimeMs, h.names().length], ['old', 500_000, 3]);
  assert.equal(await h.renew(), true, 'it ends with 1 also for a file that somebody holds for a moment');
});

test('launcher exe: a compiler that is too slow, or makes nothing, changes nothing for the next start', async (t) => {
  const h = make(t);
  h.set('Switchboard.exe', 500);
  assert.equal(await h.renew({ build: async () => { throw Object.assign(new Error('too slow'), { code: null, killed: true }); } }), false);
  assert.equal(await h.renew({ build: async () => {} }), false, 'a compiler that made nothing');
  assert.equal(await h.renew(), true);
});

test('launcher exe: the real compiler makes the real one, also when somebody held the source before, and says what is wrong with a broken one', { skip: process.platform !== 'win32' && 'Windows only' }, async (t) => {
  const h = make(t);
  for (const name of MADE_OF) fs.copyFileSync(path.join(ROOT, 'scripts', name), path.join(h.scripts, name));
  h.set('Switchboard.exe', 500);
  // As a scanner does it: nobody else may read the file.
  const hold = "$f = [System.IO.File]::Open($env:HELD, 'Open', 'Read', 'None'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Dispose()";
  const holder = spawn('powershell.exe', ['-NoProfile', '-Command', hold], { env: { ...process.env, HELD: path.join(h.scripts, 'launcher.cs') }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const isOver = new Promise((resolve) => { holder.once('exit', resolve); });
  await new Promise((resolve, reject) => { holder.stdout.once('data', resolve); isOver.then(() => reject(new Error('the file was not held'))); });
  assert.equal(await h.renew({ build: undefined }), false);
  assert.match(h.said.at(-1).join(), /error CS1504/);
  holder.stdin.end('\n');
  await isOver;
  assert.equal(await h.renew({ build: undefined }), true, h.said.join());
  const made = fs.readFileSync(h.exe);
  assert.equal(made.toString('latin1', 0, 2), 'MZ');
  assert.equal(made.readUInt16LE(made.readUInt32LE(0x3c) + 24 + 68), 2, 'a program without a console');
  assert.ok(made.length > fs.statSync(path.join(ROOT, 'build', 'icon.ico')).size, 'with the icon');
  assert.ok(made.includes(Buffer.from('OriginalFilename\0', 'utf16le')) && made.includes(Buffer.from('Switchboard.exe\0', 'utf16le')));
  h.set('launcher.cs', Date.now() / 1000 + 5, 'class {');
  assert.equal(await h.renew({ build: undefined }), false);
  assert.match(h.said.at(-1).join(), /launcher\.cs\(1,\d+\): error CS/);
  assert.ok(fs.readFileSync(h.exe).equals(made));
});

test('launcher exe: the app looks after its windows are there, the script by hand compiles in the same way, and git leaves alone what is made', () => {
  const main = read(ROOT, 'main.js');
  assert.ok(main.indexOf("if (!app.isPackaged) setTimeout(() => require('./launcher-exe').renewLauncher(") > main.indexOf('const firstWindow = createWindow('));
  assert.match(read(ROOT, 'scripts', 'build-launcher.ps1'), /& \$csc \/out:"\$exe" '@launcher\.rsp'/);
  assert.match(read(ROOT, '.gitignore'), /^scripts\/Switchboard\.exe\r?\nscripts\/Switchboard\.exe\.\*\.tmp\/$/m);
});
