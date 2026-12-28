#!/usr/bin/env node
'use strict';

// Starts the REAL app and checks that the main things work.
//
//   npm run smoke [-- --all] [--out <dir>]     on Linux without a screen: xvfb-run -a npm run smoke
//
// --all: afterwards the second set (more.js), what keeps sessions (keep-history.js), one task for several sessions (attempts.js), what changes while a question about a stop or a worktree is open (stop-and-remove.js), a first start (first-start.js), sets that start together (start-sets.js), what meets on a day (seams.js), two windows side by side (two-windows.js), the notes (notes.js), whether anything stays old on the screen (stays-old.js), the small window for answers (answer-box.js), what used a limit (limit-why.js), a data folder of an older version that is made smaller (full-data.js), a pull request that is made (pull-make.js), branches that are behind (catch-up.js), two copies of the app (two-copies.js), small things (small-gets-5.js), a day in three windows and the ways between them (ways.js), the text of terminals (text-kept.js), a page that hangs and crashes (page-crash.js), what somebody typed and did not send (text-typed.js), every question of a page asked wrongly (ipc-answers.js), every two things that can lie over the page (two-layers.js), clicks on the Projects tab that do what is expected (as-expected.js), clicks that did something else than expected (surprises.js, surprises-rest.js), what lies over or moves the terminal (calm.js), a command in a terminal and a message not sent (three-wishes.js), what the page of a project says and what is behind its menus (calm-projects.js), what comes late and takes the place of a button (late-comers.js), twenty sessions of all kinds in the list (calm-list.js), twelve in the grid (calm-grid.js), a claim and a shared file (three-wishes-2.js), whole answers and what is kept from them (three-wishes-3.js), the order of the menus and what stands where (calm-menus.js), and twenty seeds of the random user (random-user/seeds.js), who changed a file and a day of the week (three-wishes-4.js), the settings (calm-settings.js), the messages of a very long conversation (huge-messages.js), the end of work (three-wishes-5.js), a stop without a question (stop-at-rest.js), slips of the hand and their Undo (undo-everywhere.js), Undo after the work went on (undo-newer.js), an hour in the grid and three windows with slips and a crash (one-hour.js), the Git tab and the files beside the terminal (calm-panel.js), the pages one reads (calm-pages.js), a question to the notes (ask-notes.js), the page of a folder (folder-page.js), all projects at once (projects-overview.js), the page Changes with two repositories (changes-page.js), being pulled away and coming back (three-wishes-6.js), several sessions on one thing (three-wishes-7.js), the first minute after a start (start-and-return.js), ends of terminals that are told when the databases are closed (late-ends.js), what a key goes through on a busy computer (keys-first.js), a menu that is opened before a slow git has answered (slow-git.js, Linux only; alone: --slow-git-menus), a tour through all views and menus (tour.js) and 150 steps of the random user, each in folders and an app of its own.
// --second: only those, to run both at the same time (each with an --out of its own).
// --second --part 2/6: a part of those, for several computers at the same time.
// --more, --first-start, --random: one of those alone. The others go by their names in main() below.
// --quits <n> [--boxes]: not part of --all. Starts and closes the app n times with sessions running, and counts how it ended (quits.js).
// --keep: only the sessions that go on while the app is closed (keep-running.js), which --all has too.
// --full-screens: only 14 sessions with full screens, and how long a click on one stops the page (full-screens.js), which --all has too.
//
//   npm run smoke -- --endurance <minutes> [--snapshots] [--out <dir>]
//
// Something else: 20 busy sessions for that long, and what grows (endurance.js).
//
//   npm run smoke -- --rounds <count> [--snapshots] [--out <dir>]
//
// A week of clicks in some minutes, and which list keeps something of each (rounds.js).
//
//   npm run smoke -- --long-day <rounds> [--every <rounds>] [--snapshots] [--out <dir>]
//
// A day without a quit: sessions, tasks and windows that come and end, and what stays of them (long-day.js).
//
//   npm run smoke -- --day [--out <dir>]
//
// A day with 30 sessions, and how long each click took (day.js).
//
//   npm run smoke -- --busy [--cores 2] [--out <dir>]
//
// A day on a computer that is very slow, with a git that sleeps: whether all that is said is true (busy.js). Linux only.
//
//   npm run smoke -- --slow-git [--rest <seconds>] [--calls] [--out <dir>]
//
// All that asks Git, where each start of it takes most of a second: how many, and how long until it is right (slow-git.js). Linux only.
//
//   npm run smoke -- --ways [--app <dir>] [--size 1920x1080] [--light] [--out <dir>]
//
// A day with 18 sessions in three windows: the clicks, keys and seconds of six ways between them (ways.js).
//
//   npm run smoke -- --three-wishes [--app <dir>] [--out <dir>]
//
// What a session was asked and does now, a command in a terminal of its own, and a message that was not sent (three-wishes.js).
//
//   npm run smoke -- --late-comers | --late-walk [--out <dir>]
//
// What comes late and puts another button under the pointer: the check, and the walk that looks for more (late-comers.js, late-walk.js).
//
//   npm run smoke -- --three-wishes-2 [--app <dir>] [--out <dir>]
//
// Lines of the file beside the terminal at its prompt, the last tests a session ran, and the other one that changed the same file (three-wishes-2.js).
//
//   npm run smoke -- --three-wishes-3 [--app <dir>] [--out <dir>]
//
// The whole answers of finished sessions, a decision for CLAUDE.md, and open points for the todos (three-wishes-3.js).
//
//   npm run smoke -- --three-wishes-4 [--app <dir>] [--out <dir>]
//
// Last week's task once more, who changed a file, and a day of the week, among 300 old sessions (three-wishes-4.js).
//
//   npm run smoke -- --three-wishes-5 [--app <dir>] [--out <dir>]
//
// A wrong line told to the session that wrote it, five that are ended, and what those that have ended left open (three-wishes-5.js).
//
//   npm run smoke -- --stop-at-rest [--out <dir>]
//
// Whether a session is stopped without a question when it has something to lose (stop-at-rest.js).
//
//   npm run smoke -- --undo-everywhere [--out <dir>]
//
// Slips of the hand with real clicks, and whether Undo brings all of it back (undo-everywhere.js).
//
//   npm run smoke -- --undo-newer [--out <dir>]
//
// Whether Undo leaves alone what is newer, and says so (undo-newer.js).
//
//   npm run smoke -- --one-hour [--out <dir>]
//
// Twelve sessions in the grid and in three windows, with slips of the hand and pages that crash (one-hour.js).
//
//   npm run smoke -- --three-wishes-6 [--app <dir>] [--out <dir>]
//
// A message sent to the wrong session, turns that failed while nobody was there, and the last line one had read (three-wishes-6.js).
//
//   npm run smoke -- --three-wishes-7 [--app <dir>] [--out <dir>]
//
// Several sessions on one thing: an answer, the files to review and lines of a file, each taken to another session (three-wishes-7.js).
//
//   npm run smoke -- --start-and-return [--say] [--out <dir>]
//
// Twelve sessions that went on without the app: what the first look says after a quit, a sleep and a kill (start-and-return.js).
//
//   npm run smoke -- --page-speed [--out <dir>]
//
// The page with 1,100 sessions: how long its parts take, also slowed four times (page-speed.js).
//
//   npm run smoke -- --tour [--out <dir>]
//
// Every view, menu and dialog opened once, and what the app says to that (tour.js).
//
//   npm run smoke -- --only screen-reader [--out <dir>]
//
// The same walk: what a screen reader is told on it, and which text is pale (screen-reader.js).
//
// Anything after --electron goes to Electron, for another scaling for example:
//   npm run smoke -- --electron --force-device-scale-factor=1.5
// A built app instead of this folder, in a copy without resources/app-update.yml:
//   npm run smoke -- --all --program dist/linux-unpacked/switchboard
// The folders are made in the system's temporary one: with TEMP (TMPDIR on Linux)
// set to a folder with a long name or accents, everything runs in there.
//
// The unit tests cut blocks out of main.js and the pages, so none of them sees
// a script tag in the wrong order, a missing preload call or a start that
// fails. This does. It uses temporary folders only (folders.js) and invented
// sessions (transcripts.js), and a stand-in for claude (standin.js): the real
// one never runs. Prints PASS|FAIL <check>, and leaves one screenshot per check
// and the app's output in <dir> (default: smoke-output in the temporary folder
// of the system). Exits 1 when a check failed, 2 when it could not start.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { App, Page, PATIENCE, waitFor, sleep } = require('./app');
const { row, shown, rowMenu, viewMessages, openGitHistory, newWindow, openOlder, isAlive, programs, running, programOf, says, hasKeyboard, talk, createChecks } = require('./checks');
const more = require('./more');
const { checkSearchFinds } = require('./search-finds');
const keepHistory = require('./keep-history');
const attempts = require('./attempts');
const stopAndRemove = require('./stop-and-remove');
const firstStart = require('./first-start');
const startSets = require('./start-sets');
const seams = require('./seams');
const staysOld = require('./stays-old');
const twoWindows = require('./two-windows');
const surprises = require('./surprises');
const surprisesRest = require('./surprises-rest');
const hugeMessages = require('./huge-messages');
const calmScreen = require('./calm');
const calmProjects = require('./calm-projects');
const calmList = require('./calm-list');
const calmGrid = require('./calm-grid');
const activeTop = require('./active-top');
const calmMenus = require('./calm-menus');
const movedThings = require('./moved-things');
const calmSettings = require('./calm-settings');
const calmPanel = require('./calm-panel');
const calmPages = require('./calm-pages');
const askNotes = require('./ask-notes');
const folderPage = require('./folder-page');
const projectsOverview = require('./projects-overview');
const changesPage = require('./changes-page');
const smallGets5 = require('./small-gets-5');
const asExpected = require('./as-expected');
const textKept = require('./text-kept');
const pageCrash = require('./page-crash');
const fullTerminal = require('./full-terminal');
const fullScreens = require('./full-screens');
const textTyped = require('./text-typed');
const pullMake = require('./pull-make');
const catchUp = require('./catch-up');
const answerBox = require('./answer-box');
const limitWhy = require('./limit-why');
const fullData = require('./full-data');
const notes = require('./notes');
const ipcAnswers = require('./ipc-answers');
const twoCopies = require('./two-copies');
const twoLayers = require('./two-layers');
const endurance = require('./endurance');
const rounds = require('./rounds');
const longDay = require('./long-day');
const day = require('./day');
const busy = require('./busy');
const ways = require('./ways');
const threeWishes = require('./three-wishes');
const lateComers = require('./late-comers');
const threeWishes2 = require('./three-wishes-2');
const threeWishes3 = require('./three-wishes-3');
const threeWishes4 = require('./three-wishes-4');
const threeWishes5 = require('./three-wishes-5');
const stopAtRest = require('./stop-at-rest');
const undoEverywhere = require('./undo-everywhere');
const undoNewer = require('./undo-newer');
const oneHour = require('./one-hour');
const threeWishes6 = require('./three-wishes-6');
const threeWishes7 = require('./three-wishes-7');
const keepRunning = require('./keep-running');
const startAndReturn = require('./start-and-return');
const lateEnds = require('./late-ends');
const keysFirst = require('./keys-first');
const pageSpeed = require('./page-speed');
const slowGit = require('./slow-git');
const tour = require('./tour');
const { partOf } = require('./parts');
const { smokeEnv } = require('./folders');
const { makeRunFolder, cleanUp } = require('./run-folder');
const { checkNarrow, checkLook, checkPressable } = require('./looks');
const { checkSettings } = require('./settings');
const { knownNames, unknownNames } = require('./names');
const { checkEditor } = require('./editor');
const { checkOwnKeys } = require('./own-keys');
const { checkAgentsPage } = require('./agents-page');
const { SESSIONS, AGENT, DEEP, writeTranscripts } = require('./transcripts');
const { writeStandin, pathDirs, proveStandin } = require('./standin');
const { KINDS, WIDE, HOSTILE } = require('./diagrams');
const { lists: randomLists } = require('../random-user/seeds');
const { runSteps } = require('../random-user/session');
const { encodeProjectPath } = require('../../encode-project-path');

const QUIT_MS = 15000;

/** Everything of one run in one temporary folder. projects: { key: the name of its folder }. */
const setUp = (projects) => makeRunFolder('switchboard-smoke-', (at) => ({
  home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'),
  ...Object.fromEntries(Object.entries(projects).map(([key, name]) => [key, at('work', name)])),
}));

function fill(run) {
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# Harbor\n\nAn invented project.\n');
  const fence = (source) => `\`\`\`mermaid\n${source}\n\`\`\`\n`;
  fs.writeFileSync(path.join(run.harbor, 'diagrams.md'), ['# Diagrams\n',
    ...Object.entries({ ...KINDS, wide: WIDE, broken: 'flowchart TD\nA[' }).map(([name, source]) => `## ${name}\n\n${fence(source)}`)].join('\n'));
  // core.longpaths for these calls only: git for Windows stops at 260 characters, and the app has to cope without it.
  const git = (...args) => execFileSync('git', ['-c', 'core.longpaths=true', '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args],
    { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the harbor');
  writeTranscripts(run.home, run, Date.now());
  const memory = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), 'memory');
  fs.mkdirSync(memory, { recursive: true });
  fs.writeFileSync(path.join(memory, 'tide.md'), '# Tide\n\nHigh at noon, see [[pier]] and [[nothing yet]].\n');
  fs.writeFileSync(path.join(memory, 'pier.md'), '# Pier\n\nBuilt of wood.\n');
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;   // the window a check works in, and the one on its screenshot
  let second = null;
  let newId = null;
  const start = () => {
    if (run.over) throw new Error('the run is over'); // it was cut off, and is being cleaned up
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  };

  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });

  await check('the app starts and shows its window', async () => {
    start();
    [page] = await app.windows(1);
    await page.waitFor('the page to be loaded', 'document.readyState === "complete" && window._getMyWindowId() != null');
    await page.waitFor('the window to be visible', 'document.visibilityState === "visible" && innerWidth > 0');
  });
  if (!page) return; // nothing to look at

  await check('the list shows the invented sessions', async () => {
    await openOlder(page);
    for (const session of Object.values(SESSIONS)) {
      await page.waitFor(`"${session.title}" in the list`,
        `(${shown(row(session))}) && document.querySelector(${JSON.stringify(row(session) + ' .session-summary')}).textContent === ${JSON.stringify(session.title)}`, 15000);
    }
  });

  if (results.at(-1).outcome !== 'PASS') {
    await check('the other checks', () => { throw new Error('not run: they all need the list'); });
    return;
  }

  const { short } = SESSIONS;
  await check('a click opens a session and its output appears', async () => {
    await page.click(`${row(short)} .session-summary`, 'the row of the session');
    const program = await programOf(run, short.id);
    if (!program.args.includes('--resume')) throw new Error(`not resumed: ${program.args.join(' ')}`);
    await says(page, short.id, `stand-in ready ${run.word}`);
  });

  await check('typed text reaches the program', () => talk(page, short.id, 'hello from the keyboard'));

  await check('stop ends the session and its program is gone', async () => {
    const { pid } = await programOf(run, short.id);
    await page.click('#terminal-stop-btn', 'the Stop button');
    await page.waitFor('the question before a stop', shown('.app-dialog'));
    await picture();
    await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
    await page.sayYes();
    await waitFor('the program to end', () => !isAlive(pid));
    await page.waitFor('the row to be shown as ended', `!document.querySelector(${JSON.stringify(row(short))}).classList.contains('has-running-pty')`);
  });

  await check('a new session starts', async () => {
    await page.click('.project-new-btn', 'the button for a new session');
    await page.click('.new-session-popover .popover-option', 'the choice "Claude"');
    newId = await page.waitFor('the new session on screen', `!${JSON.stringify(Object.values(SESSIONS).map((s) => s.id))}.includes(activeSessionId) && activeSessionId`);
    const program = await programOf(run, newId);
    if (!program.args.includes('--session-id')) throw new Error(`not a new one: ${program.args.join(' ')}`);
    await talk(page, newId, 'first words');
  });

  await check('a second window opens', async () => {
    const first = page;
    await newWindow(page);
    second = (await app.windows(2)).find((p) => p !== first);
    await openOlder(second);
    await second.waitFor('the list in the second window', shown(row(short)), 15000);
  });

  await check('a session moves to the second window', async () => {
    const { pid } = await programOf(run, newId);
    const target = await second.eval('window._getMyWindowId()');
    // What the entry "Move session to > Window n" of the drag handle's menu does.
    await page.eval(`moveSessionTo(${JSON.stringify(newId)}, ${target})`);
    await says(second, newId, 'heard: first words'); // what was on screen came along
    await page.waitFor('the first window to let go of it', `!window._openSessions.has(${JSON.stringify(newId)})`);
    await talk(second, newId, 'still here');
    await picture(second);
    if (!isAlive(pid)) throw new Error('the program was started again');
  });

  await check('a pin set in one window is there in the other, and goes from there', async () => {
    const pin = `${row(SESSIONS.long)} .session-pin`;
    const isPinned = `!!document.querySelector(${JSON.stringify(pin)})`;
    await rowMenu(page, SESSIONS.long, 'Pin');
    await second.waitFor('the pin in the other window', isPinned);
    // It has gone up from Older, and the list slides: a click now would meet what stood there before.
    await second.waitFor('the row to stand still', `!document.getAnimations().some((a) => a.effect?.target?.contains(document.querySelector(${JSON.stringify(pin)})))`);
    await second.click(pin, 'the pin in the other window');
    await page.waitFor('the pin to go here', `!(${isPinned})`);
  });

  await check('a window that is reloaded, and one that is closed and opened again, have their sessions back', async () => {
    const { pid } = await programOf(run, newId);
    await second.eval('window.beforeReload = true');
    await second.send('Page.reload');
    await second.waitFor('the new page', 'typeof openSessions !== "undefined" && !window.beforeReload', 15000);
    await says(second, newId, 'heard: still here', 15000);
    const known = app.pages.filter((p) => p !== second);
    await app.closeWindow(second);
    await page.waitFor('the line about it', 'document.getElementById("status-bar-note")?.textContent.includes("Its session keeps running")');
    await picture();
    await page.click('#status-bar-note button', 'Open the window again');
    second = (await app.windows(2)).find((p) => !known.includes(p));
    await second.waitFor('its session', `typeof openSessions !== "undefined" && window._openSessions.has(${JSON.stringify(newId)})`, 15000);
    await talk(second, newId, 'back again');
    if (!isAlive(pid)) throw new Error('the program was started again');
  });

  await check('the quick switcher opens, finds and goes to a session', async () => {
    const open = () => page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await open();
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    await page.escape();
    await page.waitFor('it to close', '!document.querySelector(".quick-switch")');
    await open();
    await page.waitFor('the quick switcher again', shown('.quick-switch'));
    await picture();
    await page.typeLine('red boats');
    await says(page, short.id, 'stand-in ready');
    await programOf(run, short.id);
  });

  await check('Help opens at the keys from a terminal and from the switcher, finds a key and gives the keyboard back', async () => {
    const open = () => page.key('H', { code: 'KeyH', keyCode: 72, modifiers: 10 });
    // Not the reports of the keyboard coming and going: the console of Windows 11 asks for them.
    const heard = () => page.eval(`(() => { const got = window.smokeTyped || []; if (!window.smokeTyped) { window.smokeTyped = got; window._openSessions.get(${JSON.stringify(short.id)}).terminal.onData((data) => { if (data !== '\\x1b[I' && data !== '\\x1b[O') got.push(data); }); } return got.join(''); })()`);
    const atTheKeys = `document.activeElement?.matches('.help-search') && (() => {
      const page = document.querySelector('.help-page').getBoundingClientRect();
      const title = [...document.querySelectorAll('.help-title')].find((el) => el.textContent === 'All keys').getBoundingClientRect();
      return title.top >= page.top && title.top < page.top + 60;
    })()`;
    const closed = '!document.querySelector(".help")';
    await hasKeyboard(page, short.id);
    await heard();
    await open();
    await page.waitFor('Help at the keys', atTheKeys);
    await picture();
    await page.send('Input.insertText', { text: 'move the current session' });
    await page.waitFor('the one key', `(() => { const rows = [...document.querySelectorAll('.help-row')].filter((el) => el.offsetParent); return rows.length === 1 && rows[0].textContent.includes('Ctrl+Shift+O'); })()`);
    await page.escape();
    await page.waitFor('the search to be empty', `document.querySelector('.help-search')?.value === ''`);
    await page.escape();
    await page.waitFor('it to close', closed);
    await hasKeyboard(page, short.id, 'after Escape');
    await open();
    await page.waitFor('Help again', atTheKeys);
    await open();
    await page.waitFor('the same key to close it', closed);
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    await page.typeLine('keyboard');
    await page.waitFor('Help from the switcher', atTheKeys);
    await page.escape();
    await hasKeyboard(page, short.id, 'after Help from the switcher');
    if (await heard()) throw new Error(`the program got ${JSON.stringify(await heard())}`);
  });

  // Also first in the checks of the terminal's own buttons: one before them may have failed half way.
  const backToSession = async () => {
    await page.click(`${row(short)} .session-summary`, 'the row of the open session');
    await page.waitFor('its terminal', shown('#terminal-area'));
  };

  await check('the message history of the long transcript opens and closes', async () => {
    await viewMessages(page, SESSIONS.long);
    await page.waitFor('the newest messages', `(${shown('#jsonl-viewer')}) && document.querySelectorAll('.jsonl-slice > *').length > 5`);
    // Main reads it from the end, and for its first message the beginning: what is between is not wanted (huge-messages.js).
    // The button moves while messages are written, so a click can miss it.
    await waitFor('Go to the first message to be pressed', async () => {
      const pressed = 'document.querySelector(".jsonl-earlier-start")?.disabled !== false';
      if (!await page.eval(pressed)) await page.click('.jsonl-earlier-start', 'Go to the first message');
      return page.eval(pressed);
    });
    await page.waitFor('the first message', `jsonlViewerBody.scrollTop === 0 && document.querySelector('.jsonl-slice .jsonl-entry .jsonl-text')?.textContent.trim() === ${JSON.stringify(SESSIONS.long.title)}`, 20000);
    await picture();
    await backToSession();
    await page.waitFor('it to close', `!(${shown('#jsonl-viewer')})`);
  });

  await check('a search for a word deep in a conversation finds its session', async () => {
    await page.click('#search-input', 'the search box');
    await page.typeLine(DEEP.word);
    // The conversations are read in the background: the search runs again by itself when all are there.
    await page.waitFor('all of them to be searched', 'document.getElementById("search-status").textContent === "1 session found."', 20000);
    const rows = await page.eval('[...document.querySelectorAll("#sidebar-content .session-item")].map((el) => el.dataset.sessionId)');
    if (rows.join() !== SESSIONS.long.id) throw new Error(`listed: ${rows.join() || 'nothing'}`);
    const said = await page.eval(`document.querySelector(${JSON.stringify(row(SESSIONS.long) + ' .session-passage')})?.textContent`);
    if (said !== DEEP.text) throw new Error(`the line under it: ${said}`);
  });

  await check('opening the hit shows the message', async () => {
    // With the keyboard, as someone without a mouse would.
    await page.eval(`document.querySelector(${JSON.stringify(row(SESSIONS.long) + ' .session-passage')}).focus()`);
    await page.enter();
    await page.waitFor('the place of the match', 'document.querySelector("#history-find .terminal-search-count")?.textContent === "1 of 1"', 20000);
    await page.waitFor('the message in view', `(() => {
      const el = [...document.querySelectorAll('.jsonl-entry')].find((e) => e.textContent.includes(${JSON.stringify(DEEP.text)}));
      const view = document.getElementById('jsonl-viewer-body').getBoundingClientRect(), at = el && el.getBoundingClientRect();
      return !!at && at.top >= view.top && at.bottom <= view.bottom && CSS.highlights.get('history-find-now').size === 1;
    })()`);
    await picture();
    await page.escape();
    await page.click('#search-clear', 'Clear search');
    await page.waitFor('the whole list', `(${shown(row(SESSIONS.agents))}) && document.getElementById('search-status').hidden && !document.querySelector('.session-passage')`);
    await backToSession();
  });

  await check('the search puts the best hit first, mends a typing error and says why it found a session', () => checkSearchFinds({
    page, home: run.home, titled: SESSIONS.short, words: 'boats the red', deep: SESSIONS.long, word: DEEP.word, wrong: 'foghron', folder: path.basename(run.harbor).toLowerCase(), picture,
  }));

  await check('the conversation of an agent opens from the history', async () => {
    await viewMessages(page, SESSIONS.agents);
    await page.waitFor('the link to the agent', `document.querySelector('.jsonl-agent-link')?.title.includes(${JSON.stringify(AGENT.description)})`);
    await page.click('.jsonl-agent-link', 'the link to the agent');
    await page.waitFor('its conversation', '!document.getElementById("history-back-btn").hidden && document.getElementById("jsonl-viewer-body").textContent.includes("When is high tide?")');
    await picture();
    await page.click('#history-back-btn', 'Back');
    await page.waitFor('the history of the session', 'document.getElementById("history-back-btn").hidden');
    await backToSession();
  });

  await check('the Agents page lists what the agents do, grows with one that runs, and gives the keyboard back', async () => {
    await backToSession();
    await checkAgentsPage({ page, run, cwd: run.harbor, session: short, picture });
  });

  await check('the History (Git) panel opens and closes', async () => {
    await backToSession();
    await openGitHistory(page);
    await page.waitFor('the commit', 'document.querySelector(".gg-panel .gg-subject")?.textContent === "Open the harbor"', 15000);
    await picture();
    await page.escape();
    await page.waitFor('it to close', '!document.querySelector(".gg-panel")');
  });

  await check('the process view opens and closes', async () => {
    await page.click('#process-view-btn', 'Processes');
    // Two sessions run: the reopened one here and the moved one in the other window.
    await page.waitFor('both sessions with their memory', `(() => {
      const memory = [...document.querySelectorAll('.process-view-item > .process-view-row .process-view-memory')];
      return memory.length === 2 && memory.every((el) => /\\d (MB|GB)/.test(el.textContent));
    })()`, 20000);
    await picture();
    await page.click('.process-view-close', 'Close');
    await page.waitFor('it to close', '!document.querySelector(".process-view")');
    await page.waitFor('the memory of both beside the button', `/^\\d.* (MB|GB)$/.test(document.getElementById('session-memory').textContent) && document.getElementById('session-memory').title.includes('all 2 running sessions')`, 35000);
  });

  await check('the editor is loaded by the first file, which says that it waits and keeps what is typed', async () => {
    await backToSession();
    await checkEditor({ page, folder: run.harbor, picture });
  });

  await check('the file panel opens and closes', async () => {
    await backToSession();
    await page.click('.fp-files-btn', 'Files');
    await page.waitFor('the file in the list', `(${shown('#file-panel-browser')}) && document.querySelector('.file-browser-list').textContent.includes('README.md')`);
    await page.eval('[...document.querySelectorAll(".file-browser-list > *")].find((el) => el.textContent.includes("README.md")).id = "smoke-readme"');
    await page.click('#smoke-readme', 'README.md');
    await page.waitFor('its text', `(${shown('#file-panel-viewer')}) && document.getElementById('file-panel-viewer').textContent.includes('An invented project.')`);
    await picture();
    await page.click('#file-panel-viewer .viewer-folder-btn', 'the folder of the file');
    await page.waitFor('the list', shown('#file-panel-browser'));
    await page.click('.fp-files-btn', 'Files, to close');
    await page.waitFor('it to close', '!document.getElementById("file-panel").classList.contains("open")');
  });

  // What a drawing may not hold, looked for in the page.
  const UNSAFE = `(root) => [...root.querySelectorAll('*')].filter((el) => /^(script|foreignobject|image|iframe|animate|set)$/i.test(el.localName)
    || [...el.attributes].some((a) => /^on/i.test(a.name) || (/href$/i.test(a.name) && !a.value.startsWith('#')) || /url\\((?!["']?#)/i.test(a.value))).map((el) => el.outerHTML.slice(0, 200))`;

  await check('diagrams are drawn in the preview of a file', async () => {
    if (await page.eval('!!window.SwitchboardDiagrams')) throw new Error('the bundle was loaded before the first diagram');
    await backToSession();
    await page.click('.fp-files-btn', 'Files');
    await page.waitFor('the file in the list', `(${shown('#file-panel-browser')}) && document.querySelector('.file-browser-list').textContent.includes('diagrams.md')`);
    // The folder is read once more after it is shown, and the row can be another one then: one that has stayed for a moment is clicked.
    await page.waitFor('its row to stay', `(() => {
      const row = [...document.querySelectorAll('.file-browser-list > *')].find((el) => el.textContent.includes('diagrams.md'));
      if (row && row.id !== 'smoke-diagrams') { row.id = 'smoke-diagrams'; window.smokeMarkedAt = performance.now(); }
      return !!row && performance.now() - window.smokeMarkedAt > 400;
    })()`);
    await page.click('#smoke-diagrams', 'diagrams.md');
    await page.waitFor('its text', 'document.getElementById("file-panel-viewer").textContent.includes("# Diagrams")');
    const preview = '#file-panel-viewer .markdown-preview';
    if (!await page.eval(shown(preview))) await page.eval('document.querySelector(\'#file-panel-viewer [title="Preview"]\').click()');
    const from = Date.now();
    await page.waitFor('the first drawing', `!!document.querySelector('${preview} .md-diagram-view')`);
    console.log(`     the first drawing after about ${Date.now() - from} ms, with the bundle`);
    await sleep(500);
    if (await page.eval(`document.querySelectorAll('${preview} .md-diagram-view').length`) > 6) throw new Error('drawings out of sight were made');
    // From the end up, as a reader does. Each is drawn on the way, and what is read stays where it is.
    const jumps = await page.eval(`(async () => {
      const view = document.querySelector('${preview}'), wrong = [], pause = (ms) => new Promise((done) => setTimeout(done, ms));
      // The end moves away as long as something is drawn there.
      for (let i = 0; i < 5; i++) { view.scrollTop = view.scrollHeight; await pause(300); }
      while (view.scrollTop > 0) {
        view.scrollTop -= 100;
        await new Promise((done) => requestAnimationFrame(done));
        const box = view.getBoundingClientRect(), titles = [...view.querySelectorAll('h2')].map((el) => [el, el.getBoundingClientRect().top]);
        await pause(100);
        for (const [el, y] of titles) if (y > box.top && y < box.bottom && Math.abs(el.getBoundingClientRect().top - y) > 1) wrong.push(el.textContent + ' by ' + Math.round(el.getBoundingClientRect().top - y));
      }
      return wrong;
    })()`);
    if (jumps.length) throw new Error(`the text moved at: ${jumps.join(', ')}`);
    await page.waitFor('all drawings', `document.querySelectorAll('${preview} .md-diagram-view').length === ${Object.keys(KINDS).length + 1}`, 15000);
    await page.waitFor('the broken one as text', `document.querySelector('${preview} .md-diagram-error')?.textContent.startsWith('Unable to render')`);
    const unsafe = await page.eval(`[...document.querySelectorAll('${preview} .md-diagram-view')].flatMap((view) => (${UNSAFE})(view.shadowRoot))`);
    if (unsafe.length) throw new Error(unsafe.join(' '));
    // By keyboard: from the button to the text and back, then into the wide drawing.
    await page.eval(`document.querySelector('${preview} .md-diagram-source').focus()`);
    await page.enter();
    await page.waitFor('the source', `document.activeElement.getAttribute('aria-pressed') === 'true' && ${shown(`${preview} .md-diagram pre:not([hidden])`)}`);
    await page.enter();
    await page.waitFor('the drawing again', `document.querySelector('${preview} .md-diagram pre').hidden`);
    const copied = await page.eval(`(() => {
      const range = document.createRange(), titles = document.querySelectorAll('${preview} h2');
      range.setStart(titles[0], 0);
      range.setEnd(titles[1], 1);
      getSelection().removeAllRanges();
      getSelection().addRange(range);
      const text = getSelection().toString();
      getSelection().removeAllRanges();
      return text;
    })()`);
    if (!copied.includes('A[Harbor gate]') || /Source/.test(copied)) throw new Error(`a copy of the text around a drawing is ${JSON.stringify(copied)}`);
    await page.eval(`(() => { const all = document.querySelectorAll('${preview} .md-diagram-view'); all[${Object.keys(KINDS).length}].parentElement.querySelector('button').focus(); })()`);
    await page.key('Tab', { keyCode: 9 });
    await page.waitFor('the keyboard in the wide drawing', 'document.activeElement.classList.contains("md-diagram-view")');
    await page.key('ArrowRight', { keyCode: 39 });
    await page.waitFor('it to scroll', 'document.activeElement.scrollLeft > 0');
    await picture();
    await page.click('#file-panel-viewer .viewer-folder-btn', 'the folder of the file');
    await page.waitFor('the list', shown('#file-panel-browser'));
    await page.click('.fp-files-btn', 'Files, to close');
    await page.waitFor('it to close', '!document.getElementById("file-panel").classList.contains("open")');
  });

  await check('hostile diagrams load nothing, run nothing and leave the window usable', async () => {
    await page.send('Network.enable');
    page.requests.length = 0;
    // Each through the way a file takes: Markdown, sanitizer, drawing.
    await page.eval(`(() => {
      window.ran = () => { window.smokeRan = true; };
      window.smokeBlocked = [];
      document.addEventListener('securitypolicyviolation', (e) => smokeBlocked.push(e.blockedURI));
      window.smokeDiagram = async (source) => {
        const root = document.createElement('div');
        root.className = 'markdown-preview';
        root.style.cssText = 'position:fixed;inset:40px;z-index:5;background:#111118';
        document.body.append(root);
        const before = document.body.children.length;
        let gap = 0, last = performance.now(), on = true;
        const beat = () => { const now = performance.now(); gap = Math.max(gap, now - last); last = now; if (on) setTimeout(beat, 0); };
        beat();
        root.innerHTML = renderMarkdownSafe('\`\`\`mermaid\\n' + source + '\\n\`\`\`');
        const from = performance.now();
        await renderDiagrams(root);
        await new Promise((done) => requestAnimationFrame(() => setTimeout(done, 0)));
        on = false;
        beat();
        const view = root.querySelector('.md-diagram-view');
        const answer = {
          drawn: !!view, note: root.querySelector('.md-diagram-note')?.textContent || '', ms: Math.round(performance.now() - from), gap: Math.round(gap),
          unsafe: view ? (${UNSAFE})(view.shadowRoot) : [], text: view || root.querySelector('pre')?.offsetHeight > 0,
          covers: view ? [...view.shadowRoot.querySelectorAll('*')].some((el) => { const p = document.elementFromPoint(5, 5); return p === el; }) || document.elementFromPoint(5, 5) === view : false,
          left: document.body.children.length - before, body: getComputedStyle(document.body).display,
        };
        root.remove();
        return answer;
      };
    })()`);
    const LONGEST_PAUSE_MS = 2500; // the slowest takes about 1 s on Windows, and longer beside other work; each time is printed
    const wrong = [];
    for (const { name, source, refused } of HOSTILE) {
      const got = await page.eval(`smokeDiagram(${JSON.stringify(source)})`);
      console.log(`     ${got.drawn ? 'drawn ' : 'source'} ${String(got.ms).padStart(5)} ms, longest pause ${String(got.gap).padStart(4)} ms  ${name}${got.note && ` (${got.note})`}`);
      const why = [got.unsafe.length && `unsafe: ${got.unsafe}`, got.gap > LONGEST_PAUSE_MS * PATIENCE && `no answer for ${got.gap} ms`, !got.text && 'neither a drawing nor its source',
        refused && got.drawn && 'drawn', got.covers && 'covers the window', got.left && 'left something in the page', got.body === 'none' && 'hid the page'].filter(Boolean);
      if (why.length) wrong.push(`${name}: ${why.join(', ')}`);
    }
    if (await page.eval('window.smokeRan')) wrong.push('a script ran');
    wrong.push(...(await page.eval('smokeBlocked')).map((uri) => `tried to load ${uri}`), ...page.requests.map((url) => `asked for ${url.slice(0, 200)}`));
    await page.send('Network.disable');
    if (wrong.length) throw new Error(wrong.join('; '));
  });

  await check('diagrams in the message history are drawn when they are seen, and move nothing', async () => {
    await viewMessages(page, SESSIONS.diagrams);
    const drawn = 'document.querySelectorAll("#jsonl-viewer-body .md-diagram-view").length', all = Object.keys(KINDS).length;
    await page.waitFor('the boxes', `document.querySelectorAll("#jsonl-viewer-body .md-diagram").length === ${all}`);
    await page.eval('jsonlViewerBody.scrollTop += document.querySelectorAll("#jsonl-viewer-body .md-diagram")[8].getBoundingClientRect().top - 300');
    await page.waitFor('the one in view', `${drawn} > 0`);
    await sleep(500);
    if (await page.eval(drawn) > 3) throw new Error(`${await page.eval(drawn)} were drawn, most of them out of sight`);
    await picture();
    // Up, a little at a time. What is in the middle of the view may move as far as the reader scrolled, no further.
    const moved = await page.eval(`(async () => {
      const body = jsonlViewerBody, wrong = [], frame = () => new Promise((done) => requestAnimationFrame(() => setTimeout(done, 60)));
      while (body.scrollTop > 0) {
        body.scrollTop -= 250;
        await new Promise((done) => requestAnimationFrame(done));
        // Not what the browser has yet to lay out (content-visibility): nobody sees it, and its place is no place.
        const places = [...document.querySelectorAll('#jsonl-viewer-body .jsonl-text > p')].filter((el) => el.checkVisibility({ contentVisibilityAuto: true })).map((el) => [el, el.getBoundingClientRect().top]).filter(([, y]) => y > 0 && y < innerHeight);
        await frame();
        for (const [el, y] of places) if (Math.abs(el.getBoundingClientRect().top - y) > 1) wrong.push(el.textContent.slice(0, 30) + ' by ' + (el.getBoundingClientRect().top - y));
      }
      return wrong;
    })()`);
    if (moved.length) throw new Error(`text moved: ${moved.slice(0, 3).join(', ')}`);
    // The last one was under the view, unless it was drawn before the page was scrolled to the one above it.
    await page.eval('jsonlViewerBody.scrollTop = jsonlViewerBody.scrollHeight');
    await page.waitFor('every one to be drawn by now', `${drawn} === ${all}`);
    // Ctrl+F finds the text of a diagram, and shows it.
    await page.key('f', { code: 'KeyF', keyCode: 70, modifiers: 2 });
    await page.waitFor('the search', '!!document.activeElement.closest("#history-find")');
    await page.typeLine('unloading');
    await page.waitFor('the source with the match', '[...document.querySelectorAll("#jsonl-viewer-body .md-diagram pre")].some((pre) => !pre.hidden && pre.textContent.includes("Unloading"))');
    await page.escape();
    await backToSession();
  });

  await check('an open file follows what is written, and only a harmless one is opened outside', async () => {
    const file = path.join(run.harbor, 'crew.txt');
    const lines = Array.from({ length: 300 }, (_, i) => `sailor ${i + 1}\n`);
    fs.writeFileSync(file, lines.join(''));
    fs.writeFileSync(path.join(run.harbor, 'tide.sh'), 'exit 0\n');
    await page.eval(`openFileInPanel(activeSessionId, ${JSON.stringify(file)}, { line: 150 })`);
    const firstLine = `(() => {
      const view = fpViewerPanel.editorView;
      return view.state.doc.lineAt(view.lineBlockAtHeight(view.scrollDOM.scrollTop).from).text;
    })()`;
    await page.waitFor('line 150 in view', `fpViewerPanel.editorView?.scrollDOM.scrollTop > 0`);
    await sleep(300);
    const before = await page.eval(firstLine);
    fs.writeFileSync(file, 'the captain\n' + lines.join('').replace('sailor 151\n', 'the cook\n'));
    await page.waitFor('the new line, marked', `[...document.querySelectorAll('.cm-from-disk')].some((el) => el.textContent === 'the cook')`);
    await sleep(100);
    if (await page.eval(firstLine) !== before) throw new Error('the reading place moved');
    await picture();
    const can = (name) => page.eval(`window.api.canOpenInDefaultProgram(${JSON.stringify(path.join(run.harbor, name))})`);
    if (!await can('crew.txt') || await can('tide.sh')) throw new Error('main allows the wrong files');
    if ((await page.eval(`window.api.openInDefaultProgram(${JSON.stringify(path.join(run.harbor, 'tide.sh'))})`)).ok) throw new Error('a script was opened');
    await page.click('#file-panel-viewer .viewer-more-btn', 'More actions');
    await page.waitFor('its menu', `document.querySelector('.ctx-menu')?.textContent.includes('Open in its usual program')`);
    await page.escape();
    await page.key('L', { code: 'KeyL', keyCode: 76, modifiers: 10 });
    await page.waitFor('the file in the recent files', `document.querySelector('.recent-file')?.textContent.includes('crew.txt')`);
    await page.escape();
    await page.waitFor('the list to close', `!document.querySelector('.recent-file')`);
    await page.click('.fp-files-btn', 'Files, to close');
  });

  await check('a session that writes leaves the keyboard in the file, and unsaved text outlives a reload', async () => {
    const file = path.join(run.harbor, 'unsaved.txt');
    fs.writeFileSync(file, 'moored\n');
    const open = () => page.eval(`openFileInPanel(activeSessionId, ${JSON.stringify(file)})`);
    await open();
    await page.waitFor('the file', 'fpViewerPanel.getContent() === "moored\\n"');
    await page.eval('filePanelEl.focus()');
    await page.eval('window.smokeDrawn = 0; new MutationObserver(() => window.smokeDrawn++).observe(sidebarContent, { childList: true, subtree: true, characterData: true, attributes: true })');
    const transcripts = path.join(run.home, '.claude', 'projects');
    const [name] = fs.readdirSync(transcripts, { recursive: true }).filter((f) => f.endsWith(`${SESSIONS.agents.id}.jsonl`));
    fs.appendFileSync(path.join(transcripts, name), JSON.stringify({
      type: 'user', sessionId: SESSIONS.agents.id, cwd: run.lighthouse, timestamp: new Date().toISOString(), message: { role: 'user', content: 'And low tide?' },
    }) + '\n');
    await page.waitFor('the list to be drawn again', 'window.smokeDrawn > 0');
    await sleep(300);
    if (!await page.eval('document.activeElement === filePanelEl')) throw new Error('the keyboard left the file');
    await page.click('#file-panel-viewer .cm-content', 'the text of the file');
    await page.send('Input.insertText', { text: 'not saved ' });
    await picture();
    await page.eval('window.smokeOldPage = true');
    await page.send('Page.reload');
    await page.waitFor('the new page', `!window.smokeOldPage && (${shown(row(short))}) && openSessions.has(activeSessionId)`, 15000);
    await page.waitFor('the note about it', `document.querySelector('.status-note-text')?.textContent.includes('unsaved.txt')`);
    await open();
    await page.waitFor('the text to be back', 'fpViewerPanel.getContent().includes("not saved ") && fpViewerPanel.isDirty()');
    if (fs.readFileSync(file, 'utf8') !== 'moored\n') throw new Error('it was written to the file');
    await page.eval('fpViewerPanel._save()');
    await page.click('#file-panel-viewer .fp-close-btn', 'Close');
    await page.waitFor('the keyboard in the terminal', 'document.activeElement === openSessions.get(activeSessionId).terminal.textarea');
  });

  await check('Settings open and close', async () => {
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the form', shown('#settings-viewer #sv-perm-mode'));
    await page.waitFor('which copy of Switchboard this is', `/^(Runs from source|Installed) in ./.test(document.getElementById('sv-program').textContent)`);
    await picture();
    await page.click('#sv-keys-btn', 'the list of all keys');
    await page.waitFor('Help at the keys', `document.querySelector('.help-page')?.scrollTop > 0`);
    await page.escape();
    await page.waitFor('the button to have the keyboard again', '!document.querySelector(".help") && document.activeElement.id === "sv-keys-btn"');
    await page.click('#settings-close', 'Close');
    await page.waitFor('them to close', `!(${shown('#settings-viewer')})`);
  });

  await check('a setting is found with the keyboard, put back to its default, and found by the quick switcher', () => checkSettings({ page, project: run.harbor, picture }));

  await check('a key set in the settings works at once in both windows and in a terminal, and Help shows it', () => checkOwnKeys({ pages: [page, second], session: short, picture }));

  await check('in a narrow window every setting and every button of a file is in reach', () => checkNarrow({
    page, session: short, file: path.join(run.harbor, 'README.md'), picture,
  }));

  await check('every button of the list and the status bar is large enough, and nothing moves with "reduce motion"', () => checkPressable({ page, picture }));

  const tab = async (name) => (name === 'projects' ? page.eval(`clickTab('projects'); 1`) : page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`));

  await check('the look goes to light and back in every window', () => checkLook({ pages: [page, second], picture }));

  await check('Stats open and close', async () => {
    await tab('stats');
    const drawn = `(${shown('#stats-viewer-body')}) && !document.querySelector('.stats-spinner') && !!document.querySelector('.stats-notice')`;
    // The app gives its short run a minute, however patient this one is.
    if (PATIENCE > 1) {
      await page.waitFor('the activity, or the offer of a longer run', `(${drawn}) || !!document.querySelector('.stats-long-update')`, 15000);
      if (await page.eval(`!!document.querySelector('.stats-long-update')`)) await page.click('.stats-long-update', 'Update anyway');
    }
    await page.waitFor('the activity', drawn, 15000);
    const failed = await page.eval('document.querySelector(".stats-refresh-error")?.textContent');
    if (failed) throw new Error(failed);
    await picture();
    await page.click('.stats-subtab[data-subtab="tokens"]', 'Tokens');
    await page.waitFor('the token view', `(${shown('#stats-tokens-body')}) && document.getElementById('stats-tokens-body').textContent.trim() !== ''`);
    // The price table is a file beside the program: an installed app was without it.
    await page.waitFor('the price table', `window.api.getTokenStatsSummary({}).then((s) => /^\\d{4}-/.test(s.weighted?.pricesVersion))`, 15000);
    await tab('sessions');
    await page.waitFor('them to close', `!(${shown('#stats-viewer')})`);
  });

  await check('the graph of the notes opens, opens a note and closes', async () => {
    await tab('memory');
    await page.waitFor('the notes in the list', '["tide.md", "pier.md"].every((name) => [...document.querySelectorAll("#memory-content .memory-item .session-summary")].some((el) => el.textContent === name))');
    const settled = () => page.waitFor('a settled picture', 'document.querySelector(".note-graph")?.dataset.state === "settled"');
    await page.click('#note-graph-btn', 'Graph');
    await settled();
    await page.waitFor('what it shows, in words', '/^\\d+ notes, 2 links\\. 1 linked note does not exist/.test(document.querySelector(".note-graph-count").textContent)');
    await picture();
    // The keyboard is on the picture; the dot with the most links is the first one it goes to.
    await page.key('ArrowRight', { keyCode: 39 });
    await page.waitFor('the title of the dot', 'document.querySelector(".note-graph-tip-title")?.textContent === "tide.md"');
    await page.enter();
    await page.waitFor('the note in place of the graph', `!document.querySelector('.note-graph') && (${shown('#memory-viewer')}) && memoryPanel.getContent().startsWith('# Tide')`);
    await page.click('#note-graph-btn', 'Graph once more');
    await settled();
    await page.escape();
    await page.waitFor('it to close', '!document.querySelector(".note-graph") && document.activeElement.id === "note-graph-btn" && !document.querySelector("#main > [inert]")');
    await tab('sessions');
    await page.waitFor('the terminals', shown('#terminal-area'));
  });

  await check('the search box finds notes beside the sessions', async () => {
    await page.fill('#search-input', 'pier', 'the search box');
    await page.waitFor('the notes', 'document.getElementById("search-also").textContent.startsWith("2 notes match too")');
    await picture();
    await page.click('#search-clear', 'Clear search');
    await page.waitFor('them to go', 'document.getElementById("search-also").hidden');
  });

  await check('the Projects tab opens a project and closes', async () => {
    const made = await page.eval('window.api.createProject({ name: "Smoke harbor" })');
    if (made.error) throw new Error(made.error);
    await page.eval('loadProjects()');
    await tab('projects');
    await page.waitFor('the project in the list', `(${shown('#projects-content')}) && document.querySelector('#projects-content .proj-name')?.textContent === 'Smoke harbor'`);
    await page.click('#projects-content .proj-name', 'the project');
    await page.waitFor('its page', `(${shown('#project-viewer')}) && document.querySelector('.ws-title')?.textContent === 'Smoke harbor'`);
    await picture();
    await tab('sessions');
    await page.waitFor('it to close', `!(${shown('#project-viewer')}) && !(${shown('#projects-content')})`);
  });

  /** Closes every window, the last one ends the app. Then nothing may be left. */
  async function quit() {
    await picture();
    await sleep(700); // the record of the open sessions is written 0.5 s after a change
    const pids = running(run).map((p) => p.pid);
    if (!pids.length) throw new Error('no program is running, so the quit has nothing to end');
    for (const window of [...app.pages].reverse()) await app.closeWindow(window);
    await waitFor('the process of the app to end', () => app.exit, QUIT_MS);
    if (app.exit.code !== 0) throw new Error(`the app ended with code ${app.exit.code}, signal ${app.exit.signal}`);
    await waitFor('every program to end', () => !pids.some(isAlive), 3000);
  }

  await check('quitting ends every program and the app', async () => {
    // One of the two programs ignores the end of its terminal (claude-standin.js).
    await second.eval(`showSession(${JSON.stringify(newId)})`);
    await talk(second, newId, 'stay');
    await quit();
  });

  await check('a second start offers the sessions again, in the windows that were closed one after the other', async () => {
    if (!app.exit) throw new Error('the first app is still running');
    start();
    [page] = await app.windows(1);
    await page.waitFor('the offer', 'document.querySelector(".restore-bar-text")?.textContent === "Reopen 2 sessions in 2 windows from last time?"', 15000);
    await page.click('.restore-bar-btn--primary', 'Reopen');
    await app.windows(2);
    for (const id of [short.id, newId]) {
      await programOf(run, id);
      const where = await waitFor('the window that shows it', async () => {
        for (const one of app.pages) if (await one.eval(`typeof openSessions !== 'undefined' && openSessions.has(${JSON.stringify(id)})`)) return one;
        return null;
      }, 15000);
      await says(where, id, 'stand-in ready');
    }
  });

  /** Another program has the right to write to the database until free() is called. */
  const holdDatabase = async () => {
    // Electron as Node: the database module is built for it.
    const holder = spawn(require('electron'), ['-e', `
      const db = new (require('better-sqlite3'))(process.argv[1]); db.exec('BEGIN IMMEDIATE'); console.log('held');
      process.stdin.on('end', () => process.exit(0)).resume();`, path.join(run.data, 'switchboard.db')],
    { cwd: path.join(__dirname, '..', '..'), env: { ...run.env, ELECTRON_RUN_AS_NODE: '1' }, stdio: ['pipe', 'pipe', 'inherit'] });
    const ended = new Promise((resolve) => holder.once('exit', resolve));
    await Promise.race([new Promise((resolve) => holder.stdout.once('data', resolve)), ended.then(() => { throw new Error('the database could not be held'); })]);
    return { free: () => { holder.stdin.end(); return ended; } };
  };

  await check('a change that the database does not take is said', async () => {
    const held = await holdDatabase();
    app.expects = /database is locked/;
    try {
      await page.eval(`window.api.setSetting('smoke', 1).then(() => 'saved', () => 'refused')`, 20000);
      await page.waitFor('the notice', 'document.getElementById("main-fault-notice")?.textContent.includes("Another program is using the database")');
      await picture();
    } finally { await held.free(); }
    await page.eval(`window.api.getMainFaults().then((list) => Promise.all(list.filter((f) => f.kind === 'db-not-saved').map((f) => window.api.clearMainFault(f.id))))`);
    await page.eval(`window.api.setSetting('smoke', null)`);
  });

  await check('the second quit ends everything too', quit);

  await check('a start while another program has the database waits, and starts anew when it is free', async () => {
    const held = await holdDatabase();
    try {
      const from = fs.statSync(path.join(out, 'app.log')).size;
      start();
      page = null; // it has no window
      await waitFor('the app to wait for the database', () => {
        app.assertRunning();
        return fs.readFileSync(path.join(out, 'app.log')).subarray(from).includes('waiting for the database: busy');
      }, 20000);
      await waitFor('the debugging port of the app', () => app.port); // can come after the line in the log
      if ((await app.targets()).length) throw new Error('it opened a window without its database');
    } catch (err) {
      await app.kill(); // before the database is free: it would start anew by itself
      throw err;
    } finally { await held.free(); }
    // The new one is no child of this program. Chromium writes its port into the folder main.js gives it.
    const portFile = path.join(run.data, 'electron', 'DevToolsActivePort');
    const next = await waitFor('the app to start anew with a window', async () => {
      const [port] = fs.readFileSync(portFile, 'utf8').split('\n');
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
      return app.exit && list.find((t) => t.type === 'page' && t.url.endsWith('/public/index.html'));
    }, 30000);
    if (app.exit.code !== 0) throw new Error(`the start that waited ended with code ${app.exit.code}, signal ${app.exit.signal}`);
    const other = await new Page(next, () => {}).open();
    try {
      await openOlder(other);
      await other.waitFor('its session in the list', `!!document.querySelector(${JSON.stringify(row(short))})`, 15000);
    } finally {
      other.send('Page.close').catch(() => {});
      await waitFor('it to end', () => fetch(next.webSocketDebuggerUrl.replace(/^ws(:\/\/[^/]+).*/, 'http$1/json/version')).then(() => false, () => true), 15000);
    }
  });
}

const SETS = {
  first: { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 360000 },
  more,
  keepHistory,
  attempts,
  stopAndRemove,
  firstStart,
  startSets,
  seams,
  staysOld,
  twoWindows,
  surprises,
  surprisesRest,
  hugeMessages,
  calmScreen,
  calmProjects,
  calmList,
  calmGrid,
  activeTop,
  calmMenus,
  movedThings,
  calmSettings,
  smallGets5,
  asExpected,
  textKept,
  pageCrash,
  fullTerminal,
  fullScreens,
  textTyped,
  pullMake,
  catchUp,
  answerBox,
  limitWhy,
  fullData,
  notes,
  ipcAnswers,
  twoCopies,
  twoLayers,
  // The start, the last round and the two snapshots come on top of the minutes.
  endurance: (minutes) => ({ ...endurance, totalMs: (minutes + 15) * 60000 }),
  rounds: (count) => ({ ...rounds, totalMs: (count * 15 + 600) * 1000 }),
  longDay: (count) => ({ ...longDay, totalMs: (count * 20 + 600) * 1000 }),
};

/** One set of checks, in folders and with a stand-in of its own. Adds to results. */
async function runSet(set, out, results, options) {
  const from = Date.now();
  const run = Object.assign(setUp(set.projects), { endurance: options });
  const totalMs = set.totalMs * PATIENCE;
  let timer;
  let stop = () => {};
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin(run);
    proveStandin(run);
    console.log(`PASS the stand-in is what "claude" starts (${((Date.now() - from) / 1000).toFixed(1)} s)`);
    set.fill(run);
    const cutOff = new Promise((_, reject) => {
      stop = (why) => reject(new Error(`${why}, at: ${run.now}`));
      timer = setTimeout(stop, totalMs - (Date.now() - from), `not finished after ${totalMs / 1000} s`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop); // the folder has to go then too
    });
    await Promise.race([set.runChecks(run, out, results), cutOff]);
    // What came after the last check, a fault of the quit for one.
    const late = run.app ? run.app.takeErrors() : [];
    if (late.length) {
      results.push({ name: 'the end of the app', outcome: 'FAIL' });
      console.log(`FAIL the end of the app: ${late.join(' | ').replace(/\s*\n\s*/g, ' ')}`);
    }
  } finally {
    clearTimeout(timer);
    for (const signal of ['SIGINT', 'SIGTERM']) process.off(signal, stop); // each set has its own
    await cleanUp(run);
  }
}

/** The random user (scripts/random-user/seeds.js), always the same steps, in several copies of the app at the same time. Not on Windows, where nobody has tried it yet. */
async function randomUser(out) {
  const name = 'a user who clicks and types at random finds nothing wrong';
  const from = Date.now();
  const lists = randomLists(Math.min(4, Math.max(2, os.availableParallelism())));
  const ran = await Promise.all(lists.map(async (steps, i) => {
    const file = path.join(out, `random-user-${i + 1}.jsonl`);
    fs.writeFileSync(file, steps.map((step) => JSON.stringify(step)).join('\n') + '\n');
    return { file, ...await runSteps(steps, { out, shoot: out, logName: `random-user-${i + 1}.log`, windows: 3, begin: 14, desk: true, beside: lists.length }) };
  }));
  const seconds = ((Date.now() - from) / 1000).toFixed(1);
  const failed = ran.filter(({ failure }) => failure);
  if (!failed.length) console.log(`PASS ${name} (${ran.reduce((sum, { done }) => sum + done, 0)} steps, ${seconds} s)`);
  for (const { file, done, failure } of failed) console.log(`FAIL ${name} (${seconds} s): ${failure.rule}, at step ${done} (${failure.step?.from}): ${failure.text.split('\n')[0]}. To repeat it: npm run random-user -- --day --replay ${file}`);
  return { name, outcome: failed.length ? 'FAIL' : 'PASS' };
}

async function main() {
  if (!['linux', 'win32'].includes(process.platform)) throw new Error('only Windows and Linux are supported');
  const unknown = unknownNames(process.argv.slice(2));
  if (unknown.length) throw new Error(`no such name: ${unknown.join(', ')}. There are: ${[...knownNames()].sort().join(' ')}`);
  const flag = process.argv.indexOf('--out');
  const out = path.resolve(flag > 0 && process.argv[flag + 1] ? process.argv[flag + 1] : path.join(os.tmpdir(), 'smoke-output'));
  fs.mkdirSync(out, { recursive: true });
  for (const file of fs.readdirSync(out)) if (/^(\d\d-.*\.png|(app|keep)\.log)$/.test(file)) fs.unlinkSync(path.join(out, file));

  const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : null;
  if (only !== null && only !== 'screen-reader') throw new Error('--only can be: screen-reader');

  const from = Date.now();
  const results = [];
  const forHowLong = process.argv.indexOf('--endurance');
  if (forHowLong > 0) {
    const minutes = Number(process.argv[forHowLong + 1]);
    if (!(minutes > 0)) throw new Error('--endurance needs a number of minutes');
    await runSet(SETS.endurance(minutes), out, results, { minutes, snapshots: process.argv.includes('--snapshots') });
  } else if (process.argv.includes('--rounds')) {
    const count = Number(process.argv[process.argv.indexOf('--rounds') + 1]);
    if (!(Number.isInteger(count) && count >= 5)) throw new Error('--rounds needs a number, 5 or more');
    await runSet(SETS.rounds(count), out, results, { rounds: count, snapshots: process.argv.includes('--snapshots') });
  } else if (process.argv.includes('--long-day')) {
    const count = Number(process.argv[process.argv.indexOf('--long-day') + 1]);
    const every = process.argv.includes('--every') ? Number(process.argv[process.argv.indexOf('--every') + 1]) : 20;
    if (!(Number.isInteger(every) && every > 0 && Number.isInteger(count) && count >= every * 4)) throw new Error('--long-day needs a number of rounds, at least four times that of --every (20)');
    await runSet(SETS.longDay(count), out, results, { rounds: count, every, snapshots: process.argv.includes('--snapshots') });
  } else if (process.argv.includes('--quits')) {
    const count = Number(process.argv[process.argv.indexOf('--quits') + 1]) || 20;
    const quits = require('./quits');
    await runSet({ ...quits, totalMs: (count * 25 + 60) * 1000 }, out, results, { quits: count, boxes: process.argv.includes('--boxes') });
  } else if (process.argv.includes('--day')) await runSet(day, out, results);
  else if (process.argv.includes('--busy')) await runSet(busy, out, results);
  else if (process.argv.includes('--slow-git')) await runSet(slowGit, out, results);
  else if (process.argv.includes('--slow-git-menus')) await runSet(slowGit.menus, out, results);
  else if (process.argv.includes('--ways')) await runSet(ways, out, results);
  else if (process.argv.includes('--three-wishes')) await runSet(threeWishes, out, results);
  else if (process.argv.includes('--late-comers')) await runSet(lateComers, out, results);
  else if (process.argv.includes('--late-walk')) await runSet(require('./late-walk'), out, results);
  else if (process.argv.includes('--three-wishes-2')) await runSet(threeWishes2, out, results);
  else if (process.argv.includes('--three-wishes-3')) await runSet(threeWishes3, out, results);
  else if (process.argv.includes('--three-wishes-4')) await runSet(threeWishes4, out, results);
  else if (process.argv.includes('--three-wishes-5')) await runSet(threeWishes5, out, results);
  else if (process.argv.includes('--stop-at-rest')) await runSet(stopAtRest, out, results);
  else if (process.argv.includes('--undo-everywhere')) await runSet(undoEverywhere, out, results);
  else if (process.argv.includes('--undo-newer')) await runSet(undoNewer, out, results);
  else if (process.argv.includes('--one-hour')) await runSet(oneHour, out, results);
  else if (process.argv.includes('--three-wishes-6')) await runSet(threeWishes6, out, results);
  else if (process.argv.includes('--three-wishes-7')) await runSet(threeWishes7, out, results);
  else if (process.argv.includes('--start-and-return')) await runSet(startAndReturn, out, results);
  else if (process.argv.includes('--keep')) await runSet(keepRunning, out, results);
  else if (process.argv.includes('--more')) await runSet(SETS.more, out, results);
  else if (process.argv.includes('--first-start')) await runSet(SETS.firstStart, out, results);
  else if (process.argv.includes('--random')) results.push(await randomUser(out));
  else if (process.argv.includes('--keep-history')) await runSet(SETS.keepHistory, out, results);
  else if (process.argv.includes('--attempts')) await runSet(SETS.attempts, out, results);
  else if (process.argv.includes('--stop-and-remove')) await runSet(SETS.stopAndRemove, out, results);
  else if (process.argv.includes('--seams')) await runSet(SETS.seams, out, results);
  else if (process.argv.includes('--stays-old')) await runSet(SETS.staysOld, out, results);
  else if (process.argv.includes('--start-sets')) await runSet(SETS.startSets, out, results);
  else if (process.argv.includes('--two-windows')) await runSet(SETS.twoWindows, out, results);
  else if (process.argv.includes('--surprises')) await runSet(SETS.surprises, out, results);
  else if (process.argv.includes('--surprises-rest')) await runSet(SETS.surprisesRest, out, results);
  else if (process.argv.includes('--huge-messages')) await runSet(SETS.hugeMessages, out, results);
  else if (process.argv.includes('--calm-screen')) await runSet(SETS.calmScreen, out, results);
  else if (process.argv.includes('--calm-projects')) await runSet(SETS.calmProjects, out, results);
  else if (process.argv.includes('--calm-list')) await runSet(SETS.calmList, out, results);
  else if (process.argv.includes('--calm-grid')) await runSet(SETS.calmGrid, out, results);
  else if (process.argv.includes('--active-top')) await runSet(SETS.activeTop, out, results);
  else if (process.argv.includes('--moved-things')) await runSet(SETS.movedThings, out, results);
  else if (process.argv.includes('--calm-menus')) await runSet(SETS.calmMenus, out, results);
  else if (process.argv.includes('--calm-settings')) await runSet(SETS.calmSettings, out, results);
  else if (process.argv.includes('--calm-panel')) await runSet(calmPanel, out, results);
  else if (process.argv.includes('--calm-pages')) await runSet(calmPages, out, results);
  else if (process.argv.includes('--ask-notes')) await runSet(askNotes, out, results);
  else if (process.argv.includes('--folder-page')) await runSet(folderPage, out, results);
  else if (process.argv.includes('--projects-overview')) await runSet(projectsOverview, out, results);
  else if (process.argv.includes('--changes-page')) await runSet(changesPage, out, results);
  else if (process.argv.includes('--small-gets-5')) await runSet(SETS.smallGets5, out, results);
  else if (process.argv.includes('--as-expected')) await runSet(SETS.asExpected, out, results);
  else if (process.argv.includes('--text-kept')) await runSet(SETS.textKept, out, results);
  else if (process.argv.includes('--page-crash')) await runSet(SETS.pageCrash, out, results);
  else if (process.argv.includes('--full-terminal')) await runSet(SETS.fullTerminal, out, results);
  else if (process.argv.includes('--full-screens')) await runSet(SETS.fullScreens, out, results);
  else if (process.argv.includes('--text-typed')) await runSet(SETS.textTyped, out, results);
  else if (process.argv.includes('--pull-make')) await runSet(SETS.pullMake, out, results);
  else if (process.argv.includes('--catch-up')) await runSet(SETS.catchUp, out, results);
  else if (process.argv.includes('--answer-box')) await runSet(SETS.answerBox, out, results);
  else if (process.argv.includes('--limit-why')) await runSet(SETS.limitWhy, out, results);
  else if (process.argv.includes('--full-data')) await runSet(SETS.fullData, out, results);
  else if (process.argv.includes('--notes')) await runSet(SETS.notes, out, results);
  else if (process.argv.includes('--ipc-answers')) await runSet(SETS.ipcAnswers, out, results);
  else if (process.argv.includes('--two-copies')) await runSet(SETS.twoCopies, out, results);
  else if (process.argv.includes('--two-layers')) await runSet(SETS.twoLayers, out, results);
  else if (process.argv.includes('--late-ends')) await runSet(lateEnds, out, results);
  else if (process.argv.includes('--keys-first')) await runSet(keysFirst, out, results);
  else if (process.argv.includes('--page-speed')) await runSet(pageSpeed, out, results);
  else if (process.argv.includes('--tour') || only === 'screen-reader') await runSet(tour, out, results);
  else if (!process.argv.includes('--second')) await runSet(SETS.first, out, results);
  if (process.argv.includes('--all') || process.argv.includes('--second')) {
    const isMine = partOf(process.argv);
    const part = async (set) => { if (isMine()) await runSet(set, out, results); };
    await part(SETS.more);
    await part(SETS.keepHistory);
    await part(SETS.attempts);
    await part(SETS.stopAndRemove);
    await part(SETS.firstStart);
    await part(keepRunning);
    await part(SETS.startSets);
    await part(SETS.seams);
    await part(SETS.staysOld);
    await part(SETS.twoWindows);
    await part(SETS.surprises);
    await part(SETS.surprisesRest);
    await part(SETS.hugeMessages);
    await part(SETS.calmScreen);
    await part(SETS.calmProjects);
    await part(SETS.calmList);
    await part(SETS.calmGrid);
    await part(SETS.activeTop);
    await part(SETS.calmMenus);
    await part(SETS.movedThings);
    await part(SETS.calmSettings);
    await part(calmPanel);
    await part(calmPages);
    await part(askNotes);
    await part(folderPage);
    await part(projectsOverview);
    await part(changesPage);
    await part(SETS.smallGets5);
    await part(SETS.asExpected);
    await part(ways);
    await part(threeWishes);
    await part(lateComers);
    await part(threeWishes2);
    await part(threeWishes3);
    await part(threeWishes4);
    await part(threeWishes5);
    await part(stopAtRest);
    await part(undoEverywhere);
    await part(undoNewer);
    await part(oneHour);
    await part(threeWishes6);
    await part(threeWishes7);
    await part(startAndReturn);
    await part(SETS.textKept);
    await part(SETS.pageCrash);
    await part(SETS.fullTerminal);
    await part(SETS.fullScreens);
    await part(SETS.textTyped);
    await part(SETS.pullMake);
    await part(SETS.catchUp);
    await part(SETS.answerBox);
    await part(SETS.limitWhy);
    await part(SETS.fullData);
    await part(SETS.notes);
    await part(SETS.ipcAnswers);
    await part(SETS.twoCopies);
    await part(SETS.twoLayers);
    await part(lateEnds);
    await part(keysFirst);
    if (process.platform === 'linux') await part(slowGit.menus);
    await part(tour);
    if (process.platform === 'linux' && !process.argv.includes('--program') && isMine()) results.push(await randomUser(out));
  }
  const count = (outcome) => results.filter((r) => r.outcome === outcome).length;
  const known = count('NOTE') ? `, ${count('NOTE')} known to fail` : '';
  console.log(`${count('PASS')} of ${results.length} checks passed${known} in ${Math.round((Date.now() - from) / 1000)} s. Screenshots: ${out}`);
  return count('FAIL') ? 1 : 0;
}

main().then((code) => process.exit(code), (err) => {
  console.log(`FAIL the smoke check could not run to its end: ${err.message.trim().replace(/\s*\n\s*/g, ' / ')}`); // one line: GitHub shows only that
  process.exit(2);
});
