'use strict';
// scripts/launcher.cs, the icon on the taskbar, compiled and run in temporary folders laid
// out like this one. Its Electron there is a small program that writes down how it was
// started, so nothing opens. What the launcher would say in a message box goes into a file.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { compile, findCompiler, MADE_OF } = require('../launcher-exe');
const { userDataFolder } = require('../scripts/update-at-start');
const { execFile } = require('../spawn-off-main');

const ROOT = path.join(__dirname, '..');
const skip = process.platform !== 'win32' && 'Windows only';
const source = fs.readFileSync(path.join(ROOT, 'scripts', 'launcher.cs'), 'utf8');
const LOOK_MS = 1200;
const WRITE_MS = 4000;

// It is electron.exe, and with the argument "run" also npm.exe. how.txt says what the update step does.
const STAND_IN = `
using System; using System.Diagnostics; using System.IO; using System.Threading;
static class StandIn {
  static string root;
  static void Note(string line) { File.AppendAllText(Path.Combine(root, "log.txt"), line + "\\n"); }
  static int Main(string[] args) {
    string exe = Process.GetCurrentProcess().MainModule.FileName;
    root = Path.GetDirectoryName(exe);
    while (!File.Exists(Path.Combine(root, "main.js"))) root = Path.GetDirectoryName(root);
    if (args.Length == 1 && args[0] == "sleep") { Thread.Sleep(6000); return 0; }
    string asNode = Environment.GetEnvironmentVariable("ELECTRON_RUN_AS_NODE") ?? "-";
    bool isHere = string.Equals(Directory.GetCurrentDirectory(), root, StringComparison.OrdinalIgnoreCase);
    string who = Path.GetFileNameWithoutExtension(exe);
    if (asNode == "1") File.WriteAllText(Path.Combine(root, "pid.txt"), Process.GetCurrentProcess().Id.ToString());
    Note(who + " " + asNode + " " + (isHere ? "here" : "elsewhere") + " " + string.Join("|", args));
    if (who == "npm") { File.WriteAllText(Path.Combine(root, "public", "codemirror-bundle.js"), ""); return 0; }
    if (asNode != "1") return 0;
    string how = File.ReadAllText(Path.Combine(root, "how.txt"));
    string writes = Path.Combine(root, ".git", "switchboard-update.json");
    if (how == "fails") { Note("fails"); return 3; }
    if (how == "hangs") { Thread.Sleep(6000); Note("woke up"); return 0; }
    if (how == "writes" || how == "writes on") {
      File.WriteAllText(writes, "{}");
      Thread.Sleep(how == "writes" ? 2500 : 5500);
      File.Delete(writes);
    }
    if (how == "talks") {
      // Its window-less child has the same output, and goes on.
      Process.Start(new ProcessStartInfo(exe, "sleep") { UseShellExecute = false, CreateNoWindow = true });
      string line = new string('x', 1000);
      for (int i = 0; i < 1000; i++) { Console.Out.WriteLine(line); Console.Error.WriteLine(line); }
    }
    Note("done");
    return 0;
  }
}`;

const base = skip ? '' : fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-launcher-')));
if (base) test.after(() => fs.promises.rm(base, { recursive: true, force: true, maxRetries: 40, retryDelay: 200 }));

const csc = async (args, cwd) => {
  const compiler = await findCompiler();
  await new Promise((resolve, reject) => { execFile(compiler, ['/nologo', ...args], { cwd, windowsHide: true, timeout: 60_000 }, (err, stdout) => (err ? reject(new Error(stdout || err.message)) : resolve())); });
};
const changed = (text, from, to) => { assert.ok(text.includes(from), from); return text.replaceAll(from, to); };

/** Compiled once: { electron, launcher }. The launcher with short limits, and without a message box. */
let made;
const programs = () => (made ||= (async () => {
  const scripts = path.join(base, 'made', 'scripts');
  fs.mkdirSync(path.join(base, 'made', 'build'), { recursive: true });
  fs.mkdirSync(scripts);
  for (const name of MADE_OF) fs.copyFileSync(path.join(ROOT, 'scripts', name), path.join(scripts, name));
  let text = changed(source, 'LookMs = 45000', `LookMs = ${LOOK_MS}`);
  text = changed(text, 'WriteMs = 300000', `WriteMs = ${WRITE_MS}`);
  text = changed(text, 'MessageBox.Show(', 'Told.Show(');
  text += `static class Told { public static void Show(string text, string caption, MessageBoxButtons b, MessageBoxIcon i) {
    File.WriteAllText(Path.Combine(Path.GetDirectoryName(Assembly.GetExecutingAssembly().Location), "told.txt"), text); } }`;
  fs.writeFileSync(path.join(scripts, 'launcher.cs'), text);
  fs.writeFileSync(path.join(base, 'made', 'stand-in.cs'), STAND_IN);
  const launcher = path.join(scripts, 'Switchboard.exe');
  const electron = path.join(base, 'made', 'electron.exe');
  await Promise.all([compile({ scripts, out: launcher }), csc(['/target:winexe', `/out:${electron}`, 'stand-in.cs'], path.join(base, 'made'))]);
  return { launcher, electron };
})());

/** A folder like that of the app. h.start(): runs the launcher and waits for the app. Answers how many ms the launcher took. */
async function make({ how = 'works', script = true, bundles = true } = {}) {
  const { launcher, electron } = await programs();
  const root = fs.mkdtempSync(path.join(base, 'Mein Brett é '));
  const at = (...parts) => path.join(root, ...parts);
  for (const dir of ['.git', 'scripts', 'public', 'tools', 'node_modules/electron/dist', 'data/electron']) fs.mkdirSync(at(dir), { recursive: true });
  fs.copyFileSync(launcher, at('scripts/Switchboard.exe'));
  fs.copyFileSync(electron, at('node_modules/electron/dist/electron.exe'));
  fs.copyFileSync(electron, at('tools/npm.exe'));
  for (const name of ['main.js', 'public/diagram-bundle.js', ...(script ? ['scripts/update-at-start.js'] : []), ...(bundles ? ['public/codemirror-bundle.js'] : [])]) fs.writeFileSync(at(name), '');
  fs.writeFileSync(at('how.txt'), how);
  const h = { root, at };
  h.lines = () => { try { return fs.readFileSync(at('log.txt'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  h.start = async (args = [], vars = {}) => {
    const apps = () => h.lines().filter((line) => line.startsWith('electron -')).length;
    const before = apps();
    const began = Date.now();
    const child = spawn(at('scripts/Switchboard.exe'), args, { stdio: 'ignore', windowsHide: true, env: { ...process.env, PATH: at('tools'), SWITCHBOARD_DATA_DIR: at('data'), ...vars } });
    const code = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', resolve); });
    const ms = Date.now() - began;
    assert.equal(code, 0);
    for (const until = Date.now() + 5000; apps() === before && Date.now() < until;) await new Promise((resolve) => { setTimeout(resolve, 20); });
    assert.equal(fs.existsSync(at('scripts/told.txt')), false, 'no message box');
    return ms;
  };
  h.step = `electron 1 here ${at('scripts', 'update-at-start.js')}`;
  return h;
}
const APP = 'electron - here .';

test('launcher: the update comes first, then what the pages need, then the app, and only the update runs as Node', { skip }, async () => {
  const h = await make({ bundles: false });
  await h.start(['--a', 'b c'], { ELECTRON_RUN_AS_NODE: '1' });
  assert.deepEqual(h.lines(), [h.step, 'done', 'npm - here run|bundle:codemirror', `${APP}|--a|b c`]);
});

test('launcher: without the script, and with one that fails, the app starts', { skip }, async () => {
  const [without, fails] = await Promise.all([make({ script: false }), make({ how: 'fails' })]);
  await Promise.all([without.start([], { ELECTRON_RUN_AS_NODE: '1' }), fails.start()]);
  assert.deepEqual(without.lines(), [APP]);
  assert.deepEqual(fails.lines(), [fails.step, 'fails', APP]);
});

test('launcher: a step that says much, and leaves a program with its output, does not hold it up', { skip }, async () => {
  const h = await make({ how: 'talks' });
  const ms = await h.start();
  assert.deepEqual(h.lines(), [h.step, 'done', APP]);
  assert.ok(ms < 5000, `${ms} ms`); // the program it left sleeps for 6 s
});

test('launcher: a step that hangs is ended, one that writes files is waited for and never ended', { skip }, async () => {
  const [hangs, writes, writesOn] = await Promise.all([make({ how: 'hangs' }), make({ how: 'writes' }), make({ how: 'writes on' })]);
  /** Whether the step still runs. Windows takes a moment for that. */
  const isStepThere = async (h) => {
    const pid = Number(fs.readFileSync(h.at('pid.txt'), 'utf8'));
    for (const until = Date.now() + 1500; Date.now() < until;) {
      try { process.kill(pid, 0); } catch { return false; }
      await new Promise((resolve) => { setTimeout(resolve, 50); });
    }
    return true;
  };
  const endsIt = hangs.start().then(async (ms) => { assert.equal(await isStepThere(hangs), false, 'the step that hangs was ended'); return ms; });
  const [short, long, longest] = await Promise.all([endsIt, writes.start(), writesOn.start()]);
  assert.ok(short >= LOOK_MS && short < 6000, `${short} ms`);
  assert.ok(long >= 2500, `${long} ms`);
  assert.ok(longest >= WRITE_MS, `${longest} ms`);
  assert.deepEqual(writes.lines(), [writes.step, 'done', APP]);
  assert.deepEqual(writesOn.lines(), [writesOn.step, APP]);
  for (const until = Date.now() + 5000; writesOn.lines().length < 3 && Date.now() < until;) await new Promise((resolve) => { setTimeout(resolve, 50); });
  assert.deepEqual(writesOn.lines().slice(2), ['done'], 'it went on to its end');
  assert.deepEqual(hangs.lines(), [hangs.step, APP], 'and this one did not');
});

test('launcher: while the app runs a click goes straight to it', { skip }, async () => {
  const h = await make();
  // Held as Chromium does it: nobody else may write.
  const hold = "$f = [System.IO.FileStream]::new($env:MARK, 'Create', 'Write', 'Read', 4096, 'DeleteOnClose'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Dispose()";
  const holder = spawn('powershell.exe', ['-NoProfile', '-Command', hold], { env: { ...process.env, MARK: h.at('data/electron/lockfile') }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  await new Promise((resolve, reject) => { holder.stdout.once('data', resolve); holder.once('exit', () => reject(new Error('the lock was not held'))); });
  await h.start();
  assert.deepEqual(h.lines(), [APP]);
  holder.stdin.end('\n');
  await new Promise((resolve) => { holder.removeAllListeners('exit'); holder.once('exit', resolve); });
  fs.writeFileSync(h.at('data/electron/lockfile'), ''); // left by a power cut
  await h.start();
  assert.deepEqual(h.lines().slice(1), [h.step, 'done', APP]);
});

test('launcher: its folder of the app, and its limits, are those of the script', () => {
  assert.equal(userDataFolder({ root: ROOT, env: { APPDATA: 'A' }, platform: 'win32', home: '' }), path.join('A', 'switchboard'));
  assert.match(source, /GetEnvironmentVariable\("APPDATA"\), "switchboard"\)/);
  const step = fs.readFileSync(path.join(ROOT, 'scripts', 'update-at-start.js'), 'utf8');
  const ms = (text, name) => Number(new RegExp(`\\b${name} = ([\\d_]+)`).exec(text)[1].replaceAll('_', ''));
  assert.ok(ms(source, 'LookMs') >= ms(step, 'FETCH_MS') + ms(step, 'LOCAL_MS') + 10_000);
  assert.ok(ms(source, 'WriteMs') >= Math.max(ms(step, 'OTHER_START_MS'), ms(step, 'MERGE_MS')) + 60_000);
  assert.ok(step.includes("'switchboard-update.json'") && source.includes('.git\\switchboard-update.json'));
});
