'use strict';

// One run of the random user: the real app in a folder of its own, the steps,
// and what must hold after each of them (rules.js).

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, Page, waitFor, sleep } = require('../smoke/app');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript, appendTurn } = require('../smoke/transcripts');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { openOlder, newWindow } = require('../smoke/checks');
const { smokeEnv } = require('../smoke/folders');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { aliveTerminals, preparePage } = require('../smoke/measure');
const { createHands } = require('./hands');
const { LOOK, createLasting, judge, judgeTyped, typedIn, short } = require('./rules');
const { PROJECTS, SESSIONS } = require('./steps');
const { createWatch } = require('./watch');
const { AGREES } = require('./newest');
const { KEPT } = require('./kept');
const { createRepo } = require('./repo');
const { fillOrigin, statusOf, judgeChanges, CHANGES } = require('./git-hands');
const { EDITORS, judgeEditors, judgeMarks } = require('./desk-hands');
const { agentWriter } = require('../smoke/agents-page');
const { listMoved } = require('./screen');
const { lookAtTerminals } = require('./terminals');
const { CARDS, judgeCards, judgeOrders, judgePlaces } = require('./card-hands');

const SETTLE_MS = 3000; // what is wrong for less was on its way
const RESTLESS_MS = 25000; // so long it looks for a moment in which nothing is wrong, when nothing of it stays
const POLL_MS = 8000; // a window asks this often who runs, when nothing does
const LOAD_MS = 15000; // for a new window, or a session that is opening, beside other copies
const STALL_MS = process.platform === 'win32' ? 1000 : 300; // a new window or terminal alone takes Windows half of that
const PAGE_MS = 1000; // a page that answers nothing for longer. Twice that with 14 sessions, beside other copies
const LATE_MS = 2000; // a key can take this long to a program
const COUNT_EVERY = 100; // steps
const LEADS_ON = new Set(['onCard', 'walk', 'moveCard', 'view', 'key', 'startSet', 'attempts', 'cloud', 'merge', 'pull', 'stopOther', 'work3', 'quit', 'headerMenu', 'details', 'notice', 'limit', 'switcher', 'takeBack', 'putAt', 'stopUndo', 'goOn']); // steps after which something else can come on screen
// Steps that nobody makes to see another part of the list, and that open nothing.
const LEAVES_LIST = new Set(['type', 'say', 'background', 'print', 'write', 'agents', 'context', 'pause', 'secondStart', 'fileFromOutside', 'cardSays', 'cardContext']);
// With the cards on top: what has them in another order rightly. A step that was in a hurry can have been one of them.
// One that was archived and brought back stands last, as one that was stopped and started again.
const MOVES_CARDS = new Set(['moveCard', 'onTop', 'quit', 'notice', 'archive', 'archiveAll', 'tidy']);
const movesCards = ({ kind, act }) => MOVES_CARDS.has(kind) || (kind === 'onCard' && act === 'archive');
const CARD_MS = 9000; // the words of a card are not read more often than every 4 s (active-top.js), and what they are read from comes a moment after its session
// Steps in which a session can be stopped by an answer that is not looked at one by one.
const STOPS_SOME = new Set(['archive', 'tidy', 'startSet', 'attempts', 'worktree', 'cloud', 'key', 'tab', 'merge', 'quit', 'switcher']);
const MAY_END_MS = 30000; // after one of those
const GONE_MS = 15000; // after it was stopped a program is gone, but for one that was told "stay"
const QUIT_MS = 45000; // programs that do not end get 20 s of it (quit-wait.js)
// As on a desk: Windows sets each screen to a scaling of its own.
const DESK = [{ width: 1280, height: 800, scale: 2 }, { width: 1536, height: 864, scale: 1.25 }, { width: 920, height: 700, scale: 1.5 }];
const READY = 'document.readyState === "complete" && typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && window._getMyWindowId() != null';

// The longest time in which main did nothing else. Only its own work counts: with
// several copies side by side it can also just wait for the processor.
const watchMain = (trash) => `(() => {
  const { createRequire } = process.getBuiltinModule('module');
  Object.assign(globalThis, createRequire(process.execPath)('electron'));
  // Nobody is there to answer a window of the system, and nothing may leave this computer.
  // Only the settings for another computer have a file, when the user takes one (newest.js).
  globalThis.randomUserFile = null;
  const isFile = (options) => options?.properties?.includes('openFile') && options.title === 'Import settings';
  dialog.showOpenDialog = async (...args) => (randomUserFile && isFile(args.at(-1)) ? { canceled: false, filePaths: [randomUserFile] } : { canceled: true, filePaths: [] });
  dialog.showSaveDialog = async (...args) => (randomUserFile && args.at(-1)?.title === 'Export settings' ? { canceled: false, filePath: randomUserFile } : { canceled: true });
  // The recycle bin: a folder of the run.
  const { renameSync, readdirSync } = process.getBuiltinModule('fs');
  const { basename, join } = process.getBuiltinModule('path');
  shell.trashItem = async (file) => { const bin = ${JSON.stringify(trash)}; renameSync(file, join(bin, readdirSync(bin).length + '-' + basename(file))); };
  shell.openExternal = async () => {};
  shell.openPath = async () => '';
  shell.showItemInFolder = () => {};
  const used = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
  let at = performance.now(), cpu = used();
  globalThis.randomUserStall = 0;
  setInterval(() => {
    const now = performance.now(), spent = used();
    globalThis.randomUserStall = Math.max(randomUserStall, Math.min(now - at, spent - cpu));
    at = now; cpu = spent;
  }, 20);
})()`;

const PULL = {
  state: 'OPEN', isDraft: false, reviewDecision: '', head: 'a'.repeat(40), author: 'me', comments: [], reviews: [],
  checks: [{ name: 'lint', flow: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', at: '2026-12-01T10:00:00Z' }],
};

function fill(run) {
  run.heard = path.join(run.runDir, 'heard.log');
  fs.writeFileSync(run.heard, '');
  run.env.SMOKE_HEARD = run.heard;
  run.env.SMOKE_SAID = '1';
  run.hook = path.join(run.env.LOCALAPPDATA || path.join(run.home, 'AppData', 'Local'), 'claude-ctx');
  run.cleared = new Set();
  for (const name of PROJECTS) fs.writeFileSync(path.join(run[name], 'README.md'), `# ${name}\n\nThe gate is red.\n`);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  git('init', '-q', '-b', 'master');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the harbor');
  // Two worktrees: one that can go and one with a file that Git does not have.
  for (const name of ['berth-plain', 'berth-kept']) git('worktree', 'add', '-q', '-b', name.replace('-', '/'), path.join(path.dirname(run.harbor), name));
  // Two branches to merge: one that fits, and one that has the same file with another text.
  const work = path.dirname(run.harbor);
  const commit = (dir, name, text) => { fs.writeFileSync(path.join(dir, name), text); git('-C', dir, 'add', name); git('-C', dir, 'commit', '-q', '-m', `Write ${name}`); };
  git('worktree', 'add', '-q', '-b', 'berth/ready', path.join(work, 'berth-ready'));
  commit(path.join(work, 'berth-ready'), 'crane.md', 'The crane is oiled.\n');
  commit(path.join(work, 'berth-kept'), 'tide.md', 'The tide is high.\n');
  commit(run.harbor, 'tide.md', 'The tide is low.\n');
  // The app makes the merge, with the name of the user.
  git('config', 'user.name', 'Smoke');
  git('config', 'user.email', 'smoke@example.invalid');
  // Not on Windows, where a script is not started for gh: there the checks stay off (newest.js).
  if (process.platform !== 'win32') fillOrigin(run, git, PULL);
  run.carried = path.join(run.root, 'carried.json');
  run.cargo = path.join(path.dirname(run.harbor), 'berth-kept', 'cargo.txt');
  fs.writeFileSync(run.cargo, 'The cargo of the berth.\n');
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# harbor\n\nThe gate is green.\n');
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'plans'), { recursive: true });
  fs.writeFileSync(path.join(run.home, '.claude', 'plans', 'paint.md'), '# Paint the gate\n\n- [ ] red\n');
  SESSIONS.forEach((session, i) => {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({
      sessionId: session.id, cwd: run[session.project], title: session.title, startMs: Date.now() - (3600 + i * 60) * 1000, turns: 2 + i % 5,
    }));
    if (i % 2 === 0) {
      fs.appendFileSync(path.join(dir, `${session.id}.jsonl`), JSON.stringify({ type: 'pr-link', sessionId: session.id, prNumber: 41 + i, prUrl: `https://github.com/acme/harbor/pull/${41 + i}`, prRepository: 'acme/harbor', timestamp: new Date(Date.now() - 3600000).toISOString() }) + '\n');
    }
  });
  fillWork(run);
  // For the Agents page, and for the page Work: two that are done and one that goes on.
  for (const session of SESSIONS.filter((_, i) => i % 3 === 0)) {
    const w = agentWriter({ home: run.home, cwd: run[session.project], session: session.id });
    ['mast', 'buoy', 'rope'].forEach((name, i) => w.begin({ id: `r${i}`, name: `Look at the ${name}`, task: `Look at the ${name}`, ms: Date.now() - 1800000 },
      w.line('assistant', [{ type: 'text', text: `The ${name} is violet.` }], Date.now() - 1700000, i < 2 ? { stop_reason: 'end_turn' } : {})));
    if (session.project === 'harbor') appendTurn(run.home, run, session, [path.join(run.harbor, 'README.md')], `toolu_${session.id}`, 'done', 'The gate is green.');
  }
}

/** Work of three sessions, one after the other, and notes that link to each other. */
function fillWork(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.lighthouse));
  run.chain = [1, 2, 3].map((n) => ({ id: `c0000000-0000-4000-8000-00000000000${n}` }));
  fs.mkdirSync(run.hook, { recursive: true });
  run.chain.forEach(({ id }, i) => {
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.lighthouse, title: `Lamp part ${'abc'[i]}`, startMs: Date.now() - (9 - i) * 3600000, turns: 3 }));
    if (i) fs.writeFileSync(path.join(run.hook, `${id}.origin.json`), JSON.stringify({ v: 1, session_id: id, source: 'clear', host_token: id, cleared_from: run.chain[i - 1].id, prior: [], ts: 1 }));
  });
  fs.mkdirSync(path.join(dir, 'memory'), { recursive: true });
  for (const [name, text] of Object.entries({ tide: 'See [[mole]] and [[quay]].', mole: 'See [[tide]].', quay: 'See [[gone]].', alone: 'No links.' })) fs.writeFileSync(path.join(dir, 'memory', `${name}.md`), `# ${name}\n\n${text}\n`);
}

/** Files for the hands in the project's own folder, each with a text of its own. */
function fillProject(root) {
  for (const [name, text] of Object.entries({ 'notes.md': 'one', 'two words.md': 'two', 'docs/a.md': 'three', 'docs/sub/b.md': 'four', 'docs/sub/c.md': 'five' })) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), `The boat number ${text}.\n`);
  }
}

// Said to the user as well: a session that ends while it is on its way to another window.
const REFUSED = /^console: \[tearoff\] the session was not moved Error: session is not running/;

/** An error in a few words that are the same each time it happens. */
const nameOfError = (text) => text.split('\n')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '<id>').replace(/file:\/\/\S*\//g, '').replace(/\d+/g, 'n').slice(0, 120);

/**
 * Does the steps in the real app. Answers { done, failure, passedOver }; failure is
 * { rule, text, step, looks }, the first thing that did not hold.
 *   ignore   rules that are not looked at
 *   tell     is called with each step and what came of it
 *   windows  how many it begins with; with 1 it stays at that one, else there are three at the most
 *   begin    so many sessions run from the start, spread over the windows
 *   beside   so many copies run at the same time, and each waits for a processor longer
 *   desk     the windows have different sizes and scalings
 *   cards    the active sessions stand on top of the list, as they do for everybody (card-hands.js)
 *   prints   the sessions that run from the start print all the time
 *   shoot    a folder for pictures of the windows after a failure; each: and of the window of each step
 */
async function runSteps(steps, { out, ignore = [], tell = () => {}, shoot = null, each = false, logName = 'app.log', windows = 2, begin = 0, desk = false, beside = 1, cards = false, prints = false }) {
  const run = Object.assign(makeRunFolder('switchboard-random-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'), trash: at('trash'),
    ...Object.fromEntries(PROJECTS.map((name) => [name, at('work', name)])),
  })), {});
  let done = 0;
  const passedOver = new Map();
  const restless = new Map(); // rule -> how often it was broken at the end of a step in which something was wrong all the time, but nothing for long
  const used = new Set(); // what was done, as "cloud attach": to choose seeds by (seeds.js)
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin(run);
    proveStandin(run);
    fill(run);
    const repo = createRepo({ dir: run.harbor, env: run.env, origin: run.origin, pulls: run.pulls });
    const logFile = path.join(out, logName);
    let app = run.app = new App({ env: run.env, userData: run.userData, logFile, inspect: true, activeOnTop: cards });
    let main = await app.main();
    const inMain = (expression) => main.value(expression);
    await app.windows(1);
    await app.pages[0].waitFor('the page', READY, 20000);
    await inMain(watchMain(run.trash));
    const openAll = async (page) => {
      if (cards) { await page.waitFor('the line of all others', '!!document.getElementById("others-head")', 20000); await page.value('document.querySelector("#others-head.collapsed")?.click()'); }
      await openOlder(page);
    };
    await openAll(app.pages[0]); // none of them runs: they are all behind that line
    await app.pages[0].waitFor('the list', `document.querySelectorAll('#sidebar-content .session-item').length >= ${SESSIONS.length + 1}`, 20000);
    const made = await app.pages[0].eval(`window.api.createProject({ name: 'Smoke harbor', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    run.project = (made.project || made).root;
    run.projectId = (made.project || made).id;
    fillProject(run.project);
    for (const { id } of SESSIONS.filter(({ project }) => project === 'harbor').slice(0, 6)) {
      const filed = await app.pages[0].eval(`window.api.setSessionAssignment('${id}', ${JSON.stringify((made.project || made).id)}, null)`);
      if (filed?.error || !(made.project || made).id) throw new Error(filed.error);
    }
    await app.pages[0].eval('loadProjects()');
    for (let n = 2; n <= windows; n++) {
      await newWindow(app.pages[0]);
      await app.windows(n);
      await app.pages.at(-1).waitFor('the page', READY, 20000);
      await openAll(app.pages.at(-1));
    }

    if (desk) for (const [i, page] of app.pages.entries()) {
      const { width, height, scale } = DESK[i % DESK.length];
      await inMain(`(BrowserWindow.fromId(${await page.value('myWindowId')}).setSize(${width}, ${height}), true)`);
      await page.send('Emulation.setDeviceMetricsOverride', { width: 0, height: 0, deviceScaleFactor: scale, mobile: false });
    }

    // --- What the programs got ---
    let readTo = 0;
    const started = new Map(); // sessionId: the pid that started last
    const startedAt = new Map();
    // One that was told to stop takes nothing more, however long its program goes on.
    const stopped = new Map();
    const wentOn = new Map(); // pid: the id it has since a /clear
    const mayEnd = new Map(); // pid: until when it can end by what somebody asked. Of what is not looked at one by one, not for ever
    const endsSoon = new Map(); // the same for a session whose program has not said yet that it is there
    const diedAt = new Map();  // pid: when it was seen first that it is gone
    const asked = new Map();   // pid: when somebody said yes to a question about it
    const deaf = new Set();   // pids that were told "stay"
    const watch = createWatch({ run, repo, folders: [run.project, ...PROJECTS.map((name) => run[name])], sessions: SESSIONS, isStopped: (pid, id) => stopped.get(id) === pid, nowOf: (pid, id) => wentOn.get(pid) || id, edited: [path.join(run.harbor, 'README.md')] });
    watch.keep(run.cargo);
    function heard() {
      const all = fs.readFileSync(run.heard);
      const end = all.lastIndexOf(10) + 1;
      const got = {};
      for (const line of all.subarray(readTo, end).toString().split('\n').filter(Boolean)) {
        const { pid, sessionId, data, told, from } = JSON.parse(line);
        if (from) {
          wentOn.set(pid, sessionId);
          started.delete(from);
          started.set(sessionId, pid);
          startedAt.set(sessionId, Date.now());
          run.cleared.add(sessionId);
          if (typing.anything.has(from)) typing.anything.set(sessionId, Date.now()); // a key that was pressed at that moment
          watch.promised.moved(from, sessionId);
          continue;
        }
        if (told) { stopped.set(sessionId, pid); continue; } // by whatever way: the word "stay" keeps it alive
        if (data === null) { watch.startsAnew(sessionId); if (Date.now() < endsSoon.get(sessionId)) mayEnd.set(pid, Infinity); started.set(sessionId, pid); startedAt.set(sessionId, Date.now()); } else got[sessionId] = (got[sessionId] || '') + watch.take(sessionId, data);
      }
      readTo = end;
      return got;
    }
    const readText = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
    const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const failing = new Set(); // pids that were told "fail": they are about to end
    const isStarted = (id) => started.has(id) && !failing.has(started.get(id)) && isAlive(started.get(id)) && stopped.get(id) !== started.get(id);

    // --- The windows, which come and go ---
    async function findWindows() {
      const targets = await app.targets();
      for (const page of [...app.pages]) {
        if (targets.some((t) => t.id === page.targetId)) {
          if (page.leaving && Date.now() - page.leaving > 5000) throw new Error('a window that was closed is still there');
          continue;
        }
        page.ws.terminate();
        app.pages.splice(app.pages.indexOf(page), 1);
      }
      for (const target of targets) {
        if (app.pages.some((page) => page.targetId === target.id)) continue;
        app.pages.push(await new Page(target, (text) => app.errors.push(text), app).open());
      }
      return app.pages.filter((page) => !page.leaving);
    }

    const typing = { expected: {}, maybe: {}, anything: new Map(), got: {} };
    const hands = createHands({ run, repo, inMain, typing, promised: watch.promised, isStarted, noteStopped: (id, surely = true) => { const pid = started.get(id); mayEnd.set(pid, Infinity); if (surely) { stopped.set(id, pid); if (!asked.has(pid)) asked.set(pid, Date.now()); } },
      mayEndSoon: (id) => { endsSoon.set(id, Date.now() + 15000); if (started.has(id)) mayEnd.set(started.get(id), Infinity); }, hear: look, crash, gone,
      isAlive: (id) => isAlive(started.get(id)), isDeaf: (id) => deaf.has(started.get(id)), mostOpen: begin || undefined, quit, startAgain, slow, windows: () => app.pages.filter((page) => !page.leaving), mostWindows: windows === 1 ? 1 : 3 });

    /** Every window works so many times slower for the next steps, as on a computer that has other things to do. */
    let slower = { times: 1, left: 0 };
    async function slow(times, count) {
      slower = { times, left: count };
      for (const page of app.pages.filter((one) => !one.leaving)) {
        await page.send('Emulation.setCPUThrottlingRate', { rate: times }).catch(() => {});
        page.send = (method, params, ms = 10000) => Page.prototype.send.call(page, method, params, ms * times); // its answers take as many times longer
      }
      return true;
    }

    /** Whether a window that was closed is gone for the app too: only then others may have what was typed in it. */
    async function gone(page) {
      for (const from = Date.now(); Date.now() - from < 5000; await sleep(100)) if (!(await app.targets()).some((one) => one.id === page.targetId)) { await sleep(200); return true; }
      return false;
    }

    /** The page of a window crashes, and the app puts a new one in its place. More often than that it gives up, by design (CRASH_LIMIT in main.js). */
    const crashes = new Map();
    async function crash(page) {
      const id = await page.value('myWindowId');
      const before = (crashes.get(id) || []).filter((at) => Date.now() - at < 125000);
      if (before.length >= 2) return page;
      crashes.set(id, [...before, Date.now()]);
      if (watch.promised.marks.size) await sleep(700); // the words of the last moment may go with it (typed-drafts.js)
      app.expects = /the page of window \d+ crashed/;
      const next = await app.crash(page);
      await next.waitFor('the page after a crash', READY, 20000);
      return next;
    }

    /** The app is started once more: that one ends, and the windows are those that were there. */
    async function startAgain() {
      // A page that is just loaded again is not among the targets for a moment, and its window is there all the same.
      const count = () => inMain(`BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith('/public/index.html')).length`);
      const before = await count();
      const second = new App({ env: run.env, userData: run.userData, logFile });
      try {
        await waitFor('the second start to end', () => second.exit, LOAD_MS * 2);
      } catch (err) {
        await second.kill();
        return { found: [{ rule: 'a second start stays', text: err.message }] };
      }
      const now = await count();
      return now === before ? true : { found: [{ rule: 'a second start changes the windows', text: `there were ${before} windows, and now ${now}` }] };
    }

    /** Quit, and the answer to its question. When the app ends it is started again. */
    async function quit(answer, restore) {
      const pages = app.pages.filter((page) => !page.leaving);
      await pages[0].eval(`window.api.mergeSetting('global', { restoreOnStartup: ${JSON.stringify(restore)} })`);
      const asks = async () => { for (const page of pages) if (await page.value('!!document.querySelector("dialog.quit-question")').catch(() => false)) return page; return null; };
      await main.send('Runtime.evaluate', { expression: 'app.quit()' });
      main.ws.terminate(); // the app does not end while a debugger is connected
      const asked = await waitFor('the question before a quit, or its end', async () => app.exit || asks(), QUIT_MS);
      if (!app.exit) {
        await sleep(450); // a key sooner than this is none
        if (answer === 'Escape' || answer === 'Cancel' || answer === 'session') {
          const press = { Cancel: '.add-project-cancel-btn', session: '.quit-question-session' }[answer];
          if (!press || !await asked.value(`(() => { const el = document.querySelector('dialog.quit-question ${press}'); el?.click(); return !!el; })()`)) await asked.escape();
          await waitFor('the question before a quit to close', async () => !await asks());
          main = await app.main();
          return true;
        }
        await asked.value(`document.querySelector('dialog.quit-question .app-dialog-danger').click()`).catch(() => {});
        await waitFor('the app to end', () => app.exit, QUIT_MS);
      }
      const { exit: { code, signal } } = app;
      const left = app.takeErrors();
      for (const page of app.pages) page.ws.terminate();
      if (code !== 0) return { found: [{ rule: 'the quit went wrong', text: `code ${code}, signal ${signal}` }] };
      const alive = [...started].filter(([, pid]) => isAlive(pid));
      if (alive.length) await sleep(500);
      const still = alive.filter(([, pid]) => isAlive(pid));
      if (still.length) return { found: [{ rule: 'a program is left after a quit', text: `${still.length} programs still run` }] };
      heard();
      Object.assign(typing, { expected: {}, maybe: {}, got: {} });
      typing.anything.clear();
      app = run.app = new App({ env: run.env, userData: run.userData, logFile, inspect: true, activeOnTop: cards });
      app.errors.push(...left);
      main = await app.main();
      await waitFor('a window', async () => (await findWindows()).length, 20000);
      await inMain(watchMain(run.trash));
      for (const page of await findWindows()) await page.waitFor('the page', READY, 20000);
      return true;
    }

    /** What is wrong now. */
    async function look() {
      const pages = await findWindows();
      const looks = [], differs = [], unsavedTexts = [], tops = [];
      let gitStatus = null;
      let waiting = null;
      if (!pages.length) return { looks, found: [{ rule: 'no window', text: 'the app runs without a window' }] };
      for (const page of pages) {
        if (!await page.value(READY)) return { looks, found: [{ rule: 'page not loaded', text: 'a window does not finish loading' }] };
        looks.push(await page.value(LOOK));
        page.windowId = looks.at(-1).window;
        if (cards) tops.push(await page.eval(CARDS));
        const { wrong, next } = await page.eval(AGREES(waiting ? [] : watch.asked()));
        wrong.push(...await page.eval(KEPT));
        const { editors, unsaved } = await page.value(EDITORS);
        unsavedTexts.push(...unsaved);
        differs.push(...judgeEditors(looks.at(-1).window, editors, readText));
        const changes = await page.value(CHANGES(run.projectId, run.harbor));
        if (changes) differs.push(...judgeChanges(looks.at(-1).window, changes, gitStatus ||= statusOf(repo)));
        waiting ||= next;
        differs.push(...wrong.map((text) => ({ rule: 'not as main has it', text: `window ${looks.at(-1).window}: ${text}` })));
      }
      for (const [id, data] of Object.entries(heard())) typing.got[id] = (typing.got[id] || '') + data;
      for (const [id, pid] of started) {
        if (!isAlive(pid)) {
          if (!diedAt.has(pid)) diedAt.set(pid, Date.now());
          if (SESSIONS.some((one) => one.id === id) && !stopped.has(id) && !(mayEnd.get(pid) >= diedAt.get(pid))) differs.push({ rule: 'session ended unasked', text: `nobody has stopped ${short(id)}` });
        } else if (Date.now() - asked.get(pid) > GONE_MS * slower.times && !deaf.has(pid)) differs.push({ rule: 'what was ended still runs', text: `${short(id)} was stopped, and its program ${pid} runs` });
      }
      const { marks } = watch.promised;
      if (marks.size) differs.push(...judgeMarks(marks, watch.projectTexts(), unsavedTexts, (file) => watch.promised.bins && !fs.existsSync(file)));
      return { looks, tops, found: [...judge(looks), ...tops.flatMap(judgeCards), ...judgeOrders(tops), ...differs, ...repo.look(), ...watch.look(looks, waiting), ...judgeTyped(typing.got, typing.expected, [...typing.anything.keys()], typing.maybe)] };
    }

    const awayFromList = () => Promise.all(app.pages.map((page) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 5 }).catch(() => {})));

    /** Looks until nothing is wrong. What is wrong for SETTLE_MS without a break is a fault. */
    async function settle() {
      const from = Date.now(), lasting = createLasting();
      let letGo = false;
      for (let wait = 20; ; wait = Math.min(wait * 1.5, 200)) {
        let state;
        try { state = await look(); } catch (err) {
          app.assertRunning();
          state = { looks: [], found: [{ rule: 'window does not answer', text: err.message }] };
        }
        state.found = state.found.filter(({ rule }) => !ignore.includes(rule));
        // While the pointer is on the list, what is new there waits. Every second time it goes away first, so that all of it is seen.
        const isHeld = state.tops?.some((top) => top?.isHeld);
        if (isHeld && done % 2 && !letGo) {
          letGo = true;
          await awayFromList();
          await sleep(100);
          continue;
        }
        const patienceOf = ({ rule }) => (rule === 'page not loaded' || state.looks.some((l) => l.open.some((s) => s.opening)) ? LOAD_MS
          : ['runs unseen', 'lists differ'].includes(rule) ? POLL_MS + SETTLE_MS : /card|on top|in the list/.test(rule) ? CARD_MS : SETTLE_MS) * slower.times;
        const stays = lasting(state.found, Date.now()).filter((one) => one.forMs > patienceOf(one));
        if (stays.length || !state.found.length) return { ...state, found: stays };
        if (Date.now() - from > RESTLESS_MS * slower.times) {
          for (const { rule, text } of state.found) restless.set(rule, { times: (restless.get(rule)?.times || 0) + 1, step: done, text });
          return { ...state, found: [] };
        }
        // The list holds its rows while the pointer is on it.
        if (state.found.some(({ rule }) => rule === 'lists differ') || isHeld) await awayFromList();
        await sleep(wait);
      }
    }

    async function errors() {
      const found = app.takeErrors().filter((text) => !REFUSED.test(text)).map((text) => ({ rule: `error: ${nameOfError(text)}`, text }));
      const faults = await app.pages.find((page) => !page.leaving).eval(`window.api.getMainFaults().then((list) => list.map((f) => { window.api.clearMainFault(f.id); return f.kind + ' ' + f.firstLine; }))`);
      // That a program does not end (the word "stay") is for the app to say.
      found.push(...faults.filter((text) => !text.startsWith('stop-stalled')).map((text) => ({ rule: `main: ${nameOfError(text)}`, text })));
      const stall = await inMain('(() => { const ms = Math.round(randomUserStall); randomUserStall = 0; return ms; })()');
      if (stall > STALL_MS) found.push({ rule: 'main is slow', text: `main worked for ${stall} ms without a pause` });
      for (const page of app.pages.filter((one) => !one.leaving)) {
        const long = await page.value('(() => { const ms = Math.round(window.randomUserLong?.ms || 0); if (ms) randomUserLong.ms = 0; return ms; })()').catch(() => 0);
        if (long > PAGE_MS * slower.times * (begin ? 2 : 1) * (beside > 2 ? 2 : 1)) found.push({ rule: 'page is slow', text: `a page did nothing else for ${long} ms` });
      }
      return found.filter(({ rule }) => !ignore.includes(rule));
    }

    /** Terminals, listeners and timers that nobody lets go of. */
    async function count() {
      const found = [];
      for (const page of await findWindows()) {
        await page.send('HeapProfiler.collectGarbage', {}, 60000);
        const terminals = await aliveTerminals(page);
        const wanted = await page.value('openSessions.size + taskLogViews.size');
        // Some places keep one until the next switch: where the user left off, the details, those still in sight in the
        // grid, what is on the way out, and the debugger the last error's. One that is never let go comes again and again.
        if (terminals > wanted + 7) found.push({ rule: 'terminals grow', text: `${terminals} terminals are alive, and ${wanted} are open` });
        const listeners = await page.send('Runtime.evaluate', { expression: 'document' })
          .then(({ result }) => page.send('DOMDebugger.getEventListeners', { objectId: result.objectId })).then((r) => r.listeners);
        const onWindow = await page.send('Runtime.evaluate', { expression: 'window' })
          .then(({ result }) => page.send('DOMDebugger.getEventListeners', { objectId: result.objectId })).then((r) => r.listeners);
        // By the place in the scripts: one that is loaded late adds some of its own, and what is never taken off comes from one place again and again.
        const places = {};
        for (const { type, scriptId, lineNumber } of [...listeners, ...onWindow]) { const place = `${type} of script ${scriptId}, line ${lineNumber + 1}`; places[place] = (places[place] || 0) + 1; }
        const layers = await page.value('document.querySelectorAll(KEY_LAYERS).length');
        if (layers) continue; // each has a few of its own
        // Kept in the page: after a reload both begin again.
        await preparePage(page);
        const timers = await page.value('smokeTimers.timeouts.size + smokeTimers.intervals.size');
        const first = await page.value(`(window.randomUserFirst ||= ${JSON.stringify({ places, timers })})`);
        for (const [place, n] of Object.entries(places)) {
          const before = first.places[place] || 0;
          if (n > before + wanted + 3) found.push({ rule: 'listeners grow', text: `${n} listeners for ${place}, and ${before} before` });
        }
        if (timers > first.timers + 40) found.push({ rule: 'timers grow', text: `${timers} timers are set, and ${first.timers} before` });
      }
      // What was measured was work for main too.
      await inMain('randomUserStall = 0');
      return found.filter(({ rule }) => !ignore.includes(rule));
    }

    /** Nothing may lie over the page that Escape does not take away. */
    async function wayOut(page) {
      for (let i = 0; i < 6; i++) {
        if (!await page.value('!!document.querySelector(KEY_LAYERS)')) return [];
        if (await page.value('!!document.querySelector(".app-dialog, .quit-question")')) await sleep(650);
        // A box with something typed in it asks, and Escape there goes back to the text: the way out is "Discard".
        if (await page.value(`document.querySelector('.app-dialog .add-project-actions button:last-child')?.textContent === 'Discard'`)) { hands.forget(page); await page.sayYes(); } else await page.escape();
        await sleep(60);
      }
      return [{ rule: 'no way out', text: `Escape does not close ${await page.value('[...document.querySelectorAll(KEY_LAYERS)].at(-1)?.className')}` }];
    }

    /** Who has opened a session waits for its program before typing. On Windows that takes seconds. */
    async function untilStarted(page) {
      const opened = `(() => { const e = openSessions.get(activeSessionId); return e && !e.closed && !e.openFailure ? activeSessionId : null; })()`;
      for (const from = Date.now(); Date.now() - from < LOAD_MS; await sleep(100)) {
        const id = await page.value(opened);
        if (!SESSIONS.some((session) => session.id === id) || (started.has(id) && isAlive(started.get(id)))) return;
        await look(); // reads what the programs say
      }
    }

    /** What a terminal shows a moment after its program printed it. */
    async function terminals() {
      if (ignore.includes('terminal shows something else') || process.platform === 'win32') return []; // the console of Windows draws anew what it was given
      const patienceMs = SETTLE_MS * slower.times, lasting = createLasting();
      // The same one all that time: when many print, there is always one that has just ended and is behind for a moment.
      for (const from = Date.now(); Date.now() - from < 2 * patienceMs; await sleep(150)) {
        const found = await lookAtTerminals(app.pages.filter((page) => !page.leaving), run.runDir, (id) => (isAlive(started.get(id)) ? started.get(id) : null) /* another one can have begun there since */).catch(() => []);
        const stays = lasting(found, Date.now()).filter(({ forMs }) => forMs > patienceMs);
        if (stays.length || !found.length) return stays;
      }
      return [];
    }

    if (begin) {
      for (const [i, { id }] of SESSIONS.slice(0, begin).entries()) await app.pages[i % app.pages.length].eval(`openSessionHere(sessionMap.get('${id}')).then(() => 1)`);
      await waitFor(`${begin} programs`, () => { heard(); return SESSIONS.slice(0, begin).every(({ id }) => isStarted(id)); }, 60000);
      for (const [i, text] of ['ask', 'work', 'box', 'lines 200 20', 'permit', 'stay'].slice(0, begin).entries()) await hands.sayTo(SESSIONS[i].id, text);
    }
    let countAt = COUNT_EVERY;
    let removesUntil = 0;
    let placed = new Map(), placedAt = -1, placedMs = 0; // window -> its cards when it was looked at last, after which step, and when
    if (begin > 5) deaf.add(started.get(SESSIONS[5].id)); // that was the one with "stay"
    const first = await settle();
    let lists = new Map(first.looks.map((look) => [look.window, look.screen.list]));
    await errors(); // what the start took is not the user's
    for (const [i, step] of steps.entries()) {
      const there = app.pages.filter((p) => !p.leaving);
      const page = there[step.w % there.length];
      const before = app.pages.length;
      let acted;
      if (/^(worktree|attempts)$/.test(step.kind)) removesUntil = Date.now() + MAY_END_MS * 2;
      repo.given.anyBranch = Date.now() < removesUntil; // a branch can go with its worktree
      if (STOPS_SOME.has(step.kind)) for (const pid of started.values()) if (!(mayEnd.get(pid) > Date.now() + MAY_END_MS)) mayEnd.set(pid, Date.now() + MAY_END_MS * slower.times);
      try { acted = await hands.do(page, step); } catch (err) {
        app.assertRunning();
        acted = `not done: ${err.message}`; // its window closed or was loaded again under it
      }
      for (const [id, pid] of started) {
        if (/(^|\r)fail\r/.test(typing.expected[id] || '')) { mayEnd.set(pid, Infinity); failing.add(pid); }
        if (/(^|\r)stay\r/.test(typing.expected[id] || '')) deaf.add(pid);
      }
      if (slower.left && !--slower.left) await slow(1, 0);
      // It has seen itself what went wrong.
      let own = (acted?.found || []).filter(({ rule }) => !ignore.includes(rule));
      if (acted?.found) acted = true;
      done++;
      if (movesCards(step)) placed = new Map();
      if (prints && done % 5 === 1) for (const { id } of SESSIONS.slice(6, 6 + begin)) if (isStarted(id) && !/\/clear/.test(typing.expected[id] || '')) await hands.sayTo(id, 'lines 150 60').catch(() => {});
      if (!acted) passedOver.set(step.kind, (passedOver.get(step.kind) || 0) + 1);
      else used.add(`${step.kind} ${step.act || step.view || step.query || step.from || step.how || step.end || step.text || step.key || step.label || step.set || step.field || step.which || ''}`.trim());
      tell(step, acted);
      if (each) { await sleep(300); if (!page.closed) await page.screenshot(path.join(shoot, `step-${String(step.at).padStart(4, '0')}.png`)).catch(() => {}); }
      const isLast = step === steps.at(-1);
      // Not after a move: the session comes on screen there, and who goes to another window looks first.
      // Nor before typing, after something that opens: what comes on screen takes the keyboard, as it was asked to.
      const moves = step.kind === 'move' || (step.kind === 'key' && step.key === 'Ctrl+Shift+O') || (LEADS_ON.has(step.kind) && ['type', 'say'].includes(steps[i + 1]?.kind));
      // What it does to the list is seen later; one that is passed over has looked for its row there.
      if ((!acted || step.hurry) && !LEAVES_LIST.has(step.kind)) lists = new Map();
      if (step.hurry && !isLast && acted && !moves && !own.length) { if (step.kind.endsWith('Window')) await findWindows().catch(() => {}); continue; }
      if (!acted && !isLast) continue;
      if (/Window|move|reload|yped|crash|setting/.test(step.kind) || app.pages.length !== before) await sleep(60);
      let { looks, tops = [], found } = own.length ? { looks: [], found: own } : await settle();
      if (cards && !found.length) {
        const still = LEAVES_LIST.has(step.kind) && placedAt === done - 1; // what a step did that was passed over nobody has seen
        const moved = (now) => now.flatMap((top) => judgePlaces(placed.get(top?.window), top, { still, isNew: (id) => startedAt.get(id) > placedMs, goesOn: (id) => run.cleared.has(id) })).filter(({ rule }) => !ignore.includes(rule));
        if (moved(tops).length) { await sleep(500 * slower.times); tops = (await look()).tops || []; } // rows slide to a new place
        found = moved(tops);
        placed = new Map(tops.filter(Boolean).map((top) => [top.window, top]));
        placedAt = done;
        placedMs = Date.now();
      }
      if (!found.length) found = await terminals();
      const now = new Map(looks.map((look) => [look.window, look.screen.list]));
      if (!found.length && LEAVES_LIST.has(step.kind) && !ignore.includes('the list moved by itself')) {
        for (const [window, list] of now) {
          // Of the same length and at the same place: a folder that was used went above the others, as it should.
          if (!listMoved(lists.get(window), list) || (list.top === lists.get(window).top && list.most === lists.get(window).most)) continue;
          await sleep(300 * slower.times); // rows slide to a new place, and a list that got shorter is drawn once more
          const there = app.pages.find((one) => one.windowId === window);
          const later = (await there?.value(LOOK).catch(() => null))?.screen.list || list;
          now.set(window, later);
          const by = listMoved(lists.get(window), later);
          if (by) found = [{ rule: 'the list moved by itself', text: `in window ${window} by ${by} px`, before: lists.get(window), after: list }];
        }
      }
      // Another size comes to the page a moment after it was asked for.
      lists = /^(scale|resize|zoom|slowly)$/.test(step.kind) ? new Map() : now;
      // A page that goes takes along what it was just doing, "Archive all" for one.
      if (/^(crash|typed|reload|setting|closeWindow|quit|halfTyped)$/.test(step.kind)) asked.clear();
      if (step.kind === 'open' && !page.closed) await untilStarted(page).catch(() => {});
      if (!found.length) found = await errors();
      if (!found.length && step.kind === 'leave' && step.how === 'Escape' && app.pages.includes(page)) { found = await wayOut(page).catch(() => []); if (!found.length) ({ looks, found } = await settle()); }
      if (!found.length && done >= countAt) { countAt = done + COUNT_EVERY; found = await count(); }
      // At the end every window can be left, whatever stands on it.
      if (!found.length && isLast) for (const one of await findWindows()) if (!found.length) found = await wayOut(one).catch(() => []);
      // What was typed while a session started can arrive some steps later.
      for (const id of Object.keys(typing.got)) if (typedIn(typing.got[id])) delete typing.maybe[id];
      // A key too, when the processor is busy.
      for (const [id, at] of typing.anything) if (isStarted(id) && Date.now() - Math.max(at, startedAt.get(id)) > LATE_MS) typing.anything.delete(id);
      Object.assign(typing, { expected: {}, got: {} });
      if (!found.length) continue;
      if (shoot) for (const [i, p] of app.pages.entries()) await p.screenshot(path.join(shoot, `window-${i + 1}.png`)).catch(() => {});
      return { done, passedOver, restless, used, failure: { ...found[0], step, all: found, looks } };
    }
    return { done, passedOver, restless, used, failure: null };
  } catch (err) {
    const ended = run.app && run.app.exit;
    return { done, passedOver, restless, used, failure: { rule: ended ? 'the app ended' : `the run broke: ${nameOfError(err.message)}`, text: err.stack, step: steps[done - 1] || null, all: [], looks: [] } };
  } finally {
    if (run.app) for (const page of run.app.pages) page.ws.terminate();
    await cleanUp(run);
  }
}

module.exports = { runSteps, short };
