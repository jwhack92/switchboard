'use strict';

// `npm run smoke -- --undo-everywhere`: a slip of the hand with real clicks, and the way back: a
// scheduled task deleted, a session renamed, moved to another project, without its labels, two archived
// one after the other, a folder let go of at the wrong place, a bookmark with its note, a message
// that waited. Undo is pressed in the status bar, and in the quick switcher once its line is gone,
// also after a reload. Among 40 old sessions, in two windows. Part of `--all`.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { App, sleep, waitFor } = require('./app');
const { row, shown, choose, rowMenu, viewMessages, newWindow, openOlder, says, createChecks } = require('./checks');
const { makeTranscript } = require('./transcripts');

const PROJECTS = ['harbor', 'lighthouse', 'market', 'pier'];
const DAY = 24 * 3600 * 1000;
const idOf = (n) => `${String(n).padStart(8, '0')}-7d7d-4777-8777-777777777777`;
const SESSIONS = Array.from({ length: 40 }, (_, i) => ({ id: idOf(i + 1), project: PROJECTS[i % 4], title: `Invented work ${i + 1}`, days: 0.1 + i * 0.02 }));
const WAIT_MS = 15000;

function fill(run) {
  for (const one of SESSIONS) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[one.project]));
    fs.mkdirSync(dir, { recursive: true });
    const startMs = Date.now() - one.days * DAY;
    const file = path.join(dir, `${one.id}.jsonl`);
    fs.writeFileSync(file, makeTranscript({ sessionId: one.id, cwd: run[one.project], title: one.title, startMs }));
    fs.utimesSync(file, new Date(startMs + 60000), new Date(startMs + 60000));
  }
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  let second = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const js = JSON.stringify;
  const NOTE = '#status-bar-note';
  const noteSays = (text) => page.waitFor(`the line "${text}"`, `document.querySelector('${NOTE} .status-note-text')?.textContent.includes(${js(text)}) && document.querySelector('${NOTE} button')?.textContent === 'Undo'`);
  const undoInBar = () => page.click(`${NOTE} button`, 'Undo in the status bar');
  const openSwitcher = async (words) => {
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    await page.send('Input.insertText', { text: words });
  };
  /** By the words of its line, with the keyboard alone. */
  const undoInSwitcher = async (text, { shoot = false } = {}) => {
    await openSwitcher(`undo ${text}`);
    await page.waitFor(`Undo of "${text}"`, `(() => { const name = document.querySelector('.quick-switch-row.selected .quick-switch-name')?.textContent || ''; return name.startsWith('Undo: ') && name.includes(${js(text)}); })()`);
    if (shoot) await picture();
    await page.enter();
    await page.waitFor('the switcher to close', '!document.querySelector(".quick-switch")');
  };
  /** An entry behind another one, which stays marked as chosen. */
  const chooseBehind = async (label) => {
    await page.eval(`document.querySelectorAll('[data-smoke]').forEach((el) => el.removeAttribute('data-smoke'))`);
    await choose(page, label);
  };
  const record = ({ id }, field) => `sessionMap.get(${js(id)})?.${field}`;
  const order = () => page.eval('JSON.stringify([projectOrder, FolderGroups.all().map(({ name, folders }) => [name, folders])])');
  let [harbor, quay] = [];

  await check('two windows, two projects and a scheduled task', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    const make = (name, at) => page.eval(`window.api.createProject(${js({ name, folders: [{ path: at, mode: 'in-place' }] })}).then((made) => made.project?.id || Promise.reject(new Error(made.error)))`);
    harbor = await make('Harbor', run.harbor);
    quay = await make('Quay', run.pier);
    await page.eval(`window.api.createSchedule(${js({ name: 'Morning', prompt: 'Look at the tide <b>twice</b>', every: 'day', atHour: 9, atMinute: 0, projectId: harbor, trackId: null, enabled: false, catchUp: false })})`);
    await page.eval('refreshSchedules()');
    const first = page;
    await newWindow(page);
    second = (await app.windows(2)).find((one) => one !== first);
    await openOlder(second);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a scheduled task that is deleted comes back after a reload, in both windows', async () => {
    const prompts = (where) => where.eval(`window.api.listSchedules().then((list) => JSON.stringify((list.schedules || list).map(({ name, prompt, projectId, atHour }) => [name, prompt, projectId, atHour])))`);
    const before = await prompts(page);
    if (!before.includes('twice')) throw new Error(`no task to delete: ${before}`);
    const task = `schedulesForProject({ id: ${js(harbor)} }).length`;
    await page.waitFor('the task', `${task} === 1`);
    // The menu of the clock, at its place: which header has the clock is not what is looked at here.
    await page.eval(`showContextMenu(scheduleMenuItems(schedulesForProject({ id: ${js(harbor)} }), { projectId: ${js(harbor)} }), { x: 300, y: 200 })`);
    await page.eval(`[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent.includes('Morning'))._openSub()`);
    await choose(page, 'Delete…');
    await page.waitFor('the question', shown('.app-dialog-danger'));
    await sleep(800); // clicks in the first moment do not count (dialogs.js)
    await page.click('.app-dialog-danger', 'Delete');
    await noteSays('Deleted the scheduled task “Morning”');
    if (await prompts(page) !== '[]') throw new Error('it is still there');
    await picture();
    await second.waitFor('it to be gone in the other window', `${task} === 0`);
    await page.eval('window.beforeReload = true');
    await page.send('Page.reload');
    await page.waitFor('the new page', 'typeof openSessions !== "undefined" && !window.beforeReload', WAIT_MS);
    await openOlder(page);
    await undoInSwitcher('Morning', { shoot: true });
    for (const where of [page, second]) await where.waitFor('the task again', `${task} === 1`);
    if (await prompts(page) !== before) throw new Error(`it came back as ${await prompts(page)}, and was ${before}`);
  });

  await check('a double-click on the wrong row and a line typed there: the name comes back', async () => {
    const one = SESSIONS[4];
    const name = `document.querySelector(${js(`${row(one)} .session-summary`)})?.textContent`;
    const at = await page.eval(`(() => { const el = document.querySelector(${js(`${row(one)} .session-summary`)}); el.scrollIntoView({ block: 'center' }); const box = el.getBoundingClientRect(); return { x: box.left + 20, y: box.top + box.height / 2 }; })()`);
    for (const clickCount of [1, 2]) for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount });
    await page.waitFor('the box for the name', 'document.activeElement?.matches(".session-rename-input")');
    await page.typeLine('run the tests again');
    await page.waitFor('the wrong name', `${name} === 'run the tests again'`);
    await noteSays(`Renamed “${one.title}”`);
    await undoInBar();
    await page.waitFor('the name from before', `${name} === ${js(one.title)}`);
    await second.waitFor('it in the other window', `${name} === ${js(one.title)}`);
  });

  await check('a session moved to the wrong project goes back, and so does one taken out of its project', async () => {
    const one = SESSIONS[1];
    const filed = (id) => page.waitFor(`it to be in ${id}`, `(${record(one, 'projectId')} || null) === ${js(id)}`);
    await rowMenu(page, one, 'Move to project');
    await chooseBehind('Quay');
    await noteSays('to Quay, General');
    await filed(quay);
    await undoInBar();
    await filed(null);
    await page.eval(`window.api.setSessionAssignment(${js(one.id)}, ${js(quay)}, null)`);
    await filed(quay);
    await rowMenu(page, one, 'Move to track or project');
    await chooseBehind('Remove from Quay');
    await noteSays('from its project');
    await filed(null);
    await undoInBar();
    await filed(quay);
  });

  await check('labels that were emptied come back', async () => {
    const one = SESSIONS[2];
    const labels = `JSON.stringify(${record(one, 'labels')} || [])`;
    await page.eval(`window.api.setSessionLabels(${js(one.id)}, ['red', 'slow'], [])`);
    await page.waitFor('the labels', `${labels} === '["red","slow"]'`);
    await rowMenu(page, one, 'Labels');
    await page.waitFor('the box', 'document.activeElement?.matches(".sa-time")');
    await page.fill('.sa-time', '', 'the labels');
    await page.enter();
    await noteSays('Changed the labels');
    await page.waitFor('no label', `${labels} === '[]'`);
    await undoInBar();
    await page.waitFor('the labels again', `${labels} === '["red","slow"]'`);
  });

  await check('two are archived one after the other, and the first comes back too', async () => {
    const [one, two] = [SESSIONS[8], SESSIONS[12]];
    const inList = (session) => `!!document.querySelector(${js(row(session))})`;
    for (const session of [one, two]) {
      await rowMenu(page, session, 'Archive');
      await noteSays(`Archived “${session.title}”`);
      await page.waitFor('the row to go', `!(${inList(session)})`);
    }
    await undoInSwitcher(one.title);
    await page.waitFor('the first', inList(one));
    if (await page.eval(inList(two))) throw new Error('the second came back too');
    await undoInBar();
    await page.waitFor('the second', inList(two));
    await openSwitcher('undo archived');
    await page.waitFor('an answer', '!!document.querySelector(".quick-switch").textContent');
    if (await page.eval(`document.querySelector('.quick-switch').textContent.includes('Undo: Archived')`)) throw new Error('it is offered once more');
    await page.escape();
    await page.waitFor('the switcher to close', '!document.querySelector(".quick-switch")');
  });

  await check('a folder let go of at the wrong place, and one in a group it does not belong to, go back', async () => {
    const head = (name) => `#sidebar-content .project-group[data-project-path=${js(run[name])}] > .project-header`;
    // Folders without a running session are lines of their own: they are dragged by those.
    const placeOf = (name, part) => page.eval(`(() => { const el = document.querySelector(${js(head(name))}); el.scrollIntoView({ block: 'nearest' }); const box = el.getBoundingClientRect(); return { x: box.left + 60, y: box.top + box.height * ${part} }; })()`);
    const standsStill = () => page.waitFor('the list to stand still', '!document.getAnimations().some((a) => a.effect?.target?.closest?.("#sidebar-content"))');
    const drag = async (from, to, part) => {
      await standsStill();
      let data = null;
      page.onEvent = (method, params) => { if (method === 'Input.dragIntercepted') ({ data } = params); };
      await page.send('Input.setInterceptDrags', { enabled: true });
      try {
        const at = await placeOf(from, 0.5);
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...at });
        await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 });
        for (const by of [4, 12]) await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y + by, button: 'left', buttons: 1 });
        await waitFor('the folder to be dragged', () => data);
        await sleep(800); // a hand is not quicker, and until then the list is held for the click (sidebar-motion.js)
        const there = await placeOf(to, part);
        for (const type of ['dragEnter', 'dragOver', 'drop']) await page.send('Input.dispatchDragEvent', { type, ...there, data });
        await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...there, button: 'left', clickCount: 1 });
      } finally {
        await page.send('Input.setInterceptDrags', { enabled: false });
        page.onEvent = null;
      }
    };
    const names = await page.eval(`JSON.stringify([...document.querySelectorAll('#sidebar-content .project-group[data-project-path]')].map((el) => el.dataset.projectPath))`);
    const listed = JSON.parse(names).map((at) => PROJECTS.find((name) => run[name] === at)).filter(Boolean);
    const [first, last] = [listed[0], listed.at(-1)];
    let before = await order();
    await drag(last, first, 0.05);
    await noteSays('Moved “');
    if (await order() === before) throw new Error('nothing was moved');
    const firstShown = (name) => page.waitFor(`${name} to be the first in the list`, `document.querySelector('#sidebar-content .project-group[data-project-path]').dataset.projectPath === ${js(run[name])}`);
    await firstShown(last);
    await standsStill();
    await picture();
    await undoInBar();
    await page.waitFor('the order from before', `JSON.stringify([projectOrder, FolderGroups.all().map(({ name, folders }) => [name, folders])]) === ${js(before)}`);
    await firstShown(first);
    await page.eval(`FolderGroups.put([${js(run[first])}], { name: 'Boats' })`);
    await page.waitFor('the group in the list', `!!document.querySelector('#sidebar-content .folder-group .project-group')`);
    before = await order();
    await drag(last, first, 0.5);
    await noteSays('Moved “');
    await undoInBar();
    await page.waitFor('the group from before', `JSON.stringify([projectOrder, FolderGroups.all().map(({ name, folders }) => [name, folders])]) === ${js(before)}`);
    await second.waitFor('it in the other window', `FolderGroups.all()[0].folders.length === 1`);
  });

  await check('a session dragged to another place in the order by hand goes back', async () => {
    // Pinned, and not running: where one that runs is dropped goes by the real pointer (session-drag.js).
    const [one, two] = [SESSIONS[16], SESSIONS[20]];
    for (const { id } of [one, two]) await page.eval(`window.api.toggleStar(${js(id)})`);
    await page.pointerAway();
    await page.eval(`ListViews.choose({ order: 'hand' })`);
    const both = [one, two].map(row).join(', ');
    const rows = `[...document.querySelectorAll(${js(both)})].map((el) => el.dataset.sessionId).join()`;
    await page.waitFor('both above the fold, side by side', `(() => { const [a, b] = document.querySelectorAll(${js(both)}); return !!b && a.parentElement === b.parentElement && !a.closest('#older-fold') && !b.closest('#older-fold') && !document.getAnimations().length; })()`);
    const before = await page.eval(rows);
    const [upper, lower] = before.split(',').map((id) => row({ id }));
    const middle = (selector) => page.eval(`(() => { const box = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: box.left + box.width / 2, y: box.top + box.height / 2, height: box.height }; })()`);
    const mouse = (type, at, more) => page.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', ...more });
    const from = await middle(`${lower} .session-drag-handle`);
    const to = await middle(upper);
    await mouse('mouseMoved', from, { button: 'none' });
    await mouse('mousePressed', from, { clickCount: 1 });
    await sleep(800);
    for (const y of [from.y - 8, from.y - 16, to.y, to.y - to.height * 0.35]) await mouse('mouseMoved', { x: from.x, y }, { buttons: 1 });
    await mouse('mouseReleased', { x: from.x, y: to.y - to.height * 0.35 }, { clickCount: 1 });
    await noteSays('Moved “Invented work');
    await page.waitFor('the other order', `${rows} === ${js(before.split(',').reverse().join())}`);
    await undoInBar();
    await page.waitFor('the order from before', `${rows} === ${js(before)}`);
    await page.eval(`ListViews.choose({ order: 'used' })`);
  });

  await check('a bookmark with a note comes back with it', async () => {
    const one = SESSIONS[0];
    await viewMessages(page, one);
    const button = '.jsonl-entry:has(> .jsonl-mark) > .jsonl-mark';
    await page.waitFor('a message', shown(button));
    await page.click(button, 'the bookmark of a message');
    await page.waitFor('the field for the note', 'document.activeElement?.matches(".jsonl-note input")');
    await page.typeLine('the reason is here');
    const kept = (count) => page.waitFor(`${count} kept`, `window.api.getBookmarks().then(({ marks }) => marks.filter((mark) => mark.note === 'the reason is here').length === ${count})`);
    await kept(1);
    await page.click('.jsonl-marked > .jsonl-mark', 'the bookmark');
    await noteSays('Removed a bookmark and its note');
    await kept(0);
    await undoInBar();
    await kept(1);
    await page.waitFor('it in the message', `document.querySelector('.jsonl-note input')?.value === 'the reason is here'`);
    await page.escape();
  });

  await check('a next message that was deleted comes back after its box is closed', async () => {
    const one = SESSIONS[3];
    await page.eval(`void openSession(sessionMap.get(${js(one.id)}))`);
    await says(page, one.id, 'stand-in ready', WAIT_MS);
    const waiting = `window.api.nextMessages('list', ${js(one.id)}).then((view) => (view.items || []).map((item) => item.text).join('|'))`;
    await page.eval(`window.api.nextMessages('pause', ${js(one.id)}).then(() => window.api.nextMessages('add', ${js(one.id)}, 'then paint the gate'))`);
    await page.waitFor('it to wait', `${waiting}.then((text) => text === 'then paint the gate')`);
    await page.eval(`window.NextMessages.open(${js(one.id)})`);
    await page.click('.nm-tools [data-action="delete"]', 'Delete');
    await page.waitFor('it to be gone', `${waiting}.then((text) => text === '')`);
    await page.escape();
    await page.waitFor('the box to close', '!document.querySelector(".nm-box")');
    await undoInSwitcher('paint the gate');
    await page.waitFor('it to wait again', `${waiting}.then((text) => text === 'then paint the gate')`);
  });
}

module.exports = { projects: Object.fromEntries(PROJECTS.map((name) => [name, name])), fill, runChecks, totalMs: 120000 };
