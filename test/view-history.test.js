'use strict';
// Back and forward through what a window showed: public/view-history.js, its
// rules. That each view is recognised and shown again only the real app can say:
// scripts/smoke/more.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const { createViewHistory, viewHistoryStep, VIEW_HISTORY_MAX } = require('../public/view-history');

const at = (kind, id = kind) => ({ kind, id, sessionId: kind === 'session' ? id : undefined });

function harness() {
  const h = { now: null, gone: new Set(), shown: [], nothing: [], timers: new Map(), slow: null, moves: 0 };
  let ids = 0;
  h.history = createViewHistory({
    current: () => h.now,
    exists: (view) => !h.gone.has(view.id),
    show: async (view) => { h.shown.push(view.id); if (h.slow) await h.slow; h.now = { ...view }; },
    nothing: (step) => h.nothing.push(step),
    placeOf: () => h.place,
    moved: () => { h.moves++; },
    setTimer: (fn) => { h.timers.set(++ids, fn); return ids; },
    clearTimer: (id) => h.timers.delete(id),
  });
  h.settle = () => { const due = [...h.timers.values()]; h.timers.clear(); due.forEach((fn) => fn()); };
  h.visit = (view, stay = true) => { h.now = view; h.history.changed(); if (stay) h.settle(); };
  h.back = async () => { await h.history.go(-1); return h.now?.id; };
  h.forward = async () => { await h.history.go(1); return h.now?.id; };
  return h;
}

test('back and forward go through sessions and pages; a new place ends the way forward', async () => {
  const h = harness();
  for (const view of [at('session', 'a'), at('stats'), at('session', 'b')]) h.visit(view);
  assert.equal(await h.back(), 'stats');
  assert.equal(await h.back(), 'a');
  assert.equal(await h.back(), 'a');
  assert.deepEqual(h.nothing, [-1]);
  assert.equal(await h.forward(), 'stats');
  h.visit(at('session', 'c'));
  await h.forward();
  assert.deepEqual(h.nothing, [-1, 1]);
  assert.equal(await h.back(), 'stats');
});

test('closing goes to the last view of another kind, however many of its own were opened', async () => {
  const h = harness();
  const kinds = new Set(['messages', 'agents']);
  for (const view of [at('session', 'a'), at('session', 'gone'), at('messages', 'a'), at('agents', 'a'), at('agents', 'b')]) h.visit(view);
  h.gone.add('gone');
  assert.equal(await h.history.leaveKinds(kinds), true);
  assert.deepEqual([h.now.kind, h.now.id], ['session', 'a']);
  const first = harness();
  first.visit(at('agents', 'a'));
  assert.equal(await first.history.leaveKinds(kinds), false, 'there was none before it');
  assert.deepEqual(first.nothing, []);
});

test('a view that is only passed through is no place, the one on screen always is', async () => {
  const h = harness();
  h.visit(at('session', 'a'));
  h.visit(at('session', 'passed'), false);
  h.visit(at('session', 'b'), false); // not settled yet when the user goes back
  assert.equal(await h.back(), 'a');
  assert.equal(await h.forward(), 'b');
});

test('what a slow opening shows on its way is no place', async () => {
  const h = harness();
  h.visit(at('stats'));
  await h.history.during(async () => { h.visit(at('session', 'old')); h.now = at('session', 'new'); });
  assert.equal(await h.back(), 'stats');
});

test('a session that is gone is passed over, and is there again when it comes back', async () => {
  const h = harness();
  for (const id of ['a', 'b', 'c']) h.visit(at('session', id));
  h.gone.add('b');
  assert.equal(await h.back(), 'a');
  h.gone.delete('b');
  assert.equal(await h.forward(), 'b');
});

test('passing one over never lands where the user already is', async () => {
  const h = harness();
  for (const id of ['a', 'b', 'a']) h.visit(at('session', id));
  h.gone.add('b');
  await h.back();
  assert.deepEqual([h.shown, h.nothing], [[], [-1]]);
});

test('after the session on screen has ended, back goes to the one before it', async () => {
  const h = harness();
  for (const id of ['a', 'b']) h.visit(at('session', id));
  h.gone.add('b');
  h.visit(null);
  assert.equal(await h.back(), 'a');
});

test('closing Settings is one step back, and forward opens them again', async () => {
  const h = harness();
  h.visit(at('stats'));
  h.visit(at('session', 'a'));
  h.visit(at('settings'));
  h.visit(at('session', 'a')); // closed with their own button
  assert.equal(await h.forward(), 'settings');
  assert.equal(await h.back(), 'a');
  assert.equal(await h.back(), 'stats');
});

test('two quick presses go two steps, also while the first view is still opening', async () => {
  const h = harness();
  for (const id of ['a', 'b', 'c']) h.visit(at('session', id));
  let open;
  h.slow = new Promise((resolve) => { open = resolve; });
  const first = h.history.go(-1), second = h.history.go(-1);
  open();
  await Promise.all([first, second]);
  assert.deepEqual(h.shown, ['b', 'a']);
  assert.equal(h.now.id, 'a');
  assert.equal(await h.forward(), 'b');
});

test('a session that goes on under a new id is found under it', async () => {
  const h = harness();
  h.visit(at('session', 'old'));
  h.visit(at('stats'));
  h.history.rekey('old', 'new');
  h.gone.add('old');
  assert.equal(await h.back(), 'new');
});

test('closing the graph is one step back, a note opened from it is a new place', async () => {
  const h = harness();
  h.visit(at('session', 'a'));
  h.visit(at('graph'));
  h.visit(at('session', 'a'));
  assert.equal(await h.forward(), 'graph');
  await h.history.during(async () => { h.now = at('memory', 'n'); }, at('memory', 'n'));
  assert.equal(await h.back(), 'graph');
  assert.equal(await h.back(), 'a');
});

test('a view that is opened by name is a place at once, and one that is still opening can be left', async () => {
  const h = harness();
  h.visit(at('memory', 'a'));
  for (const id of ['b', 'c']) await h.history.during(async () => { h.now = at('memory', id); }, at('memory', id));
  assert.equal(await h.back(), 'b');
  assert.equal(await h.forward(), 'c');
  let open;
  const slow = h.history.during(async () => { await new Promise((r) => { open = r; }); }, at('memory', 'd'));
  assert.equal(await h.back(), 'c', 'not the one before the note with the link');
  open();
  await slow;
});

test('a view that did not come on screen is no place', async () => {
  const h = harness();
  h.visit(at('memory', 'a'));
  h.visit(at('memory', 'b'));
  assert.equal(await h.history.during(async () => false, at('memory', 'locked')), false);
  assert.equal(await h.back(), 'a');
  assert.equal(await h.forward(), 'b');
  await h.forward();
  assert.deepEqual(h.nothing, [1]);
});

test('the place in a view is kept when it is left, and can() tells what the buttons may do', async () => {
  const h = harness();
  const { history } = h;
  const can = () => [history.can(-1), history.can(1)];
  assert.deepEqual(can(), [false, false]);
  h.visit(at('memory', 'a'));
  h.place = 'line 5';
  await history.during(async () => { h.now = at('memory', 'b'); }, at('memory', 'b'));
  assert.deepEqual(can(), [true, false]);
  h.place = 'line 9';
  await h.back();
  assert.equal(h.now.place, 'line 5');
  assert.deepEqual(can(), [false, true]);
  h.place = undefined; // not known: the one before stays
  await h.forward();
  assert.equal(h.now.place, 'line 9');
  await h.back();
  assert.equal(h.now.place, 'line 5');
  h.gone.add('b');
  assert.deepEqual(can(), [false, false]);
  assert.ok(h.moves > 4);
});

test('the page of a folder is a place: one of another folder too, and closing goes to what was before both', async () => {
  const h = harness();
  h.visit({ kind: 'session', id: 'a', sessionId: 'a' });
  h.visit(at('folder', '/w/harbor'));
  h.visit(at('folder', '/w/pier'));
  await h.history.go(-1);
  assert.deepEqual([h.now.kind, h.now.id], ['folder', '/w/harbor']);
  assert.equal(await h.history.leaveKinds(new Set(['folder'])), true);
  assert.deepEqual([h.now.kind, h.now.id], ['session', 'a']);
});

test('the list stays short', async () => {
  const h = harness();
  for (let i = 0; i < VIEW_HISTORY_MAX + 5; i++) h.visit(at('session', String(i)));
  for (let i = 0; i < VIEW_HISTORY_MAX + 5; i++) await h.back();
  assert.equal(h.now.id, '5');
});

test('the keys: Alt with an arrow and nothing else', (t) => {
  global.AppKeys = require('../public/app-keys').createAppKeys();
  t.after(() => { delete global.AppKeys; });
  const step = (key, more) => viewHistoryStep({ key, altKey: true, ctrlKey: false, metaKey: false, shiftKey: false, ...more });
  assert.deepEqual([step('ArrowLeft'), step('ArrowRight'), step('ArrowUp')], [-1, 1, 0]);
  for (const more of [{ altKey: false }, { ctrlKey: true }, { shiftKey: true }, { metaKey: true }]) assert.equal(step('ArrowLeft', more), 0);
});

test('side buttons: a press counts once, whether the page, the window or both get it', () => {
  let time = 0;
  const steps = [];
  const pressed = require('../public/view-history').createSideButtons((step) => steps.push(step), () => time);
  const at = (ms, from, step) => { time = ms; pressed(from, step); };
  at(0, 'page', -1);
  at(5, 'window', -1);
  assert.deepEqual(steps, [-1], 'both ways');
  at(100, 'page', -1);
  at(180, 'page', -1);
  assert.deepEqual(steps, [-1, -1, -1], 'two quick presses');
  at(190, 'window', 1);
  assert.deepEqual(steps, [-1, -1, -1, 1], 'the other button');
  at(1000, 'window', 1);
  at(1400, 'page', 1);
  assert.deepEqual(steps.slice(4), [1, 1], 'two presses, each its own way');
});

test('a conversation that is on screen when its session goes on under a new id is left with one step', async () => {
  for (const kind of ['agents', 'messages']) {
    const h = harness();
    h.visit({ kind: 'session', id: 'old', sessionId: 'old' });
    h.visit({ kind, id: 'old', sessionId: 'old' });
    h.now = { ...h.now }; // what is on screen does not change with the list
    h.history.rekey('old', 'new');
    await h.back();
    assert.deepEqual([h.now.kind, h.now.id], ['session', 'new']);
  }
});

test('from Ask back to a session: the list of the notes beside it stays, with its search', () => {
  const { cut, load } = require('../test-support/source-cut');
  for (const [isBesideList, wanted] of [[true, 'viewers away'], [false, 'terminals of a']]) {
    const did = [];
    load(cut('public/view-history.js', 'function backToTerminals(', 'async function showGrid('), {
      file: 'public/view-history.js',
      globals: { window: { AskPage: { isBesideList: () => isBesideList } }, hideAllViewers: () => did.push('viewers away'), showTerminalArea: (id) => did.push(`terminals of ${id}`) },
    }).backToTerminals('a');
    assert.deepEqual(did, [wanted]);
  }
});

test('back in the grid the session that is on screen there has the keyboard, also when the grid was empty at first', async () => {
  const { cut, load } = require('../test-support/source-cut');
  const shown = [];
  const boot = (activeSessionId, cards) => load(cut('public/view-history.js', 'async function showGrid(', 'async function showPastView('), {
    file: 'public/view-history.js',
    globals: { backToTerminals() {}, gridViewActive: true, showGridView() {}, showSession: (id) => shown.push(id), activeTab: 'sessions', onSessionShown() {}, activeSessionId, gridCards: new Map(cards.map((id) => [id, {}])) },
  });
  await boot('a', ['a', 'b']).showGrid('b');
  await boot('a', ['a']).showGrid(null);
  await boot('a', []).showGrid(null);
  await boot(null, []).showGrid(null);
  assert.deepEqual(shown, ['b', 'a']);
});

test('from the messages back to the graph of the notes, the messages do not stay under it', async () => {
  const { cut, load } = require('../test-support/source-cut');
  for (const [display, wanted] of [['flex', ['memory', 'viewers away', 'pane', 'graph']], ['none', ['memory', 'graph']]]) {
    const did = [];
    await load(cut('public/view-history.js', 'async function showPastView(', 'const viewHistory = createViewHistory('), {
      file: 'public/view-history.js',
      globals: { closeCoveringViews() {}, clickTab: (name) => did.push(name), isViewShown: (el) => el.style.display !== 'none', jsonlViewer: { style: { display } },
        hideAllViewers: () => did.push('viewers away'), showPaneAfterProject: () => did.push('pane'), openNoteGraph: () => did.push('graph') },
    }).showPastView({ kind: 'graph' });
    assert.deepEqual(did, wanted);
  }
});

// --- The page of a workflow: the Agents page of its session, narrowed ---

const flowView = (id, run) => ({ kind: 'agents', id: run ? `${id} ${run}` : id, sessionId: id, run: run || null });

test('back and forward lead to a workflow, and "All agents" is a step back when the whole list was before it', async () => {
  const h = harness();
  for (const view of [at('session', 'a'), flowView('a', 'wf_1'), at('session', 'a')]) h.visit(view);
  assert.equal(await h.back(), 'a wf_1');
  assert.deepEqual([h.now.sessionId, h.now.run], ['a', 'wf_1']);
  assert.equal(await h.back(), 'a');
  assert.equal(h.now.kind, 'session');
  assert.equal(await h.forward(), 'a wf_1');

  const list = harness();
  for (const view of [at('session', 'b'), flowView('b'), flowView('b', 'wf_1'), flowView('b')]) list.visit(view);
  await list.back();
  assert.equal(list.now.kind, 'session', 'not to the workflow that was just left');
});

test('from one workflow to another and to the first again are three steps', async () => {
  const h = harness();
  for (const view of [at('stats'), flowView('a', 'wf_1'), flowView('a', 'wf_2'), flowView('a', 'wf_1')]) h.visit(view);
  assert.deepEqual([await h.back(), await h.back(), (await h.back(), h.now.kind)], ['a wf_2', 'a wf_1', 'stats']);
  const two = harness();
  for (const view of [flowView('b'), flowView('a', 'wf_1'), flowView('b')]) two.visit(view);
  assert.equal(await two.back(), 'a wf_1', 'the list of another session is not where one comes by closing it');
});

test('a workflow stays with the session it was started in when that goes on under a new id', async () => {
  const h = harness();
  for (const view of [flowView('a'), flowView('a', 'wf_1'), at('stats')]) h.visit(view);
  h.history.rekey('a', 'new');
  assert.equal(await h.back(), 'a wf_1');
  assert.equal(await h.back(), 'new');
});
