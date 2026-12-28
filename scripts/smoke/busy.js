'use strict';

// `npm run smoke -- --busy`: the app on a computer that is very slow. Linux only, about two minutes.
// Not part of CI: how long it takes says more about the computer than about the app.
//
// 20 busy stand-in sessions in 3 windows, while small programs use up the processors, and a stand-in
// for git, first in PATH, that sleeps 1 to 5 seconds before it runs the real one. For some checks one
// command of git takes longer than the app waits. `--cores 2` (the usual) is how many processors the app gets.
//
// While it goes through a day it reads every text that comes on the screen, and fails for one that is
// not true: the folders here are repositories with commits and changes, and stay so.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, shown, newWindow, openOlder, isAlive, programs, createChecks } = require('./checks');
const { makeTranscript } = require('./transcripts');

const NAMES = ['harbor', 'lighthouse', 'pier', 'dock', 'anchor'];
const SESSIONS = Array.from({ length: 20 }, (_, i) => ({ id: `e0000000-0000-4000-8000-${String(i).padStart(12, '0')}`, project: NAMES[i % NAMES.length], title: `Boat ${i}` }));
const WAIT_MS = 45000;
// Said of a folder here, each of these is wrong.
const UNTRUE = ['not a Git repository', 'No commits yet', 'Nothing has changed since', 'This folder does not exist', 'folder gone', 'That branch or tag is gone', 'No branch', 'does not take this name'];

/** What one git does: a line when it begins and when it ends, and its sleep. `slow` holds "least most", then lines "<folder> <command> <seconds>". */
const SLOW_GIT = (real, dir) => `#!/bin/bash
verb=; skip=
for a in "$@"; do
  if [ -n "$skip" ]; then skip=; continue; fi
  case "$a" in -c|-C) skip=1;; -*) ;; *) verb=$a; break;; esac
done
if [ -f '${dir}/slow' ]; then
  { read -r least most; for_verb=; while read -r where name s; do [ "$where" = "\${PWD##*/}" ] && [ "$name" = "$verb" ] && for_verb=$s; done; } < '${dir}/slow'
  echo "+ $$ $verb" >> '${dir}/log'
  trap 'echo "- $$ $verb" >> '"'${dir}/log'" EXIT
  sleep "\${for_verb:-$((least + RANDOM % (most - least + 1)))}"
  '${real}' "$@"
  exit $?
fi
exec '${real}' "$@"
`;

function fill(run) {
  if (process.platform !== 'linux') throw new Error('--busy runs on Linux only');
  run.env.SMOKE_LIVE = '1';
  const real = execFileSync('sh', ['-c', 'command -v git'], { env: { ...run.env, PATH: process.env.PATH } }).toString().trim();
  run.gits = path.join(run.root, 'gits');
  fs.mkdirSync(run.gits);
  for (const name of NAMES) {
    const git = (...args) => execFileSync(real, args, { cwd: run[name], env: run.env, stdio: 'pipe' });
    fs.writeFileSync(path.join(run[name], 'README.md'), `# ${name}\n`);
    git('init', '-q', '-b', 'main');
    for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false']]) git('config', key, value);
    git('add', '.');
    git('commit', '-q', '-m', `Open the ${name}`);
    git('branch', 'side');
    fs.appendFileSync(path.join(run[name], 'README.md'), 'A lantern is lit.\n');
    fs.writeFileSync(path.join(run[name], 'new.txt'), 'one\ntwo\n');
  }
  fs.writeFileSync(path.join(run.bin, 'git'), SLOW_GIT(real, run.gits), { mode: 0o755 });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const session of SESSIONS) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, turns: 20, startMs: Date.now() - 6 * 3600 * 1000 }));
  }
}

/** In the page: every text that is shown and holds one of the untrue ones, once, with the time. */
const WATCH = `(() => {
  const words = ${JSON.stringify(UNTRUE)};
  window.untrue = [];
  const look = () => {
    const text = document.body.innerText;
    for (const word of words) if (text.includes(word) && !window.untrue.includes(word)) window.untrue.push(word);
  };
  new MutationObserver(look).observe(document.body, { childList: true, subtree: true, characterData: true });
})(); 0`;

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--cores');
  const cores = Math.min(os.cpus().length, at > 0 ? Number(process.argv[at + 1]) || 2 : 2);
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  const pinned = `0-${cores - 1}`;
  execFileSync('taskset', ['-acp', pinned, String(app.child.pid)], { stdio: 'pipe' });
  // Not each a whole one: with more than that this program itself gets no time to look.
  const burners = Array.from({ length: cores * 2 }, () => spawn('taskset', ['-c', pinned, process.execPath, '-e', 'for (;;) {}'], { stdio: 'ignore' }));
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const times = [];
  const timed = async (name, act) => { const from = Date.now(); const answer = await act(); times.push([name, Date.now() - from]); return answer; };
  const slow = (least, most, ...verbs) => fs.writeFileSync(path.join(run.gits, 'slow'), [`${least} ${most}`, ...verbs, ''].join('\n'));
  const tab = (name) => (name === 'projects' ? page.eval(`clickTab('projects'); 1`) : page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`));
  const isTrue = async (where = page) => {
    const untrue = await where.eval('window.untrue.splice(0)');
    if (untrue.length) throw new Error(`it said: ${untrue.join(' / ')}`);
  };
  const gits = () => { try { return fs.readFileSync(path.join(run.gits, 'log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
  const repo = run.harbor;
  const at0 = JSON.stringify(repo);
  let id = null;

  try {
    await check('20 sessions start in 3 windows', async () => {
      [page] = await app.windows(1);
      await openOlder(page);
      for (let n = 2; n <= 3; n++) { await newWindow(page); await app.windows(n); await openOlder(app.pages.at(-1)); }
      for (const where of app.pages) await where.eval(WATCH, 30000);
      await timed('20 sessions are open', () => Promise.all(app.pages.map(async (where, i) => {
        for (const session of SESSIONS.filter((_, n) => n % 3 === i)) {
          await where.eval(`openSession(sessionMap.get('${session.id}')); 1`, 30000);
          await where.waitFor(`the text of ${session.title}`, `openSessions.get('${session.id}')?.terminal.buffer.active.length > 5`, WAIT_MS);
        }
      })));
      const open = await Promise.all(app.pages.map((where) => where.eval('[...openSessions.values()].filter((one) => !one.closed).length', 30000)));
      if (open.reduce((sum, n) => sum + n, 0) !== 20) throw new Error(`${open} of 20 sessions run`);
    });

    slow(1, 5);
    // The same in two windows at the same time, each with a repository of its own.
    const places = [[app.pages[0], 'harbor', 'log'], [app.pages[1], 'pier', 'status']];
    await check('the Git tab says what is so', async () => {
      await Promise.all(places.map(async ([where, name]) => {
        const made = await where.eval(`window.api.createProject({ name: 'Smoke ${name}', folders: [{ path: ${JSON.stringify(run[name])}, mode: 'in-place' }] })`, WAIT_MS);
        if (made.error) throw new Error(made.error);
        const own = JSON.stringify(made.id || made.project?.id);
        if (where === page) id = own;
        await where.eval('loadProjects()', 30000);
        await where.eval(`clickTab('projects'); 1`);
        await where.eval(`selectProject(${own}, { tab: 'git' }); 1`, 30000);
        await timed(`Git tab of ${name}: the first list`, () => where.waitFor('the changes', 'document.querySelectorAll(".git-file-row").length === 2', WAIT_MS));
        await where.waitFor('the last commit', `gitTabState(selectedProject().id).repositories[0].commits[0]?.subject === "Open the ${name}"`, WAIT_MS);
      }));
      for (const [where] of places) await isTrue(where);
    });

    await check('a git that takes longer than the app waits leaves the old list on the screen', async () => {
      slow(1, 1, ...places.map(([, name, verb]) => `${name} ${verb} 23`));
      await Promise.all(places.map(async ([where, name, verb]) => {
        const from = await where.eval('gitTabState(selectedProject().id).shownRequest || 0');
        await where.eval('renderProjectGitTab(selectedProject(), document.getElementById("git-workspace-view")); 1');
        await sleep(27000);
        const shows = await where.eval('[document.querySelectorAll(".git-file-row").length, gitTabState(selectedProject().id).repositories[0].commits[0]?.subject]');
        if (shows[0] !== 2 || shows[1] !== `Open the ${name}`) throw new Error(`after a slow git ${verb} it shows ${JSON.stringify(shows)} (${from})`);
        await isTrue(where);
      }));
      await picture(places[1][0]);
      const late = places[1][0];
      for (const scale of [1, 2]) {
        await late.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 600, deviceScaleFactor: scale, mobile: false });
        await sleep(400);
        await late.screenshot(path.join(out, `late-800-at-${scale}00.png`));
      }
      await late.send('Emulation.clearDeviceMetricsOverride');
      slow(1, 3);
    });

    await check('history, worktrees and a commit', async () => {
      await page.click('#git-workspace-history-tab', 'History');
      await timed('History: the first commit', () => page.waitFor('the commit', 'document.querySelector("#git-workspace-view").textContent.includes("Open the harbor")', WAIT_MS));
      await page.click('#git-workspace-worktrees-tab', 'Worktrees');
      await timed('Worktrees: the list', () => page.waitFor('the main folder', 'document.querySelectorAll(".wt-row").length === 1', WAIT_MS));
      await page.click('#git-workspace-changes-tab', 'Changes');
      await page.waitFor('the list', 'document.querySelectorAll(".git-file-row").length === 2', WAIT_MS);
      const staged = await timed('stage a file', () => page.eval(`window.api.projectGitStage(${id}, ${at0}, ['new.txt'], true)`, WAIT_MS));
      if (staged.error) throw new Error(staged.error);
      await isTrue();
    });

    await check('search, find in files, notes and Stats', async () => {
      const found = await timed('find in files: done', () => page.eval(`new Promise((resolve) => {
        const lines = [];
        window.api.onFindInFiles((m) => { if (m.id !== 987654) return; if (m.type === 'lines') lines.push(...m.files); if (m.type === 'done') resolve({ ...m, files: lines.length }); });
        window.api.findInFiles({ id: 987654, root: ${at0}, words: 'lantern' });
      })`, WAIT_MS));
      if (found.files !== 1 || found.error) throw new Error(`find in files: ${JSON.stringify(found)}`);
      await tab('sessions');
      await page.click('#search-input', 'the search box');
      await page.send('Input.insertText', { text: 'Boat 7' });
      await timed('search: the answer', () => page.waitFor('the answer', 'document.getElementById("search-status").textContent.includes("found")', WAIT_MS));
      await page.escape();
      for (const name of ['memory', 'stats', 'sessions']) { await tab(name); await sleep(1500); await picture(); }
      await isTrue();
    });

    await check('a key comes back from the terminal', async () => {
      const session = SESSIONS[0];
      await page.click(`${row(session)} .session-summary`, 'the row');
      await page.waitFor('the terminal', `activeSessionId === '${session.id}'`, WAIT_MS);
      const all = [];
      for (let i = 0; i < 20; i++) {
        all.push(await page.eval(`new Promise((resolve) => {
          const { terminal } = openSessions.get('${session.id}'), from = performance.now();
          const done = terminal.onWriteParsed(() => { done.dispose(); resolve(performance.now() - from); });
          window.api.sendInput('${session.id}', 'x');
        })`, 30000));
        await sleep(100);
      }
      all.sort((a, b) => a - b);
      times.push(['a key, the middle of 20', Math.round(all[10])], ['a key, the worst of 20', Math.round(all[19])]);
    });

    await check('it ends with everything', async () => {
      const pids = programs(run).map(({ pid }) => pid);
      const from = Date.now();
      for (const where of [...app.pages]) await app.closeWindow(where).catch(() => {});
      while (!app.exit && Date.now() - from < WAIT_MS) await sleep(200);
      if (!app.exit) throw new Error('the app still runs');
      times.push(['quit', Date.now() - from]);
      await sleep(3000);
      const left = pids.filter(isAlive);
      if (left.length) throw new Error(`${left.length} programs are left`);
    });
  } finally {
    for (const one of burners) one.kill('SIGKILL');
    fs.rmSync(path.join(run.gits, 'slow'), { force: true });
  }
  let now = 0, most = 0;
  const log = gits();
  for (const line of log) { now += line[0] === '+' ? 1 : -1; most = Math.max(most, now); }
  times.push(['gits started', log.filter((line) => line[0] === '+').length], ['gits at once, at most', most]);
  console.log(`\non ${cores} processors that are busy, git takes 1 to 5 s (ms, or a number)`);
  for (const [name, ms] of times) console.log(`${name.padEnd(44)}${String(ms).padStart(8)}`);
  console.log('');
}

module.exports = { projects: Object.fromEntries(NAMES.map((name) => [name, name])), fill, runChecks, totalMs: 420000 };
