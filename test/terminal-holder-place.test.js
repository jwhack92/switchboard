'use strict';
// terminal-holder-place.js: the folder the holder runs from on Windows. Small
// stand-ins for Electron and node-pty; terminal-holder-real.test.js runs a real copy.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { spawn } = require('child_process');
const { once } = require('events');

const talk = require('../terminal-holder-talk');
const { createHolderPlace, OWN_FILES } = require('../terminal-holder-place');
const { usedFiles } = require('../test-support/package-files');
const { tempFolder, quiet } = require('../test-support/holder-parts');

const PTY = 'node_modules/node-pty';

function write(root, files) {
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
}

const filesOf = (folder) => fs.readdirSync(folder, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
  .map((e) => path.relative(folder, path.join(e.parentPath, e.name)).split(path.sep).join('/')).sort();

/** An app and an Electron to copy from, and a place that copies them. */
function setUp(t, options) {
  const root = tempFolder(t);
  const appDir = path.join(root, 'app');
  const electron = path.join(root, 'electron');
  write(appDir, {
    ...Object.fromEntries(OWN_FILES.map((name) => [name, `// ${name}`])),
    'main.js': '', [`${PTY}/package.json`]: '{"version":"1.1.0"}',
    [`${PTY}/lib/index.js`]: 'index', [`${PTY}/lib/worker/a.js`]: 'a', [`${PTY}/lib/index.js.map`]: '', [`${PTY}/lib/index.test.js`]: '', [`${PTY}/src/a.ts`]: '',
    [`${PTY}/prebuilds/win32-x64/conpty.node`]: 'native', [`${PTY}/prebuilds/win32-x64/conpty.pdb`]: '', [`${PTY}/prebuilds/darwin-x64/pty.node`]: '',
  });
  write(electron, { 'electron.exe': 'program', 'ffmpeg.dll': 'f', 'icudtl.dat': 'i', 'v8_context_snapshot.bin': 'v', 'snapshot_blob.bin': 's', 'resources.pak': '' });
  const dir = path.join(root, 'data', 'terminals');
  const given = { dir, log: quiet, appDir, execPath: path.join(electron, 'electron.exe'), electron: '41.0.0', platform: 'win32', arch: 'x64', appImage: undefined, ...options };
  return { root, dir, appDir, electron, given, place: createHolderPlace(given) };
}

const COPY = [
  'switchboard-terminals.exe', 'ffmpeg.dll', 'icudtl.dat', 'v8_context_snapshot.bin', 'snapshot_blob.bin', 'files.json',
  ...OWN_FILES.map((name) => `app/${name}`), ...['package.json', 'lib/index.js', 'lib/worker/a.js', 'prebuilds/win32-x64/conpty.node'].map((name) => `app/${PTY}/${name}`),
].sort();

test('place: the list of the holder\'s own files is what it loads', () => {
  const { used, unclear } = usedFiles(['terminal-holder.js']);
  assert.deepEqual([...used.keys()].filter((file) => !file.startsWith('node_modules/')).sort(), [...OWN_FILES].sort());
  assert.deepEqual([...new Set(unclear.map((place) => place.replace(/:\d+$/, '')))].sort(), ['pty-spawn.js', 'workers/pty-close.js', 'workers/pty-connect.js'], 'only the path of node-pty, which is copied, and of the copies of its native part');
});

test('place: a whole copy with a name of its own, made once', async (t) => {
  const s = setUp(t);
  const [first, second] = await Promise.all([s.place.prepare(), s.place.prepare()]);
  assert.deepEqual(first, second);
  const folder = path.join(s.dir, first.version);
  assert.deepEqual(first, { file: path.join(folder, 'switchboard-terminals.exe'), script: path.join(folder, 'app', 'terminal-holder.js'), version: first.version });
  assert.deepEqual(filesOf(folder), COPY);
  assert.deepEqual(fs.readdirSync(s.dir), [first.version]);
  assert.equal(fs.readFileSync(first.file, 'utf8'), 'program');
  assert.equal(fs.statSync(first.file).nlink, 1, 'no hard link');
  const made = fs.statSync(first.file).mtimeMs;
  await createHolderPlace(s.given).prepare();
  assert.equal(fs.statSync(first.file).mtimeMs, made);
});

test('place: the version changes with the holder, Electron, node-pty and the processor, and with nothing else', async (t) => {
  const s = setUp(t);
  const versions = [];
  const next = async (more) => { versions.push((await createHolderPlace({ ...s.given, ...more }).prepare()).version); };
  await next();
  write(s.appDir, { 'main.js': 'changed' });
  await next();
  assert.equal(versions[0], versions[1]);
  await next({ electron: '41.0.1' });
  write(s.appDir, { 'pty-close.js': 'changed' });
  await next();
  write(s.appDir, { [`${PTY}/package.json`]: '{"version":"1.2.0"}', [`${PTY}/prebuilds/win32-arm64/conpty.node`]: 'a' });
  await next();
  await next({ arch: 'arm64' });
  assert.equal(new Set(versions).size, 5);
});

test('place: a copy that was broken off is no copy, and one with a file missing or cut is made again', async (t) => {
  const s = setUp(t);
  const { version, file, script } = await s.place.prepare();
  const folder = path.join(s.dir, version);
  for (const spoil of [
    () => fs.rmSync(path.join(folder, 'files.json')),
    () => fs.rmSync(file),
    () => fs.writeFileSync(script, ''),
    () => fs.writeFileSync(path.join(folder, 'files.json'), '{'),
  ]) {
    spoil();
    await s.place.prepare();
    assert.deepEqual(filesOf(folder), COPY);
    assert.ok(fs.statSync(script).size > 0);
  }
});

test('place: a copy that fails says so and leaves nothing', async (t) => {
  const s = setUp(t);
  fs.rmSync(path.join(s.electron, 'icudtl.dat'));
  await assert.rejects(s.place.prepare(), /icudtl\.dat/);
  assert.deepEqual(fs.readdirSync(s.dir), []);
  write(s.electron, { 'icudtl.dat': 'i' });
  await s.place.prepare();
});

test('place: a scanner that holds the new folder for a moment is waited for', async (t) => {
  const s = setUp(t);
  const { rename } = fsp;
  let refused = 0;
  t.mock.method(fsp, 'rename', (...args) => (refused++ < 3 ? Promise.reject(Object.assign(new Error('held'), { code: 'EPERM' })) : rename(...args)));
  await s.place.prepare();
  assert.equal(refused, 4);
});

test('place: elsewhere the holder runs from where it is; an AppImage is copied, its files go with the app', async (t) => {
  const s = setUp(t, { platform: 'darwin' });
  const { file, script } = await s.place.prepare();
  assert.deepEqual([file, script], [s.given.execPath, path.join(s.appDir, 'terminal-holder.js')]);
  assert.ok(!fs.existsSync(s.dir));
  write(s.electron, { 'libffmpeg.so': 'l' });
  const image = await createHolderPlace({ ...s.given, platform: 'linux', appImage: '/a.AppImage' }).prepare();
  assert.equal(path.basename(image.file), 'switchboard-terminals');
  assert.ok(image.file.startsWith(s.dir));
  assert.equal((await createHolderPlace({ ...s.given, platform: 'linux' }).prepare()).file, s.given.execPath);
});

test('place: old copies and what was broken off are cleared; the one of a running holder and everything else stay', async (t) => {
  const s = setUp(t);
  const { version } = await s.place.prepare();
  const [old, running, broken] = ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc'];
  for (const name of [old, running]) fs.cpSync(path.join(s.dir, version), path.join(s.dir, name), { recursive: true });
  const half = [`${broken}.999999999.tmp`, `${broken}.${process.pid}.tmp`, `${broken}.${process.ppid}.tmp`];
  for (const name of half) write(path.join(s.dir, name), { 'ffmpeg.dll': '' });
  write(s.dir, { 'ended.json': '[]', 'mine/a.txt': '' });
  talk.writeState(s.dir, { pipe: 'p', secret: talk.newSecret(), pid: process.pid, version: running });
  assert.deepEqual((await s.place.clean()).sort(), [old, half[0], half[1]].sort());
  assert.deepEqual(fs.readdirSync(s.dir).sort(), ['ended.json', 'holder.json', 'mine', version, running, half[2]].sort());
  talk.writeState(s.dir, { pipe: 'p', secret: talk.newSecret(), pid: 0, version: running });
  assert.deepEqual((await s.place.clean({ all: true })).sort(), [version, running].sort());
  assert.deepEqual(await createHolderPlace({ ...s.given, dir: path.join(s.root, 'none') }).clean(), []);
});

test('place: a copy that a holder runs from is not made anew: what is missing in it is put back, and nothing else touched', async (t) => {
  const s = setUp(t);
  const { version, script } = await s.place.prepare();
  const folder = path.join(s.dir, version);
  talk.writeState(s.dir, { pipe: 'p', secret: talk.newSecret(), pid: process.pid, version });
  const mark = path.join(folder, 'mark');
  fs.writeFileSync(mark, '');
  const worker = path.join(folder, 'app', 'workers', 'pty-close.js');
  fs.rmSync(worker);
  fs.writeFileSync(script, '');
  const { readFile } = fsp;
  const reads = t.mock.method(fsp, 'readFile', (file, ...rest) => (String(file).endsWith('files.json') ? Promise.reject(Object.assign(new Error('held'), { code: 'EBUSY' })) : readFile(file, ...rest)));
  assert.equal((await s.place.prepare()).version, version);
  assert.ok(fs.existsSync(mark), 'it is the folder of before');
  assert.equal(fs.readFileSync(worker, 'utf8'), '// workers/pty-close.js');
  assert.ok(fs.statSync(script).size > 0);
  assert.deepEqual(filesOf(folder), [...COPY, 'mark'].sort());
  reads.mock.restore();

  // Which holder runs cannot be read: then this one may.
  fs.writeFileSync(path.join(s.dir, 'holder.json'), '{');
  fs.rmSync(worker);
  await s.place.prepare();
  assert.ok(fs.existsSync(mark) && fs.existsSync(worker));
  fs.rmSync(path.join(s.dir, 'holder.json'));
  fs.rmSync(worker);
  await s.place.prepare();
  assert.ok(!fs.existsSync(mark) && fs.existsSync(worker), 'with none it is made anew');
});

test('place: a copy whose program runs stays whole, whatever the state file says', { skip: process.platform !== 'win32' && 'Windows only', timeout: 60000 }, async (t) => {
  const programs = [];
  t.after(() => { for (const child of programs) child.kill(); }); // before the folder goes
  const s = setUp(t);
  const run = async (folder) => {
    const program = path.join(folder, 'switchboard-terminals.exe');
    fs.copyFileSync(process.execPath, program);
    const child = spawn(program, ['-e', 'console.log(1); setInterval(() => {}, 1000)'], { stdio: ['ignore', 'pipe', 'ignore'] });
    programs.push(child);
    await once(child.stdout, 'data');
    return child;
  };
  const old = path.join(s.dir, 'aaaaaaaaaaaa');
  write(old, { 'ffmpeg.dll': 'f', 'app/a.js': '' });
  const child = await run(old);
  const before = filesOf(old);
  assert.deepEqual(await s.place.clean(), []);
  assert.deepEqual(filesOf(old), before);
  child.kill();
  await once(child, 'exit');
  assert.deepEqual(await s.place.clean(), ['aaaaaaaaaaaa']);

  // The same for the copy of this version, when it looks broken.
  const mine = path.join(s.dir, (await s.place.prepare()).version);
  await run(mine);
  fs.rmSync(path.join(mine, 'files.json'));
  fs.writeFileSync(path.join(mine, 'mark'), '');
  await s.place.prepare();
  assert.ok(fs.existsSync(path.join(mine, 'mark')));
});
