'use strict';

//   npm run smoke -- --late-walk [--out <dir>]
//
// Not part of --all: every view, panel, menu, dialog and box opened again and again, each time
// with one answer of the main process held back, and what then goes from under the pointer
// (steady.js). It prints a line for each and writes them to late-walk.json.
//   LATE_WIDTH=1024 LATE_SCALE=1.5   the window, in pixels of the screen
//   LATE_COUNT=20                    how many sessions there are (0, 1, 20)
//   LATE_NEWS=1                      not late answers, but what sessions and the app do meanwhile
//   LATE_HOVER=.tcard-session        and the pointer rests there. LATE_WINDOWS=3: with other windows
//   LATE_START=1                     the page loaded anew, once for each answer it waits for
//   LATE_PART=1/4                    only a part of the steps, to run several side by side
//   LATE_MS=500                      how late
//   LATE_ONLY=settings               only the steps whose name matches

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { row, openOlder, says, createChecks } = require('./checks');
const { fill, SESSIONS, serve } = require('./late-harbor');
const { record } = require('./steady');

const env = (name, other) => process.env[`LATE_${name}`] || other;
const WIDTH = Number(env('WIDTH', 1024)), SCALE = Number(env('SCALE', 1)), MS = Number(env('MS', 500));
const COUNT = Number(env('COUNT', 20));
const [PART, PARTS] = env('PART', '1/1').split('/').map(Number);
const ONLY = new RegExp(env('ONLY', '.'), 'i');
/** Not run: what ends, starts or leaves something. */
const SKIP = /:(window|move|stop|command|new|handoff|close|restart|add-project|full|scratch|reload|redraw|repaint|editor|fork|diag)|restart|:model-|:effort-|stop-/;

/** What opens each view: [name, an expression]. */
const viewsOf = (run, project) => {
  const js = JSON.stringify;
  const [one, two] = SESSIONS;
  const tab = (name) => (name === 'projects' ? `clickTab('projects')` : `document.querySelector('.sidebar-tab[data-tab="${name}"]').click()`);
  const at = '{ x: 60, y: 60 }';
  const file = js(path.join(run.harbor, 'gate.js'));
  const part = (name, view = 'changes') => `setProjectGitView(${js(project)}, ${js(view)}); ${tab('projects')}; selectProject(${js(project)}, { tab: ${js(name)} })`;
  const views = [
    ['list again', 'refreshSidebar({ reason: "sessions" })'],
    ...(COUNT ? [
      ...(COUNT > 1 ? [['another session', `showSession('${two.id}')`]] : []),
      ['a session that starts', `openSessionHere(sessionMap.get('${SESSIONS[Math.min(5, COUNT - 1)].id}'))`],
      ['message history', `void showJsonlViewer(sessionMap.get('${one.id}'))`],
      ['menu of a session', `openSessionMenu(sessionMap.get('${one.id}'), ${at})`],
      ['menu of a session that does not run', `openSessionMenu(sessionMap.get('${SESSIONS[Math.min(4, COUNT - 1)].id}'), ${at})`],
      ['menu of the model', `ModelChoice.open('${one.id}', ${at})`],
      ['more in the header', `document.getElementById('header-more-btn')?.click()`],
      ['a file beside the session', `openFileInPanel('${one.id}', ${file})`],
      ['files beside the session', `document.querySelector('.fp-files-btn').click()`],
    ] : []),
    ['view menu', `document.getElementById('view-menu-btn').click()`],
    ['new menu', `document.getElementById('new-menu-btn').click()`],
    ['menu of a folder', `openHeaderMenu(cachedAllProjects.find((one) => one.projectPath === ${js(run.harbor)}), ${at})`],
    ['the plans', `${tab('memory')}; document.querySelector('#note-kinds [data-kind="plan"]').click()`], ['a plan', `${tab('memory')}; setTimeout(() => document.querySelector('#memory-content .plan-item')?.click(), 100)`],
    ['tab notes', tab('memory')], ['a note', `${tab('memory')}; setTimeout(() => document.querySelector('#memory-content .session-item')?.click(), 100)`],
    ['graph of the notes', `${tab('memory')}; document.getElementById('note-graph-btn').click()`],
    ['stats', tab('stats')], ['tokens', `${tab('stats')}; document.querySelector('.stats-subtab[data-subtab="tokens"]').click()`],
    ['settings', `openSettingsViewer('global')`], ['settings of a folder', `openSettingsViewer('project', ${js(run.harbor)})`],
    ['tab projects', tab('projects')],
    ...['overview', 'plan', 'files', 'settings'].map((name) => [`project ${name}`, part(name)]),
    ...['changes', 'history', 'worktrees', 'branches'].map((view) => [`project git ${view}`, part('git', view)]),
    ['new session with options', `showNewSessionDialog({ projectPath: ${js(run.harbor)} })`],
    ['new session menu of a folder', `document.querySelector('.project-new-btn')?.click()`],
    ['schedule dialog', `showScheduleDialog({ cwd: ${js(run.harbor)} })`],
    ['add folder', 'showAddProjectDialog()'],
    ['grid', 'toggleGridView()'],
    ['saved prompts', `document.getElementById('saved-prompts-btn')?.click()`],
    ['processes', `document.getElementById('process-view-btn')?.click()`],
    ['waiting', `AnswerOutside.open()`],
    ['plan usage', 'PlanUse.open()'],
    ['start box', 'StartBox.open()'], ['start sets', 'StartSets.open()'], ['agents page', COUNT ? `AgentsPage.open('${one.id}')` : '0'],
    ['cloud', 'CloudSessions.open()'], ['a cloud session', 'CloudSessions.startNew()'], ['tidy', 'TidySessions.open()'], ['schedules', 'SchedulesPage.open()'],
    ...(COUNT ? [
      ['the question before a stop', `void confirmAndStopSession('${two.id}')`],
      ['next messages', `NextMessages.open('${one.id}')`], ['message all', 'openMessageAll()'],
      ['files of a session', `openSessionFiles('${one.id}')`], ['work of a session', `openSessionWork('${one.id}')`], ['history of a session', `openSessionHistory('${one.id}')`],
      ['move menu', `void openMoveMenu('${one.id}', 60, 60)`], ['resume with options', `void showResumeSessionDialog(sessionMap.get('${SESSIONS[Math.min(4, COUNT - 1)].id}'))`],
      ['pull request of a session', `PullMake.open({ place: { session: '${one.id}' } })`],
      ['beside a project', `${tab('projects')}; selectProject(${js(project)}, { tab: 'overview' }); openFromRow(sessionMap.get('${one.id}'))`],
      ['delete for good', `void deleteSessionForGood(sessionMap.get('${SESSIONS[Math.min(9, COUNT - 1)].id}'))`],
    ] : []),
    ['several attempts', 'AttemptsStart.open()'], ['new project', 'void showNewProjectDialog()'], ['quick switcher', 'openQuickSwitcher()'],
    ['merge', `GitLand.open({ place: { projectId: ${js(project)}, folderPath: ${js(run.harbor)} }, branch: 'lamp' })`],
    ['menu of a project', `showProjectMenu(findTreeProject(${js(project)}), ${at})`],
    ['tasks of a folder', `showTaskPopover(cachedAllProjects[0], document.getElementById('view-menu-btn'))`],
    ['while away', 'WhileAway.open()'], ['help', 'Help.open()'],
  ];
  return views;
};

/** What happens meanwhile, elsewhere: [name, an expression, what sets it back]. */
const newsOf = (run) => {
  const [one, two, three] = SESSIONS.map(({ id }) => id);
  const type = (id, text) => `window.api.sendInput('${id}', '${text}\\r')`;
  const signal = (id, more) => `applySessionSignal('${id}', { live: true, priorIds: [], ...${JSON.stringify(more)} })`;
  return [
    ['a session asks', type(two, 'ask'), type(two, 'x')],
    ['a second one asks', type(three, 'ask'), type(three, 'x')],
    ['a session works', type(two, 'work'), type(two, 'rest')],
    ['a turn ends', `${type(two, 'work')}; setTimeout(() => ${type(two, 'rest')}, 300)`, ''],
    ['the session on screen works', type(one, 'work'), type(one, 'rest')],
    ['the session on screen asks', type(one, 'ask'), type(one, 'x')],
    ['the limit is told', 'refreshQuotaGauge()', ''],
    ['a new version', `updaterHandler('update-downloaded', { version: '99.0.0' })`, `document.getElementById('update-toast').classList.add('hidden')`],
    ['a line in the status bar', `showCopyNote('Copied.')`, `showCopyNote('')`],
    ['an earlier session starts', `window.api.setSetting('smoke', 1); openSessionHere(sessionMap.get('${SESSIONS[7].id}'), { background: true })`, ''],
    ['a session ends', type(SESSIONS[7].id, 'fail'), ''],
    ...(Number(env('WINDOWS', 1)) > 1 ? [['a session goes to another window', `window.api.listWindows().then((all) => moveSessionTo('${three}', all.find((one) => one.id !== window._getMyWindowId()).id))`, '']] : []),
    ['a next message waits', `window.api.nextMessages('add', '${one}', 'later')`, ''],
    ['a message for later', `window.api.messageAllCreate('wait for me', ['${three}'])`, 'window.api.messageAllCancel(messageAllList[0].id, null)'],
    ['a note about files', `document.querySelectorAll('.sf-note').forEach((el) => { el.hidden = false; el.textContent = '12 files changed'; })`, `document.querySelectorAll('.sf-note').forEach((el) => { el.hidden = true; })`],
  ];
};

/** The page loaded anew, as at a start, once for each answer it waits for. */
async function starts({ page, main, all }) {
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: `(${record})()` });
  const load = async (late) => {
    await main.value(`globalThis.smokeAsked = []; globalThis.smokeLate = ${JSON.stringify(late ? { [late]: MS + 500 } : {})}; 0`);
    await page.send('Page.reload');
    await sleep(MS + 1700);
    for (const one of await page.eval('smokeSteady.take()')) all.push({ view: 'start', late, ...one });
    return [...new Set(await main.value('globalThis.smokeAsked'))];
  };
  const asked = await load(null);
  for (const [i, channel] of asked.entries()) if (i % PARTS === PART - 1) await load(channel);
}

async function news({ page, home, steps, all, run }) {
  for (const [name, open] of steps) {
    for (const [what, act, back] of newsOf(run)) {
      await home();
      await page.eval(`(() => { ${open}; })(); 1`);
      await sleep(450);
      await page.eval('smokeSteady.begin()');
      if (env('HOVER')) {
        const at = await page.eval(`document.querySelector(${JSON.stringify(process.env.LATE_HOVER)})?.getBoundingClientRect().toJSON()`);
        if (at) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x + 20, y: at.y + 8 });
        await sleep(250);
        await page.eval('smokeSteady.begin()');
      }
      try { await page.eval(`(() => { ${act}; })(); 1`); } catch (err) { console.log(`     ! ${what}: ${err.message.split('\n')[0]}`); }
      await sleep(900);
      for (const one of await page.eval('smokeSteady.take()')) all.push({ view: name, late: what, ...one });
      if (back) await page.eval(`(() => { ${back}; })(); 1`).catch(() => {});
      await sleep(100);
    }
  }
}

/** The app with its sessions, some of them open, and a project. count: how many sessions there are. */
async function begin({ app, run, count, size }) {
  const [page] = await app.windows(1);
  const main = await app.main();
  await serve(main);
  await size(page);
  if (count) await openOlder(page);
  else await page.waitFor('the page', 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce', 15000);
  for (const session of SESSIONS.slice(0, Math.min(count, 3)).reverse()) {
    await page.eval(`openSessionHere(sessionMap.get('${session.id}')); 1`);
    await says(page, session.id, 'stand-in ready');
  }
  const made = await page.eval(`window.api.createProject(${JSON.stringify({ name: 'Harbor', folders: [run.harbor, run.pier].map((at) => ({ path: at, mode: 'in-place' })) })})`);
  if (made.error) throw new Error(made.error);
  for (const { id } of SESSIONS.slice(0, Math.min(count, 6))) await page.eval(`window.api.setSessionAssignment('${id}', ${JSON.stringify(made.project.id)}, null)`);
  await page.eval('loadProjects()');
  await page.eval(`(${record})()`);
  /** Back to the session on screen, with nothing over it. */
  const home = async () => {
    await page.eval(`(async () => {
      closeOpenMenus(); closeTaskPopover();
      if (gridViewActive) toggleGridView();
      closeCoveringViews(); document.querySelector('.sidebar-tab[data-tab="sessions"]').click(); hideAllViewers();
      ${count ? `showSession('${SESSIONS[0].id}');` : ''}
      if (document.getElementById('file-panel')?.classList.contains('open')) document.querySelector('.fp-files-btn').click();
    })(); 1`);
    const over = () => page.eval(`[...document.querySelectorAll(KEY_LAYERS + ', [aria-modal="true"], dialog[open]')].filter((el) => el.getClientRects().length).length`);
    for (let i = 0; i < 5 && await over(); i++) { await page.escape(); await sleep(50); }
    if (await over()) await page.eval(`document.querySelectorAll('.modal-overlay, .add-project-overlay, .new-session-overlay, .gg-overlay, .process-view-overlay, .quick-switch-overlay').forEach((el) => el.remove())`);
    await sleep(150);
  };
  return { page, main, home, project: made.project.id };
}

const createApp = (run, out) => new App({
  env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true, extraArgs: ['-r', path.join(__dirname, 'late-answers.js')],
});

async function runChecks(run, out, results) {
  const app = run.app = createApp(run, out);
  const { check } = createChecks({ run, out, results, on: () => ({ app, page: null }) });
  const all = [];
  await check('every view with every answer late', async () => {
    const { page, main, home, project } = await begin({ app, run, count: COUNT, size: (where) => where.send('Emulation.setDeviceMetricsOverride', { width: Math.round(WIDTH / SCALE), height: Math.round(Math.max(600 * SCALE, WIDTH * 0.62) / SCALE), deviceScaleFactor: SCALE, mobile: false }) });
    await home();
    const actions = await page.eval(`switcherActions(${COUNT ? `'${SESSIONS[0].id}'` : 'null'}).filter((one) => one.type === 'action').map((one) => one.key)`);
    const steps = [...viewsOf(run, project),
      ...actions.filter((key) => !SKIP.test(key)).map((key) => [`action ${key}`, `switcherActions(${COUNT ? `'${SESSIONS[0].id}'` : 'null'}).find((one) => one.key === ${JSON.stringify(key)})?.run()`])]
      .filter(([name]) => ONLY.test(name)).filter((_, i) => i % PARTS === PART - 1);
    const once = async (name, open, late) => {
      await home();
      await main.value(`globalThis.smokeAsked = []; globalThis.smokeLate = ${JSON.stringify(late ? { [late]: MS } : {})}; 0`);
      await page.eval('smokeSteady.begin()');
      try { await page.eval(`(() => { ${open}; })(); 1`); } catch (err) { console.log(`     ! ${name}: ${err.message.split('\n')[0]}`); return []; }
      await sleep(late ? MS + 350 : 700);
      for (const one of await page.eval('smokeSteady.take()')) {
        // What the click itself opens takes the place of what was there.
        if (one.after < (late ? MS * 0.6 : 250)) continue;
        all.push({ view: name, late, ...one });
      }
      const asked = [...new Set(await main.value('globalThis.smokeAsked'))];
      await main.value('globalThis.smokeLate = {}; 0');
      return asked;
    };
    if (env('START')) {
      await starts({ page, main, all });
      return;
    }
    if (env('NEWS')) {
      for (let count = 2; count <= Number(env('WINDOWS', 1)); count++) { await page.eval('window.api.newWindow()'); await app.windows(count); }
      await news({ page, main, home, steps, all, run, out });
      return;
    }
    for (const [name, open] of steps) {
      const asked = await once(name, open, null);
      for (const channel of asked) await once(name, open, channel);
      if (env('LOG')) console.log(`     ${name}: ${asked.join(' ')}`);
    }
    main.ws.terminate();
    app.takeErrors().slice(0, 10).forEach((text) => console.log(`     error: ${text.slice(0, 200)}`));
  });
  fs.writeFileSync(path.join(out, 'late-walk.json'), JSON.stringify(all, null, 1));
  const lines = new Map();
  for (const one of all) {
    const key = `${one.view} | ${one.what} \u2192 ${one.now || 'nothing'}`;
    const line = lines.get(key) || { ...one, times: 0, late: new Set() };
    line.times++;
    line.late.add(one.late || 'none');
    lines.set(key, line);
  }
  for (const [key, one] of lines) if (one.now) console.log(`${key} | by ${one.by || 'gone'} size ${one.size || ''} | late: ${[...one.late].slice(0, 3)} | after ${one.after} | ${one.why.slice(0, 2).join('; ')}`);
}

module.exports = { projects: { harbor: 'harbor', pier: 'pier' }, totalMs: 15 * 60 * 1000, fill: (run) => fill(run, COUNT), runChecks, begin, createApp, viewsOf };
