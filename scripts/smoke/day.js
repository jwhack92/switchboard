'use strict';

// `npm run smoke -- --day`: a day with 30 sessions in 10 projects and 3 windows.
// About a minute and a half. Not part of CI: it is for looking at.
//
// It works as such a user does, with real mouse and key events, and prints how
// long each click took to show something, and what it cost: a place in a list
// that was lost, a window that came back empty. What was repaired once is a
// check, the times are only told: without a graphics card they are longer than
// on a real screen, and other work on the computer makes them longer still.
//
// The sessions are the busy stand-ins of the endurance run (claude-live.js).

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, shown, choose, newWindow, toggleFilter, openOlder, isAlive, programOf, createChecks } = require('./checks');
const { makeTranscript, LONG_BYTES } = require('./transcripts');

const NAMES = ['harbor', 'lighthouse', 'pier', 'dock', 'anchor', 'buoy', 'canal', 'delta', 'estuary', 'ferry'];
const idOf = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const sessions = (kind, count, title) => Array.from({ length: count }, (_, i) => ({ id: idOf(kind, i), project: NAMES[i % NAMES.length], title: `${title} ${i}` }));
const OPEN = sessions('e', 30, 'Boat');
const OLD = sessions('d', 150, 'Old work');
const LONG = { id: idOf('c', 0), project: 'harbor', title: 'Read the long harbor log' };
const WAIT_MS = 20000;

function fill(run) {
  run.env.SMOKE_LIVE = '1';
  for (const name of NAMES) fs.writeFileSync(path.join(run[name], 'README.md'), `# ${name}\n`);
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the harbor');
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  for (const [i, session] of [...OPEN, ...OLD, LONG].entries()) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    const isOld = OLD.includes(session);
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({
      sessionId: session.id, cwd: run[session.project], title: session.title, turns: isOld ? 20 : 2,
      startMs: Date.now() - (isOld ? 20 + i / 10 : 6) * 3600 * 1000, minBytes: session === LONG ? LONG_BYTES : 0,
    }));
  }
}

/** window.seen: the time from the next click or key to the frame after `cond` is true. */
const WATCH = `window.watchFor = (cond) => {
  window.seen = new Promise((resolve, reject) => {
    const go = (e) => {
      for (const type of ['mousedown', 'keydown']) removeEventListener(type, go, true);
      const look = () => {
        const ms = performance.now() - e.timeStamp;
        let isThere = false;
        try { isThere = cond(); } catch { /* not yet */ }
        if (isThere) requestAnimationFrame(() => resolve(performance.now() - e.timeStamp));
        else if (ms > 10000) reject(new Error('nothing to see for 10 s'));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    };
    for (const type of ['mousedown', 'keydown']) addEventListener(type, go, true);
  });
  seen.catch(() => {});
}`;

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  const times = new Map();
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });

  const note = (name, ms) => { if (!times.has(name)) times.set(name, []); times.get(name).push(ms); };
  const timed = async (where, name, cond, act) => {
    await where.value(`void watchFor(() => ${cond})`);
    await act();
    note(name, await where.eval('seen', WAIT_MS));
  };
  const onScreen = ({ id }) => `activeSessionId === '${id}' && openSessions.get('${id}')?.element.getClientRects().length > 0`;
  const go = (where, session, name = 'switch to an open session') => timed(where, name, onScreen(session), () => where.click(`${row(session)} .session-summary`, 'the row'));
  /** The time is that of the choice, without opening the menu. */
  const fromMenu = async (session, label, name, cond) => {
    await page.click(`${row(session)} .session-more-btn`, 'the menu of the row');
    await timed(page, name, cond, () => choose(page, label));
  };
  const overview = async (name, cond) => {
    await page.click('#view-menu-btn', 'the View menu');
    await timed(page, name, cond, () => choose(page, 'Session grid'));
  };
  const tab = (name) => (name === 'projects' ? page.eval(`clickTab('projects'); 1`) : page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`));
  const isRowInView = ({ id }) => page.eval(`(() => {
    const at = document.querySelector('.session-item[data-session-id="${id}"]').getBoundingClientRect(), box = sidebarContent.getBoundingClientRect();
    return at.height > 0 && at.top >= box.top && at.bottom <= box.bottom;
  })()`);
  const same = (what, was, is) => { if (JSON.stringify(was) !== JSON.stringify(is)) throw new Error(`${what}: ${JSON.stringify(was)} before, ${JSON.stringify(is)} after`); };
  const ready = async (where) => {
    await openOlder(where);
    await where.waitFor('the list', `window._getMyWindowId() != null && (${shown(row(OPEN[0]))})`, WAIT_MS);
    await where.value(WATCH);
  };

  await check('30 sessions work in 3 windows', async () => {
    [page] = await app.windows(1);
    await ready(page);
    for (let n = 2; n <= 3; n++) {
      await newWindow(page);
      await app.windows(n);
      await ready(app.pages.at(-1));
    }
    await Promise.all(app.pages.map(async (where, i) => {
      for (const session of OPEN.slice(i * 10, i * 10 + 10)) await go(where, session, 'open a session');
    }));
    await sleep(3000);
  });
  const [one, two, three] = app.pages;

  await check('a click shows a session at once, and a second click while it opens wins', async () => {
    for (const session of OPEN.slice(0, 10)) await go(page, session);
    await page.eval(`(() => { openSession(sessionMap.get('${OLD[1].id}')); return openSession(sessionMap.get('${OPEN[5].id}')); })()`);
    await programOf(run, OLD[1].id);
    await sleep(1000);
    same('the session on screen', OPEN[5].id, await page.eval('activeSessionId'));
  });

  await check('the next session by key brings its row into view', async () => {
    await page.eval('document.activeElement.blur()');
    for (let i = 0; i < 4; i++) {
      await page.key('ArrowDown', { keyCode: 40, modifiers: 2 });
      await sleep(150);
      if (!await isRowInView({ id: await page.eval('activeSessionId') })) throw new Error('the row is out of view');
    }
  });

  await check('a window has the name of its session', async () => {
    await go(page, OPEN[4]);
    const title = `Boat 4 (work/anchor) \u2013 Switchboard`;
    await page.waitFor('the title', `document.title === ${JSON.stringify(title)}`);
    const label = await two.eval(`window.api.listWindows().then((all) => all.map(windowLabel))`);
    if (!label.includes('Boat 4 (work/anchor)')) throw new Error(`the menu says ${label.join(', ')}`);
  });

  await check('a search gives the place in the list back, and is there again after a look at another tab', async () => {
    await page.eval('sidebarContent.scrollTop = 1500');
    const place = () => page.eval('Math.round(sidebarContent.scrollTop)');
    const before = await place();
    await page.click('#search-input', 'the search box');
    await timed(page, 'search: the first letter to the answer', 'document.getElementById("search-status").textContent.includes("found")', () => page.typeLine('old work'));
    await tab('stats');
    await sleep(500);
    await tab('sessions');
    await page.waitFor('the search again', 'searchInput.value === "old work" && document.getElementById("search-status").textContent.includes("found")', WAIT_MS);
    await picture();
    await page.click('#search-input', 'the search box');
    await page.escape();
    await page.waitFor('the whole list', 'searchMatchIds === null');
    same('the place', before, await place());
    await tab('stats');
    await sleep(300);
    await tab('sessions');
    same('the place after a look at Stats', before, await place());
  });

  await check('the grid fills the window', async () => {
    const cards = await page.eval('[...openSessions.values()].filter((e) => !e.closed).length');
    await overview(`the grid with ${cards} cards`, `document.querySelectorAll('.grid-card').length === ${cards}`);
    await sleep(1000);
    await picture();
    const [columns, rows] = await page.eval('(() => { const boxes = [...document.querySelectorAll(".grid-card")].map((el) => el.getBoundingClientRect()); return ["left", "top"].map((side) => new Set(boxes.map((b) => Math.round(b[side]))).size); })()');
    console.log(`     ${cards} cards in ${rows} rows of ${columns}`);
    if (rows > Math.ceil(cards / columns)) throw new Error('a row is not full');
    if (columns < 2) throw new Error('one column');
    await overview('leave the grid', '!document.querySelector(".grid-card")');
  });

  await check('a message history opens where it was left', async () => {
    const open = () => fromMenu(LONG, 'Message history', 'message history of 5 MB', `(${shown('#jsonl-viewer')}) && document.querySelectorAll('.jsonl-slice > *').length > 5`);
    const place = () => page.eval('(() => { const p = historyPlace(); return [p.entry.dataset.uuid, Math.round(p.from / 4)]; })()');
    await open();
    await sleep(300);
    await page.eval('jsonlViewerBody.scrollTop -= 3000');
    await sleep(500);
    const before = await place();
    await go(page, OPEN[0]);
    await open();
    await sleep(500);
    same('the place', before, await place());
    await picture();
    await go(page, OPEN[0]);
  });

  await check('settings, tabs, filters, the switcher and an archive', async () => {
    await timed(page, 'settings', shown('#settings-viewer #sv-perm-mode'), () => page.click('#global-settings-btn', 'Settings'));
    await sleep(300);
    await timed(page, 'settings: Cancel', `!(${shown('#settings-viewer')})`, () => page.click('#settings-close', 'Close'));
    await page.eval(`window.api.createProject({ name: 'Harbor' }).then(() => loadProjects()).then(() => 1)`); // without one there is no tab
    for (const [name, sign] of [['stats', '#stats-viewer-body'], ['projects', '#projects-content'], ['plans', '#plans-content > *'], ['memory', '#memory-content > *']]) {
      await timed(page, `the tab ${name}`, shown(sign), () => tab(name));
      await sleep(300);
      await timed(page, 'back to the sessions', shown(row(OPEN[0])), () => tab('sessions'));
    }
    const listed = 'document.querySelectorAll("#sidebar-content .session-item").length';
    const all = await page.eval(listed);
    await timed(page, 'only the running ones', `${listed} < 40`, () => toggleFilter(page, 'Running'));
    await timed(page, `all ${all} again`, `${listed} === ${all}`, () => toggleFilter(page, 'Running'));
    await timed(page, 'the quick switcher', shown('.quick-switch'), () => page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 }));
    await page.escape();
    await fromMenu(OLD[0], 'Archive', 'archive a session', `!document.querySelector('${row(OLD[0])}')`);
  });

  await check('after a stop the session shown before is on screen, and one click starts the stopped one', async () => {
    await go(page, OPEN[1]);
    await go(page, OPEN[2]);
    const { pid } = await programOf(run, OPEN[2].id);
    await timed(page, 'stop: the question', shown('.app-dialog'), () => page.click('#terminal-stop-btn', 'Stop'));
    await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
    await timed(page, 'stop: another session on screen', onScreen(OPEN[1]), () => page.sayYes());
    await page.waitFor('its end', `!openSessions.has('${OPEN[2].id}')`, WAIT_MS);
    if (isAlive(pid)) throw new Error('the program is still there');
    await go(page, OPEN[2], 'resume a session');
  });

  await check('a session that moves away leaves another one on screen', async () => {
    await go(page, OPEN[3]);
    await page.eval(`moveSessionTo('${OPEN[3].id}', ${await two.eval('_getMyWindowId()')})`);
    await two.waitFor('it', onScreen(OPEN[3]), WAIT_MS);
    await page.waitFor('another one here', onScreen(OPEN[2]));
  });

  await check('a reload keeps the sessions, the filter, the folded folder and the place', async () => {
    page = two;
    await toggleFilter(page, 'Running');
    await page.eval('document.querySelectorAll(".project-header")[2].click()');
    const state = '[showRunningOnly, [...openSessions.keys()].sort(), activeSessionId, document.querySelectorAll(".project-header.collapsed").length]';
    const before = await page.eval(state);
    const from = Date.now();
    await page.eval('window.beforeReload = true');
    await page.send('Page.reload');
    await page.waitFor('the page', 'typeof openSessions !== "undefined" && !window.beforeReload', WAIT_MS);
    await page.waitFor('its sessions', `openSessions.size === ${before[1].length} && activeSessionId`, WAIT_MS);
    note('reload the window: all sessions', Date.now() - from);
    same('the window', before, await page.eval(state));
  });

  await check('a window that was closed opens again with its sessions', async () => {
    page = one;
    const before = await three.eval('[[...openSessions.keys()].sort(), activeSessionId]');
    await app.closeWindow(three);
    await page.waitFor('the line about it', 'document.getElementById("status-bar-note")?.textContent.includes("Its 10 sessions keep running")');
    await picture();
    const from = Date.now();
    await page.click('#status-bar-note button', 'Open the window again');
    const again = (await app.windows(3)).at(-1);
    await again.waitFor('its sessions', `typeof openSessions !== "undefined" && openSessions.size === 10 && activeSessionId`, WAIT_MS);
    note('open a closed window: all sessions', Date.now() - from);
    same('the window', before, await again.eval('[[...openSessions.keys()].sort(), activeSessionId]'));
    await again.screenshot(path.join(out, '90-again.png'));
  });

  console.log(`\n${'from the click to the screen, in ms'.padEnd(44)}${'times'.padStart(6)}${'middle'.padStart(8)}${'worst'.padStart(8)}`);
  for (const [name, all] of [...times].sort((a, b) => Math.max(...b[1]) - Math.max(...a[1]))) {
    const sorted = [...all].sort((a, b) => a - b).map(Math.round);
    console.log(`${name.padEnd(44)}${String(sorted.length).padStart(6)}${String(sorted[sorted.length >> 1]).padStart(8)}${String(sorted.at(-1)).padStart(8)}`);
  }
  console.log('');
}

module.exports = { projects: Object.fromEntries(NAMES.map((name) => [name, name])), fill, runChecks, totalMs: 180000 };
