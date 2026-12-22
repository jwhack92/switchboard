#!/usr/bin/env node
'use strict';

// Starts the REAL app and checks that the main things work.
//
//   npm run smoke [-- --all] [--out <dir>]     on Linux without a screen: xvfb-run -a npm run smoke
//
// --all: afterwards the second set too (more.js), in folders and an app of its own.
// --second: only that one, to run both at the same time (each with an --out of its own).
//
//   npm run smoke -- --endurance <minutes> [--snapshots] [--out <dir>]
//
// Something else: 20 busy sessions for that long, and what grows (endurance.js).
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
const { row, shown, isAlive, programs, programOf, says, talk, createChecks } = require('./checks');
const more = require('./more');
const endurance = require('./endurance');
const { smokeEnv } = require('./folders');
const { makeRunFolder, cleanUp } = require('./run-folder');
const { SESSIONS, AGENT, DEEP, writeTranscripts } = require('./transcripts');
const { writeStandin, pathDirs, proveStandin } = require('./standin');

const QUIT_MS = 15000;

/** Everything of one run in one temporary folder. projects: { key: the name of its folder }. */
const setUp = (projects) => makeRunFolder('switchboard-smoke-', (at) => ({
  home: at('home'), data: at('data'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'),
  ...Object.fromEntries(Object.entries(projects).map(([key, name]) => [key, at('work', name)])),
}));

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

  await check('a pin set in one window is there in the other, and goes from there', async () => {
    const pin = `${row(SESSIONS.long)} .session-pin`;
    const isPinned = `!!document.querySelector(${JSON.stringify(pin + '.pinned')})`;
    await page.click(pin, 'the pin');
    await second.waitFor('the pin in the other window', isPinned);
    await second.click(pin, 'the pin in the other window');
    await page.waitFor('the pin to go here', `!(${isPinned})`);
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
    // The button moves while they are written, so a click can miss it.
    await waitFor('Go to the first message to be pressed', async () => {
      const pressed = 'document.querySelector(".jsonl-earlier-start")?.disabled !== false';
      if (!await page.eval(pressed)) await page.click('.jsonl-earlier-start', 'Go to the first message');
      return page.eval(pressed);
    });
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
    await page.click('#file-panel-viewer .viewer-folder-btn', 'the folder of the file');
    await page.waitFor('the list', shown('#file-panel-browser'));
    await page.click('.fp-files-btn', 'Files, to close');
    await page.waitFor('it to close', '!document.getElementById("file-panel").classList.contains("open")');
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
    await page.waitFor('its menu', `document.querySelector('.ctx-menu')?.textContent.includes('Open in the default program')`);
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
    await page.waitFor('the form', shown('#settings-viewer #sv-save-btn'));
    await page.waitFor('which copy of Switchboard this is', `/^(Runs from source|Installed) in ./.test(document.getElementById('sv-program').textContent)`);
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
    // The price table is a file beside the program: an installed app was without it.
    await page.waitFor('the price table', `window.api.getTokenStatsSummary({}).then((s) => /^\\d{4}-/.test(s.weighted?.pricesVersion))`, 15000);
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
      await other.waitFor('the list', `!!document.querySelector(${JSON.stringify(row(short))})`, 15000);
    } finally {
      other.send('Page.close').catch(() => {});
      await waitFor('it to end', () => fetch(next.webSocketDebuggerUrl.replace(/^ws(:\/\/[^/]+).*/, 'http$1/json/version')).then(() => false, () => true), 15000);
    }
  });
}

const SETS = {
  first: { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 240000 },
  more,
  // The start, the last round and the two snapshots come on top of the minutes.
  endurance: (minutes) => ({ ...endurance, totalMs: (minutes + 15) * 60000 }),
};

/** One set of checks, in folders and with a stand-in of its own. Adds to results. */
async function runSet(set, out, results, options) {
  const from = Date.now();
  const run = Object.assign(setUp(set.projects), { endurance: options });
  const totalMs = set.totalMs * PATIENCE;
  let timer;
  try {
    run.word = Math.random().toString(36).slice(2, 10);
    run.env = smokeEnv(process.env, { ...run, pathDirs: pathDirs(process.env.PATH, run.bin) });
    writeStandin(run);
    proveStandin(run);
    console.log(`PASS the stand-in is what "claude" starts (${((Date.now() - from) / 1000).toFixed(1)} s)`);
    set.fill(run);
    const cutOff = new Promise((_, reject) => {
      const stop = (why) => reject(new Error(`${why}, at: ${run.now}`));
      timer = setTimeout(stop, totalMs - (Date.now() - from), `not finished after ${totalMs / 1000} s`);
      for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, stop); // the folder has to go then too
    });
    await Promise.race([set.runChecks(run, out, results), cutOff]);
  } finally {
    clearTimeout(timer);
    await cleanUp(run);
  }
}

async function main() {
  if (!['linux', 'win32'].includes(process.platform)) throw new Error('only Windows and Linux are supported');
  const flag = process.argv.indexOf('--out');
  const out = path.resolve(flag > 0 && process.argv[flag + 1] ? process.argv[flag + 1] : path.join(os.tmpdir(), 'smoke-output'));
  fs.mkdirSync(out, { recursive: true });
  for (const file of fs.readdirSync(out)) if (/^(\d\d-.*\.png|app\.log)$/.test(file)) fs.unlinkSync(path.join(out, file));

  const from = Date.now();
  const results = [];
  const forHowLong = process.argv.indexOf('--endurance');
  if (forHowLong > 0) {
    const minutes = Number(process.argv[forHowLong + 1]);
    if (!(minutes > 0)) throw new Error('--endurance needs a number of minutes');
    await runSet(SETS.endurance(minutes), out, results, { minutes, snapshots: process.argv.includes('--snapshots') });
  } else if (!process.argv.includes('--second')) await runSet(SETS.first, out, results);
  if (process.argv.includes('--all') || process.argv.includes('--second')) await runSet(SETS.more, out, results);
  const count = (outcome) => results.filter((r) => r.outcome === outcome).length;
  const known = count('NOTE') ? `, ${count('NOTE')} known to fail` : '';
  console.log(`${count('PASS')} of ${results.length} checks passed${known} in ${Math.round((Date.now() - from) / 1000)} s. Screenshots: ${out}`);
  return count('FAIL') ? 1 : 0;
}

main().then((code) => process.exit(code), (err) => {
  console.log(`FAIL the smoke check could not run to its end: ${err.message}`);
  process.exit(2);
});
