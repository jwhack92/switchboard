'use strict';

// Every view, menu and dialog opened once, in an app of its own with two windows:
// each entry of each menu, each action of the quick switcher and each button of
// the bars and pages is clicked, and what it opened is closed again. Nothing is
// looked at but what the app says: a script error, a console.error or a fault of
// the main process fails the check, with the name of what was clicked.
//
// It finds what no unit test sees and what a merge leaves behind: an entry that
// calls a function under its old name. Not clicked is what leaves the app
// (LEAVES), and what ends or removes something is clicked and answered with Escape.
//
// Both windows are small, 1024 by 700 and 800 by 600, and at each step everything that
// can be pressed has to be in reach (in-reach.js). SMOKE_TOUR_SWAP=1 changes the two sizes.
//
//   xvfb-run -a npm run smoke -- --tour    alone; else after the second set

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, sleep } = require('./app');
const { row, shown, newWindow, openOlder, says, createChecks } = require('./checks');
const { SESSIONS, writeTranscripts } = require('./transcripts');
const { createReader } = require('./screen-reader');
const { SIZES, createReach, setSize } = require('./in-reach');

/** What opens another window, takes the page away or starts one more program. What the system would open is only noted (outside-recorder.js). */
const LEAVES = /^(New window|Move this session|In an editor|In its usual|Restart|Claude$|Terminal$|New terminal|New Scratch|New session$|Fork|Check for updates|Save$|Reopen|Open plan-tracker|Redraw everything|Repaint and save|Browse|Attach folder|Export$|Try a notification|Show an example|Show the file|Start$)/;

const WAIT_MS = 120;

/** In the page: what lies over it. */
const OVER = `[...document.querySelectorAll(KEY_LAYERS + ', [aria-modal="true"], dialog[open]')].filter((el) => el.getClientRects().length)`;

function fill(run) {
  fs.writeFileSync(path.join(run.harbor, 'README.md'), '# Harbor\n\nAn invented project.\n');
  const git = (...args) => execFileSync('git', ['-c', 'core.longpaths=true', '-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args],
    { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  git('init', '-q');
  git('add', '.');
  git('commit', '-q', '-m', 'Open the harbor');
  fs.appendFileSync(path.join(run.harbor, 'README.md'), 'The gate is red.\n');
  fs.writeFileSync(path.join(run.harbor, 'crew.json'), '{ "crew": ["one", "two"] }\n');
  const memory = path.join(run.home, '.claude');
  fs.mkdirSync(path.join(memory, 'plans'), { recursive: true });
  fs.writeFileSync(path.join(memory, 'plans', 'harbor.md'), '# Plan of the harbor\n\n## First\n\nPaint the gate.\n');
  fs.writeFileSync(path.join(memory, 'CLAUDE.md'), '# Notes\n\nInvented.\n');
  writeTranscripts(run.home, run, Date.now());
}

/** A walk through one window. clicked: all that was clicked. wrong: what the app said to it. */
function createWalk({ page, home }) {
  const reader = createReader(page);
  const reach = createReach({ page, layers: OVER });
  const clicked = [];
  const wrong = [];
  const told = new Set();

  /** Closes what the last click opened, as a user does. */
  async function back() {
    const over = () => page.eval(`${OVER}.length`);
    await page.eval('closeTaskPopover()'); // its Escape depends on where the keyboard is: test/task-page.test.js
    for (let i = 0; i < 6 && await over(); i++) { await page.escape(); await sleep(60); }
    if (!await over()) return;
    wrong.push(`${clicked.at(-1)}: Escape does not close ${await page.eval(`${OVER}.at(-1).outerHTML.slice(0, 160)`)}`);
    await page.eval(`${OVER}.forEach((el) => el.remove())`);
  }
  async function step(name, act) {
    clicked.push(name);
    try { await act(); } catch (err) { wrong.push(`${name}: ${err.message.split('\n')[0]}`); }
    await sleep(WAIT_MS);
    const twice = await page.eval(`(() => { const ids = [...document.querySelectorAll('body [id]')].filter((el) => !el.closest('svg')).map((el) => el.id); return ids.filter((id, i) => ids.indexOf(id) !== i); })()`);
    for (const id of twice) if (!told.has(id)) { told.add(id); wrong.push(`${name}: two elements have the id ${id}`); }
    try { await reader.look(name); } catch (err) { wrong.push(`${name}, for a screen reader: ${err.message.split('\n')[0]}`); }
    try { await reach.look(name); } catch (err) { wrong.push(`${name}, in a small window: ${err.message.split('\n')[0]}`); }
    await back();
    // A session that comes from the other window has the keyboard once it is here.
    const nowhere = () => page.eval('document.activeElement === document.body');
    for (let i = 0; i < 20 && await nowhere(); i++) await sleep(100);
    if (await nowhere()) {
      const there = await page.eval(`JSON.stringify({ tab: activeTab, session: !!activeSessionId, grid: gridViewActive, cards: gridCards.size, open: openSessions.size, page: document.hasFocus() })`).catch((err) => err.message);
      reader.add(`the keyboard is nowhere after: ${name}`, `closed, ${there}`);
    }
  }

  /** Each entry of the menu that open (an expression) opens, and of the menus behind its entries. */
  async function menu(what, open, { skip = /^$/ } = {}) {
    await home();
    const menuThere = `!!document.querySelector('.ctx-menu')`; // that of a folder asks for its repository first
    await page.eval(`${open}; 0`);
    await page.waitFor(`the menu "${what}"`, menuThere);
    const entries = await page.eval(`(() => {
      const label = (el) => el.querySelector('.ctx-label').textContent;
      const read = (menu, at) => [...menu.querySelectorAll('.ctx-item:not(.disabled)')].flatMap((el) => {
        const here = [...at, label(el)];
        if (!el._openSub) return [here];
        el._openSub();
        const inside = read(el._sub, here);
        el._closeSub();
        return inside;
      });
      return read(document.querySelector('.ctx-menu'), []);
    })()`);
    await back();
    // Two branches that both bring an entry.
    const names = entries.map((entry) => entry.join(' > '));
    for (const name of new Set(names.filter((one, i) => names.indexOf(one) !== i))) wrong.push(`${what} > ${name}: it is there twice`);
    for (const entry of entries) {
      if (LEAVES.test(entry.at(-1)) || skip.test(entry.at(-1))) continue;
      await step(`${what} > ${entry.join(' > ')}`, async () => {
        // The walk in the other window can take the session away in between, and its header has no menu then.
        for (let tries = 1; ; tries++) {
          await home();
          await page.eval(`${open}; 0`);
          if (await page.waitFor('the menu again', `${menuThere} ? 'there' : !(${home.there}) && 'taken'`) === 'there') break;
          if (tries === 5) throw new Error('the session was taken away five times');
        }
        await page.eval(`(() => {
          let menu = document.querySelector('.ctx-menu');
          for (const name of ${JSON.stringify(entry)}) {
            const item = [...menu.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === name);
            if (!item) throw new Error('it is not in the menu the second time');
            if (item._openSub) { item._openSub(); menu = item._sub; } else item.click();
          }
        })()`);
      });
    }
  }

  /** Each button in view inside `where`. */
  async function buttons(what, where, { skip = /^$/, arrive = home } = {}) {
    await arrive();
    const list = `[...document.querySelectorAll(${JSON.stringify(where)})].flatMap((el) => el.matches('button, [role="button"]') ? [el] : [...el.querySelectorAll('button, [role="button"]')])
      .filter((el) => el.offsetParent && !el.disabled && el.getAttribute('aria-disabled') !== 'true')`;
    const name = `((el) => (el.getAttribute('aria-label') || el.textContent.trim() || el.title).replace(/\\s+/g, ' ').slice(0, 50))`;
    const names = [...new Set(await page.eval(`${list}.map(${name})`))];
    if (!names.length) wrong.push(`${what}: no buttons`);
    for (const one of names) {
      if (LEAVES.test(one) || skip.test(one)) continue;
      await step(`${what} > ${one}`, async () => {
        await arrive();
        // With the keyboard on it, as after a real click.
        await page.eval(`(() => { const el = ${list}.find((el) => ${name}(el) === ${JSON.stringify(one)}); el?.focus(); el?.click(); })()`);
      });
    }
  }

  return { step, menu, buttons, clicked, wrong, reader, reach, now: () => clicked.at(-1) };
}

async function runChecks(run, out, results) {
  let app = null, page = null;
  const walks = [];
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });

  await check('every view, menu and dialog opens in two windows, and nothing complains', async () => {
    const outsideDir = path.join(run.home, 'outside');
    fs.mkdirSync(outsideDir);
    app = run.app = new App({
      env: { ...run.env, SMOKE_OUTSIDE: outsideDir }, userData: run.userData, logFile: path.join(out, 'app.log'),
      extraArgs: ['-r', path.join(__dirname, 'outside-recorder.js')],
    });
    [page] = await app.windows(1);
    await openOlder(page);
    const { short, long: main } = SESSIONS;
    await page.waitFor('the sessions', `(${shown(row(short))}) && (${shown(row(main))})`, 15000);
    // The first change after the start, with nothing said by hand before it: it was taken for what was so already.
    const asked = JSON.stringify(SESSIONS.diagrams.id);
    await page.waitFor('the window in front', 'document.hasFocus()');
    const news = await page.eval(`(() => {
      applySessionSignal(${asked}, { live: true, needsYou: true, priorIds: [] });
      const said = document.getElementById('session-news').textContent;
      applySessionSignal(${asked}, null);
      return said;
    })()`);
    if (!/: Needs you$/.test(news)) throw new Error(`the first session that needs the user is told of with ${JSON.stringify(news)}`);
    const made = await page.eval(`window.api.createProject({ name: 'Smoke harbor', folders: [{ path: ${JSON.stringify(run.harbor)} }] })`);
    if (made.error) throw new Error(made.error);
    await page.eval('loadProjects()');
    const project = await page.waitFor('the project', `cachedProjectTreeAll.projects.find((one) => one.name === 'Smoke harbor')`);
    // The other window shows a session of its own and hears of all that is done in the first.
    await newWindow(page);
    const second = (await app.windows(2)).find((one) => one !== page);
    await openOlder(second);
    await second.waitFor('the list', shown(row(main)), 15000);
    await second.click(`${row(main)} .session-summary`, 'its session');
    await says(second, main.id, 'stand-in ready');
    await page.click(`${row(short)} .session-summary`, 'a session');
    await says(page, short.id, 'stand-in ready');

    const [large, small] = process.env.SMOKE_TOUR_SWAP ? [...SIZES].reverse() : SIZES;
    await setSize(page, large);
    await setSize(second, small);

    const folder = JSON.stringify(run.harbor);
    /** To the session of a window, with nothing else on screen. */
    const homeOf = (where, session) => {
      const id = JSON.stringify(session.id);
      const there = `activeTab === 'sessions' && activeSessionId === ${id} && viewOnScreen()?.kind === 'session' && !document.getElementById('file-panel').classList.contains('open')`;
      return Object.assign(async () => {
        if (await where.eval(there)) return;
        await where.eval(`(async () => {
          if (gridViewActive) toggleGridView();
          document.querySelector('.sidebar-tab[data-tab="sessions"]').click();
          clearSearch();
          await openSessionHere(sessionMap.get(${id}));
          if (document.getElementById('file-panel').classList.contains('open')) document.querySelector('.fp-files-btn').click();
        })()`);
        await sleep(60);
      }, { there });
    };

    // What is around a session, in the first window.
    const first = createWalk({ page, home: homeOf(page, short) });
    const menusAndActions = async () => {
      const id = JSON.stringify(short.id), at = '{ x: 60, y: 60 }';
      await first.menu('View', `document.getElementById('view-menu-btn').click()`);
      await first.menu('More to start', `document.getElementById('new-menu-btn').click()`);
      await first.menu('Session', `openSessionMenu(sessionMap.get(${id}), ${at})`);
      await first.menu('Session that does not run', `openSessionMenu(sessionMap.get(${JSON.stringify(SESSIONS.agents.id)}), ${at})`, { skip: /^(Archive|Dismiss|Mark as)/ });
      await first.menu('Folder', `openHeaderMenu(cachedAllProjects.find((one) => one.projectPath === ${folder}), ${at})`);
      await first.menu('More in the header', `document.getElementById('header-more-btn').click()`);
      await first.buttons('Header of the terminal', '#terminal-header-controls', { skip: /^Stop$/ });
      await first.buttons('Status bar', '#status-bar');
      await first.buttons('Sidebar', '.sidebar-tab, #sidebar-collapse-btn, #sidebar-expand-btn, #global-settings-btn');
      await picture();
      await homeOf(page, short)();
      for (const key of await page.eval(`switcherActions(${id}).map((one) => one.key)`)) {
        if (/:(window|move|stop|handoff|command)$/.test(key)) continue;
        await homeOf(page, short)();
        await first.step(`Quick switcher > ${key}`, () => page.eval(`switcherActions(${id}).find((one) => one.key === ${JSON.stringify(key)})?.run(); 0`));
      }
      const file = JSON.stringify(path.join(run.harbor, 'README.md'));
      await first.buttons('File beside the session', '#file-panel', { arrive: async () => { await homeOf(page, short)(); await page.eval(`openFileInPanel(activeSessionId, ${file})`); await sleep(150); } });
    };

    // The pages, in the second.
    const other = createWalk({ page: second, home: homeOf(second, main) });
    const pages = async () => {
      const tab = (name) => second.eval(`clickTab('${name}')`);
      await other.buttons('Message history', '#jsonl-viewer-header', { arrive: () => second.eval(`showJsonlViewer(sessionMap.get(${JSON.stringify(SESSIONS.agents.id)}))`) });
      // The rows of the invented sessions are idle. The colors and words of the other states are painted into one.
      for (const [state, more] of Object.entries({
        attention: {}, error: { word: 'exited 1' }, long: { longMinutes: 42 }, running: { agents: 2 }, ready: {}, aside: { aside: { untilMs: null }, asideText: 'set aside' }, idle: { limitText: 'limit until 3:00 PM' },
      })) {
        await other.step(`A row that is ${state}`, async () => {
          await homeOf(second, main)();
          await second.eval(`document.querySelectorAll('#sidebar-content .session-item').forEach((row) => showSessionState(row, ${JSON.stringify({ state, ...more })}))`);
        });
      }
      await second.eval(`document.querySelectorAll('#sidebar-content .session-item').forEach((row) => showSessionState(row, stateForId(row.dataset.sessionId)))`);
      for (const [name, open, where] of [['a plan', '#memory-content .plan-item', '#plan-viewer'], ['a memory file', '#memory-content .memory-item:not(.plan-item)', '#memory-viewer']]) {
        await other.buttons(name, where, { arrive: async () => { await tab('memory'); await sleep(150); await second.eval(`document.querySelector(${JSON.stringify(open)}).click()`); await second.waitFor(`the page of ${name}`, `[...document.querySelectorAll(${JSON.stringify(where + ' button')})].some((el) => el.offsetParent)`); await sleep(100); } });
      }
      await other.buttons('Stats', '#stats-viewer', { arrive: async () => { await tab('stats'); await sleep(100); } });
      await other.buttons('Settings', '#settings-viewer', { skip: /^(Hide folder|None: |.*: (Ctrl|Alt|F\d).*)/, // the rows of the keys: own-keys.js
        arrive: () => second.eval(`openSettingsViewer('global')`) });
      await other.buttons('Folder settings', '#settings-viewer', { skip: /^Hide folder/, arrive: () => second.eval(`openSettingsViewer('project', ${folder})`) });
      const on = (part) => async () => {
        await tab('projects');
        await second.eval(`selectProject(${JSON.stringify(project.id)}, { tab: '${part}' })`);
        await sleep(80);
      };
      for (const part of ['overview', 'plan', 'files', 'git', 'settings']) await other.buttons(`Project, ${part}`, '#project-viewer', { arrive: on(part), skip: /^(Overview|Plan|Files|Git|Settings)$/ });
      await other.buttons('List of the projects', '#sidebar', { arrive: on('overview'), skip: /^Hide sidebar$/ });
    };

    // An error has no window on it: both are named. What one does, the other hears of.
    const wrong = [];
    const { push } = app.errors;
    app.errors.push = (...texts) => { for (const text of texts) wrong.push(`${first.now()} | ${other.now()}: ${text.split('\n').slice(0, 3).join(' ')}`); return texts.length; };
    try { await Promise.all([menusAndActions(), pages()]); } finally { app.errors.push = push; }

    walks.push(first, other);
    const clicked = [...first.clicked, ...other.clicked];
    wrong.push(...first.wrong, ...other.wrong);
    if (process.env.SMOKE_TOUR) console.log(clicked.join('\n'));
    if (clicked.length < 150) wrong.push(`only ${clicked.length} things were clicked`);
    if (wrong.length) throw new Error(`${wrong.length} in ${clicked.length} clicks: ${wrong.join('\n')}`);
  });

  await check('in a small window everything can be reached, and nothing lies over it', () => {
    const faults = [...new Set(walks.flatMap((walk) => walk.reach.faults()))];
    if (faults.length) throw new Error(`${faults.length} faults: ${faults.join('\n')}`);
    if (walks.reduce((sum, walk) => sum + walk.reach.count(), 0) < 150) throw new Error('too few views were looked at');
  });

  await check('a screen reader has a name for everything, the keyboard gets everywhere, and all text can be read', async () => {
    const looks = walks.reduce((sum, walk) => sum + walk.reader.count(), 0);
    if (looks < 150) throw new Error(`only ${looks} views were read`);
    const faults = [...new Set(walks.flatMap((walk) => walk.reader.faults()))];
    if (faults.length) throw new Error(`${faults.length} faults: ${faults.join('\n')}`);
    // What the tree does not show: where the user is, and what is said without being asked.
    await page.eval(`(async () => {
      document.querySelector('.sidebar-tab[data-tab="sessions"]').click();
      clearSearch();
      await openSessionHere(sessionMap.get(${JSON.stringify(SESSIONS.short.id)}));
    })()`);
    // The walk may have left the strip of sessions open, whose sign says it too.
    await page.waitFor('the open session and its tab, marked in words', `[...document.querySelectorAll('#sidebar [aria-current]:not(.strip-session)')].filter((el) => !el.closest('#memory-content, #changes-content') /* the open note and folder, in lists that are hidden */).map((el) => el.dataset.tab || el.dataset.sessionId).join() === ${JSON.stringify(`sessions,${SESSIONS.short.id}`)}`);
    // Out of the terminal without the mouse, round the window, and back into it.
    const partNow = `document.activeElement.closest('#file-panel, #sidebar, #main, #status-bar')?.id`;
    await page.waitFor('the keyboard in the terminal', `document.activeElement === openSessions.get(activeSessionId)?.terminal.textarea`);
    for (const [modifiers, parts] of [[0, ['sidebar', 'main']], [8, ['sidebar', 'main']]]) {
      for (const part of parts) {
        await page.key('F6', { keyCode: 117, modifiers });
        await page.waitFor(`the keyboard in ${part}`, `${partNow} === ${JSON.stringify(part)}`);
      }
    }
    // Of one that the walk has not muted.
    await page.eval(`SessionNews.alarms([]); SessionNews.alarms([{ id: ${JSON.stringify(SESSIONS.diagrams.id)}, st: { state: 'attention' } }])`);
    const news = await page.eval('document.getElementById("session-news").textContent');
    if (!/: Needs you$/.test(news)) throw new Error(`a session that needs the user is told of with ${JSON.stringify(news)}`);
  });
  if (app) await app.kill();
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 180000 };
