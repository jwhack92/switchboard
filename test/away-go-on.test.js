'use strict';
// public/away-go-on.js: which sessions "Continue the 3 that failed" is for, and what it does.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');

function boot({ answer = { ok: true } } = {}) {
  const h = { messages: [], sent: [], notes: [], drawn: 0, rested: 0 };
  const signals = new Map(['a', 'b', 'c', 'gone'].map((id) => [id, { live: true, failed: 'API Error: Connection error.' }]));
  const item = (id, state = 'failed', exit = null) => ({ row: { sessionId: id, state, exit }, toldWith: '' });
  const items = [item('a'), item('b'), item('done', 'done'), item('waits', 'waits'), item('gone', 'failed', { code: 1 })];
  const window = { api: {
    planUse: async () => ({ words: 'go on' }),
    messageAllGoOn: async (text, ids) => { h.sent.push([text, Array.from(ids)]); if (answer instanceof Error) throw answer; return answer.ok ? { ids, ...answer } : answer; },
  } };
  const document = { activeElement: null };
  load(fs.readFileSync(path.join(__dirname, '../public/away-go-on.js'), 'utf8'), { file: 'public/away-go-on.js', globals: {
    window, document, messageAllList: h.messages, sessionSignals: signals, showStatusNote: ({ text }) => h.notes.push(text),
    makeEl: () => ({ hidden: false, textContent: '', listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } }),
  } });
  const view = window.AwayGoOn.create({ items: () => items, sent: () => { h.drawn++; view.paint(); }, rest: () => { h.rested++; } });
  view.paint();
  return Object.assign(h, view, { items, signals, document, press: () => view.button.listeners.click(), AwayGoOn: window.AwayGoOn });
}

test('it is for those whose turn the service ended and whose program runs, and goes to them once', async () => {
  const h = boot();
  assert.equal(h.button.textContent, 'Continue the 2 that failed');
  h.document.activeElement = h.button;
  await Promise.all([h.press(), h.press()]);
  assert.deepEqual(h.sent, [['go on', ['a', 'b']]]);
  assert.deepEqual([h.button.hidden, h.rested, h.AwayGoOn.toldText(h.items)], [true, 1, '\u201cgo on\u201d goes to 2']);
  await h.press();
  assert.equal(h.sent.length, 1);
});

test('one that the user has told to go on already gets nothing', async () => {
  const h = boot();
  h.signals.set('a', { live: true, busy: true });
  h.paint();
  assert.equal(h.button.textContent, 'Continue the one that failed');
  h.signals.set('b', { live: true });
  await h.press();
  assert.deepEqual([h.sent, h.drawn, h.button.hidden], [[], 1, true]);
});

test('when it cannot be sent that is said, and the button stays', async () => {
  for (const answer of [{ ok: false, error: 'Too long.' }, new Error('Too long.')]) {
    const h = boot({ answer });
    await h.press();
    assert.deepEqual([h.notes, h.button.hidden, h.items[0].toldWith], [['Nothing was sent. Too long.'], false, '']);
  }
});

test('one with a question, a limit, text at its prompt or a message that waits is left alone', async () => {
  for (const more of [{ needsYou: true }, { limit: { untilMs: null } }, { unsent: true }]) {
    const h = boot();
    h.signals.set('a', { live: true, failed: 'x', ...more });
    await h.press();
    assert.deepEqual(h.sent, [['go on', ['b']]]);
  }
  const h = boot();
  h.messages.push({ copies: [{ sessionId: 'a', state: 'waiting' }, { sessionId: 'b', state: 'sent' }] });
  await h.press();
  assert.deepEqual(h.sent, [['go on', ['b']]]);
});

test('only what main has told is said to be told', async () => {
  const h = boot({ answer: { ok: true, ids: ['b'] } });
  await h.press();
  assert.deepEqual(h.items.filter(({ toldWith }) => toldWith).map(({ row }) => row.sessionId), ['b']);
});
