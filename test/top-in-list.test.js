'use strict';
// What the code around the Sessions list knows of the boxes on top (public/active-top.js): the
// height of the rows, the clicks between them, how they slide, and a draw in the middle of a drag.

const test = require('node:test');
const assert = require('node:assert/strict');
const { listPage } = require('../test-support/list-page');
const { cut, load } = require('../test-support/source-cut');

const project = (projectPath, ...ids) => ({ projectPath, sessions: ids.map((sessionId, i) => ({ sessionId, modified: new Date(Date.now() - i * 3600000).toISOString() })) });
const boot = (more = {}) => listPage({ projects: [project('/w/live', 'run', 'old'), project('/w/shop', 'a', 'b')], onTop: true, activePtyIds: new Set(['run', 'old', 'a']), ...more });

test('the headers on top count for the height of a row while they are lines, and not when the cards have their own', () => {
  const projects = [project('/w/live', 'run', 'old'), project('/w/shop', 'a', 'b')];
  projects[1].sessions[1].starred = 1;    // a line under the boxes
  const page = boot({ projects });
  Object.assign(page.list, { clientHeight: 700, style: { getPropertyValue: () => '', setProperty() {} } });
  for (const el of page.list.querySelectorAll('.others-head')) el.offsetHeight = 28;
  const counted = (cardsPx) => {
    let seen = null;
    load(cut('public/sidebar-layout.js', 'function fitRows(', '/**\n * After every render'), { file: 'public/sidebar-layout.js', globals: {
      window: { ActiveTop: { fit: () => cardsPx } }, FOLDER_UNDER_PX: 300, UNDER_NAME_PX: 12, CARDS_EDGES_PX: 10, countLinePx: () => 28, sidebarList: page.list, SidebarMotion: page.context.SidebarMotion,
      SidebarModel: { fitRowHeight: ({ rows, headers, availablePx }) => { seen = { rows, headers, availablePx }; return 32; } },
    } }).fitRows();
    return seen;
  };
  assert.deepEqual(counted(0), { rows: 4, headers: 2, availablePx: 700 });
  assert.deepEqual(counted(200), { rows: 1, headers: 0, availablePx: 490 });
});

test('the second click of a double click belongs to a header on top as to any other part, and a click between the boxes to none', () => {
  const listeners = {};
  const page = boot();
  page.list.addEventListener = (type, run) => { listeners[type] ||= run; };
  load(cut('public/sidebar-layout.js', "const NOTHING = Symbol('no part", "sidebarList.addEventListener('mousedown'"), { file: 'public/sidebar-layout.js', globals: { sidebarList: page.list } });
  const goesOn = (target, detail) => { let stopped = false; listeners.click({ target, detail, stopPropagation: () => { stopped = true; }, preventDefault() {} }); return !stopped; };
  const [one, two] = page.list.querySelectorAll('.top-head');
  goesOn(one, 1);
  assert.equal(goesOn(two, 2), false, 'another header has come under the pointer');
  goesOn(one, 1);
  assert.equal(goesOn(one.querySelector('.card-project'), 2), true);
  // After one that hit nothing the next click is meant.
  for (const gap of ['.card-group', '.group-cards']) {
    goesOn(page.list.querySelector(gap), 1);
    assert.equal(goesOn(two, 2), true, gap);
  }
});

test('a project on top is a block that slides with its sessions, and nothing is looked for inside its header', () => {
  const page = boot();
  const { SidebarMotion } = page.context;
  assert.equal(SidebarMotion.outline(page.list, '.project-new-btn').length, 0);
  page.page.document.hidden = false;
  for (const el of page.list.querySelectorAll('div')) el.checkVisibility = () => true;
  const { folderId } = page.context;
  const keys = [...SidebarMotion.places(page.list).keys()];
  assert.ok(keys.includes(`active-top ag-${folderId('/w/shop')}`), keys.join());
  assert.ok(keys.includes(`ag-${folderId('/w/shop')} si-a`), 'its sessions go by their place in it');
});

test('a draw in the middle of a drag leaves the marks on the boxes', () => {
  const page = boot({ morphdom: (from, to, { onBeforeElUpdated }) => {
    for (const el of to.querySelectorAll('.card-group')) {
      const was = from.querySelector('#' + el.id);
      if (was) onBeforeElUpdated(Object.assign(was, { localName: 'div' }), el);
    }
    from.replaceChildren(...to.children);
  } });
  const [one, two] = page.list.querySelectorAll('.card-group');
  one.classList.add('dragging');
  two.classList.add('drop-after');
  page.draw();
  assert.deepEqual(page.list.querySelectorAll('.card-group').map((el) => el.className), ['card-group dragging', 'card-group drop-after']);
});
