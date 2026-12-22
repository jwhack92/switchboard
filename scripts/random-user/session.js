'use strict';

// One run of the random user: the real app in a folder of its own, the steps,
// and what must hold after each of them (rules.js).

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, Page, waitFor, sleep } = require('../smoke/app');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('../smoke/transcripts');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { smokeEnv } = require('../smoke/folders');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { alive, preparePage } = require('../smoke/measure');
const { openOlder } = require('../smoke/checks');
const { KINDS } = require('../smoke/diagrams');
const { createHands } = require('./hands');
const { LOOK, WATCH_FOCUS, judge, judgeTyped, typedIn, short } = require('./rules');
const { PROJECTS, SESSIONS } = require('./steps');

const SETTLE_MS = 3000; // what is wrong for less was on its way
const LOAD_MS = 15000; // for a new window, or a session that is opening, beside other copies
const STALL_MS = 300;
const LATE_MS = 2000; // a key can take this long to a program
const COUNT_EVERY = 100; // steps
const VISITS = { 'the quick switcher': 'P', 'the saved prompts': 'E', '"Waiting for you"': 'A', '"Since you were away"': 'S', 'the New session field': 'B', Help: 'H' };
const OPENS = ['view', 'rowMenu', 'schedule', 'away', 'answer', 'back', 'button'];
const READY = 'document.readyState === "complete" && typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && window._getMyWindowId() != null';

// The longest time in which main did nothing else. Only its own work counts: with
// several copies side by side it can also just wait for the processor.
const WATCH_MAIN = `(() => {
  const { createRequire } = process.getBuiltinModule('module');
  Object.assign(globalThis, createRequire(process.execPath)('electron'));
  // Nobody is there to answer a window of the system, and nothing may leave this computer.
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  dialog.showSaveDialog = async () => ({ canceled: true });
  shell.openExternal = async () => {};
  shell.openPath = async () => '';
  shell.showItemInFolder = () => {};
  // What main writes into its log as an error is one.
  const log = createRequire(app.getAppPath() + '/main.js')('electron-log');
  globalThis.randomUserErrors = [];
  log.hooks.push((message) => { if (message.level === 'error') randomUserErrors.push(message.data.map((part) => part?.stack || String(part)).join(' ')); return message; });
  const used = () => { const { user, system } = process.threadCpuUsage(); return (user + system) / 1000; };
  let at = performance.now(), cpu = used();
  globalThis.randomUserStall = 0;
  setInterval(() => {
    const now = performance.now(), spent = used();
    globalThis.randomUserStall = Math.max(randomUserStall, Math.min(now - at, spent - cpu));
    at = now; cpu = spent;
  }, 20);
})()`;

function fill(run) {
  run.heard = path.join(run.runDir, 'heard.log');
  fs.writeFileSync(run.heard, '');
  run.env.SMOKE_HEARD = run.heard;
  for (const name of PROJECTS) fs.writeFileSync(path.join(run[name], 'README.md'), `# ${name}\n\nThe gate is red.\n`);
  fs.writeFileSync(path.join(run.harbor, 'NOTES.md'), `# Notes\n\nThe gate at high tide.\n\n\`\`\`mermaid\n${KINDS.flowchart}\n\`\`\`\n`);
  for (const name of PROJECTS) {
    fs.mkdirSync(path.join(run[name], 'src'));
    fs.writeFileSync(path.join(run[name], 'src', 'tide.js'), 'const tide = 3;\n// The gate is lit.\nmodule.exports = { tide };\n');
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the harbor');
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
  });
}

/** An error in a few words that are the same each time it happens. */
const nameOfError = (text) => text.split('\n')[0].replace(/[0-9a-f]{8}-[0-9a-f-]{27,}/g, '<id>').replace(/file:\/\/\S*\//g, '').replace(/\d+/g, 'n').slice(0, 120);

/**
 * Does the steps in the real app. Answers { done, failure, passedOver }; failure is
 * { rule, text, step, looks }, the first thing that did not hold.
 *   ignore   rules that are not looked at
 *   tell     is called with each step and what came of it
 *   shoot    a folder for pictures of the windows after a failure; each: and of the window of each step
 */
async function runSteps(steps, { out, ignore = [], tell = () => {}, shoot = null, each = false, logName = 'app.log' }) {
  const run = Object.assign(makeRunFolder('switchboard-random-', (at) => ({
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'),
    ...Object.fromEntries(PROJECTS.map((name) => [name, at('work', name)])),
  })), {});
  running.add(run);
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
    await inMain(WATCH_MAIN);
    await openOlder(app.pages[0]);
    await app.pages[0].waitFor('the list', `document.querySelectorAll('#sidebar-content .session-item').length === ${SESSIONS.length}`, 20000);
    const made = await app.pages[0].eval(`window.api.createProject({ name: 'Smoke harbor', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    for (const { id } of SESSIONS.filter(({ project }) => project === 'harbor').slice(0, 6)) {
      const filed = await app.pages[0].eval(`window.api.setSessionAssignment('${id}', ${JSON.stringify((made.project || made).id)}, null)`);
      if (filed?.error || !(made.project || made).id) throw new Error(filed.error);
    }
    for (const [name, text] of [['Pier', 'Look at the pier. Then {?What next?} in {folder}.'], ['Tide', 'low tide'], ['Rope', '{?Which rope?} and {?How long?}']]) {
      const saved = await app.pages[0].eval(`window.api.savedPrompts('save', ${JSON.stringify({ name, text })})`);
      if (saved.error) throw new Error(saved.error);
    }
    for (const name of PROJECTS) {
      const task = await app.pages[0].eval(`window.api.createSchedule(${JSON.stringify({ name: `Round of the ${name}`, prompt: 'walk the pier', cwd: run[name], every: 'day', atHour: (new Date().getHours() + 12) % 24, atMinute: 0 })})`);
      if (task.error) throw new Error(task.error);
    }
    await app.pages[0].eval('loadProjects()');
    await app.pages[0].click('#view-menu-btn', 'the View menu');
    await app.pages[0].waitFor('its items', '!!document.querySelector(".ctx-item")');
    await app.pages[0].eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.startsWith('New window')).click()`);
    await app.windows(2);
    await app.pages[1].waitFor('the page', READY, 20000);

    // --- What the programs got ---
    let readTo = 0;
    const started = new Map(); // sessionId: the pid that started last
    const startedAt = new Map();
    // One that was told to stop takes nothing more, however long its program goes on.
    const stopped = new Map();
    function heard() {
      const all = fs.readFileSync(run.heard);
      const end = all.lastIndexOf(10) + 1;
      const got = {};
      for (const line of all.subarray(readTo, end).toString().split('\n').filter(Boolean)) {
        const { pid, sessionId, data, told } = JSON.parse(line);
        if (told) { stopped.set(sessionId, pid); continue; } // by whatever way: the word "stay" keeps it alive
        if (data === null) { started.set(sessionId, pid); startedAt.set(sessionId, Date.now()); } else got[sessionId] = (got[sessionId] || '') + data;
      }
      readTo = end;
      return got;
    }
    const isAlive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
    const isStarted = (id) => started.has(id) && isAlive(started.get(id)) && stopped.get(id) !== started.get(id);

    // --- The windows, which come and go ---
    async function watchFocus(page) {
      await page.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH_FOCUS });
      await page.value(WATCH_FOCUS);
    }
    for (const page of app.pages) await watchFocus(page);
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
        await watchFocus(app.pages.at(-1));
      }
      return app.pages.filter((page) => !page.leaving);
    }

    const typing = { expected: {}, maybe: {}, anything: new Map(), got: {} };
    const hands = createHands({ run, inMain, typing, isStarted, openPrograms: () => [...started.keys()].filter(isStarted).map((sessionId) => ({ sessionId })), noteStopped: (id) => stopped.set(id, started.get(id)), windows: () => app.pages.filter((page) => !page.leaving) });

    /** What is wrong now. */
    async function look() {
      const pages = await findWindows();
      const looks = [];
      for (const page of pages) {
        if (!await page.value(READY)) return { looks, found: [{ rule: 'page not loaded', text: 'a window does not finish loading' }] };
        looks.push(await page.value(LOOK));
      }
      for (const [id, data] of Object.entries(heard())) typing.got[id] = (typing.got[id] || '') + data;
      return { looks, found: [...judge(looks), ...judgeTyped(typing.got, typing.expected, [...typing.anything.keys()], typing.maybe)] };
    }

    /** Looks until nothing is wrong. What still is after SETTLE_MS is a fault. One that begins later, once a window has loaded, gets as long. */
    async function settle() {
      let from = Date.now();
      let rule = null;
      for (let wait = 20; ; wait = Math.min(wait * 1.5, 200)) {
        let state;
        try { state = await look(); } catch (err) {
          app.assertRunning();
          state = { looks: [], found: [{ rule: 'window does not answer', text: err.message }] };
        }
        state.found = state.found.filter(({ rule }) => !ignore.includes(rule));
        const patience = ['page not loaded', 'session without a row'].includes(state.found[0]?.rule) || state.looks.some((l) => l.open.some((s) => s.opening)) ? LOAD_MS : SETTLE_MS;
        if (state.found.length && state.found[0].rule !== rule) { rule = state.found[0].rule; from = Date.now(); }
        if (!state.found.length || Date.now() - from > patience) return state;
        await sleep(wait);
      }
    }

    async function errors() {
      const found = app.takeErrors().map((text) => ({ rule: `error: ${nameOfError(text)}`, text }));
      const faults = await app.pages.find((page) => !page.leaving).eval(`window.api.getMainFaults().then((list) => list.map((f) => { window.api.clearMainFault(f.id); return f.kind + ' ' + f.firstLine; }))`);
      // That a program does not end (the word "stay") is for the app to say.
      found.push(...faults.filter((text) => !text.startsWith('stop-stalled')).map((text) => ({ rule: `main: ${nameOfError(text)}`, text })));
      found.push(...(await inMain('randomUserErrors.splice(0)')).map((text) => ({ rule: `main wrote an error: ${nameOfError(text)}`, text })));
      const stall = await inMain('(() => { const ms = Math.round(randomUserStall); randomUserStall = 0; return ms; })()');
      if (stall > STALL_MS) found.push({ rule: 'main is slow', text: `main worked for ${stall} ms without a pause` });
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
        // Each terminal that is open has two of its own on the window.
        const n = listeners.length + onWindow.length - 2 * wanted;
        // Which ones: event, and the place in the script that heard it.
        const places = {};
        for (const { type, scriptId, lineNumber, columnNumber } of [...listeners, ...onWindow]) { const at = `${type} ${scriptId}:${lineNumber + 1}:${columnNumber}`; places[at] = (places[at] || 0) + 1; }
        const layers = await page.value('document.querySelectorAll(KEY_LAYERS).length');
        if (layers) continue; // each has a few of its own
        // Kept in the page: after a reload both begin again.
        await preparePage(page);
        const timers = await page.value('smokeTimers.timeouts.size + smokeTimers.intervals.size');
        const first = await page.value(`(window.randomUserFirst ||= ${JSON.stringify({ n, timers, places })})`);
        if (n > first.n + 12) found.push({ rule: 'listeners grow', text: `${n} listeners on the document and the window beside those of the terminals, and ${first.n} before: ${Object.entries(places).map(([at, now]) => [at, now - (first.places[at] || 0)]).filter(([, more]) => more > 1).map(([at, more]) => `${at} +${more}`).join(', ')}` });
        if (timers > first.timers + 40) found.push({ rule: 'timers grow', text: `${timers} timers are set, and ${first.timers} before` });
      }
      // One window each time: it takes some seconds.
      const at = app.pages.filter((page) => !page.leaving);
      const page = at[Math.floor(done / COUNT_EVERY) % at.length];
      const typed = await page.value('activeSessionId');
      if (typed) typing.anything.set(typed, Date.now());
      found.push(...await comeBack(page));
      // What was measured was work for main too.
      await inMain('randomUserStall = 0');
      return found.filter(({ rule }) => !ignore.includes(rule));
    }

    /**
     * Each view opened and closed some times by its key: what it leaves behind each
     * time is there again and again. The first times may fill what is kept for good.
     */
    async function comeBack(page) {
      const found = [];
      if (await page.value('!!document.querySelector(KEY_LAYERS)')) return found;
      const look = () => page.value("document.querySelectorAll('body > *').length");
      const size = async () => {
        await page.send('HeapProfiler.collectGarbage', {}, 60000);
        const { nodes, jsEventListeners } = await page.send('Memory.getDOMCounters');
        return { nodes, listeners: jsEventListeners, top: await look() };
      };
      for (const [name, letter] of Object.entries(VISITS)) {
        const visit = async (times) => {
          for (let i = 0; i < times; i++) {
            await page.key(letter, { code: `Key${letter}`, keyCode: letter.charCodeAt(0), modifiers: 10 });
            await sleep(60);
            await page.escape();
            await sleep(30);
          }
        };
        const quiet = async () => { await visit(1); return size(); };
        // Three times in a row: the list beside it can be drawn anew meanwhile, once.
        const grows = async () => {
          const before = await quiet();
          await visit(5);
          const after = await quiet();
          return [['listeners', 6], ['top', 0], ['nodes', 60]].filter(([key, most]) => after[key] - before[key] > most).map(([key]) => `${after[key] - before[key]} ${key}`);
        };
        await visit(1);
        const times = [];
        do times.push(await grows()); while (times.at(-1).length && times.length < 3);
        if (times.at(-1).length) found.push({ rule: `${name} leaves something behind`, text: `after each 6 visits more: ${times.map((one) => one.join(', ')).join('; ')}` });
        if (await page.value('!!document.querySelector(KEY_LAYERS)')) return found;
      }
      return found;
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

    let countAt = COUNT_EVERY;
    await settle();
    await errors(); // what the start took is not the user's
    for (const step of steps) {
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
      tell(page.pressed ? { ...step, pressed: page.pressed } : step, acted);
      page.pressed = null;
      if (each) { await sleep(300); if (!page.closed) await page.screenshot(path.join(shoot, `step-${String(step.at).padStart(4, '0')}.png`)).catch(() => {}); }
      const isLast = step === steps.at(-1);
      // Not after a move: the session comes on screen there, and who goes to another window looks first.
      // Nor before typing when a page was asked for: it takes the keyboard as it opens.
      const next = steps[steps.indexOf(step) + 1];
      const asked = step.kind === 'move' || (OPENS.includes(step.kind) && ['type', 'say'].includes(next?.kind));
      if (step.hurry && !isLast && acted && !asked) { if (step.kind.endsWith('Window')) await findWindows().catch(() => {}); continue; }
      if (!acted && !isLast) continue;
      if (/Window|move|reload/.test(step.kind) || app.pages.length !== before) await sleep(60);
      let { looks, found } = await settle();
      if (!found.length) found = await errors();
      if (!found.length && step.kind === 'leave' && step.how === 'Escape' && app.pages.includes(page)) { found = await wayOut(page).catch(() => []); if (!found.length) ({ looks, found } = await settle()); }
      if (!found.length && done >= countAt) { countAt = done + COUNT_EVERY; found = await count(); }
      // What was typed while a session started can arrive some steps later.
      for (const id of Object.keys(typing.got)) if (typedIn(typing.got[id])) delete typing.maybe[id];
      // A key too, when the processor is busy.
      for (const [id, at] of typing.anything) if (isStarted(id) && Date.now() - Math.max(at, startedAt.get(id)) > LATE_MS) typing.anything.delete(id);
      Object.assign(typing, { expected: {}, got: {} });
      if (!found.length) continue;
      if (shoot) for (const [i, p] of app.pages.entries()) await p.screenshot(path.join(shoot, `window-${i + 1}.png`)).catch(() => {});
      const focused = {};
      for (const p of app.pages) focused[await p.value('myWindowId').catch(() => 'gone')] = await p.value('randomUserFocused').catch(() => []);
      return { done, passedOver, failure: { ...found[0], step, all: found, looks, focused } };
    }
    return { done, passedOver, failure: null };
  } catch (err) {
    const ended = run.app && run.app.exit;
    return { done, passedOver, failure: { rule: ended ? 'the app ended' : `the run broke: ${nameOfError(err.message)}`, text: err.stack, step: steps[done - 1] || null, all: [], looks: [] } };
  } finally {
    if (run.app) for (const page of run.app.pages) page.ws.terminate();
    running.delete(run);
    await cleanUp(run);
  }
}

/** For a run that is stopped from outside: its apps do not end by themselves, and their folders would stay. */
const running = new Set();
const cleanAll = () => Promise.all([...running].map(cleanUp));

module.exports = { runSteps, cleanAll, short };
