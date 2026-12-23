'use strict';
// What stays where it is in the Sessions list (public/list-stays.js, list-place.js), and what a
// second click hits: each of these was a surprise of somebody who had just clicked.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('node:vm');
const { listPage } = require('../test-support/list-page');
const { ROOT, cut, load } = require('../test-support/source-cut');
const { createFolds, createStays } = require('../public/list-stays');

const HOUR = 3600000;
const now = Date.now();
const project = (projectPath, names, from) => ({ projectPath, sessions: names.map((sessionId, i) => ({ sessionId, modified: new Date(now - (from + i) * HOUR).toISOString() })) });
const idOf = (p) => 'project-' + p.replace(/[^a-zA-Z0-9-]/g, (c) => '_' + c.charCodeAt(0).toString(16) + '_');
const head = (p) => 'ph-' + idOf(p);
const PROJECTS = () => [project('/w/live', ['run', 'old'], 0), project('/w/shop', ['a', 'b', 'c'], 10), project('/w/docs', ['x', 'y'], 20)];
const boot = (more = {}) => listPage({ projects: PROJECTS(), activePtyIds: new Set(['run']), ...more });
/** The lines, those of the Older fold with a mark. */
const seen = (page) => page.lines().map((line) => line.trim());
const inFold = (page) => page.list.querySelectorAll('.session-item').filter((row) => row.closest('#older-fold')).map((row) => row.id.slice(3));

test('a session opened from the Older fold keeps its row there until another one is on screen', async () => {
  const page = boot({ storage: { olderFoldOpen: '1' } });
  const before = inFold(page);
  await page.show('c');
  page.context.activePtyIds.add('c');
  page.draw();
  assert.deepEqual(inFold(page), before);
  // Used now, it does not go to the top of its folder either, nor its folder to the top of the fold.
  page.projects[1].sessions[2].modified = new Date(now + HOUR).toISOString();
  page.projects[2].sessions[0].modified = new Date(now - HOUR / 2).toISOString();
  page.draw();
  assert.deepEqual(inFold(page).filter((id) => 'abc'.includes(id)), ['a', 'b', 'c']);
  await page.show('run');
  assert.ok(!inFold(page).includes('c'));
  assert.deepEqual(seen(page).slice(0, 4), ['live', 'run', 'shop', 'c'], 'it runs, so it is with those that are open');
});

test('a folder of the Older fold that shows all still does after a filter or a search, and "show fewer" is kept too', () => {
  const names = ['a0', 'a1', 'a2', 'a3', 'a4', 'a5'];
  const page = listPage({ projects: [project('/w/live', ['run'], 0), project('/w/shop', names, 10)], activePtyIds: new Set(['run']), storage: { olderFoldOpen: '1' } });
  const line = 'older-' + idOf('/w/shop');
  const filter = (on) => { page.context.showRunningOnly = on; page.draw(); };
  const search = (ids) => { page.context.searchMatchIds = ids && new Set(ids); page.draw(); };
  assert.deepEqual(inFold(page), names.slice(0, 3));
  page.click(line);
  assert.deepEqual(inFold(page), names);
  filter(true);
  filter(false);
  assert.deepEqual(inFold(page), names, 'after a filter');
  search(['run']);
  search(null);
  assert.deepEqual(inFold(page), names, 'after a search');
  assert.ok(page.byId(line).classList.contains('expanded'));
  page.click(line);
  filter(true);
  filter(false);
  assert.deepEqual(inFold(page), names.slice(0, 3));
  assert.ok(!page.byId(line).classList.contains('expanded'));
});

test('with the fold closed the session on screen is with its project: nothing hides it', async () => {
  const page = boot({ storage: { olderFoldOpen: '1' } });
  await page.show('c');
  page.context.activePtyIds.add('c');
  page.storage.olderFoldOpen = '0';
  page.draw();
  assert.deepEqual(seen(page).slice(0, 4), ['live', 'run', 'shop', 'c']);
});

test('one that is opened under its project moves neither itself nor the project, also when it is another one\'s turn', async () => {
  const page = boot();
  page.click(head('/w/docs'));
  const before = page.lines();
  await page.show('y');
  page.context.activePtyIds.add('y');
  page.draw();
  assert.deepEqual(page.lines(), before);
  await page.show('run');
  assert.deepEqual(seen(page).slice(0, 6), ['live', 'run', 'shop', 'docs', 'y', 'x'], 'the one that runs is first in its project, which is where it was');
  page.click(head('/w/docs'));
  assert.deepEqual(seen(page).slice(0, 4), ['live', 'run', 'shop', 'docs']);
  page.context.activePtyIds.delete('y');
  page.draw();
  assert.equal(page.context.window.ListStays.isLow('/w/docs', false, false), false);
});

test('grouped by state the session on screen is in the list, also when its row stood under its project', async () => {
  const page = boot();
  page.click(head('/w/docs'));
  await page.show('y');
  page.context.activePtyIds.add('y');
  page.draw();
  let listed;
  page.context.ListViews = { now: () => ({ group: 'state', order: 'used' }), refold() {}, build: (folders) => { listed = folders.flatMap(({ visible }) => visible.map((session) => session.sessionId)); return []; } };
  page.draw();
  assert.ok(listed.includes('y'));
});

test('a session that ends while it is on screen keeps its row until another one is', async () => {
  const page = boot();
  await page.show('run');
  page.draw();
  page.context.activePtyIds.delete('run');
  page.draw();
  assert.deepEqual(seen(page).slice(0, 2), ['live', 'run']);
  await page.show('a');
  assert.ok(!seen(page).includes('run'));
});

test('one that has gone where it belongs stays there when it is shown again: with no session on screen between, too', async () => {
  const page = boot();
  page.click(head('/w/docs'));
  await page.show('y');
  page.context.activePtyIds.add('y');
  page.draw();
  await page.show(null);    // the log of a task, the page of a project
  const before = page.lines();
  assert.deepEqual(before.map((line) => line.trim()).slice(3, 6), ['docs', 'y', 'x']);
  await page.show('y');
  page.draw();
  assert.deepEqual(page.lines(), before);
});

test('newer ones do not push the row of the session on screen behind "more" or "show all"', async () => {
  for (const storage of [{ openHere: '[["/w/shop","newest"]]' }, { olderFoldOpen: '1' }]) {
    const page = listPage({ projects: [project('/w/live', ['run'], 0), project('/w/shop', ['new', 'a', 'b', 'c'], 10)], activePtyIds: new Set(['run', 'new']), storage });
    await page.show('c');
    page.context.activePtyIds.add('c');
    page.draw();
    page.context.activePtyIds.delete('new');
    for (let draw = 0; draw < 2; draw++) {
      page.draw();
      const row = page.byId('si-c');
      assert.ok(row && row.getClientRects().length && !row.classList.contains('older-rest'), `draw ${draw}: ${page.lines().join()}`);
      assert.ok(row.closest('#older-fold, .older-here'));
    }
  }
});

test('an archived one goes at once', () => {
  let id = 'a';
  const stays = createStays({ activeId: () => id, placeOf: () => 'above', usedMs: () => 1 });
  assert.equal(stays.isOlder({ sessionId: 'a' }, false, true), false);
  assert.equal(stays.isOlder({ sessionId: 'a' }, true, true), false);
  assert.equal(stays.isOlder({ sessionId: 'a', archived: 1 }, true, true), true);
  id = 'b';
  assert.equal(stays.isOver(), false, 'it is where it belongs, so nothing has to be drawn');
});

test('one whose row nobody sees, behind "show all", goes to its project when it is opened from elsewhere', () => {
  let place = null;
  const stays = createStays({ activeId: () => 'a', placeOf: () => place, usedMs: () => 1 });
  assert.equal(stays.isOlder({ sessionId: 'a' }, true, true), true);
  assert.equal(stays.isOlder({ sessionId: 'a' }, false, true), false, 'it runs now');
  place = 'above';
  assert.equal(stays.isOlder({ sessionId: 'a' }, true, true), false, 'and there it stays');
});

test('a search shows what it found in a folded project, and folds it again at its end, also one it found nothing in', () => {
  const page = boot();
  page.context.activePtyIds.add('x');
  page.draw();
  const folded = (p) => page.byId(head(p)).classList.contains('collapsed');
  for (const p of ['/w/live', '/w/docs']) page.click(head(p));
  assert.deepEqual([folded('/w/live'), folded('/w/docs')], [true, true]);
  page.context.searchMatchIds = new Set(['run', 'old']);
  page.draw();
  assert.deepEqual(seen(page), ['live', 'run', 'old']);
  page.click(head('/w/live'));
  page.draw();
  assert.deepEqual(seen(page), ['live'], 'what is folded meanwhile is folded');
  page.click(head('/w/live'));
  page.context.searchMatchIds = null;
  page.draw();
  assert.deepEqual([folded('/w/live'), folded('/w/docs')], [true, true]);
});

/** With the other groupings (list-views.js). search: the ids a search found, null to end it. */
function bootGrouped(more) {
  const page = boot({ localStorage: { getItem: () => null, setItem() {} }, ListHand: { places: () => () => undefined }, sessionOnScreen: () => null, stampHtml: (el, html) => { el.innerHTML = html; }, ...more });
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'public/list-views.js'), 'utf8'), page.context);
  Object.assign(page.context, { buildSessionItem: ({ sessionId }) => {
    const row = Object.assign(page.page.document.createElement('div'), { id: 'si-' + sessionId, className: 'session-item' });
    row.append(Object.assign(page.page.document.createElement('span'), { className: 'session-summary' }));
    row.dataset.sessionId = sessionId;
    return row;
  } });
  page.draw();
  const search = (ids) => { page.context.searchMatchIds = ids && new Set(ids); page.draw(); };
  const group = (by) => page.context.window.ListViews.choose({ group: by });
  return { page, search, group, folded: (id) => page.byId(id).classList.contains('collapsed') };
}

test('folders that were folded are folded again after a search during which the list was grouped otherwise', () => {
  const { page, search, group, folded: isFolded } = bootGrouped();
  const folded = () => isFolded(head('/w/live'));
  page.click(head('/w/live'));
  assert.equal(folded(), true);
  search(['run']);
  group('state');
  search(null);
  group('folder');
  assert.equal(folded(), true, 'the search ended in the other grouping');
  search(['run']);
  group('state');
  group('folder');
  assert.equal(folded(), false, 'what was found is seen');
  search(null);
  assert.equal(folded(), true);
});

/** Grouped by state, with two sessions that run. idle: the group "Idle"; is(id, state) and draw. */
function bootStates() {
  const states = new Map();
  const found = bootGrouped({ activePtyIds: new Set(['run', 'old']) });
  const { page } = found;
  page.context.stateForSession = ({ sessionId }) => ({ state: states.get(sessionId) || (page.context.activePtyIds.has(sessionId) ? 'idle' : '') });
  const is = (id, state) => { states.set(id, state); page.draw(); };
  const rowSeen = () => !!page.byId('si-run')?.getClientRects().length;
  return { ...found, is, rowSeen, idle: 'ph-list-quiet' };
}

test('a search hit that moves into a group that was folded is seen there, and the group is folded again afterwards', () => {
  const { page, search, group, folded, is, rowSeen, idle } = bootStates();
  group('state');
  page.click(idle);
  is('run', 'running');
  search(['run']);
  is('run', 'idle');
  assert.ok(rowSeen(), 'its turn ended while the search was on');
  search(null);
  assert.equal(folded(idle), true);
});

test('a folded group that had left the list before the search began does not hide what is found', () => {
  const { page, search, group, folded, is, rowSeen, idle } = bootStates();
  group('state');
  page.click(idle);
  is('run', 'running');
  is('old', 'running');
  assert.equal(page.byId(idle), null);
  search(['run']);
  is('run', 'idle');
  assert.ok(rowSeen());
  search(null);
  assert.equal(folded(idle), true);
});

test('grouped by state while a filter is on, a group that was folded before shows what was found', () => {
  const { page, search, group, folded, rowSeen, idle } = bootStates();
  group('state');
  page.click(idle);
  group('folder');
  search(['run']);
  group('state');
  assert.ok(rowSeen());
  search(null);
  assert.equal(folded(idle), true);
});

test('a folded folder stays folded when the grouping was changed back to Folder during a filter that found something in it', () => {
  const { page, search, group, folded } = bootGrouped();
  page.click(head('/w/live'));
  group('state');
  search(['run']);
  group('folder');
  search(null);
  assert.equal(folded(head('/w/live')), true);
});

test('a folder whose last session ends during a filter is not folded afterwards: it would hide the next one that starts', () => {
  for (const isGrouped of [false, true]) {
    const { page, search, group } = bootGrouped({ activePtyIds: new Set(['run', 'a']) });
    const { activePtyIds } = page.context;
    page.click(head('/w/live'));
    if (isGrouped) {
      group('state');
      activePtyIds.delete('run');
      page.draw();
    }
    search(['a']);
    if (isGrouped) group('folder');
    activePtyIds.delete('run');
    search(null);
    assert.ok(page.byId(idOf('/w/live')).classList.contains('closed'));
    activePtyIds.add('run');
    page.draw();
    assert.ok(page.byId('si-run').getClientRects().length, isGrouped ? 'grouped otherwise meanwhile' : 'by folder all the time');
  }
});

test('a folder that left the list and was opened again before that is not folded by a later filter', () => {
  const { page, search, group, folded } = bootGrouped();
  const { projects } = page;
  page.click(head('/w/live'));
  group('state');
  group('folder');
  page.click(head('/w/live'));
  const [live] = projects.splice(0, 1);
  page.draw();
  search(['run']);
  projects.unshift(live);
  page.draw();
  search(null);
  assert.equal(folded(head('/w/live')), false);
});

test('a folder that was opened again after a change of the grouping is not folded by a later filter', () => {
  const { page, search, group, folded } = bootGrouped();
  page.click(head('/w/live'));
  group('state');
  group('folder');
  page.click(head('/w/live'));
  search(['a']);
  search(null);
  assert.equal(folded(head('/w/live')), false);
});

test('a reload while a filter is on keeps how the folders were without it', () => {
  const heads = [{ id: 'a', isFolded: true, fold(on) { this.isFolded = on; } }];
  const folds = createFolds();
  folds.draw(true, heads, []);
  assert.equal(heads[0].isFolded, false);
  const kept = JSON.parse(JSON.stringify(folds.state(heads)));
  const again = createFolds();
  again.draw(true, [], heads);
  again.restore(kept, heads);
  assert.equal(heads[0].isFolded, false, 'the filter is still on');
  again.draw(false, heads, []);
  assert.equal(heads[0].isFolded, true);
});

test('what needs you and was not found stands under what was found, and without a search at the top', () => {
  const asked = [];
  const page = boot();
  Object.assign(page.context, { buildRowlessGroup: (_ids, { found }) => { asked.push(found); return Object.assign(page.page.document.createElement('div'), { id: 'rowless-alarms' }); } });
  const at = () => page.list.children.findIndex((el) => el.id === 'rowless-alarms') - page.list.children.findIndex((el) => el.className.startsWith('project-group'));
  page.draw();
  assert.ok(at() < 0);
  page.context.searchMatchIds = new Set(['a']);
  page.draw();
  assert.ok(at() > 0);
  page.context.searchMatchIds = null;
  page.context.showStarredOnly = true;
  page.projects[0].sessions[0].starred = true;
  page.draw();
  assert.ok(at() > 0);
  assert.deepEqual(asked, [null, 'search', 'filter']);
});

test('a worktree has the arrow of a folder: folded, it does not look like an empty one', () => {
  const tree = '/w/shop/.claude/worktrees/fix';
  const page = listPage({ projects: [project('/w/shop', ['a'], 0), project(tree, ['t'], 0)], activePtyIds: new Set(['a', 't']) });
  assert.ok(page.byId(head(tree)).querySelector('.arrow'));
});

// --- The place (public/list-place.js) ---

function place({ rows = {} } = {}) {
  const list = { scrollTop: 0, clientHeight: 500, getBoundingClientRect: () => ({ top: 0, bottom: 500 }), querySelectorAll: () => [],
    querySelector: (selector) => {
      const top = rows[/session-id="(\w+)"/.exec(selector)?.[1]];
      return top === undefined ? null : { getClientRects: () => [1], getBoundingClientRect: () => ({ top: top - list.scrollTop, bottom: top + 30 - list.scrollTop }) };
    } };
  const module = { exports: {} };
  const page = load(fs.readFileSync(path.join(ROOT, 'public/list-place.js'), 'utf8'), { file: 'public/list-place.js', globals: { module, sidebarContent: list, activeSessionId: 'a', openSessions: new Map(), CSS: { escape: (s) => s } } });
  return { list, page, ListPlace: page.module.exports };
}

test('a filter that is turned off again leaves the list where it was', () => {
  const { list, page, ListPlace } = place({ rows: { a: 700, b: 5000 } });
  list.scrollTop = 450;
  const drawn = [];
  ListPlace.filter(false, true, () => { drawn.push('on'); list.scrollTop = 120; });
  assert.equal(list.scrollTop, 0, 'another list begins at its top');
  list.scrollTop = 60;
  ListPlace.filter(true, true, () => drawn.push('one more'));
  assert.equal(list.scrollTop, 60);
  ListPlace.filter(true, false, () => { drawn.push('off'); list.scrollTop = 0; });
  assert.equal(list.scrollTop, 450);
  assert.deepEqual(drawn, ['on', 'one more', 'off']);
  // A search inside of the filter goes back to the filtered list, and one that outlives it to the whole one.
  ListPlace.filter(false, true, () => {});
  list.scrollTop = 80;
  ListPlace.searchBegins('pier');
  list.scrollTop = 0;
  ListPlace.searchEnded();
  assert.equal(list.scrollTop, 80);
  ListPlace.searchBegins('pier');
  ListPlace.filter(true, false, () => { list.scrollTop = 7; });
  assert.equal(list.scrollTop, 7);
  ListPlace.searchEnded();
  assert.equal(list.scrollTop, 450);
  // Another session was opened meanwhile: its row is in view.
  ListPlace.filter(false, true, () => {});
  page.activeSessionId = 'b';
  ListPlace.filter(true, false, () => {});
  assert.ok(list.scrollTop <= 5000 && list.scrollTop + 500 >= 5030);
});

test('a session that came on screen by itself does not take the list to its row when the filter or the search ends', () => {
  for (const [how, begin, end] of [
    ['a filter', (ListPlace) => ListPlace.filter(false, true, () => {}), (ListPlace) => ListPlace.filter(true, false, () => {})],
    ['a search', (ListPlace) => ListPlace.searchBegins('pier'), (ListPlace) => ListPlace.searchEnded()],
    ['a search that outlives its filter', (ListPlace) => { ListPlace.filter(false, true, () => {}); ListPlace.searchBegins('pier'); },
      (ListPlace) => { ListPlace.filter(true, false, () => {}); ListPlace.searchEnded(); }],
  ]) {
    const { list, page, ListPlace } = place({ rows: { a: 700, b: 5000 } });
    list.scrollTop = 450;
    begin(ListPlace);
    // session-recent.js, after a Stop.
    ListPlace.stay('b');
    page.activeSessionId = 'b';
    ListPlace.follow('b');
    end(ListPlace);
    assert.equal(list.scrollTop, 450, how);
  }
});

test('a session that gets another id does not take the list to its row when the filter or the search ends, one that was opened does', () => {
  for (const [how, begin, end] of [
    ['a filter', (ListPlace) => ListPlace.filter(false, true, () => {}), (ListPlace) => ListPlace.filter(true, false, () => {})],
    ['a search', (ListPlace) => ListPlace.searchBegins('pier'), (ListPlace) => ListPlace.searchEnded()],
  ]) {
    const { list, page, ListPlace } = place({ rows: { a: 5000, a2: 5000, b: 5000 } });
    const { openSessions } = page;
    openSessions.set('a', {}).set('b', {});
    list.scrollTop = 450;
    begin(ListPlace);
    // onSessionForked (app.js), after /clear.
    openSessions.set('a2', openSessions.get('a')).delete('a');
    page.activeSessionId = 'a2';
    end(ListPlace);
    assert.equal(list.scrollTop, 450, how);
    begin(ListPlace);
    page.activeSessionId = 'b';
    end(ListPlace);
    assert.ok(list.scrollTop <= 5000 && list.scrollTop + 500 >= 5030, how);
  }
});

/** 60 folders of one row, 100 px each. One that was just made counts with 240 px, the guess, until it comes into view. */
function guessedList({ guess = 240 } = {}) {
  const { list, page, ListPlace } = place();
  const folders = Array.from({ length: 60 }, (_, n) => ({ n, laidOut: false, style: {}, removeAttribute() { this.style = {}; } }));
  let frames = [];
  page.requestAnimationFrame = (run) => frames.push(run);
  const heightOf = (folder) => (folder.laidOut || folder.style.contentVisibility === 'visible' ? 100 : guess);
  const topOf = (folder) => folders.slice(0, folders.indexOf(folder)).reduce((sum, one) => sum + heightOf(one), 0) - list.scrollTop;
  const rows = folders.map((folder) => ({
    id: `si-${folder.n}`, closest: () => folder, getClientRects: () => [1], checkVisibility: () => folder.laidOut,
    getBoundingClientRect: () => ({ top: topOf(folder) + 30, bottom: topOf(folder) + 60 }),
  }));
  list.querySelectorAll = () => folders.map((folder) => rows[folder.n]);
  page.document = { ...page.document, getElementById: (id) => rows.find((row) => row.id === id) || null };
  return {
    list, ListPlace, rows,
    layOut: () => folders.forEach((folder) => { folder.laidOut = true; }),
    /** What the browser does next: no list is scrolled past its end, and those in view get their real height. And the two frames after it. */
    paint() {
      list.scrollTop = Math.min(list.scrollTop, folders.reduce((sum, one) => sum + heightOf(one), 0) - list.clientHeight);
      const next = () => folders.find((folder) => !folder.laidOut && topOf(folder) < 500 && topOf(folder) + heightOf(folder) > 0);
      for (let folder = next(); folder; folder = next()) folder.laidOut = true;
      for (let i = 0; i < 2; i++) { const now = frames; frames = []; now.forEach((run) => run()); }
    },
    /** They are made anew. used: this one stands first by now. */
    draw(used) {
      folders.forEach((folder) => { folder.laidOut = false; });
      if (used !== undefined) folders.unshift(...folders.splice(folders.findIndex(({ n }) => n === used), 1));
      list.scrollTop = 0;
    },
    at: (n) => rows[n].getBoundingClientRect().top,
    styled: () => folders.filter(({ style }) => style.contentVisibility).length,
  };
}

for (const [how, leaveAndReturn] of [
  ['a filter', (ListPlace, draw) => { ListPlace.filter(false, true, () => {}); ListPlace.filter(true, false, draw); }],
  ['a search', (ListPlace, draw) => { ListPlace.searchBegins('pier'); draw(); ListPlace.searchEnded(); }],
  ['a search that outlives its filter', (ListPlace, draw) => { ListPlace.filter(false, true, () => {}); ListPlace.searchBegins('pier'); ListPlace.filter(true, false, draw); ListPlace.searchEnded(); }],
]) {
  test(`after ${how} the same rows are in view, also when those above count with a height that is a guess`, () => {
    const { list, ListPlace, layOut, paint, draw, at, styled } = guessedList();
    layOut();
    list.scrollTop = 3010;
    assert.equal(at(30), 20);
    leaveAndReturn(ListPlace, draw);
    paint();
    assert.equal(styled(), 0, 'the browser may leave them out again');
    assert.equal(at(30), 20);
    assert.equal(at(33), 320);
  });
}

test('near the end of the list the place is there too, when the folders count with less than they take', () => {
  const { list, ListPlace, layOut, paint, draw, at } = guessedList({ guess: 40 });
  layOut();
  list.scrollTop = 5410;
  assert.equal(at(54), 20);
  ListPlace.filter(false, true, () => {});
  ListPlace.filter(true, false, draw);
  paint();
  assert.equal(at(54), 20);
});

test('a session that was used meanwhile does not take the list along to where it stands now', () => {
  const { list, ListPlace, layOut, paint, draw, at } = guessedList();
  layOut();
  list.scrollTop = 3010;
  ListPlace.filter(false, true, () => {});
  ListPlace.filter(true, false, () => draw(30));
  paint();
  assert.equal(at(32), 220);
});

for (const [how, leaveAndReturn] of [
  ['a filter', (ListPlace) => { ListPlace.filter(false, true, () => {}); ListPlace.filter(true, false, () => {}); }],
  ['a search', (ListPlace) => { ListPlace.searchBegins('pier'); ListPlace.searchEnded(); }],
]) {
  test(`after ${how} the rows have their own height before the place is looked for, also while the pointer holds the list`, () => {
    let height = 30;
    const { list, page, ListPlace } = place();
    const rows = Array.from({ length: 60 }, (_, n) => ({
      id: `si-${n}`, closest: () => null, checkVisibility: () => true, getClientRects: () => [1],
      getBoundingClientRect: () => ({ top: n * height - list.scrollTop, bottom: (n + 1) * height - list.scrollTop }),
    }));
    list.querySelectorAll = () => rows;
    page.document = { getElementById: (id) => rows.find((row) => row.id === id) || null };
    page.fitRows = () => { height = 30; };
    list.scrollTop = 600;
    const { filter, searchBegins } = ListPlace;
    // The shorter list has taller rows.
    ListPlace.filter = (was, is, change) => filter(was, is, () => { change(); height = 31; });
    ListPlace.searchBegins = (text) => { searchBegins(text); height = 31; };
    leaveAndReturn(ListPlace);
    page.fitRows(); // the pointer leaves
    assert.equal(list.scrollTop, 600);
  });
}

/** Rows of 30 px, by their names from top to bottom. */
function drawn(names, scrollTop) {
  const { list, page, ListPlace } = place();
  let order = names;
  const row = (name) => ({ id: `si-${name}`, checkVisibility: () => true, getClientRects: () => [1], getBoundingClientRect: () => ({ top: order.indexOf(name) * 30 - list.scrollTop, bottom: (order.indexOf(name) + 1) * 30 - list.scrollTop }) });
  list.querySelectorAll = () => order.map(row);
  page.document = { getElementById: (id) => (order.includes(id.slice(3)) ? row(id.slice(3)) : null) };
  list.scrollTop = scrollTop;
  return { list, ListPlace, draw: (next) => { order = next; } };
}
const NAMES = Array.from({ length: 60 }, (_, n) => `r${n}`);

test('rows that come or go above those in view do not move them', () => {
  for (const [next, top] of [[['new', 'newer', ...NAMES], 660], [NAMES.slice(3), 510]]) {
    const { list, ListPlace, draw } = drawn(NAMES, 600);
    const lines = ListPlace.linesInView();
    draw(next);
    const places = new Map([['a group', { around: null, top: 0 }], ['a row in it', { around: {}, top: 0 }]]);
    ListPlace.keepStill(lines, places);
    assert.equal(list.scrollTop, top);
    assert.deepEqual([...places.values()].map((one) => one.top), [top - 600, 0], 'what stands still on screen does not slide');
  }
});

test('a row in view that goes elsewhere moves those behind it, and the list stays', () => {
  const { list, ListPlace, draw } = drawn(NAMES, 600);
  const lines = ListPlace.linesInView();
  draw(['r25', ...NAMES.filter((name) => name !== 'r25')]);
  ListPlace.keepStill(lines, new Map());
  assert.equal(list.scrollTop, 600);
});

test('at its top the list goes back to its top', () => {
  const { list, ListPlace, layOut, draw } = guessedList();
  layOut();
  ListPlace.filter(false, true, () => {});
  ListPlace.filter(true, false, () => draw(3));
  assert.equal(list.scrollTop, 0);
});

test('what the Older line opens begins in view, and the line stays near the pointer', () => {
  const { list, ListPlace } = place();
  const line = (bottom, height) => ({ getBoundingClientRect: () => ({ bottom }), nextElementSibling: { offsetHeight: height } });
  list.scrollTop = 488;
  ListPlace.showUnder(line(500, 9000));
  assert.equal(list.scrollTop, 488 + 160);
  ListPlace.showUnder(line(300, 9000));
  assert.equal(list.scrollTop, 648, 'there is room under it');
  ListPlace.showUnder(line(500, 50));
  assert.equal(list.scrollTop, 698, 'not further than what there is');
  ListPlace.showUnder(line(460, 9000), 32);
  assert.equal(list.scrollTop, 698, 'a row of it is in view, and that is enough');
  ListPlace.showUnder(line(480, 9000), 32);
  assert.equal(list.scrollTop, 698 + 140, 'not one is');
});

test('a line with fewer rows above it stays under the pointer', () => {
  const { list, page, ListPlace } = place();
  let at = 400;
  page.document = { ...page.document, getElementById: (id) => (id === 'line' && at !== null ? { getBoundingClientRect: () => ({ top: at }) } : null) };
  const change = (to) => { list.scrollTop = 900; ListPlace.keepAt('line', () => { at = to; }); return list.scrollTop; };
  assert.equal(change(-300), 200, 'seven hundred px went from above it');
  assert.equal(change(600), 900, 'what came above it moves nothing');
  assert.equal(change(null), 900, 'it went');
});

test('the session that comes on screen after a Stop does not move the list, also not later', () => {
  const { list, page, ListPlace } = place({ rows: { b: 5000 } });
  ListPlace.stay('b');
  page.activeSessionId = 'b';
  ListPlace.follow('b');
  assert.equal(list.scrollTop, 0);
  ListPlace.follow('a');
  ListPlace.follow('b');
  assert.notEqual(list.scrollTop, 0, 'asked for, it is shown');

  const calls = [];
  const { SessionRecent } = load(cut('public/session-recent.js', 'const SessionRecent').replace('const SessionRecent', 'var SessionRecent'), { file: 'public/session-recent.js', globals: {
    openSessions: new Map([['b', {}]]), activeSessionId: null, gridViewActive: false, activeTab: 'sessions', terminalArea: { style: {} }, ignoreHeldKey() {},
    ListPlace: { stay: (id) => calls.push('stay ' + id) }, showSession: (id) => calls.push('show ' + id) } });
  SessionRecent.note('b');
  assert.equal(SessionRecent.fill('a'), true);
  assert.deepEqual(calls, ['stay b', 'show b']);
});

// --- The second click (public/sidebar-layout.js) ---

test('the second click of a double click opens nothing that came under the pointer after the first', () => {
  const listeners = {};
  load(cut('public/sidebar-layout.js', "const NOTHING = Symbol('no part", '// The keyboard stays where it is, also'), { file: 'public/sidebar-layout.js', globals: {
    sidebarList: { addEventListener: (type, run, capture) => { assert.equal(capture, true, 'before the row hears of it'); listeners[type] = run; } } } });
  const on = (id) => ({ closest: () => ({ id }), matches: () => false });
  const press = (type, target, detail) => { let stopped = false; listeners[type]({ target, detail, stopPropagation: () => { stopped = true; }, preventDefault() {} }); return !stopped; };
  assert.equal(press('click', on('here-more-x'), 1), true);
  assert.equal(press('click', on('si-a'), 2), false);
  assert.equal(press('dblclick', on('si-a'), 2), false);
  assert.equal(press('click', on('si-a'), 1), true);
  assert.equal(press('click', on('si-a'), 2), true);
  assert.equal(press('dblclick', on('si-a'), 2), true, 'a double click on one name still renames it');
  // A press that slipped off its row clicks what is around the rows, which does nothing: the next one is meant.
  const around = { closest: () => null, matches: (selector) => selector.includes('.project-sessions') };
  press('click', around, 1);
  assert.equal(press('click', on('si-a'), 2), true);
  assert.equal(press('dblclick', on('si-a'), 2), false, 'only one of them was on the name');
  // A chip that went when it was pressed is no such thing.
  press('click', { closest: () => null, matches: () => false }, 1);
  assert.equal(press('click', on('si-a'), 2), false);
});

test('a new row above and one in view that goes up at the same time: the others stay', () => {
  const { list, ListPlace, draw } = drawn(NAMES, 600);
  const lines = ListPlace.linesInView();
  draw(['r25', 'new', ...NAMES.filter((name) => name !== 'r25')]);
  ListPlace.keepStill(lines, new Map());
  assert.equal(list.scrollTop, 630);
});
