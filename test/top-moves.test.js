'use strict';
// A project on top of the Sessions list is moved with the mouse (public/project-drag.js) and with
// Alt+Up and Alt+Down (public/list-hand.js). Where it goes is in active-model.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');

/** Three projects on top, each 100 px high with 10 px between them, over two folders of the list below. */
function boot() {
  const page = keyPage();
  const list = page.make('div', { id: 'sidebar-content' });
  page.document.getElementById = (id) => (id === 'sidebar-content' ? list : null);
  const seen = { put: [], notes: [], folders: 0, back: 0 };
  const move = { isAsMoved: () => true, back: () => { seen.back += 1; } };
  const ActiveTop = {
    put: (...all) => { seen.put.push(all); return move; },
    putProject: (...all) => { seen.put.push(all); return move; },
  };
  Object.assign(page.window, { ActiveTop, SessionChains: { partsOf: (session) => [session] } });
  load([read('list-hand.js').replace(/^/, 'var ListHand;\n'), 'ListHand = window.ListHand;', read('project-drag.js')].join('\n'), {
    file: 'public/project-drag.js',
    globals: {
      ...page.globals, module: undefined, ActiveTop, sidebarContent: list, sessionMap: new Map(), sessionSignals: new Map(), localStorage: { getItem: () => null, setItem() {} },
      SidebarMotion: { setDragging() {} }, FolderGroups: { groupOf: () => null, dropMark: () => { seen.folders += 1; return 'before'; } }, showStatusNote: (note) => seen.notes.push(note), sessionNameOf: (id) => `name of ${id}`,
    },
  });
  const box = (el, top, height) => { el.getBoundingClientRect = () => ({ top, height, bottom: top + height, left: 0, right: 300, width: 300 }); return el; };
  const add = (parent, className, data = {}, tag = 'div') => Object.assign(page.make(tag, { parent, className, attrs: data.sessionId ? { 'data-session-id': data.sessionId } : {} }), { dataset: data });
  const cards = add(list, 'active-cards');
  const beside = (by) => ({ get() { return this.parentElement.children[this.parentElement.children.indexOf(this) + by] || null; } });
  Object.defineProperties(Object.getPrototypeOf(cards), { nextElementSibling: { ...beside(1), configurable: true }, previousElementSibling: { ...beside(-1), configurable: true } });
  const tops = ['one', 'two', 'three'].map((name, i) => {
    const group = box(add(cards, 'card-group', { projectPath: `/w/${name}` }), i * 110, 100);
    const head = add(group, 'top-head');
    head.tabIndex = 0;
    add(head, 'card-project', {}, 'button').text = name;
    const inside = add(group, 'group-cards');
    const rows = ['a', 'b'].map((id) => add(inside, 'session-item', { sessionId: `${name}-${id}` }));
    return { group, head, rows };
  });
  const folder = box(add(list, 'project-group', { projectPath: '/w/one' }), 400, 30);
  const folderHead = add(folder, 'project-header');
  const drag = (type, el, clientY = 0) => page.dispatch(el, { type, clientY, dataTransfer: { setData() {} } });
  return { page, seen, tops, folderHead, cards, list, drag };
}

test('a project is dragged by its header, and can be taken back', () => {
  const { seen, tops: [one, two, three], drag } = boot();
  drag('dragstart', three.head);
  assert.ok(three.group.classList.contains('dragging'));
  assert.equal(drag('dragover', one.rows[0], 10).defaultPrevented, true);
  assert.ok(one.group.classList.contains('drop-before'));
  drag('dragover', two.rows[1], 190);
  assert.deepEqual([one, two].map(({ group }) => group.className), ['card-group', 'card-group drop-after']);
  drag('drop', one.head, 10);
  assert.deepEqual([seen.put, three.group.className], [[['/w/three', '/w/one', false]], 'card-group']);
  assert.equal(seen.notes[0].text, 'Moved “three”');
  seen.notes[0].action.run();
  assert.equal(seen.back, 1);
});

test('between two projects it goes under the one above', () => {
  const { seen, tops: [one, , three], cards, drag } = boot();
  drag('dragstart', three.head);
  drag('drop', cards, 104);
  assert.deepEqual([seen.put, one.group.className], [[['/w/three', '/w/one', true]], 'card-group']);
});

test('in the empty part of the list under them it goes behind the last one, but not in All', () => {
  const { seen, tops: [one, , three], list, drag } = boot();
  drag('dragstart', one.head);
  assert.equal(drag('dragover', list, 700).defaultPrevented, false, 'the folders stand there');
  list.className = 'is-active-view';
  assert.equal(drag('dragover', list, 700).defaultPrevented, true);
  assert.ok(three.group.classList.contains('drop-after'));
  drag('drop', list, 700);
  assert.deepEqual(seen.put, [['/w/one', '/w/three', true]]);
});

test('one that has ended and waits for the pointer to leave is no neighbor', () => {
  const { page, seen, tops: [one, two, three], drag } = boot();
  for (const row of two.rows) row.className += ' held-gone';
  one.head.focus();
  page.press('ArrowDown', { altKey: true });
  drag('dragstart', three.head);
  drag('drop', two.head, 112);
  three.rows[1].className += ' held-gone';
  three.rows[0].tabIndex = 0;
  three.rows[0].focus();
  page.press('ArrowDown', { altKey: true });
  assert.deepEqual(seen.put, [['/w/one', '/w/three', true], ['/w/three', '/w/one', true]]);
});

test('a project on top goes to no folder of the list, and a folder not between those on top', () => {
  const { seen, tops: [one], folderHead, drag } = boot();
  drag('dragstart', one.head);
  assert.equal(drag('dragover', folderHead, 410).defaultPrevented, false);
  drag('drop', folderHead, 410);
  drag('dragend', one.head);
  drag('dragstart', folderHead);
  assert.equal(drag('dragover', one.head, 10).defaultPrevented, false);
  drag('drop', one.head, 10);
  assert.deepEqual([seen.put, seen.folders], [[], 0]);
});

test('Alt+Up and Alt+Down move the project from its header and a session in its project, without a note', () => {
  const { page, seen, tops: [one, two, three] } = boot();
  two.head.focus();
  page.press('ArrowUp', { altKey: true });
  one.head.focus();
  page.press('ArrowUp', { altKey: true });    // it is the first one
  page.press('ArrowDown', { altKey: true });
  const [first, last] = three.rows;
  last.tabIndex = 0;
  last.focus();
  page.press('ArrowDown', { altKey: true });    // the last one, and no project comes after it
  page.press('ArrowUp', { altKey: true });
  assert.deepEqual(seen.put, [['/w/two', '/w/one', false], ['/w/one', '/w/two', true], [last.dataset.sessionId, first.dataset.sessionId, false]]);
  assert.equal(seen.notes.length, 0);
});
