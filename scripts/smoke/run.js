#!/usr/bin/env node
'use strict';

// Starts the REAL app and checks that the main things work.
//
//   npm run smoke [-- --out <dir>]        on Linux without a screen: xvfb-run -a npm run smoke
//
// Anything after --electron goes to Electron, for another scaling for example:
//   npm run smoke -- --electron --force-device-scale-factor=1.5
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
//
// A check also fails when a page reported an error, or the main process a
// fault, while it ran.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { realFolders, refuseFolders, smokeEnv, accountHomes } = require('./folders');
const { SESSIONS, AGENT, DEEP, writeTranscripts } = require('./transcripts');
const { writeStandin, pathDirs, proveStandin } = require('./standin');

const TOTAL_MS = 100000;
const QUIT_MS = 15000;

const row = (session) => `.session-item[data-session-id="${session.id}"]`;
const shown = (selector) => `!!document.querySelector(${JSON.stringify(selector)})?.offsetParent`;

/** The text of a session's terminal in this window, or '' without one. */
const screenOf = (id) => `(() => {
  const entry = window._openSessions.get(${JSON.stringify(id)});
  const buffer = entry && entry.terminal.buffer.active;
  return Array.from({ length: buffer ? buffer.length : 0 }, (_, i) => buffer.getLine(i).translateToString(true)).join('\\n');
})()`;

const at = process.argv.indexOf('--electron');
const SWITCHES = at > 0 ? process.argv.slice(at + 1) : [];

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

/** Everything of one run in one temporary folder. Refuses before it writes anything into it. */
function setUp() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'switchboard-smoke-'));
  const at = (...parts) => path.join(root, ...parts);
  const folders = {
    home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'),
    harbor: at('work', 'harbor'), lighthouse: at('work', 'lighthouse'),
  };
  const why = refuseFolders(root, folders, realFolders(process.env, accountHomes()));
  if (why) {
    fs.rmdirSync(root);
    throw new Error(`refused: ${why}`);
  }
  for (const dir of Object.values(folders)) fs.mkdirSync(dir, { recursive: true });
  return { root, ...folders };
}

function fill(run) {
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# Harbor\n\nAn invented project.\n');
  // core.longpaths for these calls only: git for Windows stops at 260 characters, and the app has to cope without it.
  const git = (...args) => execFileSync('git', ['-c', 'core.longpaths=true', '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args],
    { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the harbor');
  writeTranscripts(run.home, run, Date.now());
}

/** What the stand-in left behind for each start (claude-standin.js). */
const programs = (run) => fs.readdirSync(run.runDir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(run.runDir, f), 'utf8')));

const programOf = (run, sessionId) => waitFor(`the program of session ${sessionId.slice(0, 8)}`,
  () => programs(run).find((p) => p.sessionId === sessionId && isAlive(p.pid)));

async function runChecks(run, out) {
  const results = [];
  let app = null;
  let page = null;   // the window a check works in, and the one on its screenshot
  let second = null;
  let newId = null;
  const start = () => {
    if (run.over) throw new Error('the run is over'); // it was cut off, and is being cleaned up
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), switches: SWITCHES });
  };

  /** One per check: a body calls it while what it opened is on screen, or it is taken at the end. */
  let picture = async () => {};

  async function check(name, body) {
    const from = Date.now();
    const file = path.join(out, `${String(results.length + 1).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`);
    let taken = false;
    picture = async (where = page) => { await where.screenshot(file); taken = true; };
    const errors = [];
    run.now = name;
    try { await body(); } catch (err) { errors.push(err.message); }
    if (app && app.pages.includes(page)) {
      try {
        errors.push(...await page.eval(`window.api.getMainFaults().then((list) => list.map((f) => {
          window.api.clearMainFault(f.id);
          return 'main process: ' + f.kind + ' ' + f.firstLine;
        }))`));
        if (errors.length || !taken) await picture();
      } catch (err) { errors.push(`after the check: ${err.message}`); }
    }
    if (app) errors.push(...app.takeErrors());
    const detail = errors.join(' | ').replace(/\s*\n\s*/g, ' ');
    results.push({ name, pass: !detail });
    console.log(`${detail ? 'FAIL' : 'PASS'} ${name} (${((Date.now() - from) / 1000).toFixed(1)} s)${detail ? `: ${detail}` : ''}`);
  }

  const says = (where, id, text, ms) => where.waitFor(`"${text}" in the terminal`, `${screenOf(id)}.includes(${JSON.stringify(text)})`, ms);
  /** Waits until the terminal has the keyboard, types there, and reads the program's answer. */
  async function talk(where, id, text) {
    await where.waitFor('the terminal to have the keyboard', `activeSessionId === ${JSON.stringify(id)} && !!document.activeElement.closest('.terminal-container')`);
    await where.typeLine(text);
    await says(where, id, `heard: ${text}`);
  }

  await check('the app starts and shows its window', async () => {
    start();
    [page] = await app.windows(1);
    await page.waitFor('the page to be loaded', 'document.readyState === "complete" && window._getMyWindowId() != null');
    await page.waitFor('the window to be visible', 'document.visibilityState === "visible" && innerWidth > 0');
  });
  if (!page) return results; // nothing to look at

  await check('the list shows the invented sessions', async () => {
    for (const session of Object.values(SESSIONS)) {
      await page.waitFor(`"${session.title}" in the list`,
        `(${shown(row(session))}) && document.querySelector(${JSON.stringify(row(session) + ' .session-summary')}).textContent === ${JSON.stringify(session.title)}`, 15000);
    }
  });

  if (!results.at(-1).pass) {
    await check('the other checks', () => { throw new Error('not run: they all need the list'); });
    return results;
  }

  const { short } = SESSIONS;
  await check('a click opens a session and its output appears', async () => {
    await page.click(`${row(short)} .session-time`, 'the row of the session');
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
    await page.enter();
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
    await page.click('#new-window-btn', 'the button for a new window');
    second = (await app.windows(2)).find((p) => p !== first);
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

  // Also first in the checks of the terminal's own buttons: one before them may have failed half way.
  const backToSession = async () => {
    await page.click(`${row(short)} .session-time`, 'the row of the open session');
    await page.waitFor('its terminal', shown('#terminal-area'));
  };

  await check('the message history of the long transcript opens and closes', async () => {
    await page.click(`${row(SESSIONS.long)} .session-jsonl-btn`, 'View messages');
    await page.waitFor('the newest messages', `(${shown('#jsonl-viewer')}) && document.querySelectorAll('.jsonl-slice > *').length > 5`);
    // Main reads it in pages from the end: the earlier ones come when they are wanted.
    await page.click('.jsonl-earlier-start', 'Go to the first message');
    await page.waitFor('all of the transcript', 'historyPage && !historyPage.loading && historyPage.count > 1000', 20000);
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

  await check('the conversation of an agent opens from the history', async () => {
    await page.click(`${row(SESSIONS.agents)} .session-jsonl-btn`, 'View messages');
    await page.waitFor('the link to the agent', `document.querySelector('.jsonl-agent-link')?.title.includes(${JSON.stringify(AGENT.description)})`);
    await page.click('.jsonl-agent-link', 'the link to the agent');
    await page.waitFor('its conversation', '!document.getElementById("history-back-btn").hidden && document.getElementById("jsonl-viewer-body").textContent.includes("When is high tide?")');
    await picture();
    await page.click('#history-back-btn', 'Back');
    await page.waitFor('the history of the session', 'document.getElementById("history-back-btn").hidden');
    await backToSession();
  });

  await check('the History (Git) panel opens and closes', async () => {
    await backToSession();
    await page.click('#terminal-history-btn', 'History');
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
  });

  await check('the file panel opens and closes', async () => {
    await backToSession();
    await page.click('.fp-files-btn', 'Files');
    await page.waitFor('the file in the list', `(${shown('#file-panel-browser')}) && document.querySelector('.file-browser-list').textContent.includes('README.md')`);
    await page.eval('[...document.querySelectorAll(".file-browser-list > *")].find((el) => el.textContent.includes("README.md")).id = "smoke-readme"');
    await page.click('#smoke-readme', 'README.md');
    await page.waitFor('its text', `(${shown('#file-panel-viewer')}) && document.getElementById('file-panel-viewer').textContent.includes('An invented project.')`);
    await picture();
    await page.click('.fp-files-btn', 'Files, back to the list');
    await page.waitFor('the list', shown('#file-panel-browser'));
    await page.click('.fp-files-btn', 'Files, to close');
    await page.waitFor('it to close', '!document.getElementById("file-panel").classList.contains("open")');
  });

  await check('Settings open and close', async () => {
    await page.click('#global-settings-btn', 'the Settings button');
    await page.waitFor('the form', shown('#settings-viewer #sv-save-btn'));
    await picture();
    await page.click('#sv-cancel-btn', 'Cancel');
    await page.waitFor('them to close', `!(${shown('#settings-viewer')})`);
  });

  const tab = async (name) => page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`);

  await check('Stats open and close', async () => {
    await tab('stats');
    await page.waitFor('the activity', `(${shown('#stats-viewer-body')}) && !document.querySelector('.stats-spinner') && document.querySelector('.stats-notice')`, 15000);
    const failed = await page.eval('document.querySelector(".stats-refresh-error")?.textContent');
    if (failed) throw new Error(failed);
    await picture();
    await page.click('.stats-subtab[data-subtab="tokens"]', 'Tokens');
    await page.waitFor('the token view', `(${shown('#stats-tokens-body')}) && document.getElementById('stats-tokens-body').textContent.trim() !== ''`);
    await tab('sessions');
    await page.waitFor('them to close', `!(${shown('#stats-viewer')})`);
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
    const pids = programs(run).map((p) => p.pid);
    if (!pids.some(isAlive)) throw new Error('no program is running, so the quit has nothing to end');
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

  await check('a second start offers the sessions again', async () => {
    if (!app.exit) throw new Error('the first app is still running');
    start();
    [page] = await app.windows(1);
    await page.waitFor('the offer', 'document.querySelector(".restore-bar-text")?.textContent === "Reopen 2 sessions from last time?"', 15000);
    await page.click('.restore-bar-btn--primary', 'Reopen');
    for (const id of [short.id, newId]) {
      await programOf(run, id);
      await says(page, id, 'stand-in ready');
    }
  });

  await check('the second quit ends everything too', quit);
  return results;
}

async function cleanUp(run) {
  run.over = true;
  if (run.app) await run.app.kill().catch((err) => console.log(`NOTE ${err.message}`));
  // A stand-in that is left ends when its record goes. No kill by pid: Windows gives those out again soon.
  fs.rmSync(run.runDir, { recursive: true, force: true });
  // A program that has just ended can still hold a file (Windows) or write one.
  await waitFor('the temporary folder to be removable', () => {
    fs.rmSync(run.root, { recursive: true, force: true });
    return !fs.existsSync(run.root);
  }).catch((err) => console.log(`NOTE ${err.message}: ${run.root}`));
}

async function main() {
  if (!['linux', 'win32'].includes(process.platform)) throw new Error('only Windows and Linux are supported');
  const flag = process.argv.indexOf('--out');
  const out = path.resolve(flag > 0 && process.argv[flag + 1] ? process.argv[flag + 1] : path.join(os.tmpdir(), 'smoke-output'));
  fs.mkdirSync(out, { recursive: true });
  for (const file of fs.readdirSync(out)) if (/^(\d\d-.*\.png|app\.log)$/.test(file)) fs.unlinkSync(path.join(out, file));

  const from = Date.now();
  const run = setUp();
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin(run);
    proveStandin(run);
    console.log(`PASS the stand-in is what "claude" starts (${((Date.now() - from) / 1000).toFixed(1)} s)`);
    fill(run);
    const cutOff = new Promise((_, reject) => {
      const stop = (why) => reject(new Error(`${why}, at: ${run.now}`));
      setTimeout(stop, TOTAL_MS - (Date.now() - from), `not finished after ${TOTAL_MS / 1000} s`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop); // the folder has to go then too
    });
    const results = await Promise.race([runChecks(run, out), cutOff]);
    const failed = results.filter((r) => !r.pass).length;
    console.log(`${results.length - failed} of ${results.length} checks passed in ${Math.round((Date.now() - from) / 1000)} s. Screenshots: ${out}`);
    return failed ? 1 : 0;
  } finally {
    await cleanUp(run);
  }
}

main().then((code) => process.exit(code), (err) => {
  console.log(`FAIL the smoke check could not run to its end: ${err.message}`);
  process.exit(2);
});
