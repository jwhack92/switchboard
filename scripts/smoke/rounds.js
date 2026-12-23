'use strict';

// `npm run smoke -- --rounds <count>`: a week of clicks in some minutes. Not part of CI.
//
// The endurance run (endurance.js) has 20 busy sessions and takes half a minute
// for each round. This one has quiet sessions, so that a round takes a second or
// two and 500 of them can be waited for: what is kept once per click then shows.
//
// Every round others are switched to; the grid goes on and off; the Git and Files
// tabs of a project, a file beside a session and a search are opened and closed.
// Besides that a few of the actions of the quick switcher in turn, which open the
// other views. Every 4th round, for it takes some seconds: a session is started,
// renamed, goes on after /clear and back with /resume, is stopped, archived and
// deleted for good. Every 10th round a window comes and goes. All in the first of
// three windows, the others hear of it.
//
// Looked at after a garbage collection at 1/5, 3/5 and 5/5 of the rounds (100, 300
// and 500 of 500): measure.js, listeners and threads of the main process, the
// rows of the database, the files and settings the app keeps, and by growth.js the
// lists that got longer each time. What has to grow is little: the binned
// sessions are gone, so nothing of them needs a place.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep } = require('./app');
const { row, shown, newWindow, openOlder, says, programs, isAlive } = require('./checks');
const { makeTranscript } = require('./transcripts');
const { preparePage, measurePage, measureMain, heapSnapshot } = require('./measure');
const { grownLists } = require('./growth');

const PROJECTS = { harbor: 'harbor', lighthouse: 'lighthouse' };
const OPEN = 8;    // sessions with a terminal: 6 in the first window, one in each other
const LISTED = 200;
const TURN = 20;   // every action of the switcher comes once in so many rounds
const idOf = (n) => `d0000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const RARE_WORD = 'zephyrine';
// What leaves the page, starts or ends something, or needs an answer from the system.
const LEAVES = /window|move|stop|handoff|command|quit|restart|fork|editor|folder$|update|reopen|new-|terminal|export|cloud|dictat|redraw|usual/i;

const folderOf = (run, project) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run[project]));

function fill(run) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  for (const name of Object.keys(PROJECTS)) fs.writeFileSync(path.join(run[name], 'README.md'), `# ${name}\n\nThe gate is red.\n`);
  git('init', '-q');
  git('add', '.');
  for (let i = 1; i <= 30; i++) git('commit', '-q', '--allow-empty', '-m', `Open the harbor, day ${i}`);
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# harbor\n\nThe gate is green.\n');
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // of the status files
  for (let n = 0; n < LISTED; n++) {
    const project = n % 2 ? 'lighthouse' : 'harbor';
    fs.mkdirSync(folderOf(run, project), { recursive: true });
    const text = makeTranscript({ sessionId: idOf(n), cwd: run[project], title: `Boat ${n} of the fleet`, startMs: Date.now() - (n + 1) * 1800000 });
    fs.writeFileSync(path.join(folderOf(run, project), `${idOf(n)}.jsonl`), n === 11 ? text.replace('Answer 1.', `Answer 1, ${RARE_WORD}.`) : text);
  }
}

/** In the page: what the steps wait with. A step that does not come to its end says which part did not. */
const HELPERS = `window.smoke = {
  async until(what, test, ms = 8000) {
    const from = performance.now();
    for (;;) {
      const got = await test();
      if (got) return got;
      if (performance.now() - from > ms) throw new Error('waited for ' + what);
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  },
  seen: (selector) => !!document.querySelector(selector)?.offsetParent,
  textOf(id) {
    const buffer = openSessions.get(id)?.terminal.buffer.active;
    return Array.from({ length: buffer ? buffer.length : 0 }, (_, i) => buffer.getLine(i).translateToString(true)).join('\\n');
  },
  tab(name) { if (activeTab !== name) document.querySelector('.sidebar-tab[data-tab="' + name + '"]').click(); },
  async to(id) {
    const session = sessionMap.get(id);
    if (!session) throw new Error('not in the list: ' + id);
    await openSessionHere(session);
    await smoke.until('the session on screen', () => activeSessionId === id && openSessions.get(id)?.element.getClientRects().length);
  },
};
0`;

/** The steps of round n in the first window. Each is [name, body]. */
function steps({ run, page, others, projectId, actions }) {
  const inPage = (body, ms = 30000) => page.eval(`(async () => { const { until, seen, textOf, tab, to } = smoke; ${body} })()`, ms);
  const j = JSON.stringify;
  return [
    ['session', async (n) => {
      if (n % 4) return;
      const ids = await inPage(`
        tab('sessions');
        const id = await launchNewSession({ projectPath: ${j(run.lighthouse)} }, null, { name: 'Round ${n}' });
        if (!id) throw new Error('it was not started');
        await until('its program', () => textOf(id).includes('stand-in ready'));
        window.api.sendInput(id, 'hello ${n}\\r');
        await until('its answer', () => textOf(id).includes('heard: hello ${n}'));
        await until('its transcript in the list', () => !pendingSessions.has(id) && sessionMap.has(id));
        window.api.sendInput(id, '/clear\\r');
        const next = await until('the new id', () => activeSessionId !== id && activeSessionId);
        await until('the new conversation in the list', () => cachedAllProjects.some((p) => p.sessions.some((s) => s.sessionId === next)));
        await window.api.renameSession(next, 'Round ${n}, again');
        await openFileInPanel(next, ${j(path.join(run.lighthouse, 'README.md'))});
        await until('the file beside it', () => seen('#file-panel-viewer'));
        ${n % 8 ? `await new Promise((resolve) => setTimeout(resolve, 700)); // sooner the two count as one step
        window.api.sendInput(next, '/resume\\r');
        await until('the first id again', () => activeSessionId === id);` : ''}
        const last = activeSessionId;
        if (!await stopSessionForArchive(last)) throw new Error('it did not stop');
        for (const one of [id, next]) if (sessionMap.has(one)) await archiveSessionList([sessionMap.get(one)]);
        await until('its program to be gone', async () => !(await window.api.getActiveSessions()).includes(last));
        return [id, next];`);
      // The real program takes its status file along.
      for (const { pid } of programs(run)) if (!isAlive(pid)) fs.rmSync(path.join(run.home, '.claude', 'sessions', `${pid}.json`), { force: true });
      for (const id of ids) {
        await inPage(`
          let why = '';
          const found = await until('the session to be free', async () => { const got = await window.api.lookAtSessionToDelete(${j(id)}); why = got.error; return !why && got; })
            .catch((err) => { throw new Error(err.message + ': ' + why); });
          const gone = await window.api.deleteSession(${j(id)}, found.usedMs);
          if (gone.error) throw new Error(gone.error);
          if (openSessions.has(${j(id)})) dropUnopened(${j(id)});
          loadProjects();`);
      }
      for (const one of [page, ...others]) await one.waitFor('its rows to go', `!${j(ids)}.some((id) => document.querySelector('.session-item[data-session-id="' + id + '"]'))`, 10000);
    }],
    ['switch', (n) => inPage(`for (const id of ${j([0, 1, 2].map((i) => idOf((n + i) % (OPEN - 2))))}) await to(id);`)],
    ['grid', () => inPage(`
      toggleGridView();
      await until('the cards', () => document.querySelectorAll('.grid-card').length >= ${OPEN - 2});
      toggleGridView();
      await until('the grid to close', () => !document.querySelector('.grid-card'));`)],
    ['project', () => inPage(`
      tab('projects');
      selectProject(${j(projectId)}, { tab: 'git' });
      await until('the changed file', () => document.querySelector('.git-file-row[title="README.md"]'));
      selectProject(${j(projectId)}, { tab: 'files' });
      await until('the files', () => document.querySelector('.ws-tab.active, .ws-tab[aria-selected="true"]') && document.getElementById('project-viewer').textContent.includes('CLAUDE.md'));
      tab('sessions');
      await until('the project to close', () => !seen('#project-viewer'));`)],
    ['file', (n) => inPage(`
      const id = ${j(idOf(n % (OPEN - 2)))};
      await to(id);
      await openFileInPanel(id, ${j(path.join(run.harbor, 'README.md'))});
      await until('the file', () => seen('#file-panel-viewer'));
      document.querySelector('#file-panel-viewer .viewer-folder-btn').click();
      await until('the list of files', () => seen('#file-panel-browser'));
      document.querySelector('.fp-files-btn').click();
      await until('it to close', () => !document.getElementById('file-panel').classList.contains('open'));`)],
    ['search', () => inPage(`
      const field = document.getElementById('search-input');
      field.value = ${j(RARE_WORD)};
      field.dispatchEvent(new Event('input', { bubbles: true }));
      // One that failed stays listed above what was found.
      await until('the one session', () => document.getElementById('search-status').textContent === '1 session found.');
      clearSearch();
      await until('the others', () => document.getElementById('search-status').hidden && document.querySelectorAll('#sidebar-content .session-item').length > 1);`)],
    ['views', async (n) => {
      for (const key of actions.filter((_, i) => i % TURN === n % TURN)) {
        run.now = `round ${n}, ${key}`;
        await inPage(`
          await to(${j(idOf(0))});
          switcherActions(${j(idOf(0))}).find((one) => one.key === ${j(key)})?.run();
          await new Promise((resolve) => setTimeout(resolve, 150));`);
        await page.eval('closeTaskPopover?.()');
        const over = '[...document.querySelectorAll(KEY_LAYERS + \', [aria-modal="true"], dialog[open]\')].filter((el) => el.getClientRects().length).length';
        for (let i = 0; i < 5 && await page.eval(over); i++) { await page.escape(); await sleep(40); }
        await inPage(`tab('sessions'); clearSearch(); if (gridViewActive) toggleGridView(); await to(${j(idOf(1))});
          if (document.getElementById('file-panel').classList.contains('open')) document.querySelector('.fp-files-btn').click();`);
      }
    }],
  ];
}

// In the main process: what measure.js does not count.
const MORE_OF_MAIN = `(() => {
  const { createRequire } = process.getBuiltinModule('module');
  const electron = createRequire(process.execPath)('electron');
  const { app, BrowserWindow, ipcMain, nativeTheme, screen, powerMonitor } = electron;
  const count = (it) => it.eventNames().reduce((sum, name) => sum + it.listenerCount(name), 0);
  const windows = BrowserWindow.getAllWindows();
  return {
    listenersApp: count(app) + count(ipcMain) + count(nativeTheme) + count(screen) + count(powerMonitor) + count(process),
    listenersWindows: windows.reduce((sum, win) => sum + count(win) + count(win.webContents), 0),
    ports: process.getActiveResourcesInfo().filter((name) => name === 'MessagePort').length,
  };
})()`;

/** Bytes and count of the files below a folder. */
function filesOf(dir) {
  let files = 0, bytes = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    try { bytes += fs.statSync(path.join(entry.parentPath, entry.name)).size; files++; } catch { /* gone meanwhile */ }
  }
  return { files, KB: Math.round(bytes / 1024) };
}

/** Rows of each table, and the length of each setting: Electron as Node, for which the module is built. */
function databaseOf(run) {
  const ask = `const db = new (require('better-sqlite3'))(process.argv[1], { readonly: true });
    const out = {};
    for (const { name } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '%\\\\_fts%' ESCAPE '\\\\' AND name NOT LIKE 'sqlite%'").all()) {
      try { out['rows ' + name] = db.prepare('SELECT count(*) AS n FROM "' + name + '"').get().n; } catch {}
    }
    try { for (const { key, n } of db.prepare('SELECT key, length(value) AS n FROM settings').all()) out['setting ' + key] = n; } catch {}
    console.log(JSON.stringify(out));`;
  return JSON.parse(execFileSync(require('electron'), ['-e', ask, path.join(run.data, 'switchboard.db')],
    { cwd: path.join(__dirname, '..', '..'), env: { ...run.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' }));
}

const threadsOf = (pid) => { try { return fs.readdirSync(`/proc/${pid}/task`).length; } catch { return null; } };

/** The app with its three windows, and OPEN sessions at work in them. */
async function open(run, out) {
  const outside = path.join(run.home, 'outside');
  fs.mkdirSync(outside);
  run.now = 'the start';
  const app = run.app = new App({
    env: { ...run.env, SMOKE_OUTSIDE: outside }, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true,
    extraArgs: ['-r', path.join(__dirname, 'outside-recorder.js')],
  });
  const main = await app.main();
  let [page] = await app.windows(1);
  await openOlder(page);
  await page.waitFor('the list', shown(row({ id: idOf(0) })), 20000);
  await page.eval('window.api.mergeSetting("global", { mcpEmulation: true })');
  const made = await page.eval(`window.api.createProject({ name: 'Smoke harbor', folders: [{ path: ${JSON.stringify(run.harbor)}, mode: 'in-place' }] })`);
  if (made.error) throw new Error(made.error);
  await page.eval('loadProjects()');
  const { id: projectId } = await page.waitFor('the project', `(() => { const one = cachedProjectTreeAll.projects.find((p) => p.name === 'Smoke harbor'); return one && { id: one.id }; })()`);
  for (let n = 2; n <= 3; n++) {
    await newWindow(page);
    await app.windows(n);
    await openOlder(app.pages.at(-1));
  }
  [page] = app.pages;
  const others = app.pages.slice(1);
  for (const one of app.pages) await one.eval(HELPERS);
  for (let n = 0; n < OPEN; n++) {
    const where = n < OPEN - 2 ? page : others[n - OPEN + 2];
    await where.waitFor('the session in the list', `sessionMap.has(${JSON.stringify(idOf(n))})`, 10000);
    await where.eval(`smoke.to(${JSON.stringify(idOf(n))})`, 20000);
    await says(where, idOf(n), 'stand-in ready', 10000);
  }
  for (const one of app.pages) await preparePage(one);
  const actions = (await page.eval(`switcherActions(${JSON.stringify(idOf(0))}).map((one) => one.key)`)).filter((key) => key.startsWith('action:') && !LEAVES.test(key));
  return { app, main, page, others, projectId, actions };
}

async function runChecks(run, out, results) {
  const { rounds, snapshots } = run.endurance;
  const note = (outcome, name, text = '') => { results.push({ name, outcome }); console.log(`${outcome} ${name}${text}`); };
  const { app, main, page, others, projectId, actions } = await open(run, out);
  note('PASS', `${OPEN} sessions work in 3 windows`, `; views opened in turn: ${actions.map((key) => key.slice(7)).join(' ')}`);

  const plan = steps({ run, page, others, projectId, actions });
  const looks = [];
  const grown = {};
  const failures = new Map();
  const at = [0.2, 0.6, 1].map((part) => Math.round(rounds * part));
  const spent = {};
  const from = Date.now();
  for (let n = 1; n <= rounds; n++) {
    for (const [name, body] of plan) {
      run.now = `round ${n}, ${name}`;
      const start = Date.now();
      try { await body(n); } catch (err) {
        app.assertRunning();
        const list = failures.get(name) || [];
        failures.set(name, list);
        list.push(`${run.now}: ${err.message.split('\n')[0]}`);
        if (list.length <= 3) console.log(`NOTE ${list.at(-1)}`);
        if (list.length <= 3) await page.screenshot(path.join(out, `90-${name}-${list.length}.png`)).catch(() => {});
        await page.eval(`(() => { document.querySelectorAll('.app-dialog-overlay').forEach((el) => el.remove()); if (gridViewActive) toggleGridView(); smoke.tab('sessions'); clearSearch(); })()`).catch(() => {});
      }
      spent[name] = (spent[name] || 0) + Date.now() - start;
    }
    if (n % 10 === 0) { // a window that comes and goes
      await page.eval('window.api.newWindow()').catch(() => {});
      const extra = (await app.windows(4).catch(() => [])).at(-1);
      if (app.pages.length === 4) await app.closeWindow(extra);
    }
    if (!at.includes(n)) continue;
    run.now = `the look after round ${n}`;
    await sleep(2500); // what ends a moment after the last click
    const values = { 'time.roundMs': Math.round((Date.now() - from) / n), 'main.threads': threadsOf(app.child.pid) };
    const put = (group, got) => { for (const [name, value] of Object.entries(got)) if (value !== null) values[`${group}.${name}`] = value; };
    put('main', await measureMain(main, { pid: app.child.pid, dataDir: run.data }));
    put('main', await main.eval(MORE_OF_MAIN));
    for (const [i, one] of app.pages.entries()) {
      put(`window ${i + 1}`, await measurePage(one));
      put(`window ${i + 1}`, await one.eval('Object.fromEntries(Object.entries(localStorage).map(([key, value]) => [`stored ${key}`, value.length]))'));
    }
    put('database', databaseOf(run));
    put('data folder', filesOf(run.data));
    if (fs.existsSync(path.join(run.home, '.claude', 'ide'))) put('ide folder', filesOf(path.join(run.home, '.claude', 'ide')));
    values['programs that run'] = programs(run).filter(({ pid }) => isAlive(pid)).length;
    grown['the main process'] = await grownLists(main);
    for (const [i, one] of app.pages.entries()) grown[`window ${i + 1}`] = await grownLists(one);
    if (snapshots) {
      await heapSnapshot(page, path.join(out, `page-${n}.heapsnapshot`));
      await heapSnapshot(main, path.join(out, `main-${n}.heapsnapshot`));
    }
    looks.push({ n, values });
    fs.writeFileSync(path.join(out, 'rounds.json'), JSON.stringify({ looks, grown }, null, 1));
    console.log(`round ${n}, ${Math.round((Date.now() - from) / 1000)} s`);
  }

  // All that is told: what every reader wants to see, and what rose from look to look.
  const always = /\.(heapMB|nodes|listeners\w*|timers|threads|handles|children|roundMs|watches|memoryMB)$/;
  console.log(`\n${'measured'.padEnd(46)}${looks.map(({ n }) => `round ${n}`.padStart(12)).join('')}`);
  const rose = [];
  const names = [...new Set(looks.flatMap((look) => Object.keys(look.values)))];
  for (const name of names) {
    const row = looks.map((look) => look.values[name] ?? 0);
    const rises = row.every((value, i) => !i || value > row[i - 1]);
    if (rises) rose.push(name);
    if (rises || always.test(name)) console.log(`${name.slice(0, 45).padEnd(46)}${row.map((value) => String(value).padStart(12)).join('')}${rises ? '  rises' : ''}`);
  }
  for (const [where, lists] of Object.entries(grown)) for (const { kind, sizes, last } of lists) console.log(`${where}: a ${kind} ${sizes.join(' > ')}, the newest: ${last}`);
  console.log(`\ntime per step: ${Object.entries(spent).map(([name, ms]) => `${name} ${Math.round(ms / rounds)} ms`).join(', ')}`);
  for (const [name, list] of failures) note('FAIL', `the step "${name}"`, ` in ${list.length} of ${rounds} rounds, ${list.slice(0, 3).join(' | ')}`);
  const errors = app.takeErrors();
  if (errors.length) note('FAIL', 'no page reports an error', `: ${errors.length}, ${[...new Set(errors.map((e) => e.split('\n')[0]))].slice(0, 8).join(' | ')}`);
  note(rose.length ? 'NOTE' : 'PASS', `nothing rises from look to look in ${rounds} rounds`, rose.length ? `: ${rose.length} do` : '');
  main.ws.terminate(); // or its debugger waits for it at the end
}

module.exports = { projects: PROJECTS, fill, runChecks, open, steps, HELPERS, MORE_OF_MAIN, filesOf, threadsOf, idOf, folderOf, OPEN, LISTED };
