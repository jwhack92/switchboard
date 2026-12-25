'use strict';
// The active sessions on top of the Sessions list (public/active-top.js), on a page without a browser.
// With real sessions, clicks, the mouse and pictures: npm run smoke -- --active-top

const test = require('node:test');
const assert = require('node:assert/strict');
const { listPage } = require('../test-support/list-page');

const HOUR = 3600000;
const now = Date.now();
const project = (projectPath, names, from, more = {}) => ({ projectPath, sessions: names.map((sessionId, i) => ({ sessionId, modified: new Date(now - (from + i) * HOUR).toISOString() })), ...more });
const PROJECTS = () => [project('/w/live', ['run', 'old'], 0), project('/w/shop', ['a', 'b', 'c'], 10), project('/w/docs', ['x', 'y'], 20)];

function boot({ running = ['run', 'a'], projects = PROJECTS(), ...more } = {}) {
  const page = listPage({ projects, onTop: true, activePtyIds: new Set(running), ...more });
  const rows = (selector) => page.list.querySelectorAll('.session-item').filter((row) => row.closest(selector)).map((row) => row.id.slice(3));
  const of = (id) => page.projects.flatMap((p) => p.sessions).find((s) => s.sessionId === id);
  return Object.assign(page, { cards: () => rows('.active-cards'), pinned: () => rows('.pinned-lines'), below: () => rows('#others-list'), of,
    head: () => page.byId('others-head')?.textContent.replace('▼', ''),
    run: (...ids) => { for (const id of ids) page.context.activePtyIds.add(id); page.draw(); },
    end: (...ids) => { for (const id of ids) page.context.activePtyIds.delete(id); page.draw(); },
    search: (ids) => { page.context.searchMatchIds = ids && new Set(ids); page.draw(); } });
}

test('what runs is on top, what is pinned under it, and one line stands for all others', () => {
  const projects = PROJECTS();
  projects[2].sessions[1].starred = 1;
  const page = boot({ projects });
  assert.deepEqual([page.cards(), page.pinned(), page.below()], [['run', 'a'], ['y'], []]);
  assert.equal(page.head(), 'All other sessions · 4 in 3 folders');
  assert.equal(page.byId('older-fold'), null, 'closed, nothing of it is built');
});

test('a pinned one that runs is a card and no line', () => {
  const projects = PROJECTS();
  projects[0].sessions[0].starred = 1;
  const page = boot({ projects });
  assert.deepEqual([page.cards(), page.pinned()], [['run', 'a'], []]);
});

test('the line opens to the list as it always was, without those on top, and stays open after a start', () => {
  const page = boot({ storage: { olderFoldOpen: '1' } });
  page.click('others-head');
  assert.deepEqual(page.below().sort(), ['b', 'c', 'old', 'x', 'y']);
  assert.deepEqual(page.cards(), ['run', 'a']);
  const again = boot({ stored: { othersOpen: '1' } });
  assert.ok(again.byId('others-list'));
  again.click('others-head');
  assert.equal(again.byId('others-list'), null);
});

test('a folder whose sessions all have a card is still there, and says where they are', () => {
  const page = boot({ projects: [project('/w/live', ['run'], 0), project('/w/shop', ['b'], 10)], running: ['run'], stored: { othersOpen: '1' } });
  const head = page.list.querySelectorAll('.project-header').find((el) => el.textContent.includes('live'));
  page.click(head.id);
  assert.ok(page.lines().some((line) => line.includes('all are on top')), page.lines().join('\n'));
});

test('a card keeps its place whatever is used last, and a new one comes last', () => {
  const page = boot();
  page.of('a').modified = new Date(now + HOUR).toISOString();
  page.draw();
  assert.deepEqual(page.cards(), ['run', 'a']);
  page.run('old');
  assert.deepEqual(page.cards(), ['run', 'a', 'old']);
  assert.equal(page.head(), 'All other sessions · 4 in 2 folders');
});

test('several that start before the list is drawn come in the order they started, not in that of their folders', () => {
  const page = boot({ running: ['run'] });
  page.over(true);
  page.run('x');
  page.run('a');
  page.run('old');
  page.over(false);
  assert.deepEqual(page.cards(), ['run', 'x', 'a', 'old']);
});

test('a search changes nothing on top, and finds the others and the pinned ones below', () => {
  const projects = PROJECTS();
  projects[2].sessions[1].starred = 1;
  const page = boot({ projects });
  page.search(['a', 'c', 'y']);
  assert.deepEqual([page.cards(), page.pinned(), page.below()], [['run', 'a'], [], ['c', 'y']]);
  assert.equal(page.head(), '2 other sessions found');
  page.search(['a']);
  assert.deepEqual([page.cards(), page.below(), page.head()], [['run', 'a'], [], 'No other session found']);
  page.search(null);
  assert.deepEqual([page.cards(), page.pinned(), page.below()], [['run', 'a'], ['y'], []]);
});

test('the line of a search stands over what it found, and says what of it is on top', () => {
  const page = boot();
  const { ActiveTop } = page.context;
  assert.equal(ActiveTop.sayFound(''), false);
  page.search(['a', 'c']);
  assert.equal(ActiveTop.sayFound('2 sessions found.'), true);
  assert.equal(page.head(), '2 sessions found. 1 is on top.');
  page.draw();
  assert.equal(page.head(), '2 sessions found. 1 is on top.', 'the next draw leaves it');
  page.search(null);
  assert.equal(ActiveTop.sayFound(''), false);
  assert.equal(page.head(), 'All other sessions · 5 in 3 folders');
});

test('one that was found and opened is not said to be on top while the pointer keeps it below', () => {
  const page = boot();
  page.search(['old', 'c']);
  page.context.ActiveTop.sayFound('2 sessions found.');
  page.over(true);
  page.run('old');
  assert.deepEqual([page.head(), page.below()], ['2 sessions found.', ['old', 'c']]);
  page.over(false);
  assert.deepEqual([page.head(), page.below()], ['2 sessions found. 1 is on top.', ['c']]);
});

test('one that ends while it is read keeps its card until another one is on screen', async () => {
  const page = boot();
  await page.show('a');
  page.end('a');
  assert.deepEqual(page.cards(), ['run', 'a']);
  await page.show('run');
  assert.deepEqual(page.cards(), ['run']);
});

test('while the pointer is on the list no card comes or goes', () => {
  const page = boot();
  page.over(true);
  page.end('run');
  page.run('old');
  assert.deepEqual(page.cards(), ['run', 'a']);
  page.over(false);
  assert.deepEqual(page.cards(), ['a', 'old']);
});

test('the order by hand is kept, for the next start too, and can be taken back', () => {
  const stored = {};
  const page = boot({ running: ['run', 'a', 'x'], stored });
  // Dropped while the pointer is on the list, and before a double click would be over.
  page.over(true);
  page.context.SidebarMotion.press();
  const move = page.context.ActiveTop.put('x', 'run', false);
  assert.deepEqual(page.cards(), ['x', 'run', 'a']);
  assert.deepEqual(boot({ running: ['run', 'a', 'x'], stored }).cards(), ['x', 'run', 'a']);
  assert.ok(move.isAsMoved());
  move.back();
  assert.deepEqual(page.cards(), ['run', 'a', 'x']);
  assert.equal(page.context.ActiveTop.put('x', 'x', true), null);
});

test('a start that does not know yet what runs loses no place', () => {
  const stored = { activeOrder: JSON.stringify(['a', 'run']) };
  const page = boot({ running: [], stored });
  page.run('run');
  page.run('a');
  assert.deepEqual(page.cards(), ['a', 'run']);
});

test('a task that failed in a folder behind the line is said on the line', () => {
  const page = boot({ projects: [project('/w/live', ['run'], 0), project('/w/shop', ['b'], 10, { tasks: [{ run: { state: 'failed' } }] })], running: ['run'] });
  assert.match(page.head(), /a task failed$/);
});

test('turned off it is the list as before, and all windows know', () => {
  const stored = { activeOnTop: '0' };
  const page = boot({ stored });
  assert.deepEqual([page.cards(), page.head()], [[], undefined]);
  assert.ok(page.lines().includes('live'));
  page.context.ActiveTop.toggle();
  assert.deepEqual([page.cards(), stored.activeOnTop], [['run', 'a'], '1']);
});

test('sessions that come at the same time stand in the order they were started in, not in that of their folders', () => {
  const page = boot({ running: ['x'] });
  page.run('b', 'old', 'a');
  assert.deepEqual(page.cards(), ['x', 'b', 'old', 'a']);
});

test('one that is unread in another window only does not make the two write the order in turns', () => {
  const stored = {};
  const options = { stored, performance: { now: () => 60000 } };
  const [one, two] = [boot(options), boot({ ...options, responseReadySessions: new Set(['x']) })];
  assert.deepEqual(two.cards(), ['run', 'a', 'x']);
  const written = stored.activeOrder;
  for (const page of [one, two, one, two]) {
    page.draw();
    assert.equal(stored.activeOrder, written);
  }
  assert.deepEqual([one.cards(), two.cards()], [['run', 'a'], ['run', 'a', 'x']]);
});

test('for a screen reader what the line of all others opens is one level below it, and what a search finds is not', () => {
  const page = boot({ stored: { othersOpen: '1' } });
  const level = (selector) => page.list.querySelector(selector).getAttribute('aria-level');
  assert.deepEqual([level('#si-run'), level('#others-head'), level('.project-header'), level('#others-list .older-fold-head')], ['1', '1', '2', '2']);
  page.search(['c']);
  assert.deepEqual([level('#others-list .project-header'), level('#si-c')], ['1', '2']);
});

// --- Active and All ---

/** One that the list has the room of: the heights are in active-model.js. */
function sized(more = {}, height = 900) {
  const page = boot({ api: { sessionNow: async () => null, sessionBranch: async () => null }, ...more });
  Object.assign(page.list, { clientHeight: height, clientWidth: 420 });
  page.context.sessionMap = new Map(page.projects.flatMap((p) => p.sessions).map((s) => [s.sessionId, s]));
  const fit = (options) => page.context.ActiveTop.fit(options);
  const part = (id, name) => page.byId(`si-${id}`).querySelector(name);
  fit();
  return Object.assign(page, { fit, part, size: () => page.list.querySelector('.active-cards').dataset.size,
    texts: (id, name) => page.byId(`si-${id}`).querySelectorAll(name).map((el) => el.textContent),
    pressed: () => page.list.querySelectorAll('.list-switch button').filter((el) => el.getAttribute('aria-pressed') === 'true').map((el) => el.textContent) });
}

const clickSwitch = (page, view, detail = 1) => page.page.dispatch(page.byId(`list-switch-${view}`), { type: 'click', detail });

test('two buttons switch between the views, which are kept as the line of all others is', () => {
  const stored = {};
  const page = sized({ stored });
  assert.deepEqual([page.pressed(), page.size(), !!page.byId('others-list')], [['Active'], 'large', false]);
  clickSwitch(page, 'all');
  page.fit();
  assert.deepEqual([page.pressed(), page.size(), !!page.byId('others-list'), stored.othersOpen], [['All'], 'line', true, '1']);
  assert.deepEqual(page.cards(), ['run', 'a']);
  clickSwitch(page, 'active');
  page.fit();
  assert.deepEqual([page.pressed(), page.size(), !!page.byId('others-list'), stored.othersOpen], [['Active'], 'large', false, '0']);
  // And the line itself.
  page.click('others-head');
  assert.deepEqual(page.pressed(), ['All']);
});

test('the mouse on All leads to the search box, and a key leaves the keyboard on the button', () => {
  const page = sized();
  let asked = 0;
  page.context.searchInput.focus = () => { asked += 1; };
  clickSwitch(page, 'all', 0);
  assert.equal(asked, 0);
  clickSwitch(page, 'active');
  assert.equal(asked, 0);
  clickSwitch(page, 'all');
  assert.equal(asked, 1);
});

test('a search shows All while it is on, whatever is kept', () => {
  const stored = {};
  const page = sized({ stored });
  page.context.searchInput.value = 'c';
  page.search(['c']);
  page.fit();
  assert.deepEqual([page.pressed(), page.size(), stored.othersOpen], [['All'], 'line', undefined]);
  page.search(null);
  page.fit();
  assert.deepEqual([page.pressed(), page.size()], [['Active'], 'large']);
  // Pressed while one is on: All leaves the search, and Active takes it back.
  page.search(['c']);
  clickSwitch(page, 'all');
  assert.deepEqual([page.below(), stored.othersOpen], [['c'], '1']);
  clickSwitch(page, 'active');
  assert.deepEqual([page.context.searchInput.value, page.pressed(), page.below()], ['', ['Active'], []]);
});

test('Active takes the filters back in the way of the View menu', () => {
  const page = sized();
  page.context.showTodayOnly = true;
  page.context.window.ViewMenu = { clearFilters: () => { page.context.showTodayOnly = false; page.draw(); } };
  page.draw();
  assert.deepEqual(page.pressed(), ['All']);
  clickSwitch(page, 'active');
  assert.deepEqual([page.pressed(), page.context.showTodayOnly], [['Active'], false]);
});

test('with the cards turned off there is no switch, and with nothing on top there is one', () => {
  const page = sized();
  assert.ok(page.list.classList.contains('has-switch'));
  page.context.ActiveTop.toggle();
  assert.deepEqual([page.pressed(), page.list.classList.contains('has-switch')], [[], false]);
  assert.deepEqual(boot({ running: [] }).list.querySelectorAll('.list-switch button').length, 2);
});

const flow = (id, more = {}) => ({ id, name: `name of ${id}`, started: 9, finished: 3, startedMs: now - 5 * 60000, tokens: 310000, running: [{ name: 'read the tides', sinceMs: now - 65000 }, { name: 'paint', sinceMs: now - 125000 }], ...more });

/** The state of 'run' with these workflows, as signals-client.js answers. */
function withFlows(list, height) {
  const state = { state: 'running', workflows: null };
  const set = (flows) => { state.workflows = flows && { count: flows.length, started: 9, finished: 3, list: flows }; };
  set(list);
  const of = (id) => (id === 'run' ? state : { state: 'idle' });
  const page = sized({ stateForSession: (session) => of(session.sessionId), stateForId: of }, height);
  return Object.assign(page, { set });
}

test('a workflow has its numbers, a bar and the agents at work', () => {
  const page = withFlows([flow('w1')]);
  assert.deepEqual([page.texts('run', '.flow-name'), page.part('run', '.flow-head').textContent], [['name of w1'], 'name of w13/9 · 5m · ↓ 310k tokens']);
  assert.deepEqual([page.texts('run', '.flow-agent-name'), page.texts('run', '.flow-agent-time')], [['read the tides', 'paint'], ['1m', '2m']]);
  const bar = page.part('run', '.flow-bar');
  assert.deepEqual(['role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow'].map((key) => bar.getAttribute(key)), ['progressbar', 'name of w1', '0', '9', '3']);
  assert.equal(bar.firstElementChild.style.width, '33%');
  assert.equal(page.part('run', '.card-flows').textContent, '1 workflow · 3/9');
});

test('it also works without what an older version of main does not say', () => {
  const page = withFlows([{ id: 'w1', started: 2, finished: 0 }]);
  assert.equal(page.part('run', '.flow-head').textContent, 'w10/2');
  assert.deepEqual(page.texts('run', '.flow-agent-name'), ['', '']);
});

test('no height changes when a count, a text or the number of agents changes, and one that waits for the pointer keeps the old plan', () => {
  const page = withFlows([flow('w1')]);
  const heights = () => [page.fit({ hold: false }), page.part('run', '.card-flow-list').children.length, page.texts('run', '.flow-agent-name').length, page.byId('si-run').style['--lines']];
  const before = heights();
  page.set([flow('w1', { started: 40, finished: 20, running: [] })]);
  page.context.ActiveTop.signalled('run');
  assert.equal(page.part('run', '.flow-done').textContent, '20/40', 'without a draw of the list');
  assert.deepEqual(page.texts('run', '.flow-agent-name'), ['', '']);
  page.draw();
  assert.deepEqual(heights(), before);
  page.set([flow('w1', { running: [{ name: 'a' }, { name: 'b' }, { name: 'c' }] })]);
  page.draw();
  assert.deepEqual(heights(), before);
  // One more workflow is a change, but not under the pointer.
  page.over(true);
  page.set([flow('w1'), flow('w2')]);
  page.draw();
  assert.equal(page.fit({ hold: true }), before[0]);
  assert.equal(page.part('run', '.card-flow-list').children.length, 1);
  assert.notDeepEqual(heights(), before);
  assert.deepEqual(page.texts('run', '.flow-name'), ['name of w1', 'name of w2']);
  assert.equal(page.texts('run', '.flow-agent-name').length, 5, 'w1 had three at work meanwhile');
  // One that ended under the pointer leaves its lines empty.
  page.set([flow('w2')]);
  page.draw();
  page.fit({ hold: true });
  assert.deepEqual([page.texts('run', '.flow-name'), page.part('run', '.card-flow-list').children[1].querySelector('.flow-bar').getAttribute('role')], [['name of w2', ''], null]);
});

test('nine workflows are six and a line for the rest', () => {
  const page = withFlows(Array.from({ length: 9 }, (_, i) => flow(`w${i}`)), 1400);
  assert.deepEqual(page.texts('run', '.flow-name').slice(5), ['name of w5', 'and 3 more']);
});
