#!/usr/bin/env node
'use strict';

// Tries the way from an older version to this one and back, with the real apps on
// one invented data folder (docs/upgrade.md).
//
//   xvfb-run -a node scripts/upgrade/run.js <folder of the older version> [--only <part>,<part>] [--sessions <n>] [--out <dir>]
//
// The older version: its files in a folder of their own, with node_modules and
// its editor bundle, for example
//   git archive b5bfedf | tar x -C <dir>; cp -al node_modules <dir>/; (cd <dir> && npm run bundle:codemirror)
//
// Parts, all without --only:
//   there    the first start of this version: each thing the user made, in the page and in the database
//   kills    the first start is killed at ten moments, and started again
//   disk     the first start on a full disk and in a read-only folder (Linux, as root: it mounts one)
//   keys     every key the older version knew, pressed in a terminal and beside it, in both versions
//   back     the older version on the folder this one used, work in it, and forward again
//   time     the first start with many sessions (--sessions, 3000), and what is on screen meanwhile
//
// Prints PASS|FAIL <what>, and what is different line by line. Only temporary folders are used,
// and a stand-in for claude. Exits 1 when something failed.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder, cleanUp } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { FOLDERS, SESSIONS, writeFiles, writeSession, use, projectFiles } = require('./old-data');
const { look, tables, differences } = require('./look');

const REPO = path.join(__dirname, '..', '..');
const PARTS = ['there', 'kills', 'disk', 'keys', 'back', 'time'];
const KILLS_MS = [150, 300, 450, 600, 800, 1000, 1400, 1900, 2500, 3200];
const KILLS_SESSIONS = 600; // so many that the later kills hit the reading of the transcripts
// What exists nowhere else. The rest is made from the transcripts.
const USER_TABLES = ['session_meta', 'projects', 'project_folders', 'tracks', 'schedules', 'plan_links', 'legacy_schedule_imports', 'saved_prompts', 'schedule_runs'];

const args = process.argv.slice(2);
const option = (name, or) => (args.includes(name) ? args[args.indexOf(name) + 1] : or);
const oldDir = path.resolve(args[0] || '');
const only = option('--only', PARTS.join(',')).split(',');
const out = path.resolve(option('--out', path.join(os.tmpdir(), 'upgrade-output')));
if (!args[0] || !fs.existsSync(path.join(oldDir, 'main.js')) || only.some((part) => !PARTS.includes(part))) {
  console.error(`usage: node scripts/upgrade/run.js <folder of the older version> [--only ${PARTS.join(',')}] [--sessions 3000] [--out <dir>]`);
  process.exit(2);
}

let failed = 0;
function say(what, wrong = []) {
  console.log(`${wrong.length ? 'FAIL' : 'PASS'} ${what}`);
  for (const line of wrong) console.log(`     ${line}`);
  if (wrong.length) failed++;
}

const ELECTRON = "process.mainModule.require('electron')";
const LISTED = 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && cachedAllProjects.length > 0';

/** One start of a version on the folder. */
async function start(run, appDir, { windows = 1 } = {}) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), appDir, inspect: true });
  const pages = await app.windows(windows);
  await pages[0].waitFor('the list', LISTED, 60000);
  return { app, pages, page: pages[0], main: await app.main() };
}

/** Quits as the menu does, and waits for the end. */
async function quit({ app, main }) {
  await main.value(`void setTimeout(() => ${ELECTRON}.app.quit(), 200)`);
  main.ws.terminate(); // Node does not end while a debugger is connected
  await waitFor('the app to quit', () => app.exit, 20000);
  for (const page of app.pages) page.ws.terminate();
}

/** This version has read the transcripts again, if it wanted to. */
const settled = (run) => waitFor('the sessions to be read again', () => tables(run.data).settings.find((s) => s.key === 'sessionScanWanted')?.value !== true, 60000);
const see = (run, at) => look(at.page, at.main, run.folders, SESSIONS.plain.id);
const has = (run) => { const all = tables(run.data); return { check: all.check, files: projectFiles(run), settings: Object.fromEntries(all.settings.map((s) => [s.key, s.value])), ...Object.fromEntries(USER_TABLES.filter((t) => all[t]).map((t) => [t, all[t]])) }; };

const KEPT = ['home', 'userData'];
/** The folder as it is now, to be put back before each trial. */
function keep(run, name) {
  for (const key of KEPT) execFileSync('cp', ['-a', run[key], path.join(run.root, `${name}-${key}`)]);
}
function putBack(run, name) {
  for (const key of KEPT) {
    fs.rmSync(run[key], { recursive: true, force: true });
    execFileSync('cp', ['-a', path.join(run.root, `${name}-${key}`), run[key]]);
  }
}

async function makeRun(extra = 0) {
  const run = makeRunFolder('switchboard-upgrade-', (at) => ({
    home: at('home'), data: at('home', '.switchboard'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'),
    ...Object.fromEntries(Object.entries(FOLDERS).map(([key, name]) => [key, at('work', name)])),
  }));
  run.folders = Object.fromEntries(Object.keys(FOLDERS).map((key) => [key, run[key]]));
  run.word = `w${process.pid}`;
  run.env = smokeEnv(process.env, { home: run.home, data: run.data, pathDirs: pathDirs(process.env.PATH, run.bin) });
  delete run.env.SWITCHBOARD_DATA_DIR; // as the user has it: in the home, and Chromium's files elsewhere
  fs.writeFileSync(path.join(run.root, 'agents.json'), '[]');
  writeStandin(run);
  proveStandin(run);
  writeFiles(run, extra);
  return run;
}

/** The folder as the older version leaves it: { seen, held }, what it showed and stored. */
async function fillOld(run, extra) {
  let at = await start(run, oldDir);
  await waitFor('all sessions', async () => (await at.page.eval('cachedAllProjects.flatMap((p) => p.sessions).length')) >= Object.keys(SESSIONS).length + extra, 60000);
  await use(at.page, run);
  await at.page.eval('window.api.newWindow() && 0');
  await at.app.windows(2);
  await at.main.eval(`${ELECTRON}.BrowserWindow.getAllWindows().sort((a, b) => a.id - b.id).filter((w) => /index.html/.test(w.webContents.getURL())).forEach((w, i) => w.setBounds({ x: 20 + i * 300, y: 30 + i * 50, width: 820 + i * 60, height: 610 }))`);
  await sleep(1500); // the places are saved half a second after the last move
  await quit(at);
  at = await start(run, oldDir); // what one start of its own changes is no matter of the upgrade
  await sleep(1500);
  const seen = await see(run, at);
  await quit(at);
  return { seen, held: has(run) };
}

/** What the older version showed, with what this one is meant to show in another way. */
function meant(run, seen) {
  const want = structuredClone(seen);
  const lamp = Object.values(want.projects).find((p) => p.tracks.length);
  const [glass] = lamp.tracks;
  // Two folders with nearly the same name are two groups.
  for (const { id, project } of Object.values(SESSIONS)) if (want.sessions[id]) want.sessions[id].listedUnder = run[project];
  want.folders = [...new Set([...want.folders, run.spaced, run.dashed])].sort();
  // A project shows the sessions that were put into it.
  Object.assign(want.sessions[SESSIONS.assigned.id], { projectId: lamp.id });
  Object.assign(want.sessions[SESSIONS.tracked.id], { projectId: lamp.id, trackId: glass.id });
  lamp.sessions = [SESSIONS.assigned.id];
  glass.sessions = [SESSIONS.tracked.id];
  // A project that skips the permissions says that this is its own choice.
  want.projectForm['use global permissionMode'] = false;
  return want;
}
/** Notes of the app for itself: when it wrote the open sessions down, that a scan is wanted, and which folders it ran from. */
const unexpected = (list) => list.filter((line) => !/^settings > (sessionScanWanted|sessionRestore > savedAt|programCopies)/.test(line));

/** The questions and notices a start puts over or into the page. */
const ASKED = `[...document.querySelectorAll('.app-dialog, .restore-bar, #main-fault-notice, #status-bar-notices > *, #program-notice, .modal-overlay, [role="alertdialog"], [role="dialog"]')].filter((el) => el.offsetParent || getComputedStyle(el).position === 'fixed' && el.offsetHeight).map((el) => el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 200))`;

async function there(run, old) {
  putBack(run, 'old');
  const at = await start(run, REPO);
  await settled(run);
  await sleep(1500);
  const seen = await see(run, at);
  const errors = at.app.takeErrors(), asked = await at.page.eval(ASKED);
  await at.page.screenshot(path.join(out, 'first-start.png'));
  const task = await at.page.eval(`window.api.startTask(${JSON.stringify(run.harbor)}, 'build', {})`);
  if (task.needsConfirmation || task.error) asked.push(`the task that was allowed: ${JSON.stringify(task)}`);
  await quit(at);
  const held = has(run);
  say('first start: all is on screen as before', differences(meant(run, old.seen), seen));
  say('first start: all is in the database as before', unexpected(differences(old.held, held)));
  say('first start: no error in a page, and nothing is asked', [...errors, ...asked]);
  const again = await start(run, REPO);
  await sleep(1500);
  say('second start: the same as the first', [...differences(seen, await see(run, again)), ...await again.page.eval(ASKED)]);
  await quit(again);
  say('second start: the database is as before', unexpected(differences(held, has(run))));
}

async function kills(run, old) {
  for (const ms of KILLS_MS) {
    putBack(run, 'old');
    const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), appDir: REPO });
    await sleep(ms);
    await app.kill();
    const wanted = tables(run.data).settings.find((s) => s.key === 'sessionScanWanted')?.value;
    const at = await start(run, REPO);
    await settled(run);
    await sleep(500);
    const seen = await see(run, at), errors = at.app.takeErrors();
    await quit(at);
    say(`killed after ${ms} ms (scan ${wanted === true ? 'wanted' : wanted === undefined ? 'not begun' : 'not wanted, or done'}), started again`,
      [...differences(meant(run, old.seen), seen), ...unexpected(differences(old.held, has(run))), ...errors]);
  }
}

/** The data folder on a disk of its own, made full or read-only, until the app says that it waits. */
async function disk(run, old) {
  if (process.platform !== 'linux' || process.getuid() !== 0) { console.log('NOTE disk: not tried, it needs root on Linux'); return; }
  for (const kind of ['full', 'nearly full', 'read-only']) {
    putBack(run, 'old');
    fs.rmSync(run.data, { recursive: true });
    fs.mkdirSync(run.data);
    const wrong = [];
    execFileSync('mount', ['-t', 'tmpfs', '-o', 'size=24m', 'tmpfs', run.data]);
    try {
      execFileSync('cp', ['-a', `${path.join(run.root, 'old-home', '.switchboard')}/.`, run.data]);
      const filler = path.join(run.data, 'filler');
      if (kind === 'read-only') execFileSync('mount', ['-o', 'remount,ro', run.data]);
      else {
        const fd = fs.openSync(filler, 'w');
        try { for (;;) fs.writeSync(fd, Buffer.alloc(4096)); } catch {} finally { fs.closeSync(fd); }
        // Room for the first writes, not for all of them.
        if (kind === 'nearly full') fs.truncateSync(filler, fs.statSync(filler).size - 160 * 1024);
      }
      const logFile = path.join(out, `disk-${kind.replace(' ', '-')}.log`);
      fs.rmSync(logFile, { force: true });
      const app = run.app = new App({ env: run.env, userData: run.userData, logFile, appDir: REPO, inspect: true });
      // Refused before a window is there, or told in the window: a word in either case.
      const WORDS = /waiting for the database: \w+ \(\w+\)|kind=db-not-saved .*/;
      const told = await waitFor('a word about the disk', () => WORDS.exec(fs.readFileSync(logFile, 'utf8'))?.[0], 20000).catch((err) => { wrong.push(err.message); return ''; });
      const waits = told.startsWith('waiting');
      if (waits && (await app.targets()).length) wrong.push('it opened a window without its database');
      if (kind === 'read-only') execFileSync('mount', ['-o', 'remount,rw', run.data]); else fs.rmSync(filler);
      if (waits) await waitFor('it to start anew', () => /starting anew/.test(fs.readFileSync(logFile, 'utf8')), 10000).catch((err) => wrong.push(err.message));
      // The new one is another process, with a port that this run cannot know. Its data folder is in its command.
      await sleep(4000);
      try { execFileSync('pkill', ['-KILL', '-f', '--', `--user-data-dir=${run.userData}`]); } catch {}
      await sleep(500);
      const at = await start(run, REPO);
      await settled(run);
      const seen = await see(run, at);
      await quit(at);
      say(`${kind} disk, and then not any more: ${told.slice(0, 120)}`, [...wrong, ...differences(meant(run, old.seen), seen), ...unexpected(differences(old.held, has(run)))]);
    } finally {
      await run.app.kill().catch(() => {});
      execFileSync('umount', ['-l', run.data]);
    }
  }
}

const [ALT, CTRL, SHIFT] = [1, 2, 8];
const letter = (ch, modifiers) => [modifiers & SHIFT ? ch.toUpperCase() : ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), modifiers }];
const KEYS = {
  'Ctrl+Left': ['ArrowLeft', { keyCode: 37, modifiers: CTRL }], 'Ctrl+Right': ['ArrowRight', { keyCode: 39, modifiers: CTRL }],
  'Ctrl+Up': ['ArrowUp', { keyCode: 38, modifiers: CTRL }], 'Ctrl+Down': ['ArrowDown', { keyCode: 40, modifiers: CTRL }],
  'Ctrl+Shift+[': ['{', { code: 'BracketLeft', keyCode: 219, modifiers: CTRL | SHIFT }], 'Ctrl+Shift+]': ['}', { code: 'BracketRight', keyCode: 221, modifiers: CTRL | SHIFT }],
  'Shift+Enter': ['Enter', { keyCode: 13, modifiers: SHIFT }], 'Ctrl+Enter': ['Enter', { keyCode: 13, modifiers: CTRL }], Escape: ['Escape', { keyCode: 27 }],
  F10: ['F10', { keyCode: 121 }], 'Shift+F10': ['F10', { keyCode: 121, modifiers: SHIFT }], Tab: ['Tab', { keyCode: 9 }], 'Shift+Tab': ['Tab', { keyCode: 9, modifiers: SHIFT }],
  'Alt+Left': ['ArrowLeft', { keyCode: 37, modifiers: ALT }], Home: ['Home', { keyCode: 36 }], PageUp: ['PageUp', { keyCode: 33 }],
  ...Object.fromEntries([...'abcdefghijklmnopqrstuvwxyz'].flatMap((ch) => [[`Ctrl+${ch}`, letter(ch, CTRL)], [`Alt+${ch}`, letter(ch, ALT)]])),
  'Ctrl+Shift+g': letter('g', CTRL | SHIFT),
  F1: ['F1', { keyCode: 112 }], // last: it opens Help, and no other key works over that
};
/** What does something else than in b5bfedf, and is said in docs/upgrade.md. */
const TOLD = ['terminal: Ctrl+Left', 'terminal: Ctrl+Right', 'terminal: Shift+F10'];

/** { 'terminal: Ctrl+Left': what it did }: another session on screen, the grid, or what the program got. */
async function pressAll(run, appDir) {
  putBack(run, 'old');
  const heard = path.join(run.root, 'heard.log');
  fs.rmSync(heard, { force: true });
  run.env.SMOKE_HEARD = heard;
  const at = await start(run, appDir), { page } = at, did = {};
  const ids = [SESSIONS.named, SESSIONS.tracked, SESSIONS.assigned].map((s) => s.id);
  const read = () => (fs.existsSync(heard) ? fs.readFileSync(heard, 'utf8') : '');
  for (const id of ids) {
    await page.eval(`openSession(cachedAllProjects.flatMap((p) => p.sessions).find((s) => s.sessionId === '${id}')).then(() => 0)`, 20000);
    await page.waitFor('the program', `(() => { const b = window._openSessions.get('${id}')?.terminal.buffer.active; return !!b && Array.from({ length: b.length }, (_, i) => b.getLine(i).translateToString(true)).join('').includes('stand-in ready'); })()`, 20000);
  }
  for (const place of ['terminal', 'page']) {
    for (const [name, [key, how]] of Object.entries(KEYS)) {
      await page.eval(`(() => {
        closeContextMenu();
        if (gridViewActive) toggleGridView();
        showSession('${ids[1]}');
        if (${place === 'terminal'}) window._openSessions.get('${ids[1]}').terminal.focus(); else document.activeElement?.blur();
      })()`);
      await sleep(40);
      const from = read().length;
      await page.key(key, how);
      await sleep(80);
      const [session, grid, menu] = await page.eval("[activeSessionId, gridViewActive, !!document.querySelector('.ctx-menu')]");
      did[`${place}: ${name}`] = JSON.stringify({ session: ids.indexOf(session), grid, menu, got: read().slice(from).split('\n').filter(Boolean).map((line) => JSON.parse(line).data) });
    }
  }
  delete run.env.SMOKE_HEARD;
  await at.app.kill(); // no quit: the programs run, and it would ask
  return did;
}

async function keys(run) {
  const before = await pressAll(run, oldDir), now = await pressAll(run, REPO);
  const nothing = JSON.stringify({ session: 1, grid: false, menu: false, got: [] });
  const other = Object.keys(before).filter((name) => before[name] !== nothing && before[name] !== now[name] && !TOLD.includes(name));
  fs.writeFileSync(path.join(out, 'keys.json'), JSON.stringify({ before, now }, null, 1));
  say('each key does what it did, or docs/upgrade.md says what else', other.map((name) => `${name}: ${before[name]} is now ${now[name]}`));
}

async function back(run, old) {
  putBack(run, 'old');
  let at = await start(run, REPO);
  await settled(run);
  await at.page.eval(`(async () => { await window.api.mergeSetting('global', { notifyFinished: true, look: 'light', terminalFontSize: 15 }); const { error } = await window.api.savedPrompts('save', { name: 'Review', text: 'Look at {branch}' }); if (error) throw new Error(error); })()`);
  const forward = await see(run, at);
  await quit(at);
  const held = has(run);
  if (held.saved_prompts?.length !== 1) throw new Error('the saved prompt is not in the database');

  at = await start(run, oldDir);
  await sleep(1500);
  const seen = await see(run, at), errors = at.app.takeErrors();
  // One that has this setting too shows what was set meanwhile.
  if ('terminalFontSize' in old.seen.settings.harbor) {
    for (const settings of Object.values(old.seen.settings)) settings.terminalFontSize = 15;
    old.seen.form['sv-terminal-font-size'] = '15';
  }
  // It lists "my-app" in its own way again, or still in ours.
  say('back: the older version starts, and shows what it showed', [...differences(old.seen, seen).filter((line) => !/^folders|> listedUnder/.test(line)), ...errors]);
  // A day's work in it: a form saved, a name, a session that went on, a new one.
  await at.page.eval(`(async () => { await openSettingsViewer('global'); document.getElementById('sv-visible-count').value = '9'; document.getElementById('sv-save-btn').click(); })()`);
  await at.page.eval(`window.api.renameSession(${JSON.stringify(SESSIONS.dashed.id)}, 'Named in the older one').then(() => 0)`);
  writeSession(run, { ...SESSIONS.dashed, hoursAgo: 1 }, { turns: 5 });
  writeSession(run, { id: '00000077-0000-4000-8000-000000000000', project: 'dashed', title: 'Begun in the older one', hoursAgo: 0.5 });
  writeSession(run, { id: '00000078-0000-4000-8000-000000000000', project: 'dashed', title: 'Run by a script', hoursAgo: 0.4, scripted: true });
  await sleep(3000);
  await quit(at);
  const older = has(run);
  say('back: nothing of this version is destroyed', unexpected(differences(held, older)).filter((line) => !/visibleSessionCount|windowLayout|session_meta/.test(line)));

  at = await start(run, REPO);
  await settled(run);
  await sleep(1500);
  const again = await see(run, at);
  const asked = await at.page.eval(ASKED);
  await quit(at);
  const isScripted = tables(run.data).session_cache.find((row) => row.sessionId.startsWith('00000078'))?.scripted === 1;
  forward.sessions[SESSIONS.dashed.id].name = 'Named in the older one';
  for (const key of Object.keys(forward.settings)) forward.settings[key].visibleSessionCount = 9;
  forward.form['sv-visible-count'] = '9';
  // Here nothing is expected to differ: both looks are this version's.
  say('forward again: as it was, with the work done meanwhile', [...differences(forward, again).filter((line) => !/^folders/.test(line)), ...asked,
    ...(again.sessions['00000077-0000-4000-8000-000000000000']?.listedUnder === run.dashed ? [] : ['the session begun in the older one is not in its project']),
    ...(isScripted ? [] : ['a run of claude -p from the older one is listed among the sessions'])]);
}

async function time() {
  const run = await makeRun(Number(option('--sessions', 3000)));
  try {
    const all = Number(option('--sessions', 3000));
    let at = await start(run, oldDir);
    await waitFor('the older version to read all', async () => (await at.page.eval('cachedAllProjects.flatMap((p) => p.sessions).length')) >= all, 120000);
    await sleep(1000);
    await quit(at);
    for (const which of ['first', 'second']) {
      const from = Date.now(), since = () => `${((Date.now() - from) / 1000).toFixed(1)} s`;
      const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), appDir: REPO, inspect: true });
      const [page] = await app.windows(1);
      const window = since();
      await page.waitFor('the list', LISTED, 60000);
      const list = since(), count = await page.eval('cachedAllProjects.flatMap((p) => p.sessions).length');
      await page.screenshot(path.join(out, `time-${which}.png`));
      const said = new Set();
      let fewest = count, longest = 0;
      while (tables(run.data).settings.find((s) => s.key === 'sessionScanWanted')?.value === true) {
        const asked = Date.now();
        const [now, text] = await page.eval(`[cachedAllProjects.flatMap((p) => p.sessions).length, document.getElementById('status-bar')?.innerText.replace(/\\s+/g, ' ').slice(0, 120)]`);
        longest = Math.max(longest, Date.now() - asked);
        fewest = Math.min(fewest, now); said.add(text);
      }
      console.log(`NOTE ${which} start, ${all} sessions: window ${window}, list ${list} with ${count}, read again (if wanted) after ${since()}, never fewer than ${fewest} on screen, longest wait of the page ${longest} ms`);
      for (const text of said) console.log(`     status bar: ${text}`);
      say(`${which} start with ${all} sessions: the list is never emptied`, fewest < all ? [`${fewest} on screen`] : []);
      await quit({ app, main: await app.main() });
    }
  } finally { await cleanUp(run); }
}

(async () => {
  fs.mkdirSync(out, { recursive: true });
  let run;
  try {
    if (only.some((part) => part !== 'time')) {
      const extra = only.includes('kills') ? KILLS_SESSIONS : 0;
      run = await makeRun(extra);
      const old = await fillOld(run, extra);
      keep(run, 'old');
      fs.writeFileSync(path.join(out, 'old.json'), JSON.stringify(old, null, 1));
      for (const [name, part] of Object.entries({ there, kills, disk, keys, back })) if (only.includes(name)) await part(run, old);
    }
    if (only.includes('time')) await time();
  } catch (err) {
    say('the run', [err.stack]);
  } finally {
    if (run) await cleanUp(run);
  }
  process.exit(failed ? 1 : 0);
})();
