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
const { alive, preparePage } = require('../smoke/measure');
const { createHands } = require('./hands');
const { LOOK, createLasting, judge, judgeTyped, typedIn, short } = require('./rules');
const { PROJECTS, SESSIONS } = require('./steps');
const { createWatch } = require('./watch');
const { AGREES } = require('./newest');
const { agentWriter } = require('../smoke/agents-page');

const SETTLE_MS = 3000; // what is wrong for less was on its way
const RESTLESS_MS = 25000; // so long it looks for a moment in which nothing is wrong, when nothing of it stays
const POLL_MS = 8000; // a window asks this often who runs, when nothing does
const LOAD_MS = 15000; // for a new window, or a session that is opening, beside other copies
const STALL_MS = process.platform === 'win32' ? 1000 : 300; // a new window or terminal alone takes Windows half of that
const PAGE_MS = 1000; // a page that answers nothing for longer
const LATE_MS = 2000; // a key can take this long to a program
const COUNT_EVERY = 100; // steps
const LEADS_ON = new Set(['view', 'key', 'startSet', 'attempts', 'cloud', 'merge', 'pull']); // steps after which something else can come on screen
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
  for (const name of PROJECTS) fs.writeFileSync(path.join(run[name], 'README.md'), `# ${name}\n\nThe gate is red.\n`);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  git('init', '-q');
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
  if (process.platform !== 'win32') fs.writeFileSync(path.join(run.bin, 'gh'), `#!/bin/sh\ncat <<'END'\n${JSON.stringify(PULL)}\nEND\n`, { mode: 0o755 });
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
  // For the Agents page, and for the page Work: two that are done and one that goes on.
  for (const session of SESSIONS.filter((_, i) => i % 3 === 0)) {
    const w = agentWriter({ home: run.home, cwd: run[session.project], session: session.id });
    ['mast', 'buoy', 'rope'].forEach((name, i) => w.begin({ id: `r${i}`, name: `Look at the ${name}`, task: `Look at the ${name}`, ms: Date.now() - 1800000 },
      w.line('assistant', [{ type: 'text', text: `The ${name} is violet.` }], Date.now() - 1700000, i < 2 ? { stop_reason: 'end_turn' } : {})));
    if (session.project === 'harbor') appendTurn(run.home, run, session, [path.join(run.harbor, 'README.md')], `toolu_${session.id}`, 'done', 'The gate is green.');
  }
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
 *   shoot    a folder for pictures of the windows after a failure; each: and of the window of each step
 */
async function runSteps(steps, { out, ignore = [], tell = () => {}, shoot = null, each = false, logName = 'app.log', windows = 2 }) {
  const run = Object.assign(makeRunFolder('switchboard-random-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'), trash: at('trash'),
    ...Object.fromEntries(PROJECTS.map((name) => [name, at('work', name)])),
  })), {});
  let done = 0;
  const passedOver = new Map();
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin(run);
    proveStandin(run);
    fill(run);
    const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, logName), inspect: true });
    const main = await app.main();
    const inMain = (expression) => main.value(expression);
    await app.windows(1);
    await app.pages[0].waitFor('the page', READY, 20000);
    await inMain(watchMain(run.trash));
    await openOlder(app.pages[0]); // none of them runs: they are all behind that line
    await app.pages[0].waitFor('the list', `document.querySelectorAll('#sidebar-content .session-item').length === ${SESSIONS.length}`, 20000);
    const made = await app.pages[0].eval(`window.api.createProject({ name: 'Smoke harbor', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    run.project = (made.project || made).root;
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
      await openOlder(app.pages.at(-1));
    }

    // --- What the programs got ---
    let readTo = 0;
    const started = new Map(); // sessionId: the pid that started last
    const startedAt = new Map();
    // One that was told to stop takes nothing more, however long its program goes on.
    const stopped = new Map();
    const watch = createWatch({ run, folders: [run.project, ...PROJECTS.map((name) => run[name])], sessions: SESSIONS, isStopped: (pid, id) => stopped.get(id) === pid, edited: [path.join(run.harbor, 'README.md')] });
    watch.keep(run.cargo);
    function heard() {
      const all = fs.readFileSync(run.heard);
      const end = all.lastIndexOf(10) + 1;
      const got = {};
      for (const line of all.subarray(readTo, end).toString().split('\n').filter(Boolean)) {
        const { pid, sessionId, data, told } = JSON.parse(line);
        if (told) { stopped.set(sessionId, pid); continue; } // by whatever way: the word "stay" keeps it alive
        if (data === null) { started.set(sessionId, pid); startedAt.set(sessionId, Date.now()); } else got[sessionId] = (got[sessionId] || '') + watch.take(sessionId, data);
      }
      readTo = end;
      return got;
    }
    const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const isStarted = (id) => started.has(id) && isAlive(started.get(id)) && stopped.get(id) !== started.get(id);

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
        app.pages.push(await new Page(target, (text) => app.errors.push(text)).open());
      }
      return app.pages.filter((page) => !page.leaving);
    }

    const typing = { expected: {}, maybe: {}, anything: new Map(), got: {} };
    const hands = createHands({ run, inMain, typing, promised: watch.promised, isStarted, noteStopped: (id) => stopped.set(id, started.get(id)), windows: () => app.pages.filter((page) => !page.leaving), mostWindows: windows === 1 ? 1 : 3 });

    /** What is wrong now. */
    async function look() {
      const pages = await findWindows();
      const looks = [], differs = [];
      let waiting = null;
      if (!pages.length) return { looks, found: [{ rule: 'no window', text: 'the app runs without a window' }] };
      for (const page of pages) {
        if (!await page.value(READY)) return { looks, found: [{ rule: 'page not loaded', text: 'a window does not finish loading' }] };
        looks.push(await page.value(LOOK));
        const { wrong, next } = await page.eval(AGREES(waiting ? [] : watch.asked()));
        waiting ||= next;
        differs.push(...wrong.map((text) => ({ rule: 'not as main has it', text: `window ${looks.at(-1).window}: ${text}` })));
      }
      for (const [id, data] of Object.entries(heard())) typing.got[id] = (typing.got[id] || '') + data;
      return { looks, found: [...judge(looks), ...differs, ...watch.look(looks, waiting), ...judgeTyped(typing.got, typing.expected, [...typing.anything.keys()], typing.maybe)] };
    }

    /** Looks until nothing is wrong. What is wrong for SETTLE_MS without a break is a fault. */
    async function settle() {
      const from = Date.now(), lasting = createLasting();
      for (let wait = 20; ; wait = Math.min(wait * 1.5, 200)) {
        let state;
        try { state = await look(); } catch (err) {
          app.assertRunning();
          state = { looks: [], found: [{ rule: 'window does not answer', text: err.message }] };
        }
        state.found = state.found.filter(({ rule }) => !ignore.includes(rule));
        const patienceOf = ({ rule }) => (rule === 'page not loaded' || state.looks.some((l) => l.open.some((s) => s.opening)) ? LOAD_MS
          : ['runs unseen', 'lists differ'].includes(rule) ? POLL_MS + SETTLE_MS : SETTLE_MS);
        const stays = lasting(state.found, Date.now()).filter((one) => one.forMs > patienceOf(one));
        if (stays.length || !state.found.length) return { ...state, found: stays };
        if (Date.now() - from > RESTLESS_MS) return { ...state, found: [] };
        // The list holds its rows while the pointer is on it.
        if (state.found.some(({ rule }) => rule === 'lists differ')) await Promise.all(app.pages.map((page) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 700, y: 5 }).catch(() => {})));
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
        if (long > PAGE_MS) found.push({ rule: 'page is slow', text: `a page did nothing else for ${long} ms` });
      }
      return found.filter(({ rule }) => !ignore.includes(rule));
    }

    /** Terminals, listeners and timers that nobody lets go of. */
    async function count() {
      const found = [];
      for (const page of await findWindows()) {
        await page.send('HeapProfiler.collectGarbage', {}, 60000);
        const terminals = await alive(page, 'Terminal.prototype');
        const wanted = await page.value('openSessions.size + taskLogViews.size');
        // One more can be held by what is on the way out; the debugger keeps the last error's too.
        if (terminals > wanted + 3) found.push({ rule: 'terminals grow', text: `${terminals} terminals are alive, and ${wanted} are open` });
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
        await page.escape();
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

    let countAt = COUNT_EVERY;
    await settle();
    await errors(); // what the start took is not the user's
    for (const [i, step] of steps.entries()) {
      const there = app.pages.filter((p) => !p.leaving);
      const page = there[step.w % there.length];
      const before = app.pages.length;
      let acted;
      try { acted = await hands.do(page, step); } catch (err) {
        app.assertRunning();
        acted = `not done: ${err.message}`; // its window closed or was loaded again under it
      }
      done++;
      if (!acted) passedOver.set(step.kind, (passedOver.get(step.kind) || 0) + 1);
      tell(step, acted);
      if (each) { await sleep(300); if (!page.closed) await page.screenshot(path.join(shoot, `step-${String(step.at).padStart(4, '0')}.png`)).catch(() => {}); }
      const isLast = step === steps.at(-1);
      // Not after a move: the session comes on screen there, and who goes to another window looks first.
      // Nor before typing, after something that opens: what comes on screen takes the keyboard, as it was asked to.
      const moves = step.kind === 'move' || (step.kind === 'key' && step.key === 'Ctrl+Shift+O') || (LEADS_ON.has(step.kind) && ['type', 'say'].includes(steps[i + 1]?.kind));
      if (step.hurry && !isLast && acted && !moves) { if (step.kind.endsWith('Window')) await findWindows().catch(() => {}); continue; }
      if (!acted && !isLast) continue;
      if (/Window|move|reload/.test(step.kind) || app.pages.length !== before) await sleep(60);
      let { looks, found } = await settle();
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
      return { done, passedOver, failure: { ...found[0], step, all: found, looks } };
    }
    return { done, passedOver, failure: null };
  } catch (err) {
    const ended = run.app && run.app.exit;
    return { done, passedOver, failure: { rule: ended ? 'the app ended' : `the run broke: ${nameOfError(err.message)}`, text: err.stack, step: steps[done - 1] || null, all: [], looks: [] } };
  } finally {
    if (run.app) for (const page of run.app.pages) page.ws.terminate();
    await cleanUp(run);
  }
}

module.exports = { runSteps, short };
