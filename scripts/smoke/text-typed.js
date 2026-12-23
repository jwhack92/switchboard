'use strict';

// A set of its own with `--all`: what somebody typed and did not send or save is still there,
// or was asked about, whatever became of the box, its page, its window and the app.
// Alone: npm run smoke -- --text-typed
//
// The table of all of it: npm run smoke -- --text-typed --table [part of a name]

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { row, openOlder, says, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const gate = { id: 'e1111111-1111-4111-8111-111111111111', title: 'Paint the gate' };
const TEXT = `Mend the harbor wall ${'and look at every stone of it '.repeat(10)}`.slice(0, 299) + '.';
const js = JSON.stringify;

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true });
  fs.writeFileSync(path.join(dir, `${gate.id}.jsonl`), makeTranscript({ sessionId: gate.id, cwd: run.harbor, title: gate.title, startMs: Date.now() - 3600000 }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: run.harbor, env: run.env, stdio: 'pipe' });
  const commit = (name, message) => { fs.writeFileSync(path.join(run.harbor, name), `${name}\n`); git('add', '.'); git('commit', '-q', '-m', message); };
  git('init', '-q', '-b', 'main');
  commit('README.md', 'Open the harbor');
  git('checkout', '-q', '-b', 'pier');
  commit('pier.txt', 'Build the pier');
  git('checkout', '-q', 'main');
  commit('gate.txt', 'Hang the gate');
  fs.writeFileSync(path.join(run.harbor, 'new.txt'), 'new\n'); // without a change there is nothing to commit
}

/** Every place with a field: how it opens, and the field. before: once for a run. */
const FIELDS = [
  { name: 'New session', open: ({ harbor }) => `showNewSessionDialog({ projectPath: ${js(harbor)} })`, at: '.sp-first-message', asks: true },
  { name: 'New session from one field', open: () => `(window.StartBox.open(), document.querySelectorAll('.start-box-text').forEach((el) => el.toggleAttribute('data-now', el === document.activeElement)))`, at: '.start-box-text[data-now]' },
  { name: 'Several attempts', open: ({ harbor }) => `window.AttemptsStart.open({ projectPath: ${js(harbor)} })`, at: '.attempts-text' },
  { name: 'New cloud session', open: ({ harbor }) => `window.CloudSessions.startNew(${js(harbor)})`, at: '#cs-text' },
  { name: 'Next messages', open: () => `window.NextMessages.open('${gate.id}')`, at: '.nm-form .nm-field' },
  { name: 'Next message, edited', needs: `window.api.nextMessages('all').then(async (all) => { if (!all['${gate.id}']?.count) { await window.api.nextMessages('add', '${gate.id}', 'first'); await window.api.nextMessages('pause', '${gate.id}'); } })`, open: () => `window.NextMessages.open('${gate.id}')`, press: '.nm-item [data-action="edit"]', at: '.nm-editing textarea', asks: true },
  { name: 'Message all', open: () => 'openMessageAll()', at: '.message-all-text' },
  { name: 'Saved prompt', open: () => 'window.SavedPrompts.openEditor(null)', press: '.sp-new', at: '.sp-text', asks: true },
  { name: 'Scheduled task', open: ({ harbor }) => `showScheduleDialog({ cwd: ${js(harbor)} })`, at: '#sd-prompt', asks: true },
  { name: 'New todo', open: ({ project }) => `selectProject(${js(project)}, { tab: 'plan' })`, press: '#plan-todo-add', isThere: '.ws-todo-input', at: '.ws-todo-input' },
  { name: 'Commit message', open: ({ project }) => `selectProject(${js(project)}, { tab: 'git' })`, at: '#git-commit-text' },
  { name: 'Merge message', open: ({ harbor, project }) => `window.GitLand.open({ place: { projectId: ${js(project)}, folderPath: ${js(harbor)} }, branches: ['pier'], into: 'main' })`, at: '.gl-message textarea' },
  { name: 'New project', open: () => 'showNewProjectDialog()', at: '#np-name' },
  { name: 'Settings', open: () => `(document.getElementById('settings-viewer').style.display === 'none' && document.getElementById('global-settings-btn').click(), setTimeout(() => window.SettingsFind.reveal('sv-add-dirs'), 100))`, at: '#sv-add-dirs' },
  { name: 'File', open: ({ harbor }) => `(showSession('${gate.id}'), openFileInPanel('${gate.id}', ${js(path.join(harbor, 'README.md'))}))`, at: '#file-panel-viewer .cm-content', isEditor: true },
  { name: 'Search', open: () => '0', at: '#search-input' },
];

const DIALOGS = '.app-dialog, .quit-question';

/** One app at a time, started, ended and killed as often as it takes. */
function createStage(run, out) {
  const stage = { app: null, page: null, project: null };
  const env = run.env;
  stage.start = async () => {
    stage.app = run.app = new App({ env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
    await stage.look(1);
  };
  stage.look = async (count) => {
    stage.page = (await stage.app.windows(count)).at(-1);
    await openOlder(stage.page);
    return stage.page;
  };
  stage.inMain = async (code) => {
    const main = await stage.app.main();
    try {
      const { result, exceptionDetails: thrown } = await main.send('Runtime.evaluate', { returnByValue: true, awaitPromise: true, expression: `(() => { const { app, BrowserWindow } = process.mainModule.require('electron'); ${code} })()` });
      if (thrown) throw new Error(thrown.exception.description);
      return result.value;
    } finally { main.ws.terminate(); }
  };
  const ended = () => waitFor('the app to end', () => stage.app.exit, 20000);
  /** Opens the place and answers what stands in its field. */
  stage.open = async (field) => {
    const { page } = stage;
    if (field.needs) await page.eval(field.needs);
    if (/selectProject/.test(field.open({ harbor: '', project: '' }))) await page.eval(`clickTab('projects')`);
    await page.eval(`${field.open({ harbor: run.harbor, project: stage.project })}, 1`);
    await sleep(150);
    if (field.press) {
      const isThere = field.isThere && await page.eval(`!!document.querySelector(${js(field.isThere)})`);
      if (!isThere) await page.waitFor(field.press, `(() => { const el = document.querySelector(${js(field.press)}); el?.click(); return !!el; })()`);
    }
    await page.waitFor(`the field of "${field.name}"`, `!!document.querySelector(${js(field.at)})?.getClientRects().length`, 15000);
    await sleep(250); // a text that is read or put back
    return stage.value(field);
  };
  stage.value = (field) => stage.page.eval(`(() => { const el = document.querySelector(${js(field.at)}); return el ? el.value ?? (el.cmView || window.fpViewerPanel ? fpViewerPanel.getContent() : el.textContent) : null; })()`);
  stage.type = async (field, text = TEXT) => {
    await stage.page.click(field.at, field.name);
    await stage.page.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
    await stage.page.send('Input.insertText', { text });
    await waitFor(`the text in "${field.name}"`, async () => String(await stage.value(field)).includes(text));
  };
  stage.asked = () => stage.page.eval(`document.querySelector(${js(DIALOGS)})?.textContent.trim().slice(0, 200) || ''`);
  /** Takes the box away as a view that is left, not as a text that is thrown away. */
  stage.leave = async ({ asks }) => { if (asks) await stage.reload(); else { await stage.page.escape(); await sleep(100); } };
  stage.reload = async () => {
    await stage.page.eval('window.beforeReload = true');
    await stage.page.send('Page.reload');
    await stage.page.waitFor('the new page', 'typeof openSessions !== "undefined" && !window.beforeReload && document.readyState === "complete"', 15000);
    await openOlder(stage.page);
  };
  /** The button of the title bar, with another window that stays. Answers what was asked first. */
  stage.closeWindow = async () => {
    const own = stage.page;
    const before = stage.app.pages.length;
    if (before < 2) {
      const id = await own.eval('window._getMyWindowId()');
      await own.eval('window.api.newWindow()');
      await stage.app.windows(2);
      stage.page = own;
      await stage.inMain(`BrowserWindow.fromId(${id}).close()`);
    }
    await sleep(700);
    const asked = own.closed ? '' : await own.eval(`document.querySelector(${js(DIALOGS)})?.textContent.trim().slice(0, 200) || ''`).catch(() => '');
    if (asked) return asked;
    await stage.app.closeWindow(own);
    await stage.look(1);
    return '';
  };
  /** Quits, and says yes to what is asked. Answers the question. */
  stage.quit = async () => {
    await stage.inMain('setImmediate(() => app.quit())');
    await sleep(900);
    let asked = '';
    if (!stage.app.exit) {
      asked = await stage.asked().catch(() => '');
      if (asked) await stage.page.eval(`document.querySelector('.quit-question .app-dialog-danger, .quit-question .add-project-add-btn').click()`).catch(() => {});
    }
    await ended();
    await stage.start();
    return asked;
  };
  stage.kill = async (afterMs = 1000) => {
    await sleep(afterMs);
    await stage.app.kill();
    await stage.start();
  };
  return stage;
}

async function setStage(stage, run) {
  await stage.start();
  stage.project = await stage.page.eval(`window.api.createProject(${js({ name: 'Harbor', folders: [{ path: run.harbor, mode: 'in-place' }] })}).then((made) => made.project?.id || Promise.reject(new Error(made.error)))`);
  await stage.page.eval('loadProjects()');
  await stage.page.click(`${row(gate)} .session-summary`, gate.title);
  await says(stage.page, gate.id, 'stand-in ready');
}

/** What becomes of the text, one line for each place. */
async function table(run, out, results, wanted) {
  const stage = createStage(run, out);
  await setStage(stage, run);
  const WAYS = {
    async escape() { await stage.page.escape(); await sleep(250); return stage.asked(); },
    async beside() { for (const type of ['mousePressed', 'mouseReleased']) await stage.page.send('Input.dispatchMouseEvent', { type, x: 4, y: 300, button: 'left', clickCount: 1 }); await sleep(250); return stage.asked(); },
    async view() { await stage.page.eval(`clickTab('stats'), 1`); await sleep(250); return stage.asked(); },
    async reload() { await stage.reload(); return ''; },
    async shortcut() { await stage.page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 }); await sleep(250); if (await stage.page.eval('!!document.querySelector(".quick-switch")')) await stage.page.escape(); await sleep(150); return stage.asked(); },
    async ended() { await stage.page.eval(`stopSessionPlain('${gate.id}').catch(() => {}), 1`); await sleep(1500); await stage.page.eval(`openSession(sessionMap.get('${gate.id}')), 1`); await sleep(800); return stage.asked(); },
    async folder() { fs.renameSync(run.harbor, `${run.harbor}-away`); await sleep(500); await stage.reload(); fs.renameSync(`${run.harbor}-away`, run.harbor); await sleep(300); await stage.reload(); return ''; },
    window: () => stage.closeWindow(),
    quit: () => stage.quit(),
    async kill() { await stage.kill(); return ''; },
  };
  for (const field of FIELDS.filter(({ name }) => !wanted || wanted.split(',').some((part) => name.toLowerCase().startsWith(part.toLowerCase())))) {
    const found = [];
    for (const [way, go] of Object.entries(WAYS)) {
      let end;
      try {
        await stage.open(field);
        await stage.type(field);
        const asked = await go();
        if (asked) end = `asked (${asked.slice(0, 90)})`;
        if (!asked || way === 'quit') {
          const now = await stage.open(field);
          end = `${asked ? 'asked, then ' : ''}${String(now).includes(TEXT) ? 'kept' : `LOST${now ? ` (${String(now).slice(0, 20)})` : ''}`}`;
        }
      } catch (err) { end = `? ${err.message.slice(0, 140)}`; }
      found.push(`${way}: ${end}`);
      // The next way begins with nothing: no box, no draft.
      if (stage.app.exit) await stage.start();
      await stage.page.eval(`localStorage.clear(), sessionStorage.clear(), 1`).catch(() => {});
      await stage.app.pages.filter((one) => one !== stage.page).reduce((last, one) => last.then(() => stage.app.closeWindow(one)), Promise.resolve());
      await stage.reload();
      await stage.page.eval(`localStorage.clear(), sessionStorage.clear(), 1`);
      await stage.reload();
    }
    stage.app.takeErrors();
    results.push({ name: field.name, outcome: 'PASS' });
    console.log(`TABLE ${field.name}\n      ${found.join('\n      ')}`);
  }
}

/** Of these the text is there again after everything. Search is not among them. */
// Without git merge-tree --write-tree (Git 2.38) the app cannot say whether two branches fit, and offers no message for them.
const [gitMajor, gitMinor] = /(\d+)\.(\d+)/.exec(execFileSync('git', ['--version'], { encoding: 'utf8' })).slice(1).map(Number);
const HAS_NO_FIELD = ['Search', 'New project', ...(gitMajor === 2 && gitMinor < 38 ? ['Merge message'] : [])];
const KEPT = FIELDS.filter(({ name }) => !HAS_NO_FIELD.includes(name));

async function runChecks(run, out, results) {
  const at = process.argv.indexOf('--table');
  if (at > 0) { await table(run, out, results, process.argv[at + 1]); return; }
  const stage = createStage(run, out);
  const { check, picture } = createChecks({ run, out, results, on: () => stage });
  const { inMain } = stage;
  const textOf = (field) => `${field.name}: ${TEXT}`;
  /** The app says that it was ended, which is no fault here. */
  const forgetKill = () => stage.page.eval('window.api.getMainFaults().then((list) => list.filter((one) => one.kind === "last-run").forEach((one) => window.api.clearMainFault(one.id)))');
  /** Every place has its text, or says what it has. */
  const allThere = async (when) => {
    const wrong = [];
    for (const field of KEPT) {
      const now = String(await stage.open(field));
      if (!now.includes(textOf(field))) wrong.push(`${field.name}: ${now.slice(0, 40) || 'nothing'}`);
      await stage.leave(field);
    }
    if (wrong.length) throw new Error(`${when}, not there: ${wrong.join(' | ')}`);
  };

  await check('a project and a session are there', () => setStage(stage, run));
  if (results.at(-1).outcome !== 'PASS') return;

  await check(`300 letters typed at ${KEPT.length} places are there after a reload`, async () => {
    for (const field of KEPT) {
      await stage.open(field);
      await stage.type(field, textOf(field));
      // Not by Escape: that asks at some of them, and "Discard" is what throws a text away.
      if (field.name === 'Saved prompt') await picture();
      await stage.leave(field);
    }
    await stage.reload();
    await allThere('after a reload');
  });

  await check('and after the app was killed', async () => {
    const commit = KEPT.find(({ name }) => name === 'Commit message');
    await stage.open(commit);
    await stage.type(commit, `${textOf(commit)} And the gate.`);
    await sleep(1500); // Chromium by itself writes it after five seconds
    await stage.app.kill();
    await stage.start();
    await forgetKill();
    const now = await stage.open(commit);
    if (!now.endsWith('And the gate.')) throw new Error(`the last words of the commit message are gone: ${now.slice(-40)}`);
    await allThere('after a kill');
  });

  await check('and in the window that is left when theirs was closed', async () => {
    const own = stage.page;
    const id = await own.eval('window._getMyWindowId()');
    await own.eval('window.api.newWindow()');
    const other = (await stage.app.windows(2)).find((one) => one !== own);
    await openOlder(other);
    await other.eval('window.StartBox.open()');
    await other.waitFor('its field', `document.activeElement?.matches('.start-box-text')`);
    if (await other.eval('document.activeElement.value')) throw new Error('it has the text of a window that is still there');
    await other.escape();
    await inMain(`BrowserWindow.fromId(${id}).close()`);
    await stage.app.closeWindow(own);
    stage.page = other;
    await allThere('after its window was closed');
  });

  await check('a quit asks about none of it, and it is there at the next start', async () => {
    await stage.open(KEPT[0]);
    const asked = await stage.quit();
    if (asked) throw new Error(`it asked: ${asked}`);
    await allThere('after a quit');
  });

  await check('what was thrown away or used does not come back', async () => {
    const { page } = stage;
    await stage.open(KEPT[0]);
    await page.escape();
    await page.waitFor('the question', `!!document.querySelector('.app-dialog')`);
    await picture();
    await sleep(400);
    await page.sayYes();
    await page.waitFor('the dialog to close', `!document.querySelector('.new-session-dialog')`);
    const prompt = KEPT.find(({ name }) => name === 'Next messages');
    await stage.open(prompt);
    await page.click('.nm-foot .new-session-start-btn', 'Add');
    await page.waitFor('it in the list', `[...document.querySelectorAll('.nm-text')].some((one) => one.textContent.includes(${js(textOf(prompt))}))`);
    await stage.leave(prompt);
    await sleep(1500);
    await stage.app.kill();
    await stage.start();
    await forgetKill();
    for (const field of [KEPT[0], prompt]) {
      const now = await stage.open(field);
      if (now) throw new Error(`${field.name} has ${now.slice(0, 60)}`);
      await stage.leave(field);
    }
  });

  await check('a text that was sent is gone, also when the app is killed at that moment or the box is closed', async () => {
    const field = KEPT.find(({ name }) => name === 'Next messages');
    const add = (more = '') => stage.page.eval(`document.querySelector('.nm-foot .new-session-start-btn').click()${more}`);
    const isListed = (text) => `[...document.querySelectorAll('.nm-text')].some((one) => one.textContent === ${js(text)})`;
    await stage.open(field);
    await stage.type(field, 'Paint it blue');
    await add(`, document.querySelector('.nm-foot .new-session-cancel-btn').click()`);
    await sleep(500);
    let now = await stage.open(field);
    if (now) throw new Error(`after the box was closed it has: ${now}`);
    await stage.page.waitFor('it in the list', isListed('Paint it blue'));
    await stage.type(field, 'Paint it green');
    await sleep(1200);
    await add();
    await stage.page.waitFor('it in the list', isListed('Paint it green'));
    await sleep(50);
    await stage.app.kill();
    await stage.start();
    await forgetKill();
    now = await stage.open(field);
    if (now) throw new Error(`after the kill it has: ${now}`);
    await stage.leave(field);
  });

  await check('a file that was edited is there after a kill one second after the last key', async () => {
    const field = KEPT.find(({ name }) => name === 'File');
    await stage.open(field);
    await stage.type(field, 'The last words');
    await stage.kill(1000);
    await forgetKill();
    const now = await stage.open(field);
    if (!now.includes('The last words')) throw new Error(`it has: ${now.slice(0, 40)}`);
  });

  await check('a field with a text from before says so, and a second quick Enter does not send it', async () => {
    const { page } = stage;
    const field = KEPT.find(({ name }) => name === 'New session from one field');
    const rows = `document.querySelectorAll('.session-item').length`;
    await stage.open(field);
    await stage.type(field, 'Read this first');
    await page.escape();
    await stage.reload();
    const before = await page.eval(rows);
    await page.eval('window.StartBox.open(), 1');
    await page.enter();
    await page.waitFor('the line', `document.querySelector('.start-box-text:focus')?.parentElement.querySelector('.typed-kept')?.textContent === 'You typed this before and did not send it.'`);
    await picture();
    await sleep(700);
    if (await page.eval(`document.activeElement.value`) !== 'Read this first' || await page.eval(rows) !== before) throw new Error('it was sent');
    await page.send('Input.insertText', { text: '.' });
    await page.waitFor('the line to go', `!document.activeElement.parentElement.querySelector('.typed-kept')`);
    await page.escape();
  });

  await check('two windows that ask at the same time do not both get what a closed one left', async () => {
    await stage.page.eval('window.api.newWindow()');
    const pages = [...await stage.app.windows(2)];
    await stage.page.eval(`(() => { for (let i = 0; i < 100; i++) localStorage.setItem('typed|gone|smoke' + i, JSON.stringify({ at: Date.now(), value: 'x' })); })()`);
    await pages.find((one) => one !== stage.page).waitFor('the texts', `!!localStorage.getItem('typed|gone|smoke99') && typeof TypedDrafts !== 'undefined'`);
    const at = await stage.page.eval('Date.now() + 300');
    const got = await Promise.all(pages.map((page) => page.eval(`(() => { while (Date.now() < ${at}); return Array.from({ length: 100 }, (_, i) => i).filter((i) => TypedDrafts.take('smoke' + i)); })()`)));
    const both = got[0].filter((i) => got[1].includes(i));
    if (both.length || got.flat().length !== 100) throw new Error(`${got[0].length} and ${got[1].length} of 100, ${both.length} of them twice`);
    for (const page of pages) await page.eval(`(() => { for (let i = 0; i < 100; i++) TypedDrafts.drop('smoke' + i); })()`);
    await stage.app.closeWindow(pages.find((one) => one !== stage.page));
  });

  await check('the values for a saved prompt and an unfinished project are not lost by Escape', async () => {
    const { page } = stage;
    await page.eval(`window.api.savedPrompts('save', { name: 'Asks', text: 'look at {?Which wall?}', projectPath: null })`);
    const ask = async () => {
      await page.eval(`window.SavedPrompts.startSession({ projectPath: ${js(run.harbor)} })`);
      await page.waitFor('the prompt', `!!document.querySelector('#sp-row-0')`);
      await page.click('#sp-row-0', 'the prompt');
      await page.waitFor('its question', `!!document.querySelector('.sp-form input')`);
      return page.eval(`document.querySelector('.sp-form input').value`);
    };
    await ask();
    await page.fill('.sp-form input', TEXT, 'the value');
    await page.escape();
    await page.escape();
    await page.waitFor('the list to close', `!document.querySelector('.sp-list')`);
    if (await ask() !== TEXT) throw new Error('the value is gone');
    await page.escape();
    await page.escape();
    await page.eval('showNewProjectDialog(), 1');
    await page.waitFor('the dialog', `!!document.querySelector('.np-dialog')`);
    await page.escape();
    await page.waitFor('it to close, as nothing was typed', `!document.querySelector('.np-dialog')`);
    await page.eval('showNewProjectDialog(), 1');
    await page.fill('#np-name', 'A new pier', 'the name');
    await page.escape();
    await page.waitFor('the question', `document.querySelector('.app-dialog')?.textContent.includes('Close without making the project?')`);
    await picture();
    await sleep(400);
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('.app-dialog')`);
    if (await page.eval(`document.querySelector('#np-name').value`) !== 'A new pier') throw new Error('the name is gone');
    await stage.reload();
  });

  await check('a password is not on the disk, and the quit names it', async () => {
    const { page } = stage;
    const field = KEPT.find(({ name }) => name === 'New session from one field');
    await stage.open(field);
    await stage.type(field, 'log in');
    // Letter by letter: what is taken out of the store again stays in its files.
    for (const letter of ' with password: swordfish42') { await page.send('Input.insertText', { text: letter }); await sleep(30); }
    await sleep(1500);
    await stage.reload();
    await sleep(1500);
    const data = await inMain('return app.getPath("sessionData")');
    // Both stores of a page are files.
    // LOCK is always empty, and Windows lets nobody read it while the app runs.
    const files = [path.join(data, 'Local Storage', 'leveldb'), path.join(data, 'Session Storage')].flatMap((dir) => fs.readdirSync(dir).filter((name) => name !== 'LOCK').map((name) => path.join(dir, name)));
    const whereIs = (word) => files.filter((file) => { const bytes = fs.readFileSync(file); return [bytes.toString('latin1'), bytes.toString('utf16le'), bytes.subarray(1).toString('utf16le')].some((text) => text.includes(word)); });
    if (!whereIs('Mend the harbor wall').length) throw new Error('the other texts are not found there, so this proves nothing');
    const found = whereIs('swordf');
    if (found.length) throw new Error(`it is in ${found.join(' and ')}`);
    if (await stage.open(field) !== 'log in with password: swordfish42') throw new Error('a reload lost it');
    await inMain('setImmediate(() => app.quit())');
    const list = await page.waitFor('the question', `document.querySelector('.quit-question-list')?.textContent`);
    if (list !== 'Text not saved: a text with what looks like a password') throw new Error(`it names: ${list}`);
    await picture();
    await sleep(400);
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('.quit-question')`);
    await page.escape(); // the field too: the next check types into a session
  });

  await check('text at the prompt of a session is named before the session is stopped, and before a quit', async () => {
    const { page } = stage;
    await page.eval(`showSession('${gate.id}'), 1`);
    if (!await page.eval(`window._openSessions.has('${gate.id}')`)) await page.click(`${row(gate)} .session-summary`, gate.title);
    await says(page, gate.id, 'stand-in ready');
    await page.eval(`showSession('${gate.id}'), 1`);
    await page.typeLine('box');
    await sleep(500);
    await page.send('Input.insertText', { text: 'mend the wall' });
    await page.waitFor('the text to count', `window.UnsentText.holds('${gate.id}')`);
    await page.click('#terminal-stop-btn', 'the Stop button');
    await page.waitFor('the question', `document.querySelector('.app-dialog')?.textContent.includes('The text at its prompt is lost.')`);
    await picture();
    await sleep(400);
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('.app-dialog')`);
    await inMain('setImmediate(() => app.quit())');
    await page.waitFor('the question before a quit', `document.querySelector('.quit-question-list')?.textContent.includes('has text at its prompt that was not sent')`);
    await sleep(400);
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('.quit-question')`);
  });
}

module.exports = { projects: { harbor: 'harbor' }, totalMs: 8 * 60 * 1000, fill, runChecks };
