'use strict';

// The details of a session (public/sidebar-details.js): what the card says, that only
// "Details" in the menu opens it, and that it stays until it is closed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const D = require('../public/sidebar-details.js');
const SessionState = require('../public/session-state.js');
const { samePathKey } = require('../public/worktree-groups.js');

const FILE = 'public/sidebar-details.js';
const at = D.timeText;
const session = {
  sessionId: '0a1b2c3d-1111', projectPath: 'C:/work/apps/storefront', messageCount: 212,
  modified: '2026-12-01T10:30:00.000Z', created: '2026-12-01T08:00:00.000Z',
};
const st = (more) => ({ state: 'idle', word: '', waiting: false, longMinutes: null, workflows: null, agents: 0, behind: false, work: null, ...more });
const workflows = {
  count: 2, started: 20, finished: 14,
  list: [{ id: 'wf_03b9574f-911', started: 12, finished: 11 }, { id: 'wf_199d7286-51c', started: 8, finished: 3 }],
};
const stateLine = (state) => new Map(D.detailsLines(session, { st: st(state) })).get('State');

test('details: every line for a long turn with context, workflows and a schedule', () => {
  assert.deepEqual(D.detailsLines(session, {
    st: st({ state: 'long', longMinutes: 34, workflows }), name: 'Fix the total', tokens: 412345, scheduleName: 'Nightly audit', marks: ['Pinned', 'Ultracode'],
  }), [
    ['Name', 'Fix the total'],
    ['State', 'Long turn · 34m'],
    ['Folder', 'C:/work/apps/storefront'],
    ['Context', '412,345 tokens'],
    ['Last activity', at('2026-12-01T10:30:00.000Z')],
    ['Started', at('2026-12-01T08:00:00.000Z')],
    ['Messages', '212'],
    ['Session ID', '0a1b2c3d-1111'],
    ['Workflows', 'wf_03b9574f-911 · 11 done · 1 running, wf_199d7286-51c · 3 done · 5 running'],
    ['Scheduled task', 'Nightly audit'],
    ['Marks', 'Pinned, Ultracode'],
  ]);
});

test('details: a time is written as in the list of the parts, and a name that was cut says so', () => {
  const { created } = session;
  const { whenText } = require('../public/session-chains.js');
  assert.equal(D.timeText(created), whenText({ created }));
  const same = (name) => name, long = 'Hang the lamp '.repeat(20);
  const { summary } = { summary: long.slice(0, 120) };    // harnesses/claude.js
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'harnesses', 'claude.js'), 'utf8'), /text\.slice\(0, 120\)/);
  assert.equal(D.nameText(summary, { summary }, same), `${summary}…`);
  assert.equal(D.nameText('Hang the lamp', { summary: 'Hang the lamp' }, same), 'Hang the lamp');
  assert.equal(D.nameText(summary, { name: summary, summary }, same), summary, 'a name given by hand is whole');
});

test('details: for a session that does not run, the context is that of its end', () => {
  const context = (more) => new Map(D.detailsLines(session, { st: st({ state: '' }), name: 'x', ...more })).get('Context');
  assert.equal(context({ tokensAtEnd: 152010 }), '152,010 tokens at the end');
  assert.equal(context({ tokens: 5000, tokensAtEnd: 152010 }), '5,000 tokens', 'it runs again');
  assert.equal(context({ tokens: 311000, contextUntil: '\u00b7 compacts at 368K' }), '311,000 tokens \u00b7 compacts at 368K');
});

test('details: a line with nothing to say is left out', () => {
  const bare = { sessionId: 's1', projectPath: 'C:/work', messageCount: 0, modified: '2026-12-01T10:30:00.000Z' };
  assert.deepEqual(D.detailsLines(bare, { st: st({ state: '' }), name: 'Terminal' }).map(([label]) => label),
    ['Name', 'State', 'Folder', 'Last activity', 'Session ID']);
});

test('details: the state in words, with why it is an error and that it waits for its workflows', () => {
  assert.equal(stateLine({}), 'Idle');
  assert.equal(stateLine({ state: '' }), 'Not running');
  assert.equal(stateLine({ state: 'error', word: 'exited 1' }), 'Error: exited 1');
  assert.equal(stateLine({ waiting: true, workflows }), 'Working · its own turn has ended');
  assert.equal(stateLine({ state: 'ready', waiting: true, workflows }), 'Working · its own turn has ended');
});

test('details: what was asked, and a word like "yes" after it, each with its time', () => {
  const lines = (last, state = 'idle') => new Map(D.detailsLines(session, { st: st({ state }), name: 'x', last, timeOf: (ms) => `at ${ms}`, nowMs: 600000 }));
  const last = { asked: { text: 'Paint the gate', ms: 1 }, then: { text: 'yes', ms: 2 }, said: 'It is red.', doing: null, lastMs: 420000 };
  assert.equal(lines(last).get('You asked'), 'at 1: \u201cPaint the gate\u201d\nat 2: \u201cyes\u201d');
  assert.equal(lines(last).get('It said'), 'It is red.');
  const nothing = lines({ asked: null, then: null, said: '', doing: null, lastMs: 0 }, 'running');
  assert.deepEqual(['You asked', 'It said', 'Now'].map((label) => nothing.has(label)), [false, false, false]);
});

test('details: what a turn does now and for how long, so that one sees whether it is stuck', () => {
  const nowMs = 100 * 60000;
  const line = (last, state) => new Map(D.detailsLines(session, { st: st(state), name: 'x', last, nowMs, sinceMs: nowMs - 12 * 60000 }));
  const runs = { doing: { text: 'Runs npm test', ms: nowMs - 8 * 60000, more: 0 }, lastMs: nowMs - 1000 };
  assert.equal(line(runs, { state: 'running' }).get('Now'), 'Runs npm test · for 8m');
  assert.equal(line(runs, { state: 'running' }).get('State'), 'Working · for 12m');
  assert.equal(line({ ...runs, doing: { ...runs.doing, more: 2 } }, { state: 'long', longMinutes: 12 }).get('Now'), 'Runs npm test · for 8m, and 2 more');
  assert.equal(line(runs, { state: 'long', longMinutes: 12 }).get('State'), 'Long turn · for 12m');
  assert.equal(line({ doing: null, lastMs: nowMs - 3 * 60000 }, { state: 'running' }).get('Now'), 'Thinks or writes · last sign 3m ago');
  // The call of a turn that is over, or waits for an answer, is nothing it does.
  for (const state of [{ state: 'idle' }, { state: 'attention' }, { state: '' }, { state: 'running', behind: true }]) assert.equal(line(runs, state).has('Now'), false, state.state);
});

/** The page with a list of two sessions, a terminal that has the keyboard, and the layers of the app as they are. */
function bootCard(t) {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const page = keyPage();
  const { document, window, make } = page;
  document.getElementById = (id) => document.querySelector(`#${id}`);
  document.hidden = false;
  const sidebar = make('div', { id: 'sidebar' });
  sidebar.getBoundingClientRect = () => ({ right: 340 });
  const list = make('div', { id: 'sidebar-content', parent: sidebar });
  const rows = Object.fromEntries(['a', 'b'].map((id) => {
    const row = make('div', { id: `si-${id}`, parent: list, className: 'session-item', attrs: { tabindex: '-1' } });
    row.dataset.sessionId = id;
    return [id, row];
  }));
  const moreButton = make('button', { parent: rows.a, className: 'session-more-btn' });
  const terminal = make('textarea', { parent: make('div', { id: 'terminals' }), className: 'xterm-helper-textarea' });
  terminal.focus();

  const answers = { place: [], turn: [], keep: [], contextEnd: [], last: [] };    // the questions to main, answered by hand
  const ask = (what) => (id) => new Promise((resolve, reject) => { answers[what].push({ id, resolve, reject }); });
  const now = { running: true, tokens: 5000, elsewhere: '' };
  const states = { a: st({}), b: st({}) };
  const read = [];
  Object.assign(window, { SessionState, api: { sessionBranch: ask('place'), sessionTurnFiles: ask('turn'), sessionKeepInfo: ask('keep'), sessionContextEnd: ask('contextEnd'), sessionAsked: ask('last') } });
  const ctx = load([
    cut('public/dialog-keys.js', '/** What can lie over the page.'),
    cut('public/dialogs.js', 'function restoreFocusAfterAppDialog(', '/**\n * What had the keyboard is gone'),
    'function keyboardSomewhere() {}',
    fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8'),
  ].join('\n'), {
    file: FILE,
    globals: {
      ...page.globals, setTimeout, clearTimeout, setInterval, clearInterval, console, ignoreHeldKey() {},
      activeSessionId: 'on screen', openSessions: new Map([['on screen', { terminal: {}, element: { offsetParent: {} } }]]), focusSessionView: () => terminal.focus(),
      sessionMap: new Map([['a', { ...session, sessionId: 'a', name: 'Fix the total' }], ['b', { ...session, sessionId: 'b', name: 'Look at the tide' }]]),
      stateForSession: ({ sessionId }) => states[sessionId], sessionSignals: new Map(),
      ScheduleRunText: { clockTime: () => '10:42 AM', runTime: () => 'Dec 1, 10:42 AM' },
      handoffContextTokens: () => now.tokens || null, isSessionRunning: () => now.running,
      handoffBoltState: () => null,
      unreadByHand: new Set(), didNotOpen: () => false, elsewhereTitle: () => now.elsewhere,
      scheduleById: () => null,
      cleanDisplayName: (name) => name,
      showJsonlViewer: (one) => read.push(one.sessionId),
    },
  });
  const card = document.getElementById('sidebar-details-card');
  Object.assign(card, { offsetHeight: 200, offsetWidth: 400 });
  const cells = () => card.querySelectorAll('.details-lines > span');
  const lines = () => cells().map((el) => el.textContent);
  return {
    ...page, card, rows, moreButton, list, terminal, states, now, answers, read, ctx, lines, details: window.SidebarDetails,
    after: (label) => lines()[lines().indexOf(label) + 1],
    cellAfter: (label) => cells()[lines().indexOf(label) + 1],
    open: (id = 'a', at = { x: 60, y: 300 }, from = null) => window.SidebarDetails.open(id, at, from),
    on: (target, type, more = {}) => page.dispatch(target, { type, ...more }),
    place: () => [card.style.left, card.style.top],
    at: () => document.activeElement,
    wait: (ms) => t.mock.timers.tick(ms),
  };
}

const settle = () => new Promise(setImmediate);

test('details: neither the pointer nor the keyboard on a row opens the card, however long it stays there', (t) => {
  const page = bootCard(t);
  for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mousemove']) page.on(page.rows.a, type);
  page.wait(60000);
  assert.equal(page.card.hidden, true, 'the pointer');
  const { matches } = page.rows.b;
  page.rows.b.matches = (list) => list === ':focus-visible' || matches.call(page.rows.b, list);
  page.rows.b.focus();
  page.wait(60000);
  assert.equal(page.card.hidden, true, 'the keyboard');
  assert.equal(page.rows.a.getAttribute('aria-describedby'), null);
  assert.equal(page.answers.place.length, 0, 'and main is asked nothing');
});

test('details: once opened it stays when the pointer moves, the list is scrolled or drawn anew, and the window is hidden', (t) => {
  const page = bootCard(t);
  page.open();
  assert.equal(page.card.hidden, false);
  assert.deepEqual(page.lines().slice(0, 2), ['Name', 'Fix the total']);
  const place = page.place();
  for (const type of ['pointerover', 'pointerleave', 'pointerout', 'scroll', 'focusout', 'wheel']) page.on(page.list, type);
  for (const type of ['pointerenter', 'pointerleave', 'pointerdown', 'mousedown']) page.on(page.card, type);
  page.rows.a.remove();    // under a fold, or not of this filter
  page.details.refresh();
  page.document.hidden = true;
  page.on(page.document.body, 'visibilitychange');
  page.wait(10 * MIN);
  assert.equal(page.card.hidden, false);
  assert.deepEqual(page.place(), place);
});

test('details: Escape, the X and a press outside close it; a press in it does not, nor one on a question over it', (t) => {
  const page = bootCard(t);
  const heard = [];
  page.document.addEventListener('keydown', (e) => heard.push(e.key));
  page.open();
  assert.equal(page.press('Escape').defaultPrevented, true);
  assert.deepEqual([page.card.hidden, heard], [true, []]);
  page.press('Escape');
  assert.deepEqual(heard, ['Escape'], 'the next one is not for the card');

  // A question under the card listens at the same place, since later, and lies on top as soon as the card is gone.
  const under = [];
  const hears = (e) => { if (page.card.hidden) under.push(e.key); };
  page.document.addEventListener('keydown', hears, true);
  page.open();
  page.press('Escape');
  assert.deepEqual([page.card.hidden, under], [true, []], 'one Escape closes one of the two');
  page.press('Escape');
  assert.deepEqual(under, ['Escape']);
  page.document.removeEventListener('keydown', hears, true);

  page.open();
  const button = page.card.querySelector('.details-close');
  assert.equal(button.getAttribute('aria-label'), 'Close');
  button.click();
  assert.equal(page.card.hidden, true);

  page.open();
  page.on(page.card.children[0], 'pointerdown');
  assert.equal(page.card.hidden, false);
  const question = page.make('div', { className: 'app-dialog-overlay' });
  page.on(question, 'pointerdown');
  page.press('Escape');
  assert.equal(page.card.hidden, false, 'both are for the question');
  question.remove();
  page.on(page.rows.b, 'pointerdown');
  assert.equal(page.card.hidden, true);
});

test('details: a press on a scrollbar scrolls and does not close it', (t) => {
  const page = bootCard(t);
  Object.assign(page.list, { clientWidth: 330, clientHeight: 500, scrollWidth: 330, scrollHeight: 2000 });
  page.open();
  page.on(page.list, 'pointerdown', { offsetX: 334, offsetY: 100 });
  assert.equal(page.card.hidden, false);
  page.on(page.list, 'pointerdown', { offsetX: 100, offsetY: 100 });
  assert.equal(page.card.hidden, true, 'beside the bar');
  Object.assign(page.list, { scrollWidth: 600, scrollHeight: 500 });
  page.open();
  page.on(page.list, 'pointerdown', { offsetX: 100, offsetY: 504 });
  assert.equal(page.card.hidden, false, 'the one below');
  page.on(page.list, 'pointerdown', { offsetX: 334, offsetY: 100 });
  assert.equal(page.card.hidden, true, 'at the right there is only an edge');
});

test('details: gone under a question, the keyboard goes back to the field it was in before both', (t) => {
  const page = bootCard(t);
  const field = page.make('input', { id: 'search-input' });
  field.focus();
  page.open();
  const question = page.make('div', { className: 'app-dialog-overlay' });
  const button = page.make('button', { parent: question });
  const before = page.at();
  page.ctx.noteLayer(question, () => button.focus(), before);
  button.focus();
  page.ctx.sessionMap.delete('a');
  page.details.refresh();
  assert.deepEqual([page.card.hidden, page.at()], [true, button]);
  question.remove();
  page.ctx.restoreFocusAfterAppDialog(before);
  assert.equal(page.at(), field);
});

test('details: chosen for another session it shows that one, and it goes with its session', (t) => {
  const page = bootCard(t);
  page.open('a');
  page.open('b', { x: 60, y: 100 });
  assert.deepEqual([page.after('Name'), page.after('Session ID'), page.place()[1]], ['Look at the tide', 'b', '100px']);
  page.ctx.sessionMap.delete('a');
  page.details.refresh();
  assert.equal(page.card.hidden, false);
  page.ctx.sessionMap.delete('b');
  page.details.refresh();
  assert.equal(page.card.hidden, true);
  assert.equal(page.at(), page.terminal);
  page.open('b');
  assert.equal(page.card.hidden, true, 'there is no such session');
});

test('details: it is beside the sidebar, or where the menu was, and wholly in the window, also a small one', (t) => {
  const page = bootCard(t);
  page.window.innerWidth = 1200;
  page.open('a', { x: 60, y: 300 });
  assert.deepEqual(page.place(), ['348px', '300px']);
  page.open('a', { x: 700, y: 590 });    // the header of a terminal; the window is 600 high
  assert.deepEqual(page.place(), ['700px', '392px']);
  const head = page.make('div', { id: 'terminal-header' });
  head.getBoundingClientRect = () => ({ height: 40, bottom: 76 });
  page.open('a', { x: 700, y: 50 });
  assert.deepEqual(page.place(), ['700px', '84px'], 'not over the header of the terminal');
  head.getBoundingClientRect = () => ({ height: 0, bottom: 0 });    // the grid has none
  page.open('a', { x: 700, y: 50 });
  assert.deepEqual(page.place(), ['700px', '50px']);
  page.open('a', { x: 700, y: 590 });
  page.card.offsetHeight = 300;    // main has answered
  page.details.refresh();
  assert.deepEqual(page.place(), ['700px', '292px']);
  page.card.offsetHeight = 250;
  page.details.refresh();
  assert.deepEqual(page.place(), ['700px', '292px'], 'fewer lines do not move it back');
  Object.assign(page.window, { innerWidth: 420, innerHeight: 250 });
  page.on(page.document.body, 'resize');
  assert.deepEqual(page.place(), ['12px', '8px']);
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  const rule = /#sidebar-details-card \{([^}]*)\}/.exec(css)[1];
  for (const wanted of [/max-height: calc\(100vh - 16px\)/, /max-width: min\(420px, calc\(100vw - 16px\)\)/, /overflow-y: auto/]) assert.match(rule, wanted);
  assert.doesNotMatch(rule, /pointer-events|user-select/, 'its text can be selected');
});

test('details: the keyboard is in it and stays in it, and goes back to the terminal it was in', (t) => {
  const page = bootCard(t);
  page.window.PullRequests = { cardLinks: () => [{ text: '#123', title: 'Open it', run() {} }] };
  page.open();
  assert.equal(page.at(), page.card);
  assert.deepEqual(['role', 'aria-modal', 'aria-label'].map((name) => page.card.getAttribute(name)), ['dialog', 'true', 'Details of Fix the total']);
  page.press('Tab');
  assert.equal(page.at().textContent, '#123');
  page.terminal.focus();    // a session that has finished opening
  assert.equal(page.at().textContent, '#123');
  const button = page.card.querySelector('.details-close');
  button.focus();
  page.press('Tab');
  assert.equal(page.at().textContent, '#123', 'round again');
  page.press('Escape');
  assert.equal(page.at(), page.terminal);
});

test('details: opened with the keys at a row or its button, the keyboard is there again afterwards', (t) => {
  const page = bootCard(t);
  for (const from of [page.rows.a, page.moreButton]) {
    page.open('a', undefined, from);
    page.press('Escape');
    assert.equal(page.at(), from);
  }
  page.open('a', undefined, page.moreButton);
  page.rows.a.hidden = true;
  page.moreButton.focus = page.rows.a.focus = () => {};    // as the browser does with what is not to be seen
  page.press('Escape');
  assert.equal(page.at(), page.terminal);
});

test('details: another session that comes on screen gets the keyboard, and the card makes room', (t) => {
  const page = bootCard(t);
  page.open();
  page.ctx.activeSessionId = 'another';
  page.terminal.focus();
  assert.deepEqual([page.card.hidden, page.at()], [true, page.terminal]);
});

test('details: an open card says what is true now, and only a line that says something else is replaced', async (t) => {
  const page = bootCard(t);
  page.open();
  const [id, state] = [page.cellAfter('Session ID'), page.cellAfter('State')];
  page.states.a = st({ state: 'attention' });
  page.details.signalled('b');
  assert.equal(page.after('State'), 'Idle', 'that was about another one');
  page.details.signalled('a');
  assert.equal(page.after('State'), 'Needs you');
  assert.notEqual(page.cellAfter('State'), state);
  assert.equal(page.cellAfter('Session ID'), id, 'the text selected in it stays selected');
  page.answers.place[0].resolve({ branch: 'main', detached: false, worktree: false });
  await settle();
  assert.deepEqual([page.after('Branch'), page.lines().indexOf('Branch') < page.lines().indexOf('Context')], ['main', true]);
  assert.equal(page.cellAfter('Session ID'), id);
});

test('details: a line that is drawn anew keeps the keyboard on its link, and gives it to the card when the link is gone', (t) => {
  const page = bootCard(t);
  const list = [task({ startedMs: Date.now() }), task({ id: 'a2', name: 'Write it down', startedMs: Date.now() })];
  page.states.a = st({ state: 'running', work: { agents: 2, more: 0, list } });
  page.open();
  page.cellAfter('Agents').children[1].focus();
  list[0].endMs = Date.now();
  page.details.refresh();
  assert.match(page.at().textContent, /^Write it down/);
  assert.equal(page.at(), page.cellAfter('Agents').children[1]);
  list.length = 0;
  page.details.refresh();
  assert.equal(page.at(), page.card);
});

test('details: a link closes the card, and then does what it says', (t) => {
  const page = bootCard(t);
  const opened = [];
  page.window.PullRequests = { cardLinks: () => [{ text: '#123', title: 'Open it', run: () => opened.push([123, page.card.hidden]) }] };
  page.open();
  const [link] = page.cellAfter('Pull requests').children;
  assert.deepEqual([link.tagName, link.title, link.tabIndex], ['BUTTON', 'Open it', 0]);
  link.click();
  assert.deepEqual(opened, [[123, true]]);
});

test('details: loaded before the list, which refreshes the card after a render', () => {
  const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
  const html = read('index.html');
  const tag = html.indexOf('<script defer src="sidebar-details.js">');
  assert.ok(tag > html.indexOf('<script defer src="session-state.js">') && tag < html.indexOf('<script defer src="sidebar.js">'));
  assert.match(read('sidebar.js'), /SidebarDetails\.refresh\(\);/);
});

const MIN = 60000;
const NOW = Date.parse('2026-12-01T12:00:00.000Z');
const task = (more) => ({ id: 'a1', kind: 'agent', name: 'Read the parser', front: false, startedMs: NOW - 4 * MIN, endMs: null, status: 'running', ...more });
const linesOf = (state, more) => new Map(D.detailsLines(session, { st: st(state), nowMs: NOW, ...more }));

test('details: agents and shells have a line each, with how long and how they ended', () => {
  const list = [task(), task({ kind: 'shell', name: 'npm run dev', startedMs: NOW - 125 * MIN }), task({ name: 'Look', status: 'failed', endMs: NOW - 4 * MIN + 40000 })];
  const lines = linesOf({ state: 'running', behind: true, agents: 1, work: { agents: 1, more: 3, list } });
  assert.equal(lines.get('State'), 'Working · its own turn has ended');
  assert.equal(lines.get('Agents'), 'Read the parser · running for 4m\nLook · failed after 40s');
  assert.equal(lines.get('Shells'), 'npm run dev · running for 2h 5m');
  assert.equal(lines.get('Not listed'), '3 more running');
});

test('details: an agent the turn waits for is there as long as the turn is', () => {
  const work = { agents: 0, more: 0, list: [task({ front: true })] };
  for (const state of ['running', 'long', 'attention']) assert.ok(linesOf({ state, work }).has('Agents'), state);
  for (const state of [{ state: 'idle' }, { state: 'running', behind: true }]) assert.ok(!linesOf({ ...state, work }).has('Agents'));
});

test('details: the branch, the worktree, and the files of the last turn', () => {
  assert.equal(linesOf({}, { place: { branch: 'fix/total', detached: false, worktree: true } }).get('Branch'), 'fix/total · in a worktree');
  assert.equal(D.branchText({ branch: 'main', detached: false, worktree: false }), 'main');
  assert.equal(D.branchText({ branch: '', detached: true, worktree: false }), 'none (detached HEAD)');
  assert.equal(D.branchText({ branch: '', detached: false, worktree: false }), 'no commit yet');
  assert.equal(linesOf({}, { turn: { state: 'done', files: [{}, {}] } }).get('Changed'), '2 files in the last turn');
  assert.equal(D.changedText({ state: 'open', files: [{}] }), '1 file in this turn');
  assert.equal(D.changedText({ state: 'done', files: [] }), '');
});

test('details: a press on the name of an agent shows it', (t) => {
  const page = bootCard(t), opened = [];
  page.window.AgentsPage = { open: (...args) => opened.push(args) };
  page.states.a = st({ state: 'running', work: { agents: 1, more: 0, list: [task({ startedMs: Date.now() })] } });
  page.open();
  const [link] = page.cellAfter('Agents').children;
  assert.match(link.textContent, /^Read the parser/);
  link.click();
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [['a', { task: 'a1' }]]);
  assert.equal(page.card.hidden, true);
});

test('details: a workflow has its name, and a press on it shows how it goes', (t) => {
  const page = bootCard(t), opened = [];
  page.window.AgentsPage = { open: (...args) => opened.push(args) };
  page.states.a = st({ state: 'running', workflows: { ...workflows, list: [{ ...workflows.list[0], name: 'review-changes', planned: 40 }, workflows.list[1]] } });
  page.open();
  const [named, bare] = page.cellAfter('Workflows').children;
  assert.deepEqual([named.textContent, bare.textContent], ['review-changes 11/40', 'wf_199d7286-51c · 3 done · 5 running']);
  named.click();
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [['a', { run: 'wf_03b9574f-911' }]]);
  assert.equal(page.card.hidden, true);
});

test('details: main is asked when it opens and once a minute while it is open and to be seen, not at every render', async (t) => {
  const page = bootCard(t);
  const asked = () => [page.answers.place.length, page.answers.turn.length];
  page.open();
  page.details.refresh();
  page.details.signalled('a');
  assert.deepEqual(asked(), [1, 1]);
  assert.ok(!page.lines().includes('Branch'));
  page.answers.place[0].resolve({ branch: 'main', detached: false, worktree: false });
  page.answers.turn[0].reject(new Error('no thread'));
  await settle();
  assert.equal(page.after('Branch'), 'main');
  page.details.refresh();
  assert.ok(page.lines().includes('Branch'), 'a render keeps the answer');
  page.wait(MIN);
  assert.deepEqual(asked(), [2, 2]);
  assert.equal(page.after('Branch'), 'main', 'until there is another one');
  page.answers.place[1].resolve({ branch: 'fix/tide', detached: false, worktree: false });
  await settle();
  assert.equal(page.after('Branch'), 'fix/tide');
  page.document.hidden = true;
  page.wait(MIN);
  page.document.hidden = false;
  page.press('Escape');
  page.wait(5 * MIN);
  assert.deepEqual(asked(), [2, 2]);
});

test('details: the folder it works in is named only when it is another than the one it stands under', () => {
  const line = (folderNow, projectPath = 'C:\\Work\\App') => new Map(D.detailsLines({ ...session, projectPath }, { st: st({}), worksIn: D.worksInText(folderNow, projectPath, samePathKey) })).get('Works in');
  assert.equal(line('C:\\Work\\App\\docs'), 'C:\\Work\\App\\docs');
  assert.deepEqual([line('c:/work/app'), line('/w', null)], [undefined, undefined]);
  assert.equal(line('/w/App', '/w/app'), '/w/App', 'on Linux these are two');
});

test('details: the memory is asked for also for a terminal, which has no transcript', async (t) => {
  const page = bootCard(t);
  const asked = [];
  Object.assign(page.window.api, {
    sessionMemoryOf: async (id) => { asked.push(`memory ${id}`); return { bytes: 5, processes: 3 }; }, sessionFolderNow: async (id) => { asked.push(`folder ${id}`); return '/elsewhere'; },
  });
  Object.assign(page.ctx, { formatProcessMemory: (bytes) => `${bytes} MB`, samePathKey: (p) => p });
  page.open('a');
  await settle();
  assert.deepEqual([page.after('Memory'), page.after('Works in')], ['5 MB in 3 processes', '/elsewhere']);
  page.ctx.sessionMap.get('b').type = 'terminal';
  page.open('b');
  await settle();
  assert.deepEqual([asked, page.answers.place.length], [['memory a', 'folder a', 'memory b'], 1]);
  assert.equal(page.after('Memory'), '5 MB in 3 processes');
});

test('details: the memory goes with the end of the session, and the old number does not come back', async (t) => {
  const page = bootCard(t);
  let memory = { bytes: 5, processes: 3 };
  page.window.api.sessionMemoryOf = async () => memory;
  page.ctx.formatProcessMemory = (bytes) => `${bytes} MB`;
  page.open();
  await settle();
  assert.ok(page.lines().includes('Memory'));
  page.now.running = false;
  memory = null;    // process-view.js memoryOf()
  page.details.refresh();
  assert.ok(!page.lines().includes('Memory'));
  page.now.running = true;
  page.details.refresh();
  assert.ok(!page.lines().includes('Memory'), 'until main has a new one');
});

test('details: what main answers while the button of the mouse is down in it is shown when it is let go', async (t) => {
  const page = bootCard(t);
  page.open();
  const { matches } = page.card;
  let down = true;
  page.card.matches = (list) => (list === ':active' ? down : matches.call(page.card, list));
  for (const [type, branch] of [['pointerup', 'main'], ['pointercancel', 'fix/tide']]) {
    down = true;
    page.answers.place.at(-1).resolve({ branch, detached: false, worktree: false });
    await settle();
    assert.notEqual(page.after('Branch'), branch);
    page.on(page.card, type);
    assert.notEqual(page.after('Branch'), branch, 'the click comes first');
    down = false;
    page.wait(1);
    assert.equal(page.after('Branch'), branch);
    page.wait(MIN);    // main is asked anew
  }
});

test('details: an answer that comes when the card is gone shows nothing, there or on the next card', async (t) => {
  const page = bootCard(t);
  page.open('a');
  page.press('Escape');
  page.answers.place[0].resolve({ branch: 'main', detached: false, worktree: false });
  await settle();
  assert.equal(page.card.hidden, true);
  page.open('b');
  assert.ok(!page.lines().includes('Branch'));
});

test('details: the list of its parts stays where it was scrolled to when it is drawn anew', (t) => {
  const page = bootCard(t);
  const parts = [{ messageCount: 1 }, { messageCount: 2 }];
  page.window.SessionChains = { partsOf: () => parts, titleOf: (one) => one.name, partsList: () => page.make('div', { className: 'details-parts', parent: null }), askTokens() {}, tokensOf() {} };
  page.open();
  const list = () => page.card.querySelector('.details-parts');
  const first = list();
  first.scrollTop = 192;
  parts[1].messageCount += 1;
  page.details.refresh();
  assert.notEqual(list(), first);
  assert.equal(list().scrollTop, 192);
  page.open('b');
  assert.equal(list().scrollTop || 0, 0, 'another session starts at the top');
});

test('details: the parts of its work are listed at the end, and a press on one opens it', (t) => {
  const page = bootCard(t);
  const partsList = () => {
    const box = page.make('div', { className: 'details-parts', parent: null });
    page.make('button', { className: 'details-part', parent: box }).dataset.part = 'b';
    return box;
  };
  let parts = [1, 2];
  page.window.SessionChains = { partsOf: () => parts, titleOf: (one) => one.name, partsList, askTokens() {}, tokensOf() {} };
  page.open('a');
  const box = page.card.querySelector('.details-parts');
  assert.equal(page.card.querySelector('.details-lines').lastElementChild, box);
  page.details.refresh();
  assert.equal(page.card.querySelector('.details-parts'), box);
  box.click();
  assert.equal(page.card.hidden, false);
  box.children[0].click();
  assert.deepEqual([page.read, page.card.hidden], [['b'], true]);
  parts = [1];
  page.open('a');
  assert.equal(page.card.querySelector('.details-parts'), null);
});

/** The entry "Details" as the menu of a session makes it (sidebar.js), opened there. had: what has the keyboard. */
function detailsEntry(session, position, had) {
  const opened = [];
  const sidebar = load(cut('public/sidebar.js', 'function sessionMenuEntries(', '/** The menu of a row. position:'), { file: 'public/sidebar.js', globals: {
    window: { SessionKeep: { items: (_session, details) => [{ label: 'Details', onClick: details }] }, SetAside: { factsOf: () => ({}), actionsOf: () => ({}) } },
    document: { activeElement: had }, SidebarDetails: { open: (...args) => opened.push(args) }, SidebarMenu: require('../public/sidebar-menu.js'),
    SessionChains: { menuItems: () => [] }, sessionMap: new Map(), responseReadySessions: new Set(),
    isSessionRunning: () => true, isRowDismissible: () => false, moreOfSession: () => ({}), projectForSession: () => null, forkRow() {},
  } });
  const entries = sidebar.sessionMenuEntries(session, position);
  sidebar.document.activeElement = null;    // the menu has the keyboard by now
  entries.find((one) => one?.label === 'Details').onClick();
  return JSON.parse(JSON.stringify(opened[0], (_key, value) => value?.is || value));
}

test('details: every menu of a session opens them where it stands, and tells what the menu key was pressed on', () => {
  const had = (is, byKey) => ({ is, matches: (list) => (list === ':focus-visible' ? byKey : list.split(', ').includes(is)) });
  const at = { x: 60, y: 300 };
  const anchor = { getBoundingClientRect: () => ({ left: 200, top: 90, bottom: 110 }) };
  assert.deepEqual(detailsEntry({ sessionId: 'a' }, at, had('row', false)), ['a', at, null], 'a right-click');
  assert.deepEqual(detailsEntry({ sessionId: 'a' }, at, had('row', true)), ['a', at, 'row']);
  assert.deepEqual(detailsEntry({ sessionId: 'a', type: 'terminal' }, { anchor }, had('button', true)), ['a', { x: 200, y: 90 }, 'button']);
  assert.deepEqual(detailsEntry({ sessionId: 'a', onlyCopy: true }, at, had('textarea', true)), ['a', at, null], 'a terminal gets it back anyway');
});

test('details: when the turn ends, main is asked anew what it said, and an old answer does not stay beside it', async (t) => {
  const page = bootCard(t);
  page.states.a = st({ state: 'running' });
  page.open();
  assert.equal(page.answers.last.length, 1);
  page.answers.last[0].resolve({ asked: { text: '<b>Paint</b> the gate', ms: 5 }, then: null, said: '', doing: { text: 'Runs npm test', ms: Date.now(), more: 0 }, lastMs: 1 });
  await settle();
  assert.match(page.after('You asked'), /\u201c<b>Paint<\/b> the gate\u201d$/, 'as text');
  assert.match(page.after('Now'), /^Runs npm test/);
  page.details.signalled('a');
  assert.equal(page.answers.last.length, 1, 'still the same turn');
  page.states.a = st({ state: 'ready' });
  page.details.signalled('a');
  assert.ok(!page.lines().includes('Now'));
  assert.equal(page.answers.last.length, 2);
  page.answers.last[1].resolve({ asked: { text: 'Paint the gate', ms: 5 }, then: null, said: 'It is red.', doing: null, lastMs: 2 });
  await settle();
  assert.equal(page.after('It said'), 'It is red.');
});
