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
  /** Each header on top with what stands under it: 'live 2: run old'. */
  const groups = () => page.list.querySelectorAll('.active-cards > .card-group').map((group) => {
    const [name, count] = ['.card-project', '.top-count'].map((part) => group.querySelector(part).textContent);
    return `${[name, count].filter(Boolean).join(' ')}: ${group.querySelectorAll('.session-item').map((row) => row.id.slice(3)).join(' ')}`;
  });
  return Object.assign(page, { groups, cards: () => rows('.active-cards'), pinned: () => rows('.pinned-lines'), below: () => rows('#others-list'), of,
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

test('the sessions of one project stand under one header, which counts them from two on', () => {
  const page = boot({ running: ['a', 'run', 'c'] });
  assert.deepEqual(page.groups(), ['shop 2: a c', 'live: run']);
  page.run('b', 'x');
  assert.deepEqual(page.groups(), ['shop 3: a c b', 'live: run', 'docs: x'], 'a third one joins at the end, and a new project comes last');
  page.end('a', 'run');
  assert.deepEqual(page.groups(), ['shop 2: c b', 'docs: x']);
  // In All too.
  page.click('others-head');
  assert.deepEqual(page.groups(), ['shop 2: c b', 'docs: x']);
});

test('the header has "+" and the menu, and both are for its project as the list has it', () => {
  const page = boot();
  const bound = new Map();
  page.context.bindHeaderButtons = (head, project) => bound.set(head, project);
  page.draw();
  for (const [i, path] of [[0, '/w/live'], [1, '/w/shop']]) {
    const group = page.list.querySelectorAll('.card-group')[i];
    const head = group.querySelector('.top-head');
    assert.deepEqual([group.dataset.projectPath, group.querySelector('.card-project').dataset.project, bound.get(head)], [path, path, page.projects[i]]);
    assert.deepEqual(head.children.map((el) => el.className.split(' ')[0]), ['card-project', 'top-count', 'project-new-btn', 'project-more-btn']);
  }
});

test('a session in a worktree stands under the header of its repository, also when the list has no other of it', () => {
  const night = project('/w/live/.claude/worktrees/night', ['n'], 1);
  assert.deepEqual(boot({ projects: [...PROJECTS(), night], running: ['run', 'n', 'a'] }).groups(), ['live 2: run n', 'shop: a']);
  // m does not run and has no card: it is not what the header is for.
  const only = project('/w/live/.claude/worktrees/night', ['n', 'm'], 1);
  const ids = (sessions) => sessions.map(({ sessionId }) => sessionId).join();
  const boundOf = (options) => {
    const page = boot({ ...options, sessionMap: new Map(options.projects.flatMap((one) => one.sessions).map((one) => [one.sessionId, one])) });
    const bound = [];
    page.context.bindHeaderButtons = (head, { projectPath, sessions }, { onTop }) => bound.push([head.id, projectPath, ids(sessions), ids(onTop)]);
    page.draw();
    return [page.groups(), bound[0].slice(1), bound[0][0] === 'ah-' + page.context.folderId('/w/live')];
  };
  assert.deepEqual(boundOf({ projects: [only], running: ['n'] }), [['live: n'], ['/w/live', 'n', 'n'], true]);
  const [, [, own, onTop]] = boundOf({ projects: [...PROJECTS(), night], running: ['run', 'n'] });
  assert.deepEqual([own.split(',').includes('n'), onTop], [false, 'run,n'], 'what is archived there are its own, what is stopped all under it');
});

test('one line says the worktree or the branch behind the name, also of more sessions than cards are made for', async () => {
  const night = project('/w/live/.claude/worktrees/night', ['n'], 1);
  const places = (page) => page.list.querySelectorAll('.group-cards .line-branch').map((el) => el.textContent);
  const page = sized({ projects: [...PROJECTS(), night], running: ['run', 'n', 'a'], stored: { othersOpen: '1' } });
  assert.deepEqual([page.size(), places(page)], ['line', ['', 'night', '']]);
  assert.equal(page.part('n', '.session-summary').nextElementSibling.className, 'card-side', 'on a card it stands with what is beside the name');
  const names = Array.from({ length: 22 }, (_, i) => `m${i}`);
  const many = boot({ projects: [project('/w/live', names, 0), night], running: [...names, 'n'] });
  assert.deepEqual([places(many).length, places(many).at(-1)], [23, 'night']);
});

test('two projects of one name are told apart', () => {
  const projects = [project('/w/live', ['run'], 0), project('/old/live', ['o'], 1)];
  const page = boot({ projects, running: ['run', 'o'] });
  page.context.ListViews.shortLabels = (labels) => new Map([...labels.keys()].map((path) => [path, path.slice(1)]));
  page.draw();
  assert.deepEqual(page.groups(), ['w/live: run', 'old/live: o']);
});

test('more sessions than cards are made for stand under the same headers, as plain rows', () => {
  const names = Array.from({ length: 22 }, (_, i) => `m${i}`);
  const page = boot({ projects: [project('/w/many', names, 0), project('/w/shop', ['a'], 30)], running: ['a', ...names] });
  assert.deepEqual(page.groups(), ['shop: a', `many 22: ${names.join(' ')}`]);
  assert.equal(page.list.querySelectorAll('.active-cards .card').length, 0);
});

test('a card keeps its place whatever is used last, and a new one comes last in its project', () => {
  const page = boot();
  page.of('a').modified = new Date(now + HOUR).toISOString();
  page.draw();
  assert.deepEqual(page.cards(), ['run', 'a']);
  page.run('old', 'x');
  assert.deepEqual(page.cards(), ['run', 'old', 'a', 'x']);
  assert.equal(page.head(), 'All other sessions · 3 in 2 folders');
});

test('several that start before the list is drawn come in the order they started, not in that of their folders', () => {
  const page = boot({ running: ['run'] });
  page.over(true);
  page.run('x');
  page.run('b');
  page.run('a');
  page.over(false);
  assert.deepEqual(page.cards(), ['run', 'x', 'b', 'a']);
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

test('a project whose worktree has a color of its own has one all the same', () => {
  const night = '/w/live/.claude/worktrees/night';
  const PinColors = { ofFolder: (path) => (path === night ? 'red' : null), cssOf: (id) => id, dressRow() {}, dressFolder() {}, refresh() {} };
  const page = boot({ projects: [project(night, ['n'], 1)], running: ['n'], PinColors });
  assert.equal(page.list.querySelector('.card-group').dataset.hue, '1');
});

test('while the pointer is on the list no project comes or goes either, and the counts say what stands there', () => {
  const page = boot({ running: ['run', 'a'], performance: { now: () => 60000 } });
  page.over(true);
  page.end('a');
  page.run('x', 'old');
  assert.deepEqual(page.groups(), ['live: run', 'shop: a']);
  page.over(false);
  assert.deepEqual(page.groups(), ['live 2: run old', 'docs: x']);
  // One that leaves a project under the pointer still stands there, and so it counts.
  page.over(true);
  page.end('old');
  assert.deepEqual(page.groups(), ['live 2: run old', 'docs: x']);
  page.over(false);
  assert.deepEqual(page.groups(), ['live: run', 'docs: x']);
});

test('the order by hand is kept, for the next start too, and can be taken back', () => {
  const stored = {};
  const running = ['run', 'a', 'b', 'x'];
  const page = boot({ running, stored });
  // Dropped while the pointer is on the list, and before a double click would be over.
  page.over(true);
  page.context.SidebarMotion.press();
  const move = page.context.ActiveTop.put('b', 'a', false);
  assert.deepEqual(page.cards(), ['run', 'b', 'a', 'x']);
  assert.deepEqual(boot({ running, stored }).cards(), ['run', 'b', 'a', 'x']);
  assert.ok(move.isAsMoved());
  move.back();
  assert.deepEqual(page.cards(), running);
  assert.equal(page.context.ActiveTop.put('x', 'x', true), null);
  assert.equal(page.context.ActiveTop.put('x', 'run', false), null, 'not out of its project');
});

test('a project is moved with its sessions, which leaves the order of the folders alone', () => {
  const stored = {};
  const page = boot({ running: ['run', 'a', 'x', 'old'], stored });
  assert.deepEqual(page.groups(), ['live 2: run old', 'shop: a', 'docs: x']);
  const folders = page.context.projectOrder.join();
  const move = page.context.ActiveTop.putProject('/w/live', '/w/docs', true);
  assert.deepEqual(page.groups(), ['shop: a', 'docs: x', 'live 2: run old']);
  assert.deepEqual(boot({ running: ['run', 'a', 'x', 'old'], stored }).groups(), page.groups());
  assert.equal(page.context.projectOrder.join(), folders);
  move.back();
  assert.deepEqual(page.groups(), ['live 2: run old', 'shop: a', 'docs: x']);
  assert.equal(page.context.ActiveTop.putProject('/w/live', '/w/live', true), null);
});

test('a project keeps its place when its first session ends', () => {
  const page = boot({ running: ['run', 'a', 'old'], performance: { now: () => 60000 } });    // after the start
  page.end('run');
  assert.deepEqual(page.groups(), ['live: old', 'shop: a']);
});

test('after a start a project stands where it did, also when the session it stood there for has gone', () => {
  const projects = PROJECTS();
  const known = new Map(projects.flatMap(({ projectPath, sessions }) => sessions.map((session) => [session.sessionId, { ...session, projectPath }])));
  const page = boot({ projects, sessionMap: known, running: ['a', 'old'], stored: { activeOrder: JSON.stringify(['run', 'a', 'old']) }, performance: { now: () => 60000 } });
  assert.deepEqual(page.groups(), ['live: old', 'shop: a']);
});

test('two windows with other cards have the projects in one order, and one that ends moves no other', () => {
  const projects = PROJECTS();
  const stored = {};
  const options = { projects, stored, performance: { now: () => 60000 }, sessionMap: new Map(projects.flatMap(({ projectPath, sessions }) => sessions.map((session) => [session.sessionId, { ...session, projectPath }]))) };
  const one = boot({ ...options, running: ['run', 'a', 'x'], responseReadySessions: new Set(['run']) });
  const two = boot({ ...options, running: ['run', 'a', 'x'] });
  const draw = () => { for (const page of [one, two, one, two]) page.draw(); };
  for (const page of [one, two]) page.context.activePtyIds.delete('run');    // unread in the first window only
  draw();
  for (const page of [one, two]) page.context.activePtyIds.add('old');
  draw();
  assert.deepEqual([one.groups(), two.groups()], [['live 2: run old', 'shop: a', 'docs: x'], ['live: old', 'shop: a', 'docs: x']]);
  for (const page of [one, two]) page.context.activePtyIds.delete('x');
  draw();
  assert.deepEqual([one.groups(), two.groups()], [['live 2: run old', 'shop: a'], ['live: old', 'shop: a']]);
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
  assert.deepEqual(page.cards(), ['x', 'b', 'a', 'old']);
});

test('a new project takes no color from one that has a card in another window only', () => {
  const stored = {};
  const names = [...'ijklmno'];
  const all = [...PROJECTS(), ...names.map((name, i) => project(`/w/${name}`, [name], 30 + i))];
  const [one, two] = [boot({ stored, projects: all, running: ['x'] }), boot({ stored, projects: all, running: [] })];
  const hue = () => one.byId('si-x').closest('.card-group').dataset.hue;
  const before = hue();
  for (const name of names) { two.run(name); one.run(name); two.end(name); one.end(name); }
  two.run('run');
  one.draw();
  assert.equal(hue(), before);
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
  assert.deepEqual([level('.top-head'), level('#si-run'), level('#others-head'), level('.project-header'), level('#others-list .older-fold-head')], ['1', '2', '1', '2', '2']);
  page.search(['c']);
  assert.deepEqual([level('#others-list .project-header'), level('#si-c')], ['1', '2']);
});

// --- Active and All ---

/** One that the list has the room of: the heights are in active-model.js. */
function sized(more = {}, height = 900) {
  let aheadMs = 0;
  const page = boot({ api: { sessionNow: async () => null, sessionBranch: async () => null }, Date: class extends Date { static now() { return super.now() + aheadMs; } }, ...more });
  page.wait = (ms) => { aheadMs += ms; };
  Object.assign(page.list, { clientHeight: height, clientWidth: 420 });
  page.context.sessionMap = new Map(page.projects.flatMap((p) => p.sessions).map((s) => [s.sessionId, s]));
  const fit = (options) => page.context.ActiveTop.fit(options);
  const part = (id, name) => page.byId(`si-${id}`).querySelector(name);
  fit();
  return Object.assign(page, { fit, part, size: () => page.list.querySelector('.active-cards').dataset.size,
    texts: (id, name) => page.byId(`si-${id}`).querySelectorAll(name).map((el) => el.textContent),
    pressed: () => (page.byId('list-view-switch').hidden ? [] : page.byId('list-view-switch').children).filter((el) => el.getAttribute('aria-pressed') === 'true').map((el) => el.textContent) });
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

/** One with a session on screen, which has the keyboard. has(): who has it now. */
function typing(more) {
  const page = sized(more);
  const { document } = page.page;
  document.body.append(page.context.searchInput);
  const terminal = page.page.make('textarea', { id: 'terminal' });
  page.context.openSessions.set('run', { terminal });
  page.context.activeSessionId = 'run';
  terminal.focus();
  return Object.assign(page, { terminal, now: () => [page.pressed()[0], document.activeElement === terminal ? 'session' : document.activeElement === page.context.searchInput ? 'search' : document.activeElement.id] });
}

test('the mouse on All leads to the search box and on Active back to the session, and a key leaves the keyboard on the button', () => {
  const page = typing();
  clickSwitch(page, 'all');
  assert.deepEqual(page.now(), ['All', 'search']);
  clickSwitch(page, 'active');
  assert.deepEqual(page.now(), ['Active', 'session'], 'what is typed next is for the session');
  // One that is not in the search box is not taken away.
  const other = page.page.make('input', { id: 'other' });
  other.focus();
  clickSwitch(page, 'active');
  assert.deepEqual(page.now(), ['Active', 'other']);
  for (const [view, name] of [['all', 'All'], ['active', 'Active']]) {
    page.byId(`list-switch-${view}`).focus();
    clickSwitch(page, view, 0);
    assert.equal(page.pressed()[0], name);
    assert.notDeepEqual(page.now()[1], view === 'all' ? 'search' : 'session');
  }
});

test('the key leads to the search in All from anywhere, and from the search back to Active and the session', () => {
  const page = typing();
  const { ActiveTop } = page.context;
  ActiveTop.switchView();
  assert.deepEqual(page.now(), ['All', 'search']);
  ActiveTop.switchView();
  assert.deepEqual(page.now(), ['Active', 'session']);
  // Someone who keeps All looks for a session: the folders must not go, nor the words to the session.
  const kept = typing({ stored: { othersOpen: '1' } });
  assert.deepEqual(kept.now(), ['All', 'session']);
  kept.context.ActiveTop.switchView();
  assert.deepEqual([...kept.now(), !!kept.byId('others-list')], ['All', 'search', true]);
});

test('from a list that is folded away and from another tab the key leads to the search', () => {
  const page = typing({ stored: { othersOpen: '1' } });
  const sidebar = page.byId('sidebar');
  sidebar.classList.add('collapsed');
  page.context.searchInput.focus();
  page.context.ActiveTop.switchView();
  assert.deepEqual([...page.now(), sidebar.classList.contains('collapsed')], ['All', 'search', false]);
  const tab = page.page.make('button', { className: 'sidebar-tab', attrs: { 'data-tab': 'sessions' } });
  tab.addEventListener('click', () => { page.context.activeTab = 'sessions'; });
  page.context.activeTab = 'plans';
  page.context.ActiveTop.switchView();
  assert.deepEqual([...page.now(), page.context.activeTab], ['All', 'search', 'sessions']);
  // Without cards there are no views, but there is a search.
  page.terminal.focus();
  page.context.ActiveTop.toggle();
  page.context.ActiveTop.switchView();
  assert.equal(page.now()[1], 'search');
});

test('each window has its own view: what another one chooses counts for the next start only', () => {
  const stored = {};
  const [one, two] = [sized({ stored }), sized({ stored })];
  clickSwitch(one, 'all');
  two.draw();
  two.fit();
  assert.deepEqual([one.pressed(), two.pressed(), two.size()], [['All'], ['Active'], 'large']);
  assert.deepEqual(sized({ stored }).pressed(), ['All']);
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
  Object.assign(page.context, { showTodayOnly: true, showRunningOnly: true, showStarredOnly: 'not', showArchived: true });
  page.draw();
  assert.deepEqual(page.pressed(), ['All']);
  clickSwitch(page, 'active');
  const { showTodayOnly, showRunningOnly, showStarredOnly, showArchived } = page.context;
  assert.deepEqual([page.pressed(), showTodayOnly, showRunningOnly], [['Active'], false, false]);
  // One turned round leaves only some out, and the archived ones are added: both views have them so.
  assert.deepEqual([showStarredOnly, showArchived], ['not', true]);
});

test('with the cards turned off there is no switch, and with nothing on top there is one', () => {
  const page = sized();
  assert.ok(page.list.classList.contains('has-switch'));
  page.context.ActiveTop.toggle();
  assert.deepEqual([page.pressed(), page.list.classList.contains('has-switch')], [[], false]);
  assert.equal(boot({ running: [] }).byId('list-view-switch').hidden, false);
  page.context.ActiveTop.toggle();
  page.context.activeTab = 'memory';
  page.context.ActiveTop.paintSwitch();
  assert.deepEqual(page.pressed(), [], 'and it is for the Sessions list alone');
});

test('the two buttons stand beside the search, and what waits beside the gear: no line of the list is taken', () => {
  const html = require('fs').readFileSync(require('path').join(__dirname, '..', 'public', 'index.html'), 'utf8');
  const at = ['id="sidebar-tabs"', 'id="sidebar-countline"', 'id="global-settings-btn"', 'id="search-bar"', 'id="list-view-switch"', 'id="session-filters"', 'id="sidebar-content"', 'id="beside-list"', 'id="main"', 'id="status-bar"', '<!-- /app-container -->'].map((part) => html.indexOf(part));
  assert.ok(at.every((place, i) => place > (at[i - 1] ?? 0)), String(at));
});

const FULL = 'The zone is lost when the date is written. '.repeat(8).trim();
const NOW = { said: 'The zone is lost…', full: FULL, last: 'It has a test.', asks: '', typed: '', asked: 'Keep the zone' };
const readWords = () => new Promise((resolve) => setTimeout(resolve, 5));

test('without a text of a model a card says what Claude wrote and what the user typed, and a low one only the first', async () => {
  const words = async (height, now = NOW) => {
    const page = sized({ stateForSession: () => ({ state: 'ready' }), stateForId: () => ({ state: 'ready' }), api: { sessionNow: async () => now, sessionBranch: async () => null } }, height);
    await readWords();
    page.fit();
    return [page.part('run', '.card-says').textContent, page.part('run', '.card-asked').textContent, page.part('run', '.card-now').hidden];
  };
  assert.deepEqual(await words(1200), ['The zone is lost\u2026', 'You: Keep the zone', true]);
  assert.deepEqual(await words(250), ['The zone is lost\u2026', '', true]);
  assert.deepEqual(await words(1200, { ...NOW, typed: 'Go on', asked: 'Go on' }), ['You: Go on', '', true], 'not said twice');
});

/** With a main that has texts written: calls has what it was asked for, tell() sends a new one. */
function withTexts(texts, { height = 900, isOn = true, ...more } = {}) {
  const listeners = {}, calls = [];
  const usedMs = Date.now();
  const page = sized({ stateForSession: () => ({ state: 'running' }), stateForId: () => ({ state: 'running' }),
    window: undefined, ...more,
    api: { sessionNow: async () => NOW, sessionBranch: async () => null, cardTexts: async (ids) => { calls.push([...ids]); return { ok: true, isOn, texts }; }, onCardText: (fn) => { listeners.text = fn; }, ...more.api } }, height);
  return Object.assign(page, { calls, usedMs, tell: (text) => listeners.text({ atMs: usedMs, now: '', next: '', ...text }),
    lines: (id) => ['.card-says', '.card-now', '.card-next'].map((part) => { const el = page.part(id, part); return el.hidden ? null : el.textContent; }) });
}
const TEXT = { where: 'The export is repaired.', now: 'Runs the tests', next: 'Your review', atMs: Date.now() };

test('what a model wrote stands on the card, with Now and Next, and a line without words is not there', async () => {
  const page = withTexts({ run: TEXT, a: { ...TEXT, now: '' } });
  await readWords();
  page.fit();
  assert.deepEqual(page.calls, [['run', 'a']], 'main is told once who can be seen');
  assert.deepEqual(page.lines('run'), ['The export is repaired.', 'NowRuns the tests', 'NextYour review']);
  assert.deepEqual(page.lines('a'), ['The export is repaired.', null, 'NextYour review']);
  assert.equal(page.part('run', '.card-asked').textContent, '');
  page.tell({ sessionId: 'a', where: 'All tests pass.', atMs: page.usedMs + 1 });
  page.fit();
  assert.deepEqual(page.lines('a'), ['All tests pass.', null, null]);
  // In All nobody sees a text, and main has none written.
  clickSwitch(page, 'all');
  page.fit();
  page.draw();
  assert.deepEqual(page.calls.at(-1), []);
});

test('a session that rests with a step for the user says You, and is counted, until the user has answered', async () => {
  const page = withTexts({ run: { ...TEXT, isYours: true }, a: { ...TEXT, isYours: false } }, { stateForSession: () => ({ state: 'idle' }), stateForId: () => ({ state: 'idle' })});
  await readWords();
  page.fit();
  const tag = (id) => [page.part(id, '.card-next').firstElementChild.textContent, page.part(id, '.card-next').classList.contains('is-yours'), page.context.window.ActiveTop.isYours(id)];
  assert.deepEqual([tag('run'), tag('a')], [['You', true, true], ['Next', false, false]]);
  // In All no texts are asked for, so the number would be too small there.
  clickSwitch(page, 'all');
  page.fit();
  assert.equal(page.context.window.ActiveTop.isYours('run'), false);
  clickSwitch(page, 'active');
  page.fit();
  assert.deepEqual(tag('run'), ['You', true, true]);
  page.tell({ sessionId: 'run', ...TEXT, isYours: false });
  page.fit();
  assert.deepEqual(tag('run'), ['Next', false, false], 'main says that it is answered: the same text, and no newer one');
});

test('turned off, or with a main that has no such thing, the card says what Claude wrote last', async () => {
  for (const more of [{ isOn: false }, { api: { cardTexts: undefined, onCardText: undefined } }, { api: { cardTexts: async () => null } }, { api: { cardTexts: async () => { throw new Error('no'); } } }]) {
    const page = withTexts({ run: TEXT }, more);
    await readWords();
    page.fit();
    assert.deepEqual(page.lines('run'), ['It has a test.', null, null]);
  }
});

test('a project has its color on top, which stays, and the folder has it too once it had a card', () => {
  const stored = {};
  const page = boot({ stored });
  const hue = (id) => page.byId(`si-${id}`).closest('.card-group').dataset.hue;
  assert.deepEqual([hue('run'), hue('a')], ['1', '2']);
  page.run('old', 'x');
  assert.deepEqual([hue('old'), hue('x')], ['1', '3'], 'one project, one color');
  page.end('run', 'old', 'a');
  assert.equal(hue('x'), '3');
  assert.deepEqual(JSON.parse(stored.projectHues), { '/w/live': 1, '/w/shop': 2, '/w/docs': 3 });
  page.click('others-head');
  const heads = Object.fromEntries(page.list.querySelectorAll('.project-header').map((el) => [el.textContent.replace(/[^a-z]/g, ''), el.dataset.hue]));
  assert.deepEqual(heads, { live: '1', shop: '2', docs: '3' });
});

test('a worktree is named at the foot of its card, and a branch only where it tells two cards of one project apart', async () => {
  const branches = { run: 'main', old: 'fix/zone', a: 'main' };
  const projects = [...PROJECTS(), project('/w/live/.claude/worktrees/night', ['n'], 1)];
  const page = sized({ projects, running: ['run', 'a', 'n'], api: { sessionNow: async () => null, sessionBranch: async (id) => ({ branch: branches[id] || 'x', worktree: null }) } });
  // At its foot, and before what it says in a card of two lines, which has none.
  const place = (id) => [...new Set(['.card-branch', '.card-place'].map((part) => page.part(id, part).textContent))].join();
  await readWords();
  page.fit();
  assert.deepEqual([place('run'), place('n'), place('a')], ['main', 'night', '']);
  assert.deepEqual(['run', 'n', 'a'].map((id) => page.part(id, '.card-foot').hidden), [false, false, true], 'its line is counted, and there is none without a branch');
  page.end('n');
  await readWords();
  assert.equal(place('run'), '');
  page.run('old');
  await readWords();
  assert.deepEqual([place('run'), place('old')], ['main', 'fix/zone']);
});

test('after a compaction the line of the context has words and no bar', () => {
  const page = sized({ handoffContextFill: (id) => (id === 'run' ? { text: 'compacted at 4:50 PM,', until: 'was 289K', pct: null, tone: '', title: 'x' } : null) });
  const box = page.part('run', '.card-context');
  assert.deepEqual([box.hidden, box.textContent, page.part('run', '.card-meter').hidden], [false, 'Contextcompacted at 4:50 PM,was 289K', true]);
});

test('the context is a short bar with its numbers beside it, up to where the session compacts', () => {
  const page = sized({ handoffContextFill: (id) => (id === 'run' ? { text: '311K', until: '\u00b7 compacts at 368K', pct: 84.5, tone: 'near', title: 'x' } : null) });
  const box = page.part('run', '.card-context');
  assert.deepEqual([box.textContent, box.className, page.part('run', '.card-fill').style.width], ['Context311K\u00b7 compacts at 368K', 'card-context is-near', '85%']);
  assert.equal(page.part('a', '.card-foot').hidden, true, 'no empty line where it is not known');
});

const flow = (id, more = {}) => ({ id, name: `name of ${id}`, started: 9, finished: 3, startedMs: now - 5 * 60000, tokens: 310000, ...more });

/** The state of 'run' with these workflows, as signals-client.js answers. */
function withFlows(list, height, more = {}) {
  const state = { state: 'running', workflows: null };
  const set = (flows) => { state.workflows = flows && { count: flows.length, started: 9, finished: 3, list: flows }; };
  set(list);
  const of = (id) => (id === 'run' ? state : { state: 'idle' });
  const page = sized({ stateForSession: (session) => of(session.sessionId), stateForId: of, ...more }, height);
  return Object.assign(page, { set, state });
}

test('a workflow whose session said how many agents it will have has a bar, and does not name its agents', () => {
  const page = withFlows([{ ...flow('w1'), planned: 12 }]);
  assert.deepEqual([page.texts('run', '.flow-name'), page.part('run', '.flow-head').textContent], [['name of w1'], 'name of w13/12 · 5m · ↓ 310k tokens']);
  assert.equal(page.part('run', '.card-flow').textContent, 'name of w13/12 · 5m · ↓ 310k tokens');
  const bar = page.part('run', '.flow-bar');
  assert.deepEqual(['role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext'].map((key) => bar.getAttribute(key)), ['progressbar', 'name of w1', '0', '12', '3', '3 of 12 agents done']);
  assert.deepEqual([bar.hidden, bar.firstElementChild.style.width], [false, '25%']);
  assert.equal(page.part('run', '.card-flows').textContent, '1 workflow · 3/12');
});

test('without that number it has no bar, for it would always look nearly done: only what is done and what runs', () => {
  const page = withFlows([flow('w1')]);
  const bar = page.part('run', '.flow-bar');
  assert.equal(page.part('run', '.flow-head').textContent, 'name of w13 done · 6 running · 5m · ↓ 310k tokens');
  assert.deepEqual([bar.hidden, bar.getAttribute('role'), bar.getAttribute('aria-valuenow')], [true, null, null]);
  assert.equal(page.part('run', '.card-flows').textContent, '1 workflow · 3 done');
});

test('it also works without what an older version of main does not say', () => {
  const page = withFlows([{ id: 'w1', started: 2, finished: 0 }]);
  assert.equal(page.part('run', '.flow-head').textContent, 'w12 running');
});

test('no height changes when a count or a text changes, and one that waits for the pointer keeps the old plan', async () => {
  let now = { ...NOW, asked: '' };
  const page = withFlows([flow('w1')], 640, { api: { sessionNow: async () => now, sessionBranch: async () => null } });
  await readWords();
  const heights = () => [page.fit({ hold: false }), page.part('run', '.card-flow-list').children.length, page.byId('si-run').style['--lines']];
  const before = heights();
  page.set([flow('w1', { started: 40, finished: 20 })]);
  page.context.ActiveTop.signalled('run');
  assert.equal(page.part('run', '.flow-done').textContent, '20 done', 'without a draw of the list');
  page.draw();
  assert.deepEqual(heights(), before);
  // It writes much more than before.
  const said = page.part('run', '.card-says').textContent;
  now = { ...NOW, asked: '', last: FULL };
  page.of('run').modified = new Date().toISOString();
  page.wait(5000);    // the words of one card are read every 4 seconds
  page.draw();
  await readWords();
  assert.notEqual(page.part('run', '.card-says').textContent, said);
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

// ── What was not so at first: lines without words, and words that are over ──

/** A card of 'run' whose state is what set() was given, with the text of a model or none. */
function withState(texts, more = {}) {
  let state = { state: 'running' };
  const of = (id) => (id === 'run' ? state : { state: 'idle' });
  const page = withTexts(texts, { stateForSession: (session) => of(session.sessionId), stateForId: of, isOn: !!texts, ...more });
  const kept = (key) => page.byId('si-run').style[key];
  return Object.assign(page, {
    set: async (next) => { state = next; page.draw(); await readWords(); page.fit(); },
    /** How many lines it has room for, and which rows; a row that is there and says nothing is '-'. */
    room: () => [Number(kept('--lines')), ...['.card-now', '.card-next'].map((name) => { const row = page.part('run', name); return row.hidden ? null : row.classList.contains('is-empty') ? '-' : row.lastElementChild.textContent; })],
  });
}
test('of two lines a card without words has only the first, once they were looked for', async () => {
  const bare = (page) => ['run', 'a'].map((id) => page.byId(`si-${id}`).classList.contains('is-bare'));
  const page = sized({ stateForSession: () => ({ state: 'idle' }), stateForId: () => ({ state: 'idle' }), api: { sessionNow: async (id) => (id === 'run' ? NOW : null), sessionBranch: async () => null } }, 197);
  const before = bare(page);
  await readWords();
  assert.deepEqual([page.fit(), page.size(), before, bare(page)], [2 * (38 + 5) + 46 + 28, 'two', [false, false], [false, true]]);
});

test('a long Next has the lines it needs, and what is short has one', async () => {
  const next = 'Switch on the weekly check of the export before Sunday evening, or say why not';
  const page = withTexts({ run: { ...TEXT, next }, a: TEXT });
  await readWords();
  page.fit();
  const linesOf = (id, part) => Number(page.part(id, part).style['--row-lines']);
  assert.deepEqual([linesOf('run', '.card-next'), linesOf('run', '.card-now'), linesOf('a', '.card-next')], [2, 1, 1]);
});

const LONG = 'Which of the two should I keep: the table with the old totals that the monthly report reads, or the new one that has the zone in each date?';

test('Now goes when the turn is over, with its line, and an old one does not come back with the next turn', async () => {
  const page = withState({ run: TEXT });
  await page.set({ state: 'running' });
  assert.deepEqual(page.room(), [1, 'Runs the tests', 'Your review']);
  for (const over of [{ state: 'ready' }, { state: 'idle', limitText: 'limit until 16:00' }, { state: 'aside' }]) {
    await page.set({ state: 'running' });
    await page.set(over);
    assert.deepEqual(page.room(), [1, null, 'Your review'], over.state);
  }
  await page.set({ state: 'running' });
  assert.deepEqual(page.room(), [1, null, 'Your review'], 'what it did before it rested');
  page.tell({ sessionId: 'run', where: 'The review began.', now: 'Reads your notes', atMs: Date.now() + 1000 });
  page.fit();
  assert.deepEqual(page.room(), [1, 'Reads your notes', null]);
});

test('an error takes only its own lines, and a question gets as many as it needs', async () => {
  const page = withState({ run: { ...TEXT, where: LONG } }, { api: { getWaitingQuestions: async () => [{ sessionId: 'run', text: LONG }] } });
  await page.set({ state: 'running' });
  assert.equal(page.room()[0], 3);
  await page.set({ state: 'error', word: 'turn failed', errorText: 'Overloaded' });
  assert.deepEqual([page.lines('run')[0], ...page.room()], ['Overloaded', 1, null, 'Your review']);
  page.tell({ sessionId: 'run', where: 'Short.', now: 'Waits', atMs: Date.now() + 1000 });
  await page.set({ state: 'running' });
  assert.deepEqual(page.room(), [1, 'Waits', null]);
  await page.set({ state: 'attention' });
  assert.deepEqual([page.lines('run')[0], ...page.room()], [LONG, 3, null, null]);
});

test('a card of which nothing is known has no lines, and gets them with the first words', async () => {
  let words = null;
  const asked = [];
  const page = withState(null, { api: { sessionNow: async () => words } });
  page.context.layoutSidebar = () => { asked.push(1); page.fit(); };
  await page.set({ state: 'running' });
  assert.deepEqual(page.room(), [0, null, null]);
  words = { ...NOW, asked: '' };
  page.of('run').modified = new Date().toISOString();
  page.wait(5000);
  page.draw();
  await readWords();
  assert.deepEqual(page.room(), [1, null, null], 'and no empty one under them');
  assert.ok(asked.length);
});

test('at the end of a turn the answer gets the lines it needs, also without a model', async () => {
  let words = { ...NOW, asked: '' };
  const page = withState(null, { api: { sessionNow: async () => words } });
  await page.set({ state: 'running' });
  assert.equal(page.room()[0], 1);
  words = { ...words, asks: '', said: LONG };
  await page.set({ state: 'ready' });
  assert.deepEqual([page.lines('run')[0], page.room()[0]], [LONG, 3]);
});

test('main hears at once that the list cannot be seen, and that it can again', async () => {
  const page = withTexts({ run: TEXT });
  await readWords();
  page.list.clientHeight = 0;
  page.context.ActiveTop.seen();
  assert.deepEqual(page.calls.at(-1), []);
  page.list.clientHeight = 900;
  page.context.ActiveTop.seen();
  assert.deepEqual(page.calls.at(-1), ['run', 'a']);
  const layout = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/sidebar-layout.js'), 'utf8');
  assert.match(layout, /function layoutSidebar\([^\n]*\n\s*window\.ActiveTop\?\.seen\(\);/, 'the list says so before it looks at its height');
});

test('when main gave no answer it is asked again a while later, and what is there stays', async () => {
  let isBroken = true;
  const asked = [];
  const page = withTexts({}, { api: { cardTexts: async (ids) => { asked.push(ids); if (isBroken) throw new Error('busy'); return { ok: true, isOn: true, texts: { run: TEXT } }; } } });
  await readWords();
  page.tell({ sessionId: 'a', where: 'All tests pass.' });
  page.draw();
  assert.equal(asked.length, 1, 'not with every draw');
  isBroken = false;
  page.wait(21000);
  page.context.ActiveTop.tick();
  await readWords();
  page.context.ActiveTop.tick();
  page.fit();
  assert.deepEqual([asked.length, page.lines('run')[0], page.lines('a')[0]], [2, 'The export is repaired.', 'All tests pass.']);
});

test('the setting is followed while the page is open', async () => {
  let isOn = true;
  const told = [];
  const page = withTexts({}, { api: { cardTexts: async () => ({ ok: true, isOn, texts: isOn ? { run: TEXT } : {} }), onSettingsChanged: (fn) => { told.push(fn); } } });
  const says = async (next) => { isOn = next; for (const tell of told) tell({ cardTexts: next }); await readWords(); page.fit(); return page.lines('run')[0]; };
  assert.equal(await says(false), 'It has a test.');
  page.tell({ sessionId: 'run', ...TEXT, where: 'Late.', atMs: Date.now() + 1000 });
  assert.equal(await says(false), 'It has a test.', 'one that was on its way is not shown');
  assert.equal(await says(true), 'The export is repaired.');
});

// --- From a card to the Agents page ---

/** withFlows() that keeps what the clicks opened, and whether one got to the row, which would bring the session on screen. */
function withPage(list, height, agents = 0) {
  const page = withFlows(list, height);
  page.state.agents = agents;
  page.draw();
  page.fit();
  page.opened = [];
  page.context.AgentsPage = { open: (id, { run }) => { page.opened.push([id, run]); } };
  page.rowClicks = 0;
  page.byId('si-run').onclick = () => { page.rowClicks += 1; };
  page.go = (el) => { page.opened.length = 0; el.click(); return [...page.opened]; };
  page.goes = (name) => page.byId('si-run').querySelectorAll(name).map((el) => [el.textContent, el.getAttribute('aria-label'), el.disabled]);
  return page;
}

test('a click on a workflow opens it and leaves the session on screen, and goes by what the box shows then', () => {
  const page = withPage([{ ...flow('w1'), planned: 12 }, flow('w2')], 1400, 13);
  const [one, two] = page.byId('si-run').querySelectorAll('.flow-name');
  assert.deepEqual([one.tagName, one.getAttribute('aria-label'), page.go(one), page.go(two)], ['BUTTON', 'Open the workflow name of w1, 3 of 12 agents done', [['run', 'w1']], [['run', 'w2']]]);
  assert.equal(page.part('run', '.flow-bar').getAttribute('role'), 'progressbar', 'beside the button, not in it');
  page.set([flow('w2')]);
  page.context.ActiveTop.signalled('run');
  assert.deepEqual([page.go(one), two.disabled, page.go(two)], [[['run', 'w2']], true, []], 'nothing stands in the second one now');
  assert.deepEqual([page.goes('.card-agents'), page.go(page.part('run', '.card-agents'))], [[['13 agents', '13 agents, open the Agents page', false]], [['run', null]]]);
  assert.equal(page.rowClicks, 0);
});

test('"and 3 more" opens all agents, and so does the line of a low card with several workflows', () => {
  const page = withPage(Array.from({ length: 9 }, (_, i) => flow(`w${i}`)), 1400);
  assert.deepEqual([page.goes('.flow-name').at(-1), page.go(page.byId('si-run').querySelectorAll('.flow-name').at(-1))], [['and 3 more', 'and 3 more, open the Agents page', false], [['run', null]]]);
  const line = page.part('run', '.card-flows');
  assert.deepEqual([page.goes('.card-flows'), page.go(line)], [[['9 workflows \u00b7 3 done', '9 workflows, 3 agents done, 6 running, open the Agents page', false]], [['run', null]]]);
  page.set([flow('w4')]);
  page.context.ActiveTop.signalled('run');
  assert.deepEqual([page.goes('.card-flows'), page.go(line)], [[['1 workflow \u00b7 3 done', 'Open the workflow name of w4, 3 agents done, 6 running', false]], [['run', 'w4']]]);
  page.set(null);
  page.context.ActiveTop.signalled('run');
  assert.deepEqual(page.goes('.card-flows'), [['', null, true]], 'nothing for the Tab key without a workflow');
});

test('the Tab key gets to the workflows of a card from its row alone', () => {
  const page = withPage([flow('w1')], 1400, 2);
  const stops = () => page.byId('si-run').querySelectorAll('.card-goes').filter((el) => el.tabIndex === 0).length;
  assert.equal(stops(), 0);
  const row = page.byId('si-run'), { matches } = row;
  row.matches = (list) => list === ':focus-visible' || matches.call(row, list);
  row.focus();
  assert.equal(stops(), 3);
  page.set([flow('w1'), flow('w2')]);
  page.draw();
  page.fit();
  assert.equal(page.page.dispatch(page.byId('si-run'), { type: 'focusout', relatedTarget: null }).defaultPrevented, false);
  assert.equal(stops(), 0);
});

test('what stands beside a name is as wide as the measured names leave it', () => {
  const read = (file) => require('node:fs').readFileSync(require('node:path').join(__dirname, '../public', file), 'utf8');
  const edges = [...read('active-top.js').matchAll(/\{ from: (\d+), px: \d+, sidePx: (\d+) \}/g)].map(([, from, side]) => [Number(from), Number(side)]);
  const css = read('active-top.css');
  // From the widest list to the narrowest: each rule stands until the next one.
  let [side, gap] = [0, 0];
  const rules = [];
  for (const part of css.split('@container sidebar ')) {
    const most = Number(/^\(max-width: (\d+)px\)/.exec(part)?.[1] || Infinity);
    const rule = /\.active-cards \{ --side: (\d+)px;(?: --side-gap: (\d+)px;)?(?: --state-w: \d+px;)? \}/.exec(part);
    if (!rule) continue;
    side = Number(rule[1]);
    gap = Number(rule[2] || gap);
    rules.push([most, side + gap]);
  }
  assert.equal(rules.length, edges.length);
  assert.deepEqual(edges.map(([, px]) => px), rules.map(([, px]) => px));
  assert.deepEqual(edges.map(([from]) => from - 1).slice(0, -1), rules.slice(1).map(([most]) => most));
});

test('the frame of a card takes the height and the width that are counted for it', () => {
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/active-top.css'), 'utf8');
  const px = (text, name) => Number(new RegExp(`${name}: (\\d+)px`).exec(text)[1]);
  const large = /\.active-cards \{ --over: [^}]*\}/.exec(css)[0], two = /\[data-size="two"\] \{ --over: [^}]*\}/.exec(css)[0];
  const narrow = css.split('@container sidebar (max-width: 240px)')[1];
  const { pxOf } = require('../public/active-model');
  const bare = { title: 0, lines: 0, flows: 0, isBare: true };
  // The header, the edges of the box and of the card, and the two that are open: over the card and under it.
  const box = (vars, inside) => 27 + 2 + px(vars, '--over') + px(vars, '--gap') + px(vars, '--over') + 2 + inside;
  assert.equal(pxOf({ size: 'large', groups: 1, cards: [bare] }), box(large, 12));
  assert.equal(pxOf({ size: 'two', groups: 1, cards: [bare] }), box(two, 28));
  const words = [...require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/active-top.js'), 'utf8').matchAll(/\{ from: \d+, px: (\d+)/g)].map(([, n]) => Number(n));
  const sides = (margin, vars) => 2 * (margin + 1 + px(vars, '--apart') + 1 + px(vars, '--pad'));
  assert.deepEqual([...new Set(words)], [sides(Number(/\.card-group \{ margin: 0 (\d+)px var/.exec(css)[1]), large), sides(px(narrow, 'margin-inline'), narrow)]);
});

test('the state is a word, its number, and what can go: the number is never what is cut off', async () => {
  const page = sized({ projects: [project('/w/live', ['run'], 0), project('/w/shop', ['a'], 0.2)], stateForSession: ({ sessionId }) => ({ state: sessionId === 'a' ? 'ready' : 'attention' }) });
  const parts = (id) => ['.state-word', '.state-time', '.state-rest'].map((name) => page.part(id, name)?.textContent || null);
  assert.deepEqual([parts('a'), parts('run')], [['Finished', ' 12m', ' ago'], ['Needs you', null, null]]);
  const css = require('node:fs').readFileSync(require('node:path').join(__dirname, '../public/active-top.css'), 'utf8');
  assert.match(css, /\n\.card-state \{[^}]*flex-wrap: wrap;[^}]*height: 20px; overflow: hidden;/, '" ago" goes below the line, whole');
  assert.match(css, /\n\.state-time, \.state-rest \{ flex: none; \}/);
  // "Needs you" takes 72 px and the two buttons 40. Where both do not fit, the words go: the frame says it.
  const narrow = css.split('@container sidebar (max-width: 300px)');
  for (const [, side] of narrow[0].matchAll(/--side: (\d+)px/g)) assert.ok(side >= 72 + 40, `${side} px`);
  assert.match(narrow[1], /^ \{[^@]*:is\(:hover, \.has-keyboard\) \.card-state \{ display: none; \}/);
  // And what gives way for them are the marks.
  assert.match(narrow[0], /\.card:is\(\[data-state="attention"\], \[data-state="error"\]\):is\(:hover, \.has-keyboard\) \.card-side \.session-marks:not\(:has\(\.session-unopened\)\) \{ display: none; \}/);
});
