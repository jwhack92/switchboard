#!/usr/bin/env node
'use strict';

// Counts the git processes of the REAL app for each thing the Git tab does.
//
//   node scripts/bench/git-steps.js [--app <dir>] [--idle-seconds 60] [--slow 150] [--list] [--json <file>]
//   on Linux without a screen: xvfb-run -a node scripts/bench/git-steps.js
//
// --app: another checkout, with its own node_modules and `npm run bundle:codemirror`.
// --slow: each start of git takes that many ms more, as on a Windows computer that is
// busy. Not on Windows itself, which needs no help. With 0 the chains are too short to see.
// --list: also each git with its arguments. --json: all of them, in a file.
//
// git itself says what is started: with GIT_TRACE2_EVENT each one writes a file (git
// 2.22 or later). So nothing is missed, not what a git starts either.
//
//   started      by the app
//   in a row     the longest chain of them where one began after the other had ended:
//                about that many times the start of one git is what somebody waits for
//   seconds      from the first start to the last end
//   by git       those a git started itself, as "git commit" does to tidy up
//
// Temporary folders and a stand-in for claude, as in run.js. No test: it has no limits.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const QUIET_MS = 900; // no git for that long: the step is over

/** "2026-12-22T10:00:00.123456Z" in ms, with the part after the point: a git can be done within one. */
const msOf = (time) => Date.parse(time) + Number(`0.${/\.\d{3}(\d+)/.exec(time)?.[1] || 0}`);

/** One git from its file of events: { args, from, to, own }, times in ms. own: the app started it. Null for a file without a start. */
function readTrace(text) {
  const events = text.split('\n').filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } });
  const start = events.find((event) => event.event === 'start');
  if (!start) return null;
  const end = events.findLast((event) => event.event === 'atexit' || event.event === 'exit' || event.event === 'signal');
  return { args: start.argv.slice(1), from: msOf(start.time), to: end ? msOf(end.time) : null, own: !start.sid.includes('/') };
}

/** The most gits of which each began after the one before had ended. */
function inARow(gits) {
  let count = 0;
  let until = -Infinity;
  for (const { from, to } of [...gits].sort((a, b) => a.to - b.to)) if (from >= until) { count += 1; until = to; }
  return count;
}

/** A command without what every look has before it. */
function shortArgs(args) {
  const out = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '-c') { i += 1; continue; }
    if (args[i] !== '--no-pager' && args[i] !== '--literal-pathspecs') out.push(args[i].length > 90 ? `${args[i].slice(0, 90)}…` : args[i]);
  }
  return out.join(' ');
}

function readOptions(argv) {
  const options = { app: path.join(__dirname, '..', '..'), idleSeconds: 60, slow: process.platform === 'win32' ? 0 : 150, list: false, json: null };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--list') options.list = true;
    else if (argv[i] === '--app' && argv[i + 1]) options.app = path.resolve(argv[i += 1]);
    else if (argv[i] === '--json' && argv[i + 1]) options.json = path.resolve(argv[i += 1]);
    else if (argv[i] === '--idle-seconds' && /^\d+$/.test(argv[i + 1])) options.idleSeconds = Number(argv[i += 1]);
    else if (argv[i] === '--slow' && process.platform !== 'win32' && /^\d+$/.test(argv[i + 1])) options.slow = Number(argv[i += 1]);
    else throw new Error(`unknown option ${argv[i]}`);
  }
  return options;
}

async function main() {
  const { App, waitFor, sleep } = require('../smoke/app');
  const { smokeEnv } = require('../smoke/folders');
  const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
  const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
  const options = readOptions(process.argv.slice(2));
  const run = makeRunFolder('switchboard-git-steps-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'bench-bin'), runDir: at('programs'),
    repo: at('work', 'harbor'), traces: at('traces'),
  }));
  process.once('SIGINT', () => cleanUp(run).then(() => process.exit(2)));
  const at = (...parts) => path.join(run.repo, ...parts);
  const git = (...args) => execFileSync('git', args, { cwd: run.repo, env: run.env, stdio: 'pipe' }).toString().trim();
  try {
    run.word = 'git-steps';
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin(run);
    proveStandin(run);
    if (process.platform === 'linux') {
      // A recycle bin, also where the computer has none.
      fs.writeFileSync(path.join(run.bin, 'trash-put'), '#!/bin/sh\nrm -rf -- "$@"\n', { mode: 0o755 });
      run.env.ELECTRON_TRASH = 'trash-cli';
    }

    if (options.slow) {
      // Only for the gits of the app, which have a trace.
      const real = execFileSync('sh', ['-c', 'command -v git'], { env: run.env }).toString().trim();
      fs.writeFileSync(path.join(run.bin, 'git'), `#!/bin/sh\n[ -z "$GIT_TRACE2_EVENT" ] || [ -n "$GIT_TRACE2_PARENT_SID" ] || sleep ${options.slow / 1000}\nexec '${real}' "$@"\n`, { mode: 0o755 });
    }

    // Two commits, one of them pushed, a second worktree, and three changed files.
    git('init', '-q', '-b', 'main');
    for (const [key, value] of Object.entries({ 'user.name': 'Bench', 'user.email': 'bench@example.invalid', 'commit.gpgSign': 'false', 'core.autocrlf': 'false' })) git('config', key, value);
    const names = ['hull.js', 'mast.js', 'sail.js'];
    for (const name of names) fs.writeFileSync(at(name), `let ${name.slice(0, 4)} = 1;\n`);
    git('add', '.');
    git('commit', '-q', '-m', 'Lay the keel');
    git('init', '-q', '--bare', path.join(run.root, 'origin.git'));
    git('remote', 'add', 'origin', path.join(run.root, 'origin.git'));
    git('push', '-q', '-u', 'origin', 'main');
    git('commit', '-q', '--allow-empty', '-m', 'Name the ship');
    git('worktree', 'add', '-q', '-b', 'berth', path.join(run.root, 'work', 'berth'));
    for (const name of names) fs.writeFileSync(at(name), `let ${name.slice(0, 4)} = 2;\n`);

    const app = run.app = new App({ env: { ...run.env, GIT_TRACE2_EVENT: run.traces }, userData: run.userData, appDir: options.app, logFile: path.join(run.root, 'app.log') });
    const [page] = await app.windows(1);
    await page.waitFor('the page', 'document.readyState === "complete" && window._getMyWindowId() != null');
    await page.eval(`localStorage.setItem('gitDiffScope', 'all'); 1`);

    const readAll = () => fs.readdirSync(run.traces).map((name) => readTrace(fs.readFileSync(path.join(run.traces, name), 'utf8')))
      .map((one) => one && { ...one, from: one.from - options.slow });
    /** Until all gits have ended and no new one has come for a while. */
    async function quiet() {
      let count = -1;
      let since = Date.now();
      await waitFor('git to be done', () => {
        const all = readAll();
        if (all.length !== count || all.some((one) => !one?.to)) { count = all.length; since = Date.now(); }
        return Date.now() - since >= QUIET_MS;
      }, 30_000);
    }
    const rows = [];
    async function step(name, act) {
      await quiet();
      for (const file of fs.readdirSync(run.traces)) fs.rmSync(path.join(run.traces, file));
      await act();
      await quiet();
      const all = readAll();
      const own = all.filter((one) => one.own).sort((a, b) => a.from - b.from);
      rows.push({ name, started: own.length, inARow: inARow(own), seconds: all.length ? (Math.max(...all.map((one) => one.to)) - Math.min(...all.map((one) => one.from))) / 1000 : 0, byGit: all.length - own.length, gits: own.map(({ args }) => args) });
    }

    const made = await page.eval(`window.api.createProject({ name: 'Harbor', folders: [{ path: ${JSON.stringify(run.repo)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    const id = JSON.stringify(made.id || made.project?.id);
    const path1 = JSON.stringify(run.repo);
    await page.eval('loadProjects()');
    await page.click('.sidebar-tab[data-tab="projects"]', 'the tab for projects');
    const changed = (count) => page.waitFor(`${count} changed files`, `document.querySelectorAll('.git-file-row').length === ${count}`, 15000);
    const view = (name) => page.click(`#git-workspace-${name}-tab`, name);
    // What the buttons do, without the way to them.
    const stage = (on) => page.eval(`(() => { const project = selectedProject(); const files = gitTabState(${id}).repositories[0].changes.filter((change) => change.path === 'hull.js');
      return window.api.projectGitStage(${id}, ${path1}, files, ${on}).then((answer) => { if (answer.error || answer.left.length) throw new Error(JSON.stringify(answer)); showGitChanges(project, ${path1}, answer.changes, answer.state); }); })()`);

    await step('open the project page', async () => {
      await page.eval(`selectProject(${id}, { tab: 'overview' }); 1`);
      await page.waitFor('the page of the project', `!!document.querySelector('#ws-side')`);
    });
    await step('open Changes', async () => { await page.eval(`selectProject(${id}, { tab: 'git' }); 1`); await changed(3); });
    await step('one file changes while it is open', async () => {
      fs.writeFileSync(at('hull.js'), 'let hull = 3;\n');
      await page.eval('refreshSideData(selectedProject()); 1'); // what a session that writes something leads to
      await page.waitFor('the new diff', `document.querySelector('.gd-files').textContent.includes('hull = 3')`);
    });
    await step('stage one file', () => stage(true));
    await step('unstage it', () => stage(false));
    await stage(true);
    await step('commit it', async () => {
      await page.waitFor('it to be staged', `document.getElementById('git-commit-why')?.textContent.includes('1 file staged')`);
      await page.click('#git-commit-text', 'the message');
      await page.send('Input.insertText', { text: 'Paint the hull' });
      await page.key('Enter', { keyCode: 13, modifiers: 2 });
      await page.waitFor('the commit', `document.querySelector('.gd-commit-said').textContent.startsWith('Committed')`, 30000);
    });
    await step('discard one file', async () => {
      await page.eval(`(() => { const project = selectedProject(); const files = gitTabState(${id}).repositories[0].changes.filter((change) => change.path === 'mast.js');
        return window.api.projectGitDiscard(${id}, ${path1}, files).then((answer) => { if (answer.error || answer.left.length) throw new Error(JSON.stringify(answer)); showGitChanges(project, ${path1}, answer.changes, answer.state); }); })()`, 30000);
      await changed(1);
    });
    await step('Changes to History, the first time', async () => { await view('history'); await page.waitFor('the commits', `document.querySelectorAll('.gg-subject').length > 2`, 15000); });
    await step('History to Changes', () => view('changes'));
    await step('Changes to History, again', () => view('history'));
    await step('History to Worktrees', async () => { await view('worktrees'); await page.waitFor('both worktrees', `document.querySelectorAll('.wt-row').length === 2`, 15000); });
    await step('Worktrees to Changes', () => view('changes'));
    await step('back to the project page', () => page.eval(`selectProject(${id}, { tab: 'overview' }); 1`));
    await page.eval(`selectProject(${id}, { tab: 'git' }); 1`);
    if (options.idleSeconds) await step(`nothing, for ${options.idleSeconds} seconds`, () => sleep(options.idleSeconds * 1000));

    const wide = Math.max(...rows.map(({ name }) => name.length)) + 2;
    console.log(`${''.padEnd(wide)}${'started'.padStart(9)}${'in a row'.padStart(10)}${'seconds'.padStart(9)}${'by git'.padStart(8)}`);
    for (const { name, started, inARow: row, seconds, byGit, gits } of rows) {
      console.log(name.padEnd(wide) + String(started).padStart(9) + String(row).padStart(10) + seconds.toFixed(1).padStart(9) + String(byGit).padStart(8));
      if (options.list) for (const args of gits) console.log(`    ${shortArgs(args)}`);
    }
    if (options.json) fs.writeFileSync(options.json, JSON.stringify(rows, null, 1));
  } catch (err) {
    console.error(err.stack);
    try { console.error(fs.readFileSync(path.join(run.root, 'app.log'), 'utf8').slice(-3000)); } catch { /* it never started */ }
    process.exitCode = 2;
  } finally {
    await cleanUp(run);
  }
}

module.exports = { readTrace, inARow, shortArgs };

if (require.main === module) main().then(() => process.exit());
