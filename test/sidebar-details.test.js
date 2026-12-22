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

const FILE = 'public/sidebar-details.js';
const at = (iso) => new Date(iso).toLocaleString();
const session = {
  sessionId: '0a1b2c3d-1111', projectPath: 'C:/work/apps/storefront', messageCount: 212,
  modified: '2026-12-01T10:30:00.000Z', created: '2026-12-01T08:00:00.000Z',
};
const st = (more) => ({ state: 'idle', word: '', waiting: false, longMinutes: null, workflows: null, ...more });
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
    ['Project', 'C:/work/apps/storefront'],
    ['State', 'Long turn · 34m'],
    ['Context', '412,345 tokens'],
    ['Last activity', at('2026-12-01T10:30:00.000Z')],
    ['Started', at('2026-12-01T08:00:00.000Z')],
    ['Messages', '212'],
    ['Session id', '0a1b2c3d-1111'],
    ['Workflows', 'wf_03b9574f-911 11/12, wf_199d7286-51c 3/8'],
    ['Schedule', 'Nightly audit'],
    ['Marks', 'Pinned, Ultracode'],
  ]);
});

test('details: a line with nothing to say is left out', () => {
  const bare = { sessionId: 's1', projectPath: 'C:/work', messageCount: 0, modified: '2026-12-01T10:30:00.000Z' };
  assert.deepEqual(D.detailsLines(bare, { st: st({ state: '' }), name: 'Terminal' }).map(([label]) => label),
    ['Name', 'Project', 'State', 'Last activity', 'Session id']);
});

test('details: the state in words, with why it is an error and that it waits for its workflows', () => {
  assert.equal(stateLine({}), 'Open');
  assert.equal(stateLine({ state: '' }), 'Not running');
  assert.equal(stateLine({ state: 'error', word: 'exited 1' }), 'Error: exited 1');
  assert.equal(stateLine({ waiting: true, workflows }), 'Open · waiting on workflows');
  assert.equal(stateLine({ state: 'ready', waiting: true, workflows }), 'Finished, not read yet · waiting on workflows');
});

/** A list with the rows a and b (b's session unknown), and a pointer to move over them. */
function bootCard(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const listeners = {};
  const cardListeners = {};
  const classes = new Set();
  const card = {
    hidden: true, style: {}, offsetHeight: 200, lines: [], cells: [], drawn: 0, append() {},
    replaceChildren(...els) { this.cells = els; this.lines = els.map((el) => el.textContent); this.drawn++; },
    classList: { toggle: (name, on) => (on ? classes.add(name) : classes.delete(name)), contains: (name) => classes.has(name) },
    addEventListener: (type, fn) => { cardListeners[type] = fn; },
  };
  const cell = (tag) => ({ tag, children: [], append(...els) { this.children.push(...els); }, addEventListener(type, fn) { this[type] = fn; } });
  const rows = { 'si-a': 700, 'si-b': 40 };
  const states = { a: st({}) };
  const window = { innerHeight: 720, SessionState };
  const ctx = load(fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8'), {
    file: FILE,
    globals: {
      window, setTimeout, clearTimeout,
      document: {
        createElement: (tag) => (tag === 'div' ? card : cell(tag)),
        body: card,
        getElementById: (id) => {
          if (id === 'sidebar-content') return { addEventListener: (type, fn) => { listeners[type] = fn; } };
          if (id === 'sidebar') return { getBoundingClientRect: () => ({ right: 340 }) };
          return id in rows ? { getBoundingClientRect: () => ({ top: rows[id] }) } : null;
        },
      },
      sessionMap: new Map([['a', { ...session, sessionId: 'a', name: 'Fix the total' }]]),
      stateForSession: ({ sessionId }) => states[sessionId],
      handoffContextFill: () => ({ tokens: 5000 }),
      handoffBoltState: () => null,
      unreadByHand: new Set(), didNotOpen: () => false, elsewhereTitle: () => '',
      scheduleById: () => null,
      cleanDisplayName: (name) => name,
    },
  });
  const row = (id) => ({ dataset: { sessionId: id } });
  return {
    card, rows, states, details: window.SidebarDetails, ctx, window,
    onCard: (type) => cardListeners[type]({}),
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
  const tag = html.indexOf('<script src="sidebar-details.js">');
  assert.ok(tag > html.indexOf('<script src="session-state.js">') && tag < html.indexOf('<script src="sidebar.js">'));
  assert.match(read('sidebar.js'), /SidebarDetails\.refresh\(\);/);
});
