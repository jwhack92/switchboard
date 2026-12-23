'use strict';
// The buttons over the grid for all of its cards (public/grid-all.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, ROOT } = require('../test-support/source-cut');

/** cards: { id: { unread, byHand, busy, asks, ended } }. answer: to the question before a stop. */
function grid(cards, { answer = true } = {}) {
  const ids = Object.keys(cards);
  const having = (what) => new Set(ids.filter((id) => cards[id][what]));
  const entries = new Map(ids.map((id) => [id, { closed: !!cards[id].ended, session: { sessionId: id } }]));
  const buttons = {};
  const page = {
    notes: [], asked: [], stopped: [],
    gridCards: new Map(ids.map((id) => [id, {}])), openSessions: new Map([...entries, ['elsewhere', { closed: false, session: { sessionId: 'elsewhere' } }]]),
    activePtyIds: new Set(['elsewhere', ...ids.filter((id) => !cards[id].ended)]),
    sessionBusyState: new Map(ids.map((id) => [id, !!cards[id].busy])),
    attentionSessions: having('asks'), responseReadySessions: new Set([...having('unread'), 'elsewhere']), unreadByHand: having('byHand'),
    clearUnread: (id) => { page.responseReadySessions.delete(id); page.unreadByHand.delete(id); },
    markUnread: (id) => { page.responseReadySessions.add(id); page.unreadByHand.add(id); },
    refreshSidebar() {},
    confirmStopWork: async (project, running) => { page.asked.push([project.name, running.sessions.length]); return answer; },
    stopRunningWork: async (running) => { page.stopped.push(...running.sessions.map((s) => s.sessionId)); },
    showStatusNote: (note) => page.notes.push(note),
    document: { getElementById: (id) => ({ addEventListener: (_type, run) => { buttons[id] = run; } }) },
  };
  load(fs.readFileSync(path.join(ROOT, 'public/grid-all.js'), 'utf8'), { file: 'public/grid-all.js', globals: page });
  return Object.assign(page, { press: (id) => buttons[id](), entries, unread: () => [...page.responseReadySessions].sort() });
}

test('"Mark all as read" takes the mark from the cards of the grid alone, and Undo gives it back as it was', () => {
  const g = grid({ done: { unread: true }, mine: { unread: true, byHand: true, busy: true }, quiet: {} });
  g.press('grid-read-btn');
  assert.deepEqual(g.unread(), ['elsewhere']);
  assert.equal(g.notes[0].text, 'Marked 2 sessions as read');
  assert.equal(g.notes[0].action.still(), true);
  assert.ok(g.notes[0].ms > 0);
  g.notes[0].action.run();
  assert.deepEqual(g.unread(), ['done', 'elsewhere', 'mine']);
  assert.deepEqual([...g.unreadByHand], ['mine'], 'the finish of a turn is no mark by hand');
  assert.equal(g.notes[0].action.still(), false, 'offered only while there is something to give back');
});

test('Undo leaves out a session that has gone on since, and follows one that has a new id', () => {
  const g = grid({ works: { unread: true }, asks: { unread: true }, ended: { unread: true }, moved: { unread: true } });
  g.press('grid-read-btn');
  g.sessionBusyState.set('works', true);
  g.attentionSessions.add('asks');
  g.entries.get('ended').closed = true;
  g.entries.get('moved').session.sessionId = 'new id';
  g.notes[0].action.run();
  assert.deepEqual(g.unread(), ['elsewhere', 'new id']);
});

test('with nothing unread, and with nothing that runs, it says so and has nothing to undo', async () => {
  const g = grid({ quiet: { ended: true } });
  g.press('grid-read-btn');
  await g.press('grid-stop-btn');
  assert.deepEqual(g.notes.map((note) => [note.text, note.action]), [['No session in the grid is unread', undefined], ['No session in the grid is running', undefined]]);
  assert.deepEqual(g.asked, []);
});

test('"Stop all that are shown…" asks once for all that run in the grid, and stops none without a yes', async () => {
  const cards = { a: {}, b: { busy: true }, over: { ended: true } };
  const yes = grid(cards);
  await yes.press('grid-stop-btn');
  assert.deepEqual([yes.asked, yes.stopped], [[['the grid', 2]], ['a', 'b']]);
  const no = grid(cards, { answer: false });
  await no.press('grid-stop-btn');
  assert.deepEqual([no.asked.length, no.stopped], [1, []]);
});
