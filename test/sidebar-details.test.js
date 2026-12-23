'use strict';

// The details card of a Sessions row (public/sidebar-details.js): what it says,
// and when it comes and goes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const D = require('../public/sidebar-details.js');
const SessionState = require('../public/session-state.js');
const { samePathKey } = require('../public/worktree-groups.js');

const FILE = 'public/sidebar-details.js';
const at = (iso) => new Date(iso).toLocaleString();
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
    ['Folder', 'C:/work/apps/storefront'],
    ['State', 'Long turn · 34m'],
    ['Context', '412,345 tokens'],
    ['Last activity', at('2026-12-01T10:30:00.000Z')],
    ['Started', at('2026-12-01T08:00:00.000Z')],
    ['Messages', '212'],
    ['Session ID', '0a1b2c3d-1111'],
    ['Workflows', 'wf_03b9574f-911 11/12, wf_199d7286-51c 3/8'],
    ['Scheduled task', 'Nightly audit'],
    ['Marks', 'Pinned, Ultracode'],
  ]);
});

test('details: for a session that does not run, the context is that of its end', () => {
  const context = (more) => new Map(D.detailsLines(session, { st: st({ state: '' }), name: 'x', ...more })).get('Context');
  assert.equal(context({ tokensAtEnd: 152010 }), '152,010 tokens at the end');
  assert.equal(context({ tokens: 5000, tokensAtEnd: 152010 }), '5,000 tokens', 'it runs again');
});

test('details: a line with nothing to say is left out', () => {
  const bare = { sessionId: 's1', projectPath: 'C:/work', messageCount: 0, modified: '2026-12-01T10:30:00.000Z' };
  assert.deepEqual(D.detailsLines(bare, { st: st({ state: '' }), name: 'Terminal' }).map(([label]) => label),
    ['Name', 'Folder', 'State', 'Last activity', 'Session ID']);
});

test('details: the state in words, with why it is an error and that it waits for its workflows', () => {
  assert.equal(stateLine({}), 'Idle');
  assert.equal(stateLine({ state: '' }), 'Not running');
  assert.equal(stateLine({ state: 'error', word: 'exited 1' }), 'Error: exited 1');
  assert.equal(stateLine({ waiting: true, workflows }), 'Idle · waiting on workflows');
  assert.equal(stateLine({ state: 'ready', waiting: true, workflows }), 'Finished, not read yet · waiting on workflows');
});

/** A list with the rows a and b (b's session unknown), and a pointer to move over them. */
function bootCard(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = {};
  const cardListeners = {};
  const classes = new Set();
  const card = {
    id: 'card', setAttribute() {}, hidden: true, style: {}, offsetHeight: 200, lines: [], cells: [], drawn: 0, append() {},
    replaceChildren(...els) { this.cells = els; this.lines = els.map((el) => el.textContent); this.drawn++; },
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) },
    addEventListener: (type, fn) => { cardListeners[type] = fn; },
  };
  const cell = (tag) => ({ tag, children: [], append(...els) { this.children.push(...els); }, addEventListener(type, fn) { this[type] = fn; } });
  const described = new Set();
  const answers = { place: [], turn: [], keep: [], contextEnd: [] };    // the questions to main, answered by hand
  const ask = (what) => (id) => new Promise((resolve, reject) => { answers[what].push({ id, resolve, reject }); });
  const rows = { 'si-a': 700, 'si-b': 40 };
  const now = { running: true, tokens: 5000, elsewhere: '' };
  const states = { a: st({}) };
  const window = { innerHeight: 720, SessionState, api: { sessionBranch: ask('place'), sessionTurnFiles: ask('turn'), sessionKeepInfo: ask('keep'), sessionContextEnd: ask('contextEnd') } };
  const page = { hidden: false };
  const ctx = load(fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8'), {
    file: FILE,
    globals: {
      window, setTimeout, clearTimeout,
      document: {
        get hidden() { return page.hidden; },
        addEventListener: (type, fn) => { listeners[type] = fn; },
        createElement: (tag) => (tag === 'div' ? card : cell(tag)),
        body: card,
        getElementById: (id) => {
          if (id === 'sidebar-content') return { addEventListener: (type, fn) => { listeners[type] = fn; } };
          if (id === 'sidebar') return { getBoundingClientRect: () => ({ right: 340 }) };
          return id in rows ? { getBoundingClientRect: () => ({ top: rows[id] }), setAttribute: () => described.add(id), removeAttribute: () => described.delete(id) } : null;
        },
      },
      sessionMap: new Map([['a', { ...session, sessionId: 'a', name: 'Fix the total' }]]),
      stateForSession: ({ sessionId }) => states[sessionId],
      handoffContextFill: () => (now.tokens ? { tokens: now.tokens } : null), isSessionRunning: () => now.running,
      handoffBoltState: () => null,
      unreadByHand: new Set(), didNotOpen: () => false, elsewhereTitle: () => now.elsewhere,
      scheduleById: () => null,
      cleanDisplayName: (name) => name,
    },
  });
  const row = (id) => ({ dataset: { sessionId: id } });
  return {
    card, rows, states, now, page, answers, described, details: window.SidebarDetails, ctx, window,
    onCard: (type, e = {}) => cardListeners[type](e),
    over: (id) => listeners.pointerover({ target: { closest: () => (id ? row(id) : null) } }),
    fire: (type) => listeners[type]({}),
    wait: (ms) => t.mock.timers.tick(ms),
  };
}

test('details: the card comes after half a second on one row, beside it and inside the window', (t) => {
  const page = bootCard(t);
  page.over('a');
  page.wait(499);
  page.over('a');    // from one part of the row to another
  assert.equal(page.card.hidden, true);
  page.wait(1);
  assert.equal(page.card.hidden, false);
  assert.deepEqual(page.card.lines.slice(0, 2), ['Name', 'Fix the total']);
  assert.deepEqual([page.card.style.left, page.card.style.top], ['348px', '512px']);
});

test('details: how full it was is asked for one that does not run here or elsewhere, and is gone when it runs again', async (t) => {
  const page = bootCard(t);
  const rest = () => { page.over(null); page.over('a'); page.wait(500); };
  const said = () => page.card.lines[page.card.lines.indexOf('Context') + 1];
  rest();
  Object.assign(page.now, { running: false, tokens: 0, elsewhere: 'Runs in another program' });
  rest();
  assert.equal(page.answers.contextEnd.length, 0);
  page.now.elsewhere = '';
  rest();
  page.answers.contextEnd[0].resolve(152010);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(said(), '152,010 tokens at the end');
  page.now.running = true;
  page.details.refresh();
  assert.ok(!page.card.lines.includes('Context'), 'the header says it when it is known');
});

test('details: another row, the gap between rows, a press, a scroll and leaving the list each take it away', (t) => {
  const page = bootCard(t);
  const away = { row: () => page.over('b'), gap: () => page.over(null), pointerdown: 0, scroll: 0, pointerleave: 0 };
  for (const [name, leave] of Object.entries(away)) {
    page.over('a');
    page.wait(500);
    assert.equal(page.card.hidden, false, name);
    (leave || (() => page.fire(name)))();
    assert.equal(page.card.hidden, true, name);
    page.wait(5000);
    assert.equal(page.card.hidden, true, name + ', and it does not come back');
    page.over(null);
  }
  // Before the half second is over, too.
  page.over('a');
  page.wait(300);
  page.fire('pointerdown');
  page.wait(5000);
  assert.equal(page.card.hidden, true);
});

test('details: a scroll before it is there only puts it off, so that a row the keyboard scrolled to has its card', (t) => {
  const page = bootCard(t);
  page.over('a');
  page.wait(300);
  page.fire('scroll');
  page.wait(300);
  assert.equal(page.card.hidden, true, 'not while the list moves');
  page.wait(200);
  assert.equal(page.card.hidden, false);
  page.fire('scroll');
  page.fire('scroll');
  page.wait(5000);
  assert.equal(page.card.hidden, true, 'one that was there goes and stays away');
});

test('details: a render brings an open card up to date, opens none, and closes that of a row that is gone', (t) => {
  const page = bootCard(t);
  page.over('a');
  page.details.refresh();
  assert.equal(page.card.hidden, true);
  page.wait(500);
  page.states.a = st({ state: 'attention' });
  page.details.refresh();
  assert.ok(page.card.lines.includes('Needs you'));
  delete page.rows['si-a'];
  page.details.refresh();
  assert.equal(page.card.hidden, true);
});

test('details: with a link in it the card waits for the pointer, is not drawn anew under it, and goes with a click', (t) => {
  const page = bootCard(t);
  const opened = [];
  page.window.PullRequests = { cardLinks: () => [{ text: '#123', title: 'Open it', run: () => opened.push(123) }] };
  page.over('a');
  page.wait(500);
  const at = page.card.lines.indexOf('Pull requests');
  const link = page.card.cells[at + 1].children[0];
  assert.deepEqual([link.tag, link.textContent, link.title], ['button', '#123', 'Open it']);
  page.fire('pointerleave');
  page.wait(300);
  page.onCard('pointerenter');
  page.wait(5000);
  assert.equal(page.card.hidden, false);
  page.rows['si-a'] = 40;
  page.details.refresh();
  assert.equal(page.card.drawn, 1);
  assert.equal(page.card.style.top, '512px', 'the row went elsewhere, the card is still under the pointer');
  link.click();
  assert.deepEqual([opened, page.card.hidden], [[123], true]);

  page.over(null);
  page.over('a');
  page.wait(500);
  page.fire('pointerleave');
  page.wait(400);
  assert.equal(page.card.hidden, true, 'the pointer went elsewhere');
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

test('details: the pointer can go to the names of the agents, and a click on one shows it', (t) => {
  const page = bootCard(t), opened = [];
  page.window.AgentsPage = { open: (...args) => opened.push(args) };
  page.states.a = st({ state: 'running', work: { agents: 1, more: 0, list: [task({ startedMs: Date.now() })] } });
  const show = () => { page.over('a'); page.wait(500); assert.equal(page.card.hidden, false); };
  show();
  page.fire('pointerleave');
  page.wait(200);
  page.onCard('pointerenter');
  page.wait(5000);
  assert.equal(page.card.hidden, false);
  page.onCard('pointerleave');
  assert.equal(page.card.hidden, true);
  page.over(null);
  show();
  page.fire('pointerleave');
  page.wait(400);
  assert.equal(page.card.hidden, true, 'it went elsewhere');
  show();
  const [link] = page.card.cells[page.card.lines.indexOf('Agents') + 1].children;
  assert.match(link.textContent, /^Read the parser/);
  link.click();
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [['a', { task: 'a1' }]]);
  assert.equal(page.card.hidden, true);
});

const settle = () => new Promise(setImmediate);

test('details: main is asked once for a card, and never for a row the pointer only passes', async (t) => {
  const page = bootCard(t);
  page.over('a');
  page.wait(400);
  page.over(null);
  page.wait(1000);
  assert.deepEqual([page.answers.place.length, page.answers.turn.length], [0, 0]);
  page.over('a');
  page.wait(500);
  page.details.refresh();
  page.details.signalled('a');
  assert.deepEqual([page.answers.place.length, page.answers.turn.length], [1, 1]);
  assert.ok(!page.card.lines.includes('Branch'));
  page.answers.place[0].resolve({ branch: 'main', detached: false, worktree: false });
  page.answers.turn[0].reject(new Error('no thread'));
  await settle();
  assert.equal(page.card.lines[page.card.lines.indexOf('Branch') + 1], 'main');
  page.details.refresh();
  assert.ok(page.card.lines.includes('Branch'), 'a render keeps the answer');
});

test('details: the folder it works in is named only when it is another than the one it stands under', () => {
  const line = (folderNow, projectPath = 'C:\\Work\\App') => new Map(D.detailsLines({ ...session, projectPath }, { st: st({}), worksIn: D.worksInText(folderNow, projectPath, samePathKey) })).get('Works in');
  assert.equal(line('C:\\Work\\App\\docs'), 'C:\\Work\\App\\docs');
  assert.deepEqual([line('c:/work/app'), line('/w', null)], [undefined, undefined]);
  assert.equal(line('/w/App', '/w/app'), '/w/App', 'on Linux these are two');
});

test('details: the memory is asked for with the card and never again, also for a terminal, which has no transcript', async (t) => {
  const page = bootCard(t);
  const asked = [];
  Object.assign(page.window.api, {
    sessionMemoryOf: async (id) => { asked.push(`memory ${id}`); return { bytes: 5, processes: 3 }; }, sessionFolderNow: async (id) => { asked.push(`folder ${id}`); return '/elsewhere'; },
  });
  Object.assign(page.ctx, { formatProcessMemory: (bytes) => `${bytes} MB`, samePathKey: (p) => p });
  page.over('a');
  page.wait(499);
  assert.deepEqual(asked, []);
  page.wait(1);
  await settle();
  const after = (label) => page.card.lines[page.card.lines.indexOf(label) + 1];
  assert.deepEqual([after('Memory'), after('Works in')], ['5 MB in 3 processes', '/elsewhere']);
  page.wait(60000);
  page.details.refresh();
  assert.deepEqual(asked, ['memory a', 'folder a']);
  page.over(null);
  page.ctx.sessionMap.get('a').type = 'terminal';
  page.over('a');
  page.wait(500);
  assert.deepEqual([asked.length, asked.at(-1), page.answers.place.length], [3, 'memory a', 1]);
});

test('details: an answer that comes when the card is gone shows nothing, there or on the next card', async (t) => {
  const page = bootCard(t);
  page.over('a');
  page.wait(500);
  assert.ok(page.described.has('si-a'));
  page.over(null);
  assert.ok(!page.described.has('si-a'));
  page.answers.place[0].resolve({ branch: 'main', detached: false, worktree: false });
  await settle();
  assert.equal(page.card.hidden, true);
  page.over('a');
  page.wait(500);
  assert.ok(!page.card.lines.includes('Branch'));
});

test('details: a hidden window opens no card, asks nothing and closes the one that is open', (t) => {
  const page = bootCard(t);
  page.over('a');
  page.wait(500);
  page.page.hidden = true;
  page.fire('visibilitychange');
  assert.equal(page.card.hidden, true);
  page.over(null);
  page.over('a');
  page.wait(1000);
  assert.equal(page.card.hidden, true);
  assert.equal(page.answers.place.length, 1);
});

test('details: a card with buttons waits for the pointer to come over, keeps the keyboard where it is, and opens the part that is pressed', (t) => {
  const page = bootCard(t);
  const read = [];
  page.ctx.showJsonlViewer = (one) => read.push(one.sessionId);
  page.window.SessionChains = { partsOf: () => [1, 2], titleOf: (one) => one.name, addParts() {}, askTokens() {}, tokensOf() {} };
  const open = () => { page.over('a'); page.wait(500); page.fire('pointerleave'); };
  open();
  page.wait(200);
  assert.equal(page.card.hidden, false);
  page.onCard('pointerenter');
  page.wait(5000);
  assert.equal(page.card.hidden, false, 'the pointer is on it');
  let kept = false;
  page.onCard('mousedown', { preventDefault: () => { kept = true; } });
  assert.equal(kept, true);
  page.onCard('click', { target: { closest: () => null } });
  page.onCard('click', { target: { closest: () => ({ dataset: { part: 'a' } }) } });
  assert.deepEqual([read, page.card.hidden], [['a'], true]);
  open();
  page.wait(400);
  assert.equal(page.card.hidden, true, 'it never came');
});
