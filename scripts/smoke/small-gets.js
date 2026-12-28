'use strict';

// Small things: the pull requests of a session and what it was forked from, a search in one project,
// everything folded at once, the text size, a folder that was moved, skills.
// Called by more.js, in its app.

const fs = require('fs');
const path = require('path');
const { sleep } = require('./app');
const { encodeProjectPath } = require('../../encode-project-path');
const { row, shown, openDetails, closeDetails, rowMenu, choose, openOlder, viewMessages } = require('./checks');

const transcriptOf = (run, session) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]), session.id + '.jsonl');
const pointAt = (page, place) => page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...place });

/** The pointer rests on a row and the keyboard is on it: nothing comes up by itself. */
async function restOn(page, session) {
  await pointAt(page, { x: 700, y: 400 });
  await page.eval(`document.querySelector(${JSON.stringify(row(session))}).scrollIntoView({ block: 'nearest' })`);
  // Rows slide to a new place.
  const place = await page.waitFor('the row to stand still', `(() => {
    const box = document.querySelector(${JSON.stringify(row(session))}).getBoundingClientRect();
    const still = window.smokeRowTop === box.top;
    window.smokeRowTop = box.top;
    return still && { x: box.left + 60, y: box.top + box.height / 2 };
  })()`);
  await pointAt(page, place);
  await page.eval(`document.querySelector(${JSON.stringify(row(session))}).focus()`);
  await sleep(900);
  if (await page.eval('!document.getElementById("sidebar-details-card").hidden')) throw new Error('the card came up by itself');
}

/** Opened and closed with the keys alone, and with the pointer; its text can be marked, and stays marked. */
async function checkDetailsKeys(page, session) {
  const item = row(session);
  await page.eval(`openSessions.get(activeSessionId).terminal.focus(); document.querySelector(${JSON.stringify(item)}).focus()`);
  await page.key('F10', { keyCode: 121, modifiers: 8 });
  await page.waitFor('the menu of the row to have the keyboard', '!!document.activeElement.closest(".ctx-menu")');
  while (!await page.eval('document.activeElement.matches(".ctx-item") && document.activeElement.textContent.trim() === "Details"')) await page.key('ArrowDown', { keyCode: 40 });
  await page.enter();
  await page.waitFor('the card with the keyboard in it', `(() => { const card = document.getElementById('sidebar-details-card'); const box = card.getBoundingClientRect();
    return !card.hidden && document.activeElement === card && box.top >= 0 && box.bottom <= innerHeight && box.right <= innerWidth; })()`);
  await page.key('Tab', { keyCode: 9 });
  await page.waitFor('its first link', 'document.activeElement.matches("#sidebar-details-card .details-link")');
  await closeDetails(page);
  await page.waitFor('the keyboard on the row again', `document.activeElement === document.querySelector(${JSON.stringify(item)})`);

  await openDetails(page, session);
  await page.eval(`(() => { const cells = [...document.querySelectorAll('.details-lines > span')];
    getSelection().selectAllChildren(cells[cells.findIndex((el) => el.textContent === 'Session ID') + 1]); refreshSidebar(); })()`);
  await pointAt(page, { x: 900, y: 500 });
  await sleep(300);
  if (await page.eval('getSelection().toString()') !== session.id) throw new Error('the session ID is not selected any more');
  await closeDetails(page);
}

/** Written to the transcript while the app runs: the header, the card and the menu have it, and a click opens it. */
async function checkPulls({ page, run, session, open, opened, waitFor, picture }) {
  const url = 'https://github.com/acme/harbor/pull/123';
  await open(session);
  fs.appendFileSync(transcriptOf(run, session), JSON.stringify({
    type: 'pr-link', sessionId: session.id, prNumber: 123, prUrl: url, prRepository: 'acme/harbor', timestamp: new Date().toISOString(),
  }) + '\n');
  await page.waitFor('it in the header', `(${shown('#header-pull')}) && document.getElementById('header-pull').textContent === '#123'`);
  const times = () => opened().filter((one) => one === url).length;
  await page.click('#header-pull');
  await waitFor('the browser to be asked for it', () => times() === 1);
  await restOn(page, session);
  await checkDetailsKeys(page, session);
  await openDetails(page, session);
  await picture();
  // A name under "Shared files" is a link too.
  await page.eval(`[...document.querySelectorAll('.details-link')].find((el) => el.textContent.startsWith('#123')).setAttribute('data-smoke', 'pull')`);
  await page.click('.details-link[data-smoke="pull"]', 'the number in the card');
  await waitFor('the browser to be asked from the card', () => times() === 2);
  await rowMenu(page, session, 'Open pull request #123');
  await waitFor('the browser to be asked from the menu', () => times() === 3);
}

/** From the menu of a folder. here: a session of it, other: one of another folder that the same word finds. */
async function checkSearchIn({ page, header, here, other, picture }) {
  const found = (what, ids) => page.waitFor(what, `searchMatchIds && ${JSON.stringify(ids)}.every(([id, yes]) => searchMatchIds.has(id) === yes)`);
  await page.click(`${header} .project-more-btn`, 'the menu of the folder');
  await choose(page, 'Search in this folder');
  await page.waitFor('the word in the box, with the keyboard behind it', `(${shown('#search-in')}) && document.activeElement === searchInput`);
  await page.send('Input.insertText', { text: 'the' });
  await found('the sessions of the folder alone', [[here.id, true], [other.id, false]]);
  await picture();
  await page.click('#search-in', 'the word');
  await found('those of all folders', [[here.id, true], [other.id, true]]);
  await page.escape();
  await page.waitFor('the whole list', 'searchMatchIds === null');
  // The same with the keyboard: Escape in the empty box takes the word, and leaves the keyboard there.
  await page.click(`${header} .project-more-btn`, 'the menu of the folder');
  await choose(page, 'Search in this folder');
  await page.waitFor('the word again', shown('#search-in'));
  await page.escape();
  await page.waitFor('it to go', `!(${shown('#search-in')}) && document.activeElement === searchInput`);
}

/** The View menu, with a session above the fold and one in it; and the Files tab of a project, with a folder in a folder. */
async function checkFoldAll({ page, session, picture }) {
  const pick = async (label) => {
    await page.click('#view-menu-btn', 'the View menu');
    await choose(page, label);
  };
  const open = '[...sidebarContent.querySelectorAll(".project-group:not(.closed) > .project-header, .worktree-group:not(.closed) > .worktree-header, .older-fold-head")].filter((el) => !el.classList.contains("collapsed")).length';
  await pick('Fold all groups');
  await page.waitFor('every group to be folded', `${open} === 0 && !(${shown(row(session))})`);
  await pick('Unfold all groups');
  await page.waitFor('them to be open', `${open} > 0 && !sidebarContent.querySelector('.project-group:not(.closed) > .project-header.collapsed')`);
  await openOlder(page);
  await page.waitFor('the row again', shown(row(session)));

  const { error, project } = await page.eval(`window.api.createProject({ name: 'Smoke stairs', folders: [] })`);
  if (error) throw new Error(error);
  fs.mkdirSync(path.join(project.root, 'stairs', 'upper'), { recursive: true });
  fs.writeFileSync(path.join(project.root, 'stairs', 'upper', 'step.txt'), 'one\n');
  await page.eval('clickTab(\'projects\'); loadProjects()');
  await page.eval(`selectProject(${JSON.stringify(project.id)}, { tab: 'files' })`);
  const has = '[...document.querySelectorAll(".ws-file-row")].some((el) => el.dataset.rel.endsWith("step.txt"))';
  await page.click('#ws-files-fold', 'the button over the tree');
  await page.waitFor('the file two folders down', has);
  await picture();
  await page.click('#ws-files-fold', 'the button over the tree');
  await page.waitFor('the folders to be closed', `!(${has}) && document.getElementById('ws-files-fold').title === 'Unfold all folders'`);
  await page.eval(`window.api.deleteProject(${JSON.stringify(project.id)})`);
  await page.click('.sidebar-tab[data-tab="sessions"]', 'the tab Sessions');
}

/** The message history with the wheel, a file with the keys, in this window and another one; and the window stays as large as it is. */
async function checkReadingSize({ page, session, file, open, openSecond, closeWindow, picture }) {
  const zoom = await page.eval('window.api.getZoomFactor()');
  const scale = (what, wanted, where = page) => where.waitFor(what, `(document.documentElement.style.getPropertyValue('--read-scale') || '1') === '${wanted}'`);
  const heightOf = (selector) => page.eval(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().height`);
  await viewMessages(page, session);
  await page.waitFor('the messages', `(${shown('#jsonl-viewer')}) && !!document.querySelector('.jsonl-slice .jsonl-text')`);
  const before = await heightOf('.jsonl-slice .jsonl-text');
  const place = await page.eval('(() => { const box = jsonlViewerBody.getBoundingClientRect(); return { x: box.left + 200, y: box.top + 60 }; })()');
  await pointAt(page, place);
  for (let i = 0; i < 4; i++) await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...place, deltaX: 0, deltaY: -100, modifiers: 2 });
  await scale('larger messages', '1.4');
  if (await heightOf('.jsonl-slice .jsonl-text') < before * 1.3) throw new Error('the text is as small as before');
  await picture();

  const other = await openSecond();
  await scale('the same in another window', '1.4', other);
  await closeWindow(other);

  await open(session);
  await page.eval(`openFileInPanel(${JSON.stringify(session.id)}, ${JSON.stringify(file)})`);
  await page.waitFor('the file', shown('#file-panel .cm-editor, #file-panel .markdown-preview'));
  await pointAt(page, await page.eval(`(() => { const box = document.querySelector('#file-panel .viewer-panel-editor, #file-panel .markdown-preview').getBoundingClientRect(); return { x: box.left + 50, y: box.top + 50 }; })()`));
  await page.key('-', { code: 'Minus', keyCode: 189, modifiers: 2 });
  await scale('smaller text', '1.3');
  await page.key('0', { code: 'Digit0', keyCode: 48, modifiers: 2 });
  await scale('the normal size', '1');
  if (await page.eval('window.api.getZoomFactor()') !== zoom) throw new Error('the whole window has another size');
}

/** On the screen of a session whose folder is gone. */
async function checkFolderMoved({ page, run, session, outsideDir, sleep, picture }) {
  const from = run[session.project];
  const to = from + '-renamed';
  fs.mkdirSync(to);
  await page.eval(`window.api.setSetting(${JSON.stringify('project:' + from)}, { chrome: true })`);
  fs.writeFileSync(path.join(outsideDir, 'folder'), to);
  await page.eval(`[...document.querySelectorAll('.open-failure button')].find((el) => el.offsetParent && el.textContent.startsWith('Choose the folder')).id = 'smoke-choose'`);
  await page.click('#smoke-choose', 'Choose the folder');
  await page.waitFor('the question', `document.querySelector('.app-dialog')?.textContent.includes('its settings')`);
  await picture();
  await sleep(700); // a click sooner than this is taken for a slip (dialogs.js)
  await page.sayYes();
  await page.waitFor('the new folder in the list', `cachedAllProjects.some((p) => p.projectPath === ${JSON.stringify(to)})`);
  const [kept, left] = await page.eval(`Promise.all([${JSON.stringify('project:' + to)}, ${JSON.stringify('project:' + from)}].map((key) => window.api.getSetting(key)))`);
  if (!kept?.chrome || left) throw new Error(`the settings did not go along: ${JSON.stringify([kept, left])}`);
  await page.waitFor('the session under its old folder', `cachedAllProjects.find((p) => p.projectPath === ${JSON.stringify(from)})?.sessions.some((s) => s.sessionId === ${JSON.stringify(session.id)})`);
  fs.unlinkSync(path.join(outsideDir, 'folder'));
}

/** Skills on the Notes page: one of the user and one of a project, opened from the list. */
async function checkSkills({ page, run, picture }) {
  const write = (dir, name) => {
    fs.mkdirSync(path.join(dir, '.claude', 'skills', name), { recursive: true });
    fs.writeFileSync(path.join(dir, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: Invented\n---\n\nText of ${name}.\n`);
  };
  write(run.home, 'tide-table');
  write(run.harbor, 'paint-boats');
  await page.click('.sidebar-tab[data-tab="memory"]', 'the tab Notes');
  await page.click('#note-kinds [data-kind="all"]', 'All'); // a kind that was chosen before is kept
  for (const name of ['tide-table', 'paint-boats']) {
    const item = `.memory-item[data-filepath*="${name}"]`;
    await page.waitFor(`the skill ${name}`, `document.querySelector(${JSON.stringify(item + ' .session-summary')})?.textContent === '${name}'`);
    await page.click(`${item} .session-summary`, `the skill ${name}`);
    await page.waitFor('its text', `(${shown('#memory-viewer')}) && document.getElementById('memory-viewer').innerText.includes('Text of ${name}.')`);
  }
  await picture();
  await page.click('.sidebar-tab[data-tab="sessions"]', 'the tab Sessions');
}

/** A fork that says so in its transcript: the card names the source, and a click goes there. */
async function checkOrigin({ page, run, source, picture }) {
  const fork = { id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', project: source.project, title: 'Another way to the harbor' };
  const line = (more) => JSON.stringify({ sessionId: fork.id, cwd: run[fork.project], timestamp: new Date().toISOString(), ...more }) + '\n';
  fs.writeFileSync(transcriptOf(run, fork), line({ type: 'derived-from', v: 1, sessions: [{ type: 'claude_code_session', id: source.id }] })
    + line({ type: 'user', message: { role: 'user', content: fork.title } }));
  await page.waitFor('the fork in the list', `sessionMap.get('${fork.id}')?.forkedFrom === '${source.id}'`);
  await pointAt(page, { x: 700, y: 400 }); // a new row waits while the pointer is over the sidebar
  await openOlder(page);
  await page.waitFor('its row', `!!document.querySelector(${JSON.stringify(row(fork))})`);
  await openDetails(page, fork);
  await page.waitFor('the name of its source', `document.querySelector('.details-link')?.textContent === ${JSON.stringify(source.title)}`);
  await picture();
  await page.click('.details-link', 'the name in the card');
  await page.waitFor('the source on screen', `activeSessionId === '${source.id}'`);
}

module.exports = { checkSkills, checkOrigin, checkFolderMoved, checkPulls, checkSearchIn, checkFoldAll, checkReadingSize };
