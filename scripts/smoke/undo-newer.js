'use strict';

// `npm run smoke -- --undo-newer`: Undo after the work went on. What another window did since is not
// overwritten, and it is said why; an Undo by mistake can be taken back itself; nothing is offered
// that is back already; and what main keeps is still offered after the page has crashed.
// Two windows. Part of `--all`.

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { row, shown, viewMessages, newWindow, openOlder, says, createChecks } = require('./checks');
const undo = require('./undo-everywhere');

const idOf = (n) => `${String(n).padStart(8, '0')}-7d7d-4777-8777-777777777777`;
const sessionOf = (n) => ({ id: idOf(n), title: `Invented work ${n}` });
const WAIT_MS = 15000;

async function runChecks(run, out, results) {
  let app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  let second = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const js = JSON.stringify;
  const NOTE = '#status-bar-note';
  const noteSays = (text) => page.waitFor(`the line "${text}"`, `document.querySelector('${NOTE} .status-note-text')?.textContent.includes(${js(text)})`);
  const undoInBar = () => page.click(`${NOTE} button`, 'Undo in the status bar');
  const offered = () => page.eval('JSON.stringify(UndoList.actions().map(({ name }) => name))').then(JSON.parse);
  const isOffered = (text, wanted) => page.waitFor(`"${text}" to be ${wanted ? '' : 'no longer '}offered`, `UndoList.actions().some(({ name }) => name.includes(${js(text)})) === ${wanted}`);
  const saysNotUndone = async (words) => {
    await page.waitFor('why it was not undone', `[...document.querySelectorAll('.new-session-dialog, [role="alertdialog"], [role="dialog"]')].some((el) => el.textContent.includes('Not undone') && el.textContent.includes(${js(words)}))`);
    await picture();
    await page.enter();
    await page.waitFor('the box to close', `![...document.querySelectorAll('[role="alertdialog"], [role="dialog"], .new-session-dialog')].some((el) => el.textContent.includes('Not undone'))`);
  };
  const rename = async (one, name) => {
    const summary = `${row(one)} .session-summary`;
    const at = await page.eval(`(() => { const el = document.querySelector(${js(summary)}); el.scrollIntoView({ block: 'center' }); const box = el.getBoundingClientRect(); return { x: box.left + 20, y: box.top + box.height / 2 }; })()`);
    for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
    await page.waitFor('the box for the name', 'document.activeElement?.matches(".session-rename-input")');
    await page.typeLine(name);
    await noteSays(`Renamed “${one.title}”`);
  };
  const nameIn = (where, one, name) => where.waitFor(`the name ${name}`, `(sessionMap.get(${js(one.id)})?.name || null) === ${js(name)}`);
  let harbor = null;

  await check('two windows and a project', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    harbor = await page.eval(`window.api.createProject(${js({ name: 'Harbor', folders: [{ path: run.harbor, mode: 'in-place' }] })}).then((made) => made.project?.id || Promise.reject(new Error(made.error)))`);
    const first = page;
    await newWindow(page);
    second = (await app.windows(2)).find((one) => one !== first);
    await openOlder(second);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a session that the other window has named again keeps that name', async () => {
    const one = sessionOf(5);
    await rename(one, 'a slip');
    await nameIn(second, one, 'a slip');
    await second.eval(`window.api.renameSession(${js(one.id)}, 'the newer name')`);
    await undoInBar(); // at once: this window has not read the lists again
    await saysNotUndone('changed again');
    await nameIn(page, one, 'the newer name');
    if ((await offered()).some((name) => name.includes('a slip'))) throw new Error('it is offered still');
  });

  await check('an Undo pressed by mistake is taken back with Undo', async () => {
    const one = sessionOf(9);
    await rename(one, 'chosen with care');
    await undoInBar();
    await nameIn(second, one, null);
    await noteSays('Renamed “chosen with care” to');
    await undoInBar();
    await nameIn(second, one, 'chosen with care');
  });

  await check('a bookmark that was set again with another note keeps it', async () => {
    const one = sessionOf(1);
    await viewMessages(page, one);
    const button = '.jsonl-entry:has(> .jsonl-mark) > .jsonl-mark';
    await page.waitFor('a message', shown(button));
    await page.click(button, 'the bookmark of a message');
    await page.waitFor('the field for the note', 'document.activeElement?.matches(".jsonl-note input")');
    await page.typeLine('the old note');
    await page.waitFor('it to be kept', `window.api.getBookmarks().then(({ marks }) => marks.some((mark) => mark.note === 'the old note'))`);
    await page.eval(`window.api.getBookmarks().then(({ marks }) => { window.smokeMark = marks.find((mark) => mark.note === 'the old note'); })`);
    const mark = await page.eval('JSON.stringify(window.smokeMark)');
    await page.click('.jsonl-marked > .jsonl-mark', 'the bookmark');
    await noteSays('Removed a bookmark and its note');
    await page.escape();
    await second.eval(`window.api.putBookmark({ ...${mark}, note: 'the newer note' })`);
    await undoInBar();
    await noteSays('Not undone');
    const notes = await page.eval(`window.api.getBookmarks().then(({ marks }) => marks.map(({ note }) => note).join())`);
    if (notes !== 'the newer note') throw new Error(`the note is now: ${notes}`);
  });

  await check('a folder that is in the list again is not offered', async () => {
    await page.eval(`void hideFolder(${js(run.pier)}, 'pier')`);
    await isOffered('pier', true);
    await second.eval(`window.api.unhideProject(${js(run.pier)})`);
    await isOffered('pier', false);
  });

  await check('a group is offered only while it is apart, and a moved folder does not take the order of the list along', async () => {
    const [one, two] = [run.harbor, run.market];
    await page.eval(`FolderGroups.put([${js(one)}, ${js(two)}], { name: 'Boats' })`);
    await page.eval(`FolderGroups.dissolve(FolderGroups.all()[0].id)`);
    await isOffered('Boats', true);
    await undoInBar();
    await page.waitFor('the group', `FolderGroups.all()[0]?.folders.length === 2`);
    await isOffered('Boats', false);
    const head = (at) => `document.querySelector('#sidebar-content .project-group[data-project-path=' + ${js(js(at))} + ']')`;
    await page.eval(`ListViews.choose({ order: 'name' })`);
    await page.eval(`ListHand.dropFolder(${head(run.pier)}, { el: ${head(run.lighthouse)}, mark: 'before' }, { byDrag: true })`);
    await noteSays('made by hand');
    await isOffered('Moved', true);
    await page.eval(`ListViews.choose({ order: 'used' })`);
    await undoInBar();
    await isOffered('Moved', false);
    await sleep(300);
    const order = await page.eval('ListViews.now().order');
    if (order !== 'used') throw new Error(`the list went back to the order "${order}"`);
    await page.eval(`ListHand.dropFolder(${head(run.pier)}, { el: ${head(run.lighthouse)}, mark: 'before' }, { byDrag: true })`);
    await isOffered('Moved', true);
    await second.eval(`FolderGroups.put([${js(run.pier)}], { name: 'Newer' })`);
    await isOffered('Moved', false);
    await second.eval(`FolderGroups.put([${js(run.pier)}], null)`);
  });

  await check('of a track deleted with its sessions, one that was taken out of the archive since stays out', async () => {
    const [was, other] = [sessionOf(13), sessionOf(17)];
    const track = await page.eval(`window.api.createTrack(${js(harbor)}, { name: 'Build' }).then(({ track }) => track.id)`);
    for (const { id } of [was, other]) await page.eval(`window.api.setSessionAssignment(${js(id)}, ${js(harbor)}, ${js(track)})`);
    await page.eval(`window.api.archiveSession(${js(was.id)}, 1)`);
    await page.eval(`window.api.deleteTrack(${js(track)}, { archiveSessions: true }).then(({ undo }) => noteRemoved('Deleted the track “Build”', undo))`);
    await page.eval(`window.api.archiveSession(${js(was.id)}, 0)`);
    await undoInBar();
    for (const { id } of [was, other]) await page.waitFor(`${id} in its track, and not in the archive`, `(() => { const one = sessionMap.get(${js(id)}); return one?.trackId === ${js(track)} && !one.archived; })()`);
  });

  await check('a session that went on after /clear while its track was gone comes back into it', async () => {
    const one = sessionOf(29);
    const track = await page.eval(`window.api.createTrack(${js(harbor)}, { name: 'Sails' }).then(({ track }) => track.id)`);
    await page.eval(`window.api.setSessionAssignment(${js(one.id)}, ${js(harbor)}, ${js(track)})`);
    await page.eval(`void openSession(sessionMap.get(${js(one.id)}))`);
    await says(page, one.id, 'stand-in ready', WAIT_MS);
    await page.eval(`window.api.deleteTrack(${js(track)}).then(({ undo }) => noteRemoved('Deleted the track “Sails”', undo))`);
    await page.eval(`openSessions.get(${js(one.id)}).terminal.focus()`);
    await page.typeLine('/clear');
    await page.waitFor('its new id', `activeSessionId && activeSessionId !== ${js(one.id)}`);
    const next = await page.eval('activeSessionId');
    await page.eval(`UndoList.actions().find(({ name }) => name.includes('Sails')).run()`);
    await page.waitFor('it in its track', `sessionMap.get(${js(next)})?.trackId === ${js(track)}`);
  });

  await check('several that were archived and brought back by mistake go into the archive again', async () => {
    const some = [sessionOf(21), sessionOf(25)];
    const areArchived = (wanted) => second.waitFor(`both ${wanted ? 'in' : 'out of'} the archive`, `${js(some.map(({ id }) => id))}.every((id) => !!sessionMap.get(id)?.archived === ${wanted})`);
    await page.eval(`archiveSessionList(${js(some.map(({ id }) => id))}.map((id) => sessionMap.get(id)))`);
    await noteSays('Archived 2 sessions');
    await areArchived(true);
    await undoInBar();
    await noteSays('Unarchived 2 sessions');
    await areArchived(false);
    await undoInBar();
    await noteSays('Archived 2 sessions');
    await areArchived(true);
    await isOffered('Archived 2 sessions', true);
    for (const { id } of some) await second.eval(`window.api.archiveSession(${js(id)}, 0)`);
    await isOffered('Archived 2 sessions', false);
  });

  await check('a corrected line of the todos goes back, and stays when it was changed in the file', async () => {
    const root = await page.eval(`window.api.getProjectLists().then((lists) => (typeof lists === 'string' ? JSON.parse(lists) : lists).treeAll.projects.find(({ id }) => id === ${js(harbor)}).root)`);
    const file = path.join(root, 'todos.md');
    fs.writeFileSync(file, '# Todos\n\n- [ ] paint the gate\n');
    const edit = (was, text) => page.eval(`window.api.editPlanItem(${js(harbor)}, 'todos', 2, ${js(text)}, ${js(`- ${was}`)}).then((result) => { if (result.error) throw new Error(result.error); noteLineChanged(${js(harbor)}, 'todos', ${js(was)}, ${js(text)}, result); })`);
    await edit('paint the gate', 'pain the gate');
    await noteSays('Changed the line “paint the gate”');
    await isOffered('paint the gate', true);
    await undoInBar();
    await noteSays('Changed the line “pain the gate”');
    if (!fs.readFileSync(file, 'utf8').includes('- [ ] paint the gate')) throw new Error(fs.readFileSync(file, 'utf8'));
    await edit('paint the gate', 'pain the gate');
    const newer = '# Todos\n\n- [ ] first oil the hinge\n- [ ] paint the gate green\n';
    fs.writeFileSync(file, newer);
    await noteSays('Changed the line “paint the gate”');
    await undoInBar();
    await saysNotUndone('');
    if (fs.readFileSync(file, 'utf8') !== newer) throw new Error('the file was overwritten');
  });

  await check('after a crash of the page a deleted track is offered still', async () => {
    const track = await page.eval(`window.api.createTrack(${js(harbor)}, { name: 'Paint' }).then(({ track }) => track.id)`);
    await page.eval(`window.api.deleteTrack(${js(track)}).then(({ undo }) => noteRemoved('Deleted the track “Paint”', undo))`);
    await page.eval('window.beforeCrash = true');
    page = await app.crash(page);
    await page.waitFor('the new page', 'typeof openSessions !== "undefined" && !window.beforeCrash', WAIT_MS);
    await isOffered('Paint', true);
    await page.eval(`UndoList.actions().find(({ name }) => name.includes('Paint')).run()`);
    await page.waitFor('the track', `window.api.getProjectLists().then((lists) => JSON.stringify(lists).includes('Paint'))`);
  });

  await check('after the app was started again nothing is offered that cannot be taken back', async () => {
    await page.eval(`window.api.createTrack(${js(harbor)}, { name: 'Ropes' }).then(({ track }) => window.api.deleteTrack(track.id)).then(({ undo }) => noteRemoved('Deleted the track “Ropes”', undo))`);
    await isOffered('Ropes', true);
    await app.kill();
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app-2.log') });
    [page] = await app.windows(1);
    await openOlder(page);
    // That it did not end by itself is right: it was killed.
    await page.eval(`window.api.getMainFaults().then((list) => list.filter(({ kind }) => kind === 'last-run').forEach(({ id }) => window.api.clearMainFault(id)))`);
    const names = await offered();
    if (names.length) throw new Error(`it offers ${names.join(', ')}`);
  });
}

function fill(run) {
  undo.fill(run);
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // where the stand-in says which conversation it is on
}

module.exports = { projects: undo.projects, fill, runChecks, totalMs: 120000 };
