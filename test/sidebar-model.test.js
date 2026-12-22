'use strict';
// public/sidebar-model.js (plain functions) and public/sidebar-row.js (what a
// row shows of a session's state).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../public/sidebar-model.js');
const S = require('../public/session-state.js');
const { cut, load } = require('../test-support/source-cut');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('ageText: now under a minute, then minutes, hours, days, weeks', () => {
  const NOW = 1800000000000;
  for (const [ago, text] of [[59e3, 'now'], [60e3, '1m'], [59 * 60e3, '59m'], [3600e3, '1h'], [23 * 3600e3, '23h'],
    [86400e3, '1d'], [6 * 86400e3, '6d'], [7 * 86400e3, '1w'], [60 * 86400e3, '8w'], [-5e3, 'now']]) {
    assert.equal(M.ageText(NOW - ago, NOW), text);
  }
  assert.equal(M.ageText(NaN, NOW), '', 'a session with no time yet');
});

test('groupBySlug: sessions sharing a slug are separate rows when not folding, one slug item when folding; a session with no slug is a row', () => {
  const a = { sessionId: 'a', slug: 'plan' };
  const b = { sessionId: 'b', slug: null };
  const c = { sessionId: 'c', slug: 'plan' };
  const d = { sessionId: 'd', slug: 'alone' };
  assert.deepEqual(M.groupBySlug([a, b, c, d], { fold: false }), [a, b, c, d].map((session) => ({ kind: 'row', session })));
  assert.deepEqual(M.groupBySlug([a, b, c, d], { fold: true }), [
    { kind: 'slug', slug: 'plan', sessions: [a, c] },
    { kind: 'row', session: b },
    { kind: 'row', session: d },
  ]);
});

test('splitFolderLabel: the parent and the folder, for a path and for a folder of a project', () => {
  assert.deepEqual(M.splitFolderLabel('tools/release-bot'), { parent: 'tools/', leaf: 'release-bot' });
  assert.deepEqual(M.splitFolderLabel('Shop · repos/website'), { parent: 'Shop · repos/', leaf: 'website' });
  assert.deepEqual(M.splitFolderLabel('Shop'), { parent: '', leaf: 'Shop' });
});

test('every state and every pill has a symbol of its own', () => {
  const symbols = S.STATE_ORDER.map((state) => M.stateSymbol(state));
  assert.ok(symbols.every(Boolean));
  assert.equal(new Set(symbols).size, symbols.length);
  assert.equal(M.stateSymbol(''), '', 'a session that does not run has none');
  for (const kind of ['error', 'attention', 'long', 'workflow']) assert.ok(M.pillSymbol(kind), kind);
});

// --- the row ---

function fakeElement(tag) {
  const el = {
    tag, className: '', textContent: '', innerHTML: '', title: '', hidden: false, dataset: {}, children: [], attrs: {},
    append(...kids) { el.children.push(...kids); },
    setAttribute(name, value) { el.attrs[name] = value; },
    querySelector: (selector) => el.children.find((kid) => kid.className.split(' ').includes(selector.slice(1))) || null,
  };
  return el;
}

function bootRow(states, counted = Object.values(states)) {
  const rows = {};
  const ctx = load(read('public/sidebar-row.js'), {
    file: 'public/sidebar-row.js',
    globals: {
      SidebarModel: M, SessionState: S,
      stateForId: (id) => states[id],
      countedStates: () => counted.map((st, i) => ({ id: String(i), st })),
      document: {
        createElement: fakeElement,
        createTextNode: (text) => ({ className: '', textContent: text }),
        getElementById: (id) => rows[id] || null,
      },
    },
  });
  const row = (id) => {
    const item = fakeElement('div');
    item.append(ctx.buildStateSymbol(), ctx.buildSessionPill());
    ctx.showSessionState(item, states[id]);
    rows['si-' + id] = item;
    const [symbol, pill] = item.children;
    return { item, symbol, pill, pillText: () => (pill.hidden ? null : pill.children[1].textContent) };
  };
  return { ctx, row };
}

const st = (signals, more = {}) => S.sessionStateOf({ signals: { live: true, ...signals }, alive: true, responseReady: false, nowMs: 100 * 60000, ...more });

test('a row carries its state as a data attribute, a symbol, a word and a pill', () => {
  const states = {
    asks: st({ needsYou: true }),
    died: st({ exit: { code: 1, signal: 0 } }, { alive: false }),
    long: st({ busy: true, busySinceMs: 59 * 60000 }),
    wf: st({ workflows: { count: 1, started: 8, finished: 3 } }),
    idle: st({}),
    closed: st({}, { alive: false }),
  };
  const page = bootRow(states);
  const seen = Object.fromEntries(Object.keys(states).map((id) => {
    const { item, symbol, pill, pillText } = page.row(id);
    return [id, [item.dataset.state, symbol.title, pill.className, pillText()]];
  }));
  assert.deepEqual(seen, {
    asks: ['attention', 'Needs you', 'session-pill attention', 'needs you'],
    died: ['error', 'Error: exited 1', 'session-pill error', 'exited 1'],
    long: ['long', 'Long turn', 'session-pill long', 'long turn 41m'],
    wf: ['idle', 'Open', 'session-pill workflow', 'wf 3/8'],
    idle: ['idle', 'Open', 'session-pill', null],
    closed: ['', 'Not running', 'session-pill', null],
  });
});

test('a row of the Projects tab has the pill for an alarm only: its other states have words of their own there', () => {
  const { ctx } = bootRow({});
  const shown = (state) => { const pill = ctx.buildSessionPill(); ctx.fillAlarmPill(pill, state); return pill.hidden ? null : pill.children[1].textContent; };
  assert.deepEqual([shown(st({ needsYou: true })), shown(st({ exit: { code: 1, signal: 0 } }, { alive: false })),
    shown(st({ busy: true, busySinceMs: 0 })), shown(st({ workflows: { count: 1, started: 8, finished: 3 } }))], ['needs you', 'exited 1', null, null]);
  const projects = read('public/projects-view.js');
  assert.equal(projects.split('fillAlarmPill(').length - 1, 2, 'when the row is built and when its dot is repainted');
});

test('needs you has one source: no window keeps or asks for a list of its own', () => {
  for (const file of ['main.js', 'preload.js', 'public/index.html', 'public/quick-switcher.js', 'public/projects-view.js', 'public/sidebar.js']) {
    assert.doesNotMatch(read(file), /waiting-sessions|waitingSessions|WaitingChip|waiting-mark/i, file);
  }
});

test('a row on the page is repainted in place, and one that is not there is left alone', () => {
  const states = { a: st({}, { responseReady: true }) };
  const page = bootRow(states);
  const { item, pillText } = page.row('a');
  assert.equal(item.dataset.state, 'ready');
  states.a = st({ needsYou: true });
  page.ctx.paintSessionRow('a');
  assert.deepEqual([item.dataset.state, pillText()], ['attention', 'needs you']);
  page.ctx.paintSessionRow('elsewhere');
});

test('the count line counts what main knows, one part per state, and says so when nothing runs', () => {
  const page = bootRow({}, [st({ needsYou: true }), st({ needsYou: true }), st({ busy: true, busySinceMs: 99 * 60000 })]);
  const line = page.ctx.buildCountLine();
  assert.equal(line.id, 'sidebar-countline');
  assert.deepEqual(line.children.map((kid) => [kid.dataset?.part ?? null, kid.textContent]),
    [['attention', '2 need you'], [null, ' · '], ['running', '1 working']]);
  assert.equal(line.title, '2 need you · 1 working');
  assert.equal(bootRow({}).ctx.buildCountLine().children[0].textContent, 'Nothing running');
});

test('app.js repaints the row wherever it changes whether a turn was read', () => {
  const app = read('public/app.js');
  for (const name of ['setActivity', 'markAttention', 'clearUnread', 'markUnread']) {
    const at = app.indexOf(`function ${name}(`);
    assert.match(app.slice(at, app.indexOf('\n}\n', at)), /if \(typeof paintSessionRow === 'function'\) paintSessionRow\(sessionId\);/, name);
  }
});

test('the row label ticker writes the short age', () => {
  const ticker = cut('public/app.js', '// Refresh sidebar timeago labels every 30s', '}, 30000);');
  assert.match(ticker, /timeEl\.textContent = SidebarModel\.ageText\(/);
  assert.ok(!ticker.includes('messageCount'));
});

test('nothing of a row is drawn from the classes that this window sets by itself', () => {
  const css = read('public/style.css');
  assert.doesNotMatch(css, /\.session-item\.(cli-busy|needs-attention|response-ready)/);
  // Still drawn by the Projects tab.
  for (const name of ['spin-dot', 'shimmer-text', 'ripple-out']) assert.ok(css.includes('@keyframes ' + name), name);
});

test('index.html loads the model and the row code after the signals and before the lists that use them', () => {
  const html = read('public/index.html');
  const at = ['session-state.js', 'signals-client.js', 'sidebar-model.js', 'sidebar-row.js', 'sidebar.js', 'app.js']
    .map((name) => html.indexOf(`<script src="${name}">`));
  assert.ok(at.every((n) => n > 0));
  assert.deepEqual(at, [...at].sort((a, b) => a - b));
});
