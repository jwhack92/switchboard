'use strict';

// A set of its own with `--all`: two windows side by side. What one changes, the other
// shows at once, and what is typed or chosen there stays.
// Alone: npm run smoke -- --two-windows

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor, sleep } = require('./app');
const { row, viewMessages, openOlder, newWindow, says, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const gate = { id: 'e1111111-1111-4111-8111-111111111111', title: 'Paint the gate' };

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in keeps its status there
  fs.writeFileSync(path.join(dir, `${gate.id}.jsonl`), makeTranscript({ sessionId: gate.id, cwd: run.harbor, title: gate.title, startMs: Date.now() - 3600000 }));
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  let other = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page: other || page }) });
  const id = JSON.stringify(gate.id);

  await check('two windows open', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true });
    [page] = await app.windows(1);
    await openOlder(page);
    await newWindow(page);
    other = (await app.windows(2)).find((one) => one !== page);
    await openOlder(other);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('labels that two windows change at a time are all kept', async () => {
    await page.eval(`window.api.setSessionLabels(${id}, ['old'])`);
    const has = (list) => `(sessionMap.get(${id})?.labels || []).join() === ${JSON.stringify(list)}`;
    await other.waitFor('the label', has('old'));
    await other.eval(`SessionLabels.open(sessionMap.get(${id}))`);
    await other.send('Input.insertText', { text: 'old, mine' });
    await page.eval(`window.api.setSessionLabels(${id}, ['theirs'])`);
    await other.waitFor('the change of the first window', has('theirs'));
    await other.enter();
    for (const one of [page, other]) await one.waitFor('both labels, and not the one that was taken off', has('mine,theirs'));
  });

  await check('a closed window that is opened and closed again before its page was there keeps its session and its place', async () => {
    const main = await app.main();
    const inMain = async (code) => {
      const { result, exceptionDetails: thrown } = await main.send('Runtime.evaluate', { returnByValue: true, expression: `(() => { const { app, BrowserWindow } = process.mainModule.require('electron'); ${code} })()` });
      if (thrown) throw new Error(thrown.exception.description);
      return result.value;
    };
    try {
      await other.click(`${row(gate)} .session-summary`, 'the row');
      await says(other, gate.id, 'stand-in ready');
      const place = { x: 60, y: 40, width: 900, height: 600 };
      await inMain(`BrowserWindow.getAllWindows().sort((a, b) => b.id - a.id)[0].setBounds(${JSON.stringify(place)})`);
      await sleep(300);
      const { x, y, width, height } = await inMain(`const { ...one } = BrowserWindow.getAllWindows().sort((a, b) => b.id - a.id)[0].getBounds(); return one;`);
      // From the main process, as the button of the title bar does it: Page.close skips the 'close' event, and with it the place.
      await inMain('BrowserWindow.getAllWindows().sort((a, b) => b.id - a.id)[0].close()');
      await app.closeWindow(other);
      other = null;
      const count = (n) => page.waitFor(`${n} session(s) to have back`, `window.api.closedWindowSessions().then((found) => found === ${n})`);
      await count(1);
      await inMain(`app.once('browser-window-created', (_event, win) => setImmediate(() => win.close()))`);
      await page.eval('window.api.reopenClosedWindow()');
      await count(1);
      await page.eval('window.api.reopenClosedWindow()');
      other = (await app.windows(2)).find((one) => one !== page);
      await other.waitFor('the session on its screen', `activeSessionId === ${id} && openSessions.has(${id})`, 15000);
      await says(other, gate.id, 'stand-in ready');
      const now = await inMain(`const { ...one } = BrowserWindow.getAllWindows().sort((a, b) => b.id - a.id)[0].getBounds(); return one;`);
      if (JSON.stringify([now.x, now.y, now.width, now.height]) !== JSON.stringify([x, y, width, height])) throw new Error(`it is at ${JSON.stringify(now)}, and was at ${JSON.stringify([x, y, width, height])}`);
      await picture();
      await page.eval(`window.api.stopSession(${id}, { wait: true })`);
      await openOlder(other);
    } finally { main.ws.terminate(); }
  });

  await check('a next message that another window has changed is not written over', async () => {
    await page.click(`${row(gate)} .session-summary`, 'the row');
    await says(page, gate.id, 'stand-in ready');
    await page.eval(`window.api.nextMessages('pause', ${id}).then(() => window.api.nextMessages('add', ${id}, 'first words'))`);
    await other.eval(`NextMessages.open(${id})`);
    await other.click('.nm-item [data-action="edit"]', 'Edit');
    await other.fill('.nm-editing textarea', 'my words', 'the message');
    const text = `window.api.nextMessages('list', ${id}).then(({ items }) => items[0].text)`;
    await page.eval(`window.api.nextMessages('list', ${id}).then(({ items }) => window.api.nextMessages('edit', ${id}, items[0].id, 'their words'))`);
    await other.key('Enter', { keyCode: 13, modifiers: 2 });
    await other.waitFor('why it is not saved', `document.querySelector('.nm-problem').textContent.includes('another window')`);
    if (await page.eval(text) !== 'their words') throw new Error('it was written over');
    if (await other.eval(`document.querySelector('.nm-editing textarea').value`) !== 'my words') throw new Error('what was typed is gone');
    await picture();
    await other.eval(`document.querySelector('.nm-editing').remove(); 1`);
    await page.eval(`window.api.nextMessages('list', ${id}).then(({ items }) => window.api.nextMessages('remove', ${id}, items[0].id))`);
    await other.eval('location.reload()').catch(() => {});
    await sleep(1000);
    await openOlder(other);
  });

  await check('the message for after a limit is kept as it is typed while the page is drawn again, and follows another window when nobody types', async () => {
    await page.typeLine('box');
    await page.waitFor('its input box', `window.PromptScreen.promptBox(handoffScreenRead(${id})) === ''`);
    await page.typeLine('limit');
    await other.waitFor('the session to have stopped', `!!sessionSignals.get(${id})?.limit`, 15000);
    await other.eval('PlanUse.open()');
    await other.fill('.pu-words', 'go on please', 'the message');
    const redraw = async (change) => {
      await other.eval(`document.querySelector('.pu-words').dataset.old = 'yes'`);
      await page.eval(change);
      await other.waitFor('the page to be drawn again', `document.querySelector('.pu-words').dataset.old !== 'yes'`);
    };
    await redraw('window.api.planUseHideHint(null)');
    await other.key('Tab', { keyCode: 9 });
    await page.waitFor('the message to be saved', `window.api.planUse().then(({ words }) => words === 'go on please')`);
    await other.click('.pu-words', 'the message');
    await redraw(`window.api.planUseWords('their words')`);
    await other.waitFor('the message of the first window', `document.querySelector('.pu-words').value === 'their words'`);
    await picture();
    await other.escape();
    await page.eval('window.api.afterLimitDismiss()');
  });

  await check('the note of a bookmark that another window changes or removes: what is typed is not lost', async () => {
    await viewMessages(other, gate);
    await other.waitFor('its messages', `!!document.querySelector('#jsonl-viewer-body .jsonl-mark')`);
    await other.eval(`(() => { const button = document.querySelector('#jsonl-viewer-body .jsonl-mark'); button.scrollIntoView({ block: 'center' }); button.click(); })()`);
    const note = `document.querySelector('.jsonl-note input')`;
    await other.waitFor('the keyboard in the note', `!!${note} && document.activeElement === ${note}`);
    const mark = await waitFor('the bookmark', async () => (await page.eval('window.api.getBookmarks()')).marks[0]);
    await page.eval(`window.api.putBookmark({ ...${JSON.stringify(mark)}, note: 'theirs' })`);
    await other.waitFor('the note of the first window, for nothing is typed here', `${note}.value === 'theirs'`);
    await other.send('Input.insertText', { text: ' and mine' });
    await page.eval(`window.api.deleteBookmark(${JSON.stringify(mark.messageId)})`);
    await other.waitFor('no bookmark, and the keyboard on its message', `!${note} && !!document.activeElement.closest('.jsonl-entry')`);
    await other.key('b', { code: 'KeyB', keyCode: 66, text: 'b' });
    await other.waitFor('the bookmark with what was typed', `${note}?.value === 'theirs and mine'`);
    await other.eval('hideJsonlViewer?.(); 1').catch(() => {});
    await other.eval('location.reload()').catch(() => {});
    await sleep(1000);
    await openOlder(other);
  });

  await check('a name and a folder in a start set stay while another window changes the set', async () => {
    const made = await page.eval(`window.api.startSets('save', { name: 'Morning', all: true })`);
    if (!made.id) throw new Error(JSON.stringify(made));
    const set = JSON.stringify(made.id);
    await other.waitFor('the set', 'StartSets.all().length === 1');
    await other.eval(`StartSets.open(${set})`);
    await other.fill('.start-sets [data-do="name"]', 'Evening', 'the name');
    const add = () => page.eval(`window.api.startSets('add-new', ${set}, { projectPath: ${JSON.stringify(run.lighthouse)} })`);
    const rows = (n) => other.waitFor(`${n} sessions in the set`, `document.querySelectorAll('.start-sets-row').length === ${n}`);
    await add();
    await rows(2);
    await add();
    await rows(3);
    // The keyboard goes on to another control: the name is still there, and saved with Back.
    await other.click('.start-sets [data-do="add-new"]', 'Add a new session');
    await add();
    await rows(4);
    const chosen = await other.eval(`(() => { const el = document.querySelector('.start-sets [data-do="folder"]'); el.selectedIndex = el.options.length - 1; el.dispatchEvent(new Event('change', { bubbles: true })); return el.options.length > 1 && el.value; })()`);
    if (!chosen) throw new Error('there is only one folder to choose from');
    await add();
    await rows(5);
    const now = await other.eval(`[document.querySelector('.start-sets [data-do="name"]').value, document.querySelector('.start-sets [data-do="folder"]').value]`);
    if (now[0] !== 'Evening' || now[1] !== chosen) throw new Error(`they are ${now.join(' and ')}, not Evening and ${chosen}`);
    await picture();
    await other.click('.start-sets [data-do="back"]', 'Back');
    await page.waitFor('the new name in the first window', `StartSets.all()[0].name === 'Evening'`);
    await other.escape();
  });

  await check('the Git tab and the Files tab of a window follow what another one stages, commits, saves and makes', async () => {
    const repo = path.join(path.dirname(run.harbor), 'twin yard');
    fs.mkdirSync(repo, { recursive: true });
    const write = (name, text) => fs.writeFileSync(path.join(repo, name), text);
    const git = (...args) => execFileSync('git', args, { cwd: repo, env: run.env, stdio: 'pipe' }).toString().trim();
    for (const name of ['hull', 'mast', 'sail']) write(`${name}.txt`, 'one\n');
    git('init', '-q');
    for (const [key, value] of [['user.name', 'Smoke'], ['user.email', 'smoke@example.invalid'], ['commit.gpgSign', 'false']]) git('config', key, value);
    git('add', '.');
    git('commit', '-q', '-m', 'Lay the keel');
    for (const name of ['hull', 'mast', 'sail']) write(`${name}.txt`, 'two\n');
    const made = await page.eval(`window.api.createProject({ name: 'Twin yard', folders: [{ path: ${JSON.stringify(repo)}, mode: 'in-place' }] })`);
    if (made.error) throw new Error(made.error);
    const project = made.id || made.project.id;
    for (const one of [page, other]) {
      await one.eval(`localStorage.setItem('gitDiffScope', 'one')`);
      await one.waitFor('the project', `(cachedProjectTreeAll?.projects || []).some((one) => one.id === ${JSON.stringify(project)})`);
      await one.click('.sidebar-tab[data-tab="projects"]', 'the tab');
      await one.eval(`selectProject(${JSON.stringify(project)}, { tab: 'git' }); 1`);
      await one.waitFor('the three files', `document.querySelectorAll('.git-file-row').length === 3`, 15000);
    }
    const chosen = `document.querySelector('.git-file-row[aria-pressed="true"], .git-file-row.active, .git-file-row.selected')?.title`;
    // Which session changed what comes a moment later, and draws the list again.
    await other.waitFor('the whole list', `document.querySelector('.gd-by-hint')?.textContent.startsWith('Known from') && document.querySelectorAll('.git-file-row').length === 3`);
    await sleep(300);
    await other.click('.git-file-row[title="sail.txt"]', 'a file');
    await other.waitFor('it to be chosen', `${chosen} === 'sail.txt'`);
    await other.click('#git-commit-text', 'the message');
    await other.send('Input.insertText', { text: 'half a sentence' });
    const asks = (of) => of.eval(`(() => { const real = window.readGitChangesAgain; window._reads = 0; window.readGitChangesAgain = (...args) => { window._reads++; return real(...args); }; })()`);
    await asks(other);
    const ask = (what, ...args) => page.eval(`window.api.${what}(${[project, repo, ...args].map((one) => JSON.stringify(one)).join(', ')})`);
    const changes = async (...names) => (await page.eval(`window.api.getProjectGitInfo(${JSON.stringify(project)})`)).repositories[0].changes.filter((one) => names.includes(one.path));
    const staged = await ask('projectGitStage', await changes('hull.txt', 'mast.txt'), true);
    if (staged.error) throw new Error(staged.error);
    await other.waitFor('two staged files', `document.getElementById('git-commit-why')?.textContent.includes('2 files staged')`);
    const seen = (await changes('hull.txt', 'mast.txt')).map(({ path: name, code, oldPath, inIndex }) => ({ path: name, code, oldPath, inIndex }));
    const commit = await ask('projectGitCommit', { message: 'Two boards', amend: null, seen });
    if (!commit.made) throw new Error(JSON.stringify(commit));
    await other.waitFor('the one file that is left', `document.querySelectorAll('.git-file-row').length === 1 && document.querySelector('.git-latest-subject').textContent === 'Two boards'`);
    const kept = await other.eval(`[document.getElementById('git-commit-text').value, document.activeElement.id, ${chosen}, window._reads]`);
    if (JSON.stringify(kept) !== JSON.stringify(['half a sentence', 'git-commit-text', 'sail.txt', 2])) throw new Error(`message, keyboard, file and readings: ${JSON.stringify(kept)}`);
    await picture();

    await page.eval(`setProjectGitView(${JSON.stringify(project)}, 'worktrees'); renderOverview()`);
    await other.eval(`setProjectGitView(${JSON.stringify(project)}, 'worktrees'); renderOverview()`);
    await other.waitFor('the main folder', `document.querySelectorAll('.wt-row').length === 1`);
    const plan = await page.eval(`window.api.gitWorktrees('plan', ${JSON.stringify(project)}, ${JSON.stringify(repo)})`);
    if (!plan.ok) throw new Error(plan.error);
    // The dialog of the first window makes it, as a user would.
    await page.click('.wt-tools .wt-btn[aria-label="New worktree"]', 'New worktree');
    await page.waitFor('the branches to start from', `document.querySelector('.wt-new .add-project-add-btn')?.disabled === false`);
    await page.eval(`document.querySelector('.wt-new .wt-start input').click(); document.querySelector('.wt-new input[type="text"]').focus()`);
    await page.send('Input.insertText', { text: 'side-boat' });
    await page.enter();
    await other.waitFor('the new worktree in the second window', `document.querySelectorAll('.wt-row').length === 2`, 15000);

    for (const one of [page, other]) await one.eval(`setProjectTab(${JSON.stringify(project)}, 'files'); renderOverview()`);
    const tree = (name) => `document.querySelector('#ws-files-list')?.textContent.includes(${JSON.stringify(name)})`;
    await other.waitFor('the files', `!!document.querySelector('#ws-files-list')?._shown`);
    // The project has a folder of its own, beside the repository.
    const file = await page.eval(`window.api.manageProjectEntry(findTreeProject(${JSON.stringify(project)}).root, '', 'create-file', 'anchor.txt')`);
    if (!file.ok) throw new Error(file.error);
    await other.waitFor('the new file in the second window', tree('anchor.txt'));
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 180000 };
