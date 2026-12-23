'use strict';
// What is typed on a project's page (public/projects-view.js) while the page is
// drawn again: a name on the Settings tab, a new todo, an edit in place.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');
const { El } = require('../test-support/viewer-page');

const VIEW = 'public/projects-view.js';
const settled = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** An input the user is in, inside an element of this class. */
function field(within, props) {
  const box = Object.assign(new El(), { className: within });
  const input = Object.assign(new El('input'), props);
  box.appendChild(input);
  return { box, input };
}

test('a name typed on the Settings tab keeps the page from being drawn again, an untouched field does not', () => {
  const { box, input } = field('ws-settings', { type: 'text', defaultValue: 'Harbor', value: 'Harb' });
  const document = { activeElement: input };
  const page = load(cut(VIEW, 'function editingInPage() {', '/** What a track card is currently showing of it'), { file: VIEW, globals: { document, projectViewer: box } });
  assert.equal(page.editingInPage(), true);
  input.value = 'Harbor';
  assert.equal(page.editingInPage(), false);
  Object.assign(input, { type: 'checkbox', value: 'on', defaultValue: '' });
  assert.equal(page.editingInPage(), false, 'a switch holds nothing that is typed');
});

test('a name that is typed is kept until its field is left, and saved when the page that had it is gone', () => {
  const kept = new Map();
  const TypedDrafts = { keep: (place, text) => kept.set(place, text), take: (place) => kept.get(place) ?? null, drop: (place) => kept.delete(place) };
  const { saveWhenLeft } = load(cut(VIEW, 'function saveWhenLeft(', '/** Show a "Saved" mark for a moment.'), { file: VIEW, globals: { TypedDrafts } });
  const saved = [];
  const draw = () => {
    const input = Object.assign(new El('input'), { value: 'Harbor' });
    saveWhenLeft(input, 'project-name:p1', () => saved.push(input.value));
    return input;
  };
  const type = (input, text) => { input.value = text; input.fire('input'); };
  let input = draw();
  type(input, 'Pier');
  assert.deepEqual([...kept], [['project-name:p1', 'Pier']]);
  input = draw(); // the page has crashed, and is there again
  assert.deepEqual([input.value, saved, kept.size], ['Pier', ['Pier'], 0]);
  type(input, 'Quay');
  input.onblur();
  assert.deepEqual([draw().value, saved], ['Harbor', ['Pier', 'Quay']]);
});

test('a session that writes the todos has only what shows them drawn again', async () => {
  const drawn = [];
  let tab;
  let changed;
  const project = { id: 'p1' };
  const side = { _shown: 'old' };
  load(cut(VIEW, 'window.api.onProjectPlanChanged?.(', '// --- Files tab: the project folder'), {
    file: VIEW,
    globals: {
      window: { api: { onProjectPlanChanged: (fn) => { changed = fn; } } },
      findTreeProject: () => project, selectedProject: () => project, loadProjectFiles: async () => {},
      activeTab: 'projects', projectsUi: { working: false }, editingInPage: () => false, projectTab: () => tab,
      projectViewer: { style: {}, querySelector: () => side }, sideCardsKey: () => 'new',
      renderOverview: () => drawn.push(`${tab}: page`), renderPlanTab: () => drawn.push(`${tab}: plan`), renderSideCards: () => { drawn.push(`${tab}: cards`); side._shown = 'new'; }, renderPlanMeta: () => drawn.push(`${tab}: count`),
    },
  });
  for (tab of ['overview', 'plan', 'settings', 'files', 'git']) { changed('p1'); await settled(); }
  assert.deepEqual(drawn, ['overview: count', 'overview: cards', 'plan: plan', 'settings: count', 'files: count', 'git: count']);
  drawn.length = 0;
  tab = 'overview';
  changed('p1');
  await settled();
  assert.deepEqual(drawn, ['overview: count'], 'cards that show it already stay');
});

test('a session that writes does not put the terminal of a project over the open settings', () => {
  const shown = (display) => ({ style: { display } });
  const visibleOnly = { classList: { contains: () => true, add() {} } };
  const covered = (settings) => {
    const terminalArea = shown('none');
    const page = load(cut(VIEW, 'function ensureWorkingTerminalVisible(', '/**\n * True while the user is typing a todo'), {
      file: VIEW,
      globals: {
        projectsUi: { working: true }, gridViewActive: false, activeTaskView: null, activeSessionId: 's',
        settingsViewer: shown(settings), jsonlViewer: shown('none'), openSessions: new Map([['s', { element: visibleOnly }]]), sessionMap: new Map(),
        projectNavigation: () => ({ mode: 'session', sessionId: 's' }), projectForSession: () => null,
        mainEl: visibleOnly, projectStrip: shown(''), projectPanes: shown(''), terminalArea, placeholder: shown('none'),
        document: { getElementById: () => shown('') }, fitAndScroll() {},
      },
    });
    page.ensureWorkingTerminalVisible({ id: 'p1' });
    return terminalArea.style.display === 'none';
  };
  assert.equal(covered('flex'), true, 'what is typed there would be out of sight');
  assert.equal(covered('none'), false, 'a terminal that was lost still comes back');
});

// --- A new todo ---

function todoPage(append) {
  const project = { id: 'p1' };
  const page = load(cut(VIEW, '// Text typed for a new todo, until', "/** Open one of the project's own files on the Files tab"), {
    file: VIEW,
    globals: { document: { createElement: (tag) => Object.assign(new El(tag), { value: '' }) }, appendTodo: append },
  });
  /** Draws the list, as the cards and the Plan tab do. */
  page.draw = () => {
    const list = new El();
    list.prepend = (el) => list.insertBefore(el, list.firstChild);
    if (peek(page, 'todoDrafts').isOpen('p1')) page.openTodoField(project, list, () => { page.added = true; }, { focus: false });
    return list;
  };
  page.open = (list) => page.openTodoField(project, list, () => { page.added = true; });
  page.field = (list) => list.querySelector('.ws-todo-input');
  page.write = (list, text) => { page.field(list).value = text; page.field(list).oninput(); };
  return page;
}

test('a typed todo comes back when the list is drawn again; after Escape with the button, and still has its text', () => {
  const page = todoPage();
  const list = page.draw();
  page.open(list);
  page.write(list, 'buy rope');
  const again = page.draw();
  assert.equal(page.field(again).value, 'buy rope');
  page.field(again).onkeydown({ key: 'Escape' });
  const last = page.draw();
  assert.equal(page.field(last), null);
  page.open(last);
  assert.equal(page.field(last).value, 'buy rope');
});

test('a todo that could not be written stays in the field, and can be sent again', async () => {
  const sent = [];
  const page = todoPage(async (_project, text) => { sent.push(text); return sent.length > 1; });
  const list = page.draw();
  page.open(list);
  page.write(list, 'buy rope');
  const first = page.field(list).onkeydown({ key: 'Enter' });
  assert.equal(page.field(page.draw()), null, 'while it is written no second field offers it');
  await first;
  assert.equal(page.field(list).disabled, false);
  assert.equal(page.field(page.draw()).value, 'buy rope');
  await page.field(list).onkeydown({ key: 'Enter' });
  assert.equal(page.added, true);
  assert.equal(page.field(page.draw()), null);
  assert.deepEqual(sent, ['buy rope', 'buy rope']);
});

test('a todo that could not be written does not take the place of one that was begun meanwhile', async () => {
  let fail;
  const page = todoPage(() => new Promise((done) => { fail = () => done(false); }));
  const list = page.draw();
  page.open(list);
  page.write(list, 'buy rope');
  const first = page.field(list).onkeydown({ key: 'Enter' });
  const other = page.draw();
  page.open(other);
  page.write(other, 'mend the wall');
  fail();
  await first;
  assert.equal(page.field(other).value, 'buy rope mend the wall');
  assert.equal(page.field(page.draw()).value, 'buy rope mend the wall');
});

// --- An edit in place ---

test('an edit in place stays while another program has the focus, and ends when the field is left', () => {
  const document = { createElement: (tag) => Object.assign(new El(tag), { select() {} }), activeElement: null };
  const page = load(cut(VIEW, 'function editItemInline(', 'async function toggleFileLine('), { file: VIEW, globals: { document } });
  const row = new El();
  const text = row.appendChild(new El('span'));
  page.editItemInline({ id: 'p1' }, 'todos', { text: 'one' }, text);
  const input = row.querySelector('.ws-todo-edit');
  document.activeElement = input;
  input.onblur();
  assert.equal(input.isConnected || row.contains(input), true);
  document.activeElement = null;
  input.onblur();
  assert.equal(row.contains(text), true);
  assert.equal(row.contains(input), false);
});

test('an edit in place that is left is saved, once the click that left it is over; Escape puts the text back', async () => {
  const sent = [];
  const heard = {};
  const asked = [];
  let isSure = false;
  let pressed = null;
  const document = {
    createElement: (tag) => Object.assign(new El(tag), { select() {} }), activeElement: null,
    querySelector: () => pressed, addEventListener: (type, fn) => { heard[type] = fn; }, removeEventListener: (type) => { delete heard[type]; },
  };
  const page = load(cut(VIEW, 'const pressOver = ', 'async function toggleFileLine('), {
    file: VIEW,
    globals: { document, confirmDialog: async (text) => { asked.push(text); return isSure; }, setTimeout: setImmediate, window: { api: { editPlanItem: async (_id, _kind, line, text) => { sent.push(text); return { line, key: `- ${text}` }; } } } },
  });
  const edit = (item, words) => {
    const row = new El();
    const text = row.appendChild(new El('span'));
    page.editItemInline({ id: 'p1' }, 'todos', item, text);
    const input = row.querySelector('.ws-todo-edit');
    input.value = words;
    return { input, text, row };
  };
  const item = { text: 'one', line: 4, key: '- one' };
  const { input, text, row } = edit(item, 'two');
  pressed = {};
  input.onblur();
  await settled();
  assert.deepEqual(sent, [], 'the list is drawn anew by the save, and the press would lose its click');
  heard.pointerup();
  await item.saving;
  assert.deepEqual([sent, item.text, item.key, text.textContent, row.contains(input)], [['two'], 'two', '- two', 'two', false]);
  assert.deepEqual(Object.keys(heard), []);

  pressed = null;
  const escape = async (one) => { one.input.onkeydown({ key: 'Escape', preventDefault() {} }); one.input.onblur(); await settled(); };
  const other = edit({ text: 'three', line: 5, key: '- three' }, 'not this');
  await escape(other);
  assert.deepEqual([asked.length, sent, other.row.contains(other.input), other.input.disabled], [1, ['two'], true, false], 'Cancel: the text is still there');
  isSure = true;
  await escape(other);
  assert.deepEqual([asked.length, sent, other.row.contains(other.text)], [2, ['two'], true]);
  const same = edit({ text: 'four', line: 6, key: '- four' }, 'four');
  await escape(same);
  assert.deepEqual([asked.length, same.row.contains(same.text)], [2, true], 'nothing typed, nothing asked');
});

test('Enter leaves a field of the settings, which saves it, and so does Escape: what was typed is not lost', () => {
  const { settingsFieldKeys } = load(cut(VIEW, 'function settingsFieldKeys(e) {', '/** Show a "Saved" mark'), { file: VIEW });
  const press = (key) => {
    const target = { value: 'Harb', defaultValue: 'Harbor', left: 0, blur() { this.left++; } };
    settingsFieldKeys({ key, target, preventDefault() {}, stopPropagation() {} });
    return [target.value, target.left];
  };
  assert.deepEqual(press('Enter'), ['Harb', 1]);
  assert.deepEqual(press('Escape'), ['Harb', 1]);
  assert.deepEqual(press('a'), ['Harb', 0]);
});
