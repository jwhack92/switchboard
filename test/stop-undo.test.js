'use strict';
// public/stop-undo.js: which session is stopped without a question, and how Undo brings it back.
// That the question comes for every other one is in stop-answer.test.js and in-page-dialogs.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, cut } = require('../test-support/source-cut');

const SOURCE = fs.readFileSync(path.join(__dirname, '../public/stop-undo.js'), 'utf8');

function boot({ loses = () => false, onlyView = () => false, activeSessionId = null, remote = false, answer } = {}) {
  const window = {};
  const seen = { notes: [], opened: [], failures: [] };
  const globals = {
    window, StopWords: { loses: (_session, id) => loses(id), isOnlyView: onlyView },
    sessionMap: new Map(['a', 'b', 'c'].map((id) => [id, { sessionId: id }])), activePtyIds: new Set(), activeSessionId,
    sessionSignals: new Map(remote ? [['a', { remote: {} }]] : []),
    sessionNameOf: (id) => `Name ${id}`,
    openSession: async (session, _options, { focus }) => { seen.opened.push([session.sessionId, focus]); if (answer) return answer; globals.activePtyIds.add(session.sessionId); return undefined; },
    openSessions: new Map([['a', {}]]), sayFailure: (...words) => { seen.failures.push(words); }, openFailureReason: String,
    showStatusNote: (note) => { seen.notes.push(note); }, clearStatusNote: () => { seen.notes.push(null); },
  };
  const page = load(SOURCE, { file: 'public/stop-undo.js', globals });
  return { ...window.StopUndo, seen, globals, page };
}

test('only a session that loses nothing is stopped unasked, never a terminal, a view or a cloud session', () => {
  const at = (more) => boot(more).mayStop;
  assert.equal(at()({ type: 'claude' }, 'a', 5000), true);
  assert.equal(at({ loses: () => true })({}, 'a', 5000), false);
  assert.equal(at({ onlyView: () => true })({}, 'a', 5000), false);
  assert.equal(at({ remote: true })({}, 'a', 5000), false, 'its Remote Control would come back at another address');
  assert.equal(at()({ type: 'terminal' }, 'a', 5000), false);
  assert.equal(at()({ cloud: { attach: true } }, 'a', 5000), false);
  assert.equal(at()(undefined, 'a', 5000), false);
});

test('the second click of a double-click, which can hit another row, asks', () => {
  const { mayStop } = boot();
  assert.equal(mayStop({}, 'a', 10000), true);
  assert.equal(mayStop({}, 'b', 10400), false);
  assert.equal(mayStop({}, 'b', 10700), true, 'a quick hand on its way through the list');
});

test('Undo starts it again behind the session on screen, and offers no other in its place: a double-click would take that', async () => {
  const { stopped, has, seen } = boot();
  stopped('a', false);
  stopped('b', false);
  assert.deepEqual([seen.notes.at(-1).text, seen.notes.at(-1).action.label], ['Stopped “Name b”', 'Undo']);
  await seen.notes.at(-1).action.run();
  assert.deepEqual([seen.opened, has('b'), has('a')], [[['b', false]], false, true], 'Processes still has the one before');
  assert.equal(seen.notes.at(-1), null);
});

test('one that was on screen comes back there, over the one the app showed after it, but not over one the user went to', async () => {
  for (const [now, isShown] of [['c', true], ['b', false]]) {
    const { stopped, undo, seen, page } = boot({ activeSessionId: 'c' });
    stopped('a', true);
    page.activeSessionId = now;
    await undo('a');
    assert.deepEqual(seen.opened, [['a', isShown]]);
  }
});

test('one that does not start again is told, unless its terminal on screen says it, and Undo stays', async () => {
  for (const isShown of [false, true]) {
    const { stopped, undo, has, seen } = boot({ activeSessionId: 'c', answer: { ok: false, error: 'This folder no longer exists: /gone' } });
    stopped('a', isShown);
    await undo('a');
    assert.deepEqual(seen.failures.map(([what, why]) => [what, why]), isShown ? [] : [['“Name a” did not start again', 'This folder no longer exists: /gone']]);
    assert.equal(has('a'), true);
  }
  const { stopped, undo, seen, globals } = boot();
  stopped('a', false);
  await undo('a');
  globals.openSessions.get('a').onNotStarted('no program');
  assert.equal(seen.failures.length, 1, 'known only after main has answered');
});

test('one that runs again, or whose row is gone, has no Undo', async () => {
  const { stopped, has, undo, seen, globals } = boot();
  stopped('a', false);
  stopped('b', false);
  globals.activePtyIds.add('a');
  globals.sessionMap.delete('b');
  assert.deepEqual([has('a'), has('b')], [false, false]);
  await undo('b');
  assert.deepEqual(seen.opened, []);
  assert.match(seen.notes.at(-1).text, /Nothing to bring back/);
});

test('main finds something to lose: the user is asked after all, once, and that stop is meant', async () => {
  const flow = cut('public/app.js', 'async function confirmAndStopSession(sessionId) {', '// --- Terminal header controls ---');
  for (const yes of [true, false]) {
    const seen = { asked: [], stops: [], told: 0 };
    const ctx = load(flow, { file: 'public/app.js', globals: {
      StopUndo: { mayStop: () => true, stopped: () => { seen.told++; } }, StopWords: { ofOne: () => '', loses: () => false, behind: 'It goes on.' }, SessionChains: require('../test-support/no-session-chains'),
      confirmDialog: async (text, { danger }) => { seen.asked.push([text, danger]); return yes; },
      window: { api: { stopSession: async (_id, how) => { seen.stops.push(!!how.atRest); return how.atRest ? { ok: false, error: 'not at rest', why: 'behind' } : { ok: true, ended: true }; } } },
      activePtyIds: new Set(['a']), sessionMap: new Map([['a', { sessionId: 'a' }]]), openSessions: new Map(), gridViewActive: false, activeSessionId: 'a',
      setActiveSession() {}, terminalHeader: { style: {} }, placeholder: { style: {} }, refreshSidebar() {},
    } });
    await ctx.confirmAndStopSession('a');
    assert.deepEqual(seen, { asked: [['It goes on.', true]], stops: yes ? [true, false] : [true], told: 0 });
  }
});

test('confirmAndStopSession asks nothing when StopUndo says so, and tells it once the session has ended', async () => {
  const flow = cut('public/app.js', 'async function confirmAndStopSession(sessionId) {', '// --- Terminal header controls ---');
  for (const [may, ended] of [[true, true], [true, false], [false, true]]) {
    const seen = { asked: 0, told: [] };
    const StopUndo = { mayStop: () => may, stopped: (...args) => seen.told.push(args) };
    const ctx = load(flow, { file: 'public/app.js', globals: {
      StopUndo, StopWords: { ofOne: () => '', loses: () => false }, SessionChains: require('../test-support/no-session-chains'),
      confirmDialog: async () => { seen.asked++; return true; }, window: { api: { stopSession: async () => ({ ok: true, ended }) } },
      activePtyIds: new Set(['a']), sessionMap: new Map([['a', { sessionId: 'a' }]]), openSessions: new Map(), gridViewActive: false, activeSessionId: 'a',
      setActiveSession() {}, terminalHeader: { style: {} }, placeholder: { style: {} }, refreshSidebar() {},
    } });
    await ctx.confirmAndStopSession('a');
    assert.equal(seen.asked, may ? 0 : 1);
    assert.deepEqual(seen.told, may && ended ? [['a', true]] : []);
  }
});
