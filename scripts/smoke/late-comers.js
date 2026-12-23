'use strict';

// A set of its own with `--all`: what comes late, from Git, the disk or the network, or because a
// session does something, never puts another button under the pointer (steady.js records it).
// Alone: npm run smoke -- --late-comers
// Every view with every answer late, to look for more of them: late-walk.js.

const { sleep } = require('./app');
const { shown, createChecks } = require('./checks');
const { fill, SESSIONS } = require('./late-harbor');
const { begin, createApp, viewsOf } = require('./late-walk');
const { checkBarRoom } = require('./bar-room');

/** The width of the window, and its scale. */
const SIZES = [[800, 1], [1024, 1], [1280, 1.5], [1920, 1], [2560, 2]];
/** A click that was meant for something else must never do one of these. */
const HARM = /#terminal-stop-btn|#update-restart-btn|#stop-tasks-btn|#git-commit-btn|process-view-end|\u201c(?:Stop|Restart|End|Delete|Discard|Remove|Archive|Dismiss|Send|Commit|Amend|Merge|Push|Pull|Undo|Clean|Continue all|Yes)\b/;
/** The views that ask main for something and have buttons that do harm. The others: late-walk.js. */
const LOOKED_AT = /^(another session|message history|a file beside|files beside|a plan|a note|project (?:overview|files|git)|grid|processes|waiting|plan usage|start sets|tidy|schedules|while away|cloud$|files of|work of|next messages|message all|pull request|merge|several|beside a project)/;
/** The slowest answer of a view. */
const LATE_MS = 700;

async function runChecks(run, out, results) {
  const app = run.app = createApp(run, out);
  let page = null, main = null, home = null, project = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const [one, two, three] = SESSIONS.map(({ id }) => id);
  const js = JSON.stringify;
  const size = ([width, scale], where = page) => where.send('Emulation.setDeviceMetricsOverride', { width: Math.round(width / scale), height: Math.round(1000 / scale), deviceScaleFactor: scale, mobile: false });
  const type = (id, text) => page.eval(`window.api.sendInput('${id}', ${js(`${text}\r`)}); 1`);
  const state = (id, is) => page.waitFor(`"${is}" of the session`, `stateForId('${id}').state === '${is}'`);
  const pointer = (x, y) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });

  /** What was put under the pointer while act ran, of the things that match. */
  async function moves(what, act, matching = /./, ms = 250) {
    await sleep(350); // the recorder takes the place of all there is
    await page.waitFor('the recorder to see the buttons', 'smokeSteady.count() > 5');
    await page.eval('smokeSteady.begin()');
    await act();
    await sleep(ms);
    return (await page.eval('smokeSteady.take()')).filter((move) => move.now && matching.test(`${move.what} ${move.now}`))
      .map((move) => `${what}: ${move.what} is ${move.now} now, by ${move.by || 'its end'} (${move.why.slice(0, 2).join(', ')})`);
  }
  const none = (found) => { if (found.length) throw new Error(`${found.length} moved: ${found.slice(0, 6).join('; ')}`); };

  await check('the sessions are open, and the recorder sees a button go', async () => {
    ({ page, main, home, project } = await begin({ app, run, count: SESSIONS.length, size: (where) => size([1280, 1], where) }));
    await home();
    const found = await moves('a line over the list', () => page.eval(`{ const line = document.createElement('div'); line.id = 'smoke-line'; line.style.height = '40px'; sidebarContent.before(line); }`));
    if (!found.length) throw new Error('it saw nothing');
    await page.eval(`document.getElementById('smoke-line').remove()`);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('in the status bar a session that waits, a new version, a note and "Kept awake" take no place from a button', async () => {
    const found = [];
    for (const at of SIZES) {
      await size(at);
      const bar = async (what, act) => found.push(...await moves(`${what}, ${at[0]} at ${at[1] * 100} percent`, act, /./));
      await bar('a session waits', () => page.eval(`AnswerOutside.waitingChanged(['${two}'])`));
      await bar('a new version', () => page.eval(`localStorage.removeItem('update-dismissed'); updaterHandler('update-downloaded', { version: '99.0.0' })`));
      if (!await page.eval(`(${shown('#update-restart-btn')}) && (${shown('#waiting-count-btn')})`)) throw new Error('the notice and the count are not both there');
      if (at[0] === 1024) await picture();
      await bar('none waits any more', () => page.eval('AnswerOutside.waitingChanged([])'));
      await bar('one waits again', () => page.eval(`AnswerOutside.waitingChanged(['${two}'])`));
      await bar('Kept awake', () => page.eval(`document.getElementById('keep-awake-btn').hidden = false`));
      await page.eval(`document.getElementById('update-toast').classList.add('hidden'); document.getElementById('keep-awake-btn').hidden = true; AnswerOutside.waitingChanged([])`);
      await bar('a note', () => page.eval(`showStatusNote({ key: 'smoke', text: 'The boat is in.', action: { label: 'Undo', run() {} } })`));
      await page.eval(`clearStatusNote('smoke')`);
    }
    none(found);
  });

  await check('in the status bar a name is there whole or not at all, by the room there is', () => checkBarRoom({ page, picture }));

  await check('Stop, Changed files and Files stay where they are, whatever comes into the header', async () => {
    const found = [];
    const note = (on) => page.eval(`document.querySelectorAll('.sf-note').forEach((el) => { el.hidden = !${on}; el.querySelectorAll('span').forEach((part, i) => { part.textContent = ['12 files changed in this turn', '12 changed', '12 files'][i]; }); })`);
    // As main tells of them (next-messages.js).
    const next = (count) => main.eval(`process.mainModule.require('electron').BrowserWindow.getAllWindows().forEach((win) => win.webContents.send('next-messages-changed', { id: '${one}', count: ${count}, paused: false, why: '' }))`);
    for (const at of SIZES) {
      await size(at);
      await page.eval(`showSession('${one}')`);
      const header = async (what, act) => found.push(...await moves(`${what}, ${at[0]} at ${at[1] * 100} percent`, act, /^(#terminal-stop-btn|#session-files-btn|\.fp-toolbar-btn)|#terminal-stop-btn/));
      await header('notes about files', () => note(true));
      if (at[0] === 1024) await picture();
      await header('they go', () => note(false));
      await header('a message waits', () => next(1));
      if (!await page.eval(shown('#next-messages-btn')) && at[0] / at[1] >= 1024) throw new Error('the message is not in the header');
      await header('it was sent', () => next(0));
    }
    none(found);
  });

  await check('Commit stays where it is when a session begins and ends a turn in the folder', async () => {
    const found = [];
    for (const at of [[1024, 1], [1920, 1]]) {
      await size(at);
      await page.eval(`document.querySelector('.sidebar-tab[data-tab="projects"]').click(); setProjectGitView(${js(project)}, 'changes'); selectProject(${js(project)}, { tab: 'git' }); 1`);
      await page.waitFor('the box for a commit', shown('#git-commit-btn'), 15000);
      await page.waitFor('the last commit', shown('#git-commit-amend'));
      const commit = /git-commit|gd-btn/;
      found.push(...await moves(`a turn begins at ${at[0]}`, async () => { await type(two, 'work'); await state(two, 'running'); }, commit));
      await page.waitFor('who works here', `document.querySelector('.gd-commit-sessions').textContent.includes('Mend the wall')`);
      if (at[0] === 1024) await picture();
      found.push(...await moves(`it ends at ${at[0]}`, async () => { await type(two, 'rest'); await page.waitFor('nobody to work here', `!document.querySelector('.gd-commit-sessions').textContent`); }, commit));
    }
    none(found);
  });

  await check('the sessions of a project keep their places under the pointer, and are put in order when it leaves', async () => {
    await size([1280, 1]);
    await page.eval(`document.querySelector('.sidebar-tab[data-tab="projects"]').click(); 1`);
    for (const [name, list, open] of [
      ['the page of the project', '.tcard', `selectProject(${js(project)}, { tab: 'overview' })`],
      ['the list beside a session', '.pane-scroll', `openFromRow(sessionMap.get('${one}'))`],
    ]) {
      await page.eval(`${open}; 1`);
      const order = () => page.eval(`[...document.querySelectorAll('${list} .pane-session')].map((el) => el.dataset.sessionId).join()`);
      await page.waitFor(name, `document.querySelectorAll('${list} .pane-session').length >= 3`);
      await pointer(5, 5);
      await sleep(300);
      const before = await order();
      const last = before.split(',').filter((id) => [two, three].includes(id)).at(-1);
      const at = await page.eval(`document.querySelector('${list} .pane-session').getBoundingClientRect().toJSON()`);
      await pointer(at.x + 30, at.y + 10);
      await page.waitFor('the pointer on the list', `document.querySelector('${list}').matches(':hover')`);
      none(await moves(name, async () => { await type(last, 'ask'); await state(last, 'attention'); }, /pane-/, 1200));
      if (await order() !== before) throw new Error(`${name}: the rows changed under the pointer`);
      await picture();
      await pointer(5, 5);
      await page.waitFor(`${name} to be put in order`, `[...document.querySelectorAll('${list} .pane-session')].map((el) => el.dataset.sessionId).join() !== ${js(before)}`);
      await type(last, 'x');
      await state(last, 'idle').catch(() => {}); // or not read yet
    }
  });

  await check('the rows of the process view do not change places for a reading that is older than theirs', async () => {
    await home();
    await main.value(`globalThis.smokeLate = { 'process-view-watch': 2500 }; 0`);
    await page.click('#process-view-btn', 'Processes');
    await page.waitFor('the rows', `document.querySelectorAll('.process-view-end').length === 3`, 15000);
    // Without a pointer on them the rows go by what each session uses, with every reading.
    const row = await page.eval(`document.querySelector('.process-view-end').getBoundingClientRect().toJSON()`);
    await pointer(row.x - 40, row.y + 5);
    none(await moves('the answer comes', () => sleep(2500), /process-view/));
    await picture();
    await main.value('globalThis.smokeLate = {}; 0');
    await page.escape();
  });

  await check('in no view does a late answer put something that ends, deletes or sends under the pointer', async () => {
    const found = []; // the processes have the check above, with the pointer on their rows
    for (const [i, at] of [[1024, 1], [1920, 1]].entries()) {
      await size(at);
      const views = viewsOf(run, project).filter(([name]) => LOOKED_AT.test(name) && name !== 'processes').filter((_, n) => n % 2 === i);
      if (views.length < 10) throw new Error(`only ${views.length} views`);
      for (const [name, open] of views) {
        await home();
        // Each answer has a time of its own, by its name.
        await main.value(`globalThis.smokeLate = new Proxy({}, { get: (_, channel) => 300 + [...String(channel)].reduce((sum, ch) => (sum * 31 + ch.charCodeAt(0)) % ${LATE_MS - 300}, 7) }); 0`);
        await page.eval('smokeSteady.begin()');
        await page.eval(`(() => { ${open}; })(); 1`);
        await sleep(LATE_MS + 150);
        const moved = (await page.eval('smokeSteady.take()')).filter((move) => move.after > 250 && move.now && HARM.test(move.now));
        found.push(...moved.map((move) => `${name} at ${at[0]}: ${move.what} is ${move.now} now (${move.why.slice(0, 2).join(', ')})`));
        await main.value('globalThis.smokeLate = {}; 0');
      }
    }
    none(found);
  });
  main.ws.terminate();
}

module.exports = { projects: { harbor: 'harbor', pier: 'pier' }, totalMs: 4 * 60 * 1000, fill: (run) => fill(run), runChecks };
