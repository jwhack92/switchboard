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
