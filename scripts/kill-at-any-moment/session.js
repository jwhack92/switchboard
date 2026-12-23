'use strict';

// The app that is killed: its folder, a start of it, what it knows, and its processes.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('../smoke/app');
const { makeRunFolder, cleanUp, programs, isAlive } = require('../smoke/run-folder');
const { smokeEnv } = require('../smoke/folders');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { makeTranscript } = require('../smoke/transcripts');
const { encodeProjectPath } = require('../../encode-project-path');

const READY = 'document.readyState === "complete" && typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && window._getMyWindowId() != null';
const IDS = Array.from({ length: 6 }, (_, i) => `f000000${i}-0000-4000-8000-00000000000${i}`);
const j = JSON.stringify;

// Nobody is there to answer a window of the system, and the recycle bin is a folder of the run.
const inMainAtStart = (bin) => `(() => {
  const { createRequire } = process.getBuiltinModule('module');
  Object.assign(globalThis, createRequire(process.execPath)('electron'));
  const { renameSync, readdirSync } = process.getBuiltinModule('fs');
  const { basename, join } = process.getBuiltinModule('path');
  globalThis.killFile = null;
  dialog.showOpenDialog = async () => (killFile ? { canceled: false, filePaths: [killFile] } : { canceled: true, filePaths: [] });
  dialog.showSaveDialog = async () => (killFile ? { canceled: false, filePath: killFile } : { canceled: true });
  shell.trashItem = async (file) => { const bin = ${j(bin)}; renameSync(file, join(bin, readdirSync(bin).length + '-' + basename(file))); };
  shell.openExternal = async () => {};
  shell.openPath = async () => '';
})()`;

const runs = new Set();

function makeRun() {
  const run = makeRunFolder('switchboard-kill-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'),
    trash: at('trash'), temp: at('temp'), harbor: at('work', 'harbor'), quay: at('work', 'quay'), pier: at('work', 'pier'),
  }));
  runs.add(run);
  run.heard = path.join(run.root, 'heard.log');
  fs.writeFileSync(run.heard, '');
  run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
  // What is left in the temporary folder is left there by this app, and by nobody else.
  Object.assign(run.env, { TMPDIR: run.temp, TEMP: run.temp, TMP: run.temp, SMOKE_HEARD: run.heard });
  run.word = 'tide';
  writeStandin(run);
  proveStandin(run);
  run.git = (...args) => execFileSync('git', args, { cwd: run.harbor, env: run.env, stdio: 'pipe' }).toString().replace(/\n$/, '');
  run.git('init', '-q', '-b', 'main');
  for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false'], ['core.autocrlf', 'false'], ['gc.auto', '0']]) run.git('config', key, value);
  for (let i = 0; i < 12; i++) fs.writeFileSync(path.join(run.harbor, `boat-${i}.txt`), `The boat number ${i} is red.\n`.repeat(200));
  fs.appendFileSync(path.join(run.harbor, '.git', 'info', 'exclude'), 'large.txt\n');
  run.git('add', '.');
  run.git('commit', '-q', '-m', 'Open the harbor');
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  IDS.forEach((id, i) => {
    const cwd = [run.harbor, run.quay, run.pier][i % 3];
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(cwd));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd, title: `Session ${i}`, startMs: Date.now() - (3600 + i * 60) * 1000, turns: 2 }));
  });
  return run;
}

/** Starts the app and waits until its page knows the sessions. */
async function start(run, out) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
  const main = await app.main();
  // The dialogs of the system are answered from the start: one that comes up says what it asks.
  await app.windows(1).catch((err) => { throw Object.assign(err, { noWindow: true }); });
  const [page] = app.pages;
  await page.waitFor('the page', READY, 20000);
  await main.value(inMainAtStart(run.trash));
  Object.assign(run, { main, page });
  run.ask = (action, ...args) => page.eval(`window.api.${action}(${args.map((one) => j(one) ?? 'undefined').join()})`, 60000);
  return page;
}

/** Everything that was said to be kept, as plain values without ids that are made anew each time: from the app, and from the disk. */
async function look(run) {
  const kept = await run.page.eval(`(async () => {
    const api = window.api;
    const [lists, order, stars, colors, groups, global, keys, schedules, prompts, sets, marks] = await Promise.all([
      api.getProjectLists().then(JSON.parse), api.getSetting('sidebarProjectOrder'), api.getProjectStars(), api.getFolderColors(), api.getFolderGroups(),
      api.getSetting('global'), api.getAppKeys(), api.listSchedules(), api.savedPrompts('list'), api.startSets('list'), api.getBookmarks(),
    ]);
    const { sidebarWidth, ...settings } = global || {};
    const next = {};
    for (const id of ${j(IDS)}) next[id] = (await api.nextMessages('list', id)).items.map((one) => one.text);
    const sessions = {};
    for (const { sessions: some } of lists.allProjects) for (const one of some) {
      const { sessionId, name, starred, archived, color, labels } = one;
      sessions[sessionId] = { name, starred: !!starred, archived: !!archived, color, labels };
    }
    return {
      sessions, order: order?.order || [], stars, colors, groups: groups.map(({ name, folders }) => ({ name, folders })), settings, keys, next,
      schedules: Object.fromEntries((schedules.schedules || schedules).map(({ name, prompt, enabled, every }) => [name, { prompt, enabled: !!enabled, every }])),
      prompts: prompts.map(({ name, text }) => name + ': ' + text), sets: Object.fromEntries((Array.isArray(sets) ? sets : sets.sets).map(({ name, entries }) => [name, entries.length])),
      marks: Object.fromEntries(marks.marks.map(({ messageId, note }) => [messageId, note])),
    };
  })()`, 30000);
  return { ...kept, files: filesOf(run), git: gitOf(run), trash: trashOf(run) };
}

const readAll = (dir, names) => Object.fromEntries(names.map((name) => { try { return [name, fs.readFileSync(path.join(dir, name), 'utf8')]; } catch (err) { return [name, `cannot be read: ${err.code}`]; } }));
const filesOf = (run) => readAll(run.harbor, fs.readdirSync(run.harbor).filter((name) => !['.git', '.claude'].includes(name) && fs.statSync(path.join(run.harbor, name)).isFile()));

/** Without optional locks: this look must not write the index. */
function gitOf(run) {
  const git = (...args) => run.git('--no-optional-locks', ...args);
  return {
    log: git('log', '--first-parent', '--format=%s', 'main').split('\n'), status: git('status', '--porcelain', '--untracked-files=no').split('\n').filter(Boolean),
    branches: git('for-each-ref', '--format=%(refname:short)', 'refs/heads').split('\n'),
    worktrees: git('worktree', 'list', '--porcelain').split('\n').filter((line) => /^(worktree|locked|prunable)/.test(line)).map((line) => line.replace(run.root, '')),
    merging: fs.existsSync(path.join(run.harbor, '.git', 'MERGE_HEAD')),
  };
}

/** The texts in the recycle bin, whatever they are called there. */
function trashOf(run) {
  const texts = [];
  for (const entry of fs.readdirSync(run.trash, { recursive: true, withFileTypes: true })) if (entry.isFile()) texts.push(fs.readFileSync(path.join(entry.parentPath, entry.name), 'utf8'));
  return texts.sort();
}

/** Processes of this run, by what stands in their environment. Not on Windows, where nobody can ask for that. */
function processesOf(run) {
  if (process.platform !== 'linux') return [];
  const found = [];
  for (const pid of fs.readdirSync('/proc').filter((one) => /^\d+$/.test(one))) {
    try {
      if (!fs.readFileSync(`/proc/${pid}/environ`, 'latin1').includes(run.root)) continue;
      if (/^\d+ \([^]*\) Z/.test(fs.readFileSync(`/proc/${pid}/stat`, 'latin1'))) continue;
      found.push({ pid: Number(pid), command: fs.readFileSync(`/proc/${pid}/cmdline`, 'latin1').replaceAll('\0', ' ').slice(0, 160) });
    } catch {} // it has just ended
  }
  return found;
}

/**
 * As the power fails: all of them at the same moment. alone: only the main process, as in a crash;
 * what it has started finds out for itself.
 */
async function kill(run, { alone = false } = {}) {
  const { app } = run;
  const end = (pid) => { try { process.kill(pid, 'SIGKILL'); } catch {} };
  if (process.platform === 'win32') await app.kill();
  else if (alone) end(app.child.pid);
  else {
    // The group first, in one step; then those that left it: the terminals are sessions of their own.
    try { process.kill(-app.child.pid, 'SIGKILL'); } catch {}
    for (let left = processesOf(run); left.length; left = processesOf(run)) left.forEach(({ pid }) => end(pid));
  }
  await waitFor('the killed app to end', () => app.exit);
  for (const page of [...app.pages, run.main]) page?.ws.terminate();
}

/** When the script itself is stopped (Ctrl+C): no app and no folder of it stays. */
function endAll() {
  for (const run of runs) {
    for (let left = processesOf(run); left.length; left = processesOf(run)) for (const { pid } of left) try { process.kill(pid, 'SIGKILL'); } catch {}
    run.unmount?.();
    fs.rmSync(run.root, { recursive: true, force: true, maxRetries: 5 });
  }
}

module.exports = { endAll, makeRun, start, look, kill, processesOf, cleanUp, programs, isAlive, waitFor, sleep, IDS, READY };
