'use strict';

// `npm run smoke -- --page-speed [--parts start,fast,slow,older,memory] [--profile] [--out <dir>]`: how long the page
// takes with the history of a heavy user: 1,100 sessions in 54 projects, one of them with 420, a
// transcript of 100 MB, and 12 open sessions that work (claude-live.js). Not part of CI: it has no
// limits and says nothing about right or wrong, it prints a table and writes page-speed.json.
//
// Everything is measured twice, as fast as the computer is and with the page slowed four times.
// Without a graphics card the terminals are drawn by the processor, so what they cost is more than
// on a real screen: compare two runs, and look at the parts.
// --profile writes a processor profile of each step beside the table, to open in the developer tools.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, waitFor, sleep } = require('./app');
const { row, shown, says, viewMessages, createChecks } = require('./checks');
const { makeTranscript } = require('./transcripts');

const option = (name, otherwise) => { const at = process.argv.indexOf(name); return at > 0 ? Number(process.argv[at + 1]) : otherwise; };
const ROUNDS = option('--rounds', 3);
const QUIET_S = option('--quiet', 12);
const PARTS = process.argv.includes('--parts') ? process.argv[process.argv.indexOf('--parts') + 1].split(',') : ['start', 'fast', 'slow', 'older', 'memory'];
const PROFILE = process.argv.includes('--profile');
const WAIT_MS = 60000;
const HOUR = 3600 * 1000;
const RELOADS = option('--reloads', 300);

const NAMES = Array.from({ length: 54 }, (_, i) => `project-${String(i).padStart(2, '0')}`);
const idOf = (kind, n) => `${kind}0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const OPEN = Array.from({ length: 12 }, (_, i) => ({ id: idOf('e', i), project: NAMES[i % 6], title: `Boat ${i} of the fleet` }));
const BIG = { id: idOf('c', 0), project: NAMES[1], title: 'Read the very long harbor log' };
const OLD = Array.from({ length: 1100 - OPEN.length - 1 }, (_, i) => ({
  id: idOf('d', i), project: NAMES[i < 400 ? 0 : i % 53 + 1], title: `Old work ${i}: count the crates of the ${i % 7 ? 'northern' : 'southern'} pier`,
  slug: i % 10 < 2 ? `calm-harbor-${Math.floor(i / 10)}` : null, // two sessions of one plan are drawn as a group
}));

function fill(run) {
  run.env.SMOKE_LIVE = '1';
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  const now = Date.now();
  const write = (session, startMs, options) => {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${session.id}.jsonl`);
    let text = makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs, ...options });
    if (session.slug) text = text.replaceAll('"isSidechain":false,', `"isSidechain":false,"slug":"${session.slug}",`);
    fs.writeFileSync(file, text);
    fs.utimesSync(file, new Date(startMs), new Date(startMs));
  };
  for (const session of OPEN) write(session, now - HOUR);
  // Two months, more of them recent than old.
  OLD.forEach((session, i) => write(session, now - 2 * HOUR - Math.round((i / OLD.length) ** 2 * 60 * 24) * HOUR, { turns: 3 + i % 20 }));
  write(BIG, now - 3 * HOUR, { minBytes: 100 * 1024 * 1024 });
}

/** In the page before its own scripts: when the first rows are drawn, and the first key that does something. */
const WATCH_START = `(() => {
  const at = window.smokeStart = {};
  const look = () => {
    if (!at.rows && document.querySelector('#sidebar-content :is(.project-group, #older-fold)')) setTimeout(() => { at.rows = at.rows || performance.now(); });
    if (!at.key && document.querySelector('.quick-switch')) at.key = performance.now();
    if (!at.rows || !at.key) requestAnimationFrame(look);
  };
  requestAnimationFrame(look);
})()`;

/** window.seen: from the next click or key to the frame after cond is true. */
const WATCH = `window.watchFor = (cond) => {
  window.seen = new Promise((resolve, reject) => {
    const go = (e) => {
      for (const type of ['mousedown', 'keydown']) removeEventListener(type, go, true);
      const look = () => {
        let isThere = false;
        try { isThere = cond(); } catch { /* not yet */ }
        if (isThere) setTimeout(() => resolve(performance.now() - e.timeStamp));
        else if (performance.now() - e.timeStamp > ${WAIT_MS}) reject(new Error('nothing to see'));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    };
    for (const type of ['mousedown', 'keydown']) addEventListener(type, go, true);
  });
  seen.catch(() => {});
}`;

const middle = (all) => [...all].sort((a, b) => a - b)[all.length >> 1];

async function runChecks(run, out, results) {
  const start = () => { app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') }); };
  let app = null;
  let page = null;
  let rate = 1;
  const table = new Map(); // what → { 1: [], 4: [] }
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const note = (what, value) => {
    if (!table.has(what)) table.set(what, { 1: [], 4: [] });
    table.get(what)[rate].push(value);
  };
  const metrics = async () => Object.fromEntries((await page.send('Performance.getMetrics', {}, WAIT_MS)).metrics.map((m) => [m.name, m.value]));
  const slow = async (to) => { rate = to; await page.send('Emulation.setCPUThrottlingRate', { rate }, WAIT_MS); };
  const profiled = async (name, body) => {
    if (!PROFILE) return body();
    await page.send('Profiler.enable');
    await page.send('Profiler.start');
    try { return await body(); } finally {
      const { profile } = await page.send('Profiler.stop', {}, WAIT_MS);
      fs.writeFileSync(path.join(out, `${name}-${rate}x.cpuprofile`), JSON.stringify(profile));
    }
  };
  const timed = async (name, cond, act) => {
    await page.value(`void watchFor(() => ${cond})`, WAIT_MS);
    await act();
    note(name, await page.eval('seen', WAIT_MS));
  };
  const gridKey = () => page.key('G', { code: 'KeyG', keyCode: 71, modifiers: 10 });
  const switcherKey = () => page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
  const isListed = 'projectsLoadedOnce && !!document.querySelector("#sidebar-content :is(.project-group, #older-fold)")';
  // Under the pointer the rows keep their places, so it goes away before the list is looked at.
  const pointerAway = () => page.eval('innerWidth').then((x) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x - 5, y: 300 }, WAIT_MS));
  // What does not run is behind the Older line, and most of that behind "show all" of its folder.
  const setFold = (open) => page.eval(`void (!!document.querySelector('.older-fold-head.collapsed') === ${open} && document.querySelector('.older-fold-head').click())`, WAIT_MS);
  const setShowAll = (all) => page.eval(`void document.querySelectorAll('.sessions-more-toggle${all ? ':not(.expanded)' : '.expanded'}:has(.sessions-more-label)').forEach((el) => el.click())`, WAIT_MS);
  const ready = async () => {
    [page] = await app.windows(1);
    await page.waitFor('the whole list', `cachedAllProjects.reduce((n, p) => n + p.sessions.length, 0) >= 1100 && ${isListed}`, WAIT_MS);
    await page.send('Performance.enable');
  };

  await check('the history is read', async () => {
    start();
    await ready();
    await page.waitFor('all conversations', `api.search('session', 'southern', false).then((a) => a.coverage !== 'reading')`, 120000);
    await app.closeWindow(page);
    await waitFor('the app to end', () => app.exit, 20000);
    app.errors.length = 0;
  });

  await check('the start', async () => {
    start();
    await ready();
    await sleep(2000);
    const { identifier } = await page.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH_START });
    for (const to of PARTS.includes('start') ? [1, 4] : []) {
      await slow(to);
      for (let i = 0; i < ROUNDS; i++) {
        await profiled('start', async () => {
          await page.eval('window.beforeReload = true');
          await page.send('Page.reload');
          await page.waitFor('the new page', '!window.beforeReload && !!window.smokeStart', WAIT_MS);
          // Keys go on until one is heard: what came before the page could take it is lost, as on a real start.
          await waitFor('a key to work', async () => { if (await page.value('!!smokeStart.key')) return true; await switcherKey(); return false; }, WAIT_MS);
          await page.waitFor('the rows', '!!smokeStart.rows', WAIT_MS);
        });
        const at = await page.eval('({ ...smokeStart, paint: performance.getEntriesByName("first-contentful-paint")[0]?.startTime, scripts: performance.getEntriesByType("navigation")[0].domContentLoadedEventEnd })');
        note('start: the scripts have run', at.scripts);
        note('start: the first rows', at.rows);
        note('start: the first key that works', at.key);
        if (await page.eval('!!document.querySelector(".quick-switch")')) await page.escape();
        await page.waitFor('the whole list', isListed, WAIT_MS);
        await sleep(500);
      }
    }
    await slow(1);
    await page.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    await page.value(WATCH);
  });

  if (PARTS.some((part) => part !== 'start')) await check('12 sessions are open', async () => {
    await page.eval(`void (window.smokeDraws ??= (() => { const draw = renderProjects; renderProjects = (...args) => { window.smokeDraws++; return draw(...args); }; return 0; })())`, WAIT_MS);
    await setFold(true);
    await setShowAll(true);
    for (const session of OPEN) {
      await timed('a click resumes a session', `activeSessionId === '${session.id}' && openSessions.get('${session.id}')?.element.getClientRects().length > 0`, () => page.click(`${row(session)} .session-summary`, 'the row'));
    }
    await says(page, OPEN[11].id, 'invented model', WAIT_MS);
    await setShowAll(false);
    await setFold(false);
    await pointerAway();
    await sleep(3000);
    await picture();
  });

  const tab = (name) => (name === 'projects' ? page.eval(`clickTab('projects'); 1`) : page.click(`.sidebar-tab[data-tab="${name}"]`, `the tab ${name}`));

  // One redraw: the work of the script, then what the browser makes of it.
  const redraw = (what, change = '', resort = false) => profiled(`redraw-${what.replace(/\W+/g, '-')}`, async () => {
    const times = await page.eval(`(async () => {
      const times = [];
      for (let i = 0; i < 9; i++) {
        ${change}
        const from = performance.now();
        refreshSidebar({ resort: ${resort}, reason: 'sessions' });
        void sidebarContent.offsetHeight;
        times.push(performance.now() - from);
        await new Promise((done) => setTimeout(done, 20));
      }
      return times;
    })()`, WAIT_MS);
    note(`redraw the list: ${what}`, middle(times));
  });

  const quiet = (what) => profiled(`quiet-${what.replace(/\W+/g, '-')}`, async () => {
    await pointerAway();
    await sleep(500);
    const from = Date.now();
    const draws = await page.eval('window.smokeDraws', WAIT_MS);
    const before = await metrics();
    await sleep(QUIET_S * 1000);
    const after = await metrics();
    const perMinute = 60000 / ((Date.now() - from) / 1000);
    // Not ScriptDuration: it leaves out what main's messages start, which is most of it.
    for (const [name, key] of [['busy', 'TaskDuration'], ['layout and style', null]]) {
      const spent = key ? after[key] - before[key] : after.LayoutDuration - before.LayoutDuration + after.RecalcStyleDuration - before.RecalcStyleDuration;
      note(`12 work, per minute, ${what}: ${name}`, spent * perMinute);
    }
    note(`12 work, per minute, ${what}: redraws (a number)`, (await page.eval('window.smokeDraws', WAIT_MS) - draws) * perMinute / 1000);
  });

  const steps = async () => {
    await pointerAway();
    await redraw('nothing changed');
    await redraw('one row changed', `sessionMap.get('${OPEN[3].id}').messageCount++;`);
    await redraw('sorted anew', '', true);
    await profiled('reload', async () => {
      const before = await metrics();
      for (let i = 0; i < 5; i++) await page.eval('loadProjects({ reason: "sessions" })', WAIT_MS);
      note('read the lists again and draw: thread busy', ((await metrics()).TaskDuration - before.TaskDuration) * 200);
    });
    await profiled('click', async () => {
      for (const session of OPEN.slice(0, 8)) {
        await timed('a click on an open session', `activeSessionId === '${session.id}' && openSessions.get('${session.id}')?.element.getClientRects().length > 0`, () => page.click(`${row(session)} .session-summary`, 'the row'));
      }
    });
    await profiled('search', async () => {
      await page.click('#search-input', 'the search box');
      for (const [i, ch] of [...'southern'].entries()) {
        await timed('search box: a letter is there', `searchInput.value.length === ${i + 1}`, () => page.key(ch, { code: `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch }));
        // The slow typist: the answer to the letters so far is drawn between two keys.
        if (i === 1) await page.waitFor('the first answer', 'document.getElementById("search-status").textContent.includes("found")', WAIT_MS);
        if (i === 6) await page.value('void (window.hitsBefore = searchMatchIds)');
        if (i === 6) await timed('search: from the last letter to the hits', 'searchInput.value === "southern" && searchMatchIds !== hitsBefore && document.getElementById("search-status").textContent.includes("found")', () => page.key('n', { code: 'KeyN', keyCode: 78, text: 'n' }));
        if (i === 6) break;
      }
      await timed('search: Escape brings the list back', `searchMatchIds === null && ${isListed}`, () => page.escape());
    });
    await profiled('switcher', async () => {
      for (let i = 0; i < 3; i++) {
        await timed('the quick switcher opens', shown('.quick-switch'), switcherKey);
        await timed('the quick switcher: a letter', 'document.activeElement.value === "o"', () => page.key('o', { code: 'KeyO', keyCode: 79, text: 'o' }));
        await page.escape();
        if (await page.eval('!!document.querySelector(".quick-switch")')) await page.escape();
        await page.waitFor('it to close', '!document.querySelector(".quick-switch")', WAIT_MS);
      }
    });
    await profiled('settings', async () => {
      await timed('settings open', shown('#settings-viewer #sv-perm-mode'), () => page.click('#global-settings-btn', 'Settings'));
      await page.click('#settings-close', 'Close');
    });
    await profiled('stats', async () => {
      await timed('stats open', shown('#stats-viewer-body'), () => tab('stats'));
      await sleep(500);
      await timed('back to the list', shown(row(OPEN[0])), () => tab('sessions'));
    });
    await profiled('projects', async () => {
      await page.eval(`window.api.createProject({ name: 'Harbor' }).then(() => loadProjects()).then(() => 1)`); // without one there is no tab
      await timed('the Projects tab opens', shown('#projects-content'), () => tab('projects'));
      await sleep(500);
      await timed('back to the list', shown(row(OPEN[0])), () => tab('sessions'));
    });
    await profiled('history', async () => {
      await setFold(true); // it is new enough to be among those its folder shows
      await page.eval(`document.querySelector(${JSON.stringify(row(BIG))}).scrollIntoView({ block: 'center' })`, WAIT_MS);
      await timed('message history of 100 MB', `(${shown('#jsonl-viewer')}) && document.querySelectorAll('.jsonl-slice > *').length > 5`, () => viewMessages(page, BIG));
      await sleep(300);
      await setFold(false);
      await pointerAway();
      await page.eval('sidebarContent.scrollTop = 0', WAIT_MS);
      await page.click(`${row(OPEN[0])} .session-summary`, 'the row');
    });
    await profiled('grid', async () => {
      await timed('the grid with 12 cards', 'document.querySelectorAll(".grid-card").length === 12', gridKey);
      if (rate === 1) { await sleep(500); await picture(); }
      await timed('leave the grid', '!document.querySelector(".grid-card")', gridKey);
    });
    await page.click(`${row(OPEN[11])} .session-summary`, 'the row');
    await sleep(1500);
    await quiet('list on screen');
    await tab('stats');
    await quiet('Stats in front');
    await tab('sessions');
  };

  // What does not run, opened: hundreds of sessions in all folders. In a check of
  // its own: slowed four times an earlier version of the page did nothing but draw, and answered no more.
  const olderSteps = async () => {
    await timed('the Older line opens', shown('#older-fold .session-item'), () => page.click('.older-fold-head', 'the Older line'));
    await pointerAway();
    await redraw('Older open');
    await quiet('Older open');
    if (rate > 1) { await setFold(false); return; } // a thousand rows at a quarter of the speed: nothing else would get a turn
    const folder = `#${await page.eval(`'older-' + folderId(${JSON.stringify(run[NAMES[0]])})`)}`;
    await page.eval(`document.querySelector('${folder}').scrollIntoView({ block: 'center' })`, WAIT_MS);
    await timed('show all of a folder with 400', `[...document.querySelector('${folder}').nextElementSibling.children].filter((el) => el.getClientRects().length).length > 200`, () => page.click(`${folder} .sessions-more-label`, 'show all'));
    await pointerAway();
    await redraw('Older open, one folder with all 400');
    await setShowAll(true);
    await redraw('Older open, all shown');
    await setShowAll(false);
    await setFold(false);
    await page.eval('sidebarContent.scrollTop = 0', WAIT_MS);
  };

  if (PARTS.includes('fast')) await check('each step as fast as it goes', steps);
  if (PARTS.includes('slow')) await check('each step slowed four times', async () => { await slow(4); try { await steps(); } finally { await slow(1); } });

  if (PARTS.includes('older')) await check('the Older fold, as fast as it goes', olderSteps);
  if (PARTS.includes('older')) await check('the Older fold, slowed four times', async () => { await slow(4); try { await olderSteps(); } finally { await slow(1); } });

  if (PARTS.includes('memory')) await check(`what ${RELOADS} reloads of the lists leave behind`, async () => {
    const weigh = async () => {
      for (let i = 0; i < 2; i++) await page.send('HeapProfiler.collectGarbage', {}, WAIT_MS);
      const { JSHeapUsedSize, Nodes, JSEventListeners } = await metrics();
      return { 'heap in MB': JSHeapUsedSize / 1048576, nodes: Nodes, listeners: JSEventListeners };
    };
    const reload = (count) => page.eval(`(async () => { for (let i = 0; i < ${count}; i++) { sessionMap.get('${OPEN[4].id}').messageCount++; await loadProjects({ reason: 'sessions' }); } })()`, 100000);
    await reload(10);
    const before = await weigh();
    await reload(RELOADS);
    const after = await weigh();
    for (const [name, value] of Object.entries(after)) {
      note(`memory: ${name}, before`, before[name]);
      note(`memory: ${name}, after ${RELOADS} reloads`, value);
    }
  });

  const line = (what, a, b) => console.log(`${what.padEnd(64)}${String(a).padStart(9)}${String(b).padStart(9)}`);
  console.log('');
  line('ms, the middle of all', '1x', '4x slow');
  const say = (all) => (all.length ? Math.round(middle(all) * 10) / 10 : '');
  for (const [what, times] of table) line(what, say(times[1]), say(times[4]));
  console.log('');
  fs.writeFileSync(path.join(out, 'page-speed.json'), JSON.stringify(Object.fromEntries(table), null, 1));
}

module.exports = { projects: Object.fromEntries(NAMES.map((name) => [name, name])), fill, runChecks, totalMs: 900000 };
