'use strict';
// When a question is over. Main has one word for it, needsYou of
// session-signals.js: here with what feeds it (cli-status.js, a key, an answer
// from "Needs you", the screen) and what reads it. Once with a Claude Code
// that writes a status file, once with one that does not.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createSessionSignals } = require('../session-signals');
const { createStatusEffects } = require('../cli-status');
const { cut, load } = require('../test-support/source-cut');

/** One session 'a' that asks. file: whether its status file decides. */
function asking({ file }) {
  const h = { clock: 1000, looks: 0, told: [], sessions: new Map([['a', { _openedAt: 0 }]]) };
  h.a = h.sessions.get('a');
  h.signals = createSessionSignals({
    activeSessions: h.sessions, stopStateOf: () => 'none', faults: () => [], now: () => h.clock, setTimer() {}, clearTimer() {},
    onChange: (id, entry) => h.told.push([id, !!entry?.needsYou]),
    statusFile: { knows: () => file, look: () => { h.looks += 1; } },
  });
  h.status = createStatusEffects({ signals: h.signals, send() {} });
  if (file) h.status('a', h.a, 'waiting', 'permission prompt');
  else h.signals.noteNeedsYou(h.a, 'a', 'Claude needs your permission');
  assert.deepEqual([h.signals.waitingIds(), h.a.sig.needsYouSinceMs, h.told.at(-1)], [['a'], 1000, ['a', true]]);
  h.told.length = 0;
  h.waits = () => h.signals.waitingIds().length > 0;
  return h;
}

test('answered with a key: over at once; with a status file only when the file says so', () => {
  for (const key of ['\r', '1', '\x1b', '\x03']) {
    const h = asking({ file: false });
    h.signals.noteInput(h.a, 'a', key);
    assert.equal(h.waits(), false, JSON.stringify(key));
  }
  const h = asking({ file: true });
  h.signals.noteInput(h.a, 'a', '1');
  assert.equal(h.waits(), true, 'it can be the first of two questions');
  h.status('a', h.a, 'busy');
  assert.equal(h.waits(), false);
});

test('Escape with a status file: idle ends it, though no new turn begins, and its words are forgotten', () => {
  const h = asking({ file: true });
  h.signals.noteInput(h.a, 'a', '\x1b');
  h.status('a', h.a, 'idle');
  assert.deepEqual([h.waits(), h.a._asked, h.a.sig.needsYouSinceMs], [false, null, null]);
});

test('the screen decides without a status file; with one it is a reason to read the file again', () => {
  const alone = asking({ file: false });
  alone.signals.noteScreen('a', 'empty');
  assert.equal(alone.waits(), false);
  const h = asking({ file: true });
  h.signals.noteScreen('a', 'empty');
  assert.deepEqual([h.waits(), h.looks], [true, 1], 'the file tells of a question before its box is drawn');
  h.signals.noteScreen('a', 'question');
  assert.equal(h.looks, 1);
});

test('/clear or a fork: the question is under the new id, and gone from the old one in every window', () => {
  const h = asking({ file: true });
  h.sessions.delete('a');
  h.sessions.set('b', h.a);
  Object.assign(h.a, { realSessionId: 'b', priorIds: ['a'] });
  const init = {};
  load(`init = {\n${cut('main.js', '  waitingRekeyed: (session) => {', '  readClearOrigin:')}\n};`, {
    file: 'main.js', globals: { init, sessionRestore: { noteRekeyed() {} }, nextMessages: { rekey() {} }, messageAll: { rekeyed() {} }, sessionSignals: h.signals, keptSessions: { saveNote() {} } },
  }).init.waitingRekeyed(h.a);
  assert.deepEqual(h.told, [['a', false], ['b', true]]);
  assert.deepEqual(h.signals.waitingIds(), ['b']);
  assert.equal(h.signals.entry('a'), null);
});

test('the session ends: nothing waits any more, though nobody answered', () => {
  const h = asking({ file: true });
  h.a.exited = true;
  assert.deepEqual([h.waits(), h.signals.entry('a').needsYou], [false, false]);
});

test('a window that reloads, or that the session moves to, is told by the snapshot', () => {
  const h = asking({ file: false });
  assert.equal(h.signals.snapshot().a.needsYou, true);
});

test('main.js: a key and an answer from the list take the same way, and the status file is asked', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /statusFile: cliStatus,/);
  assert.match(cut('main.js', "const sessionAnswer = require('./session-answer')", '// Sessions that run in another program'), /signals: sessionSignals,[\s\S]*sessionSignals\.noteInput\(/);
});

test('the count and the open list hear of a change, once, and a page without them does not break', () => {
  const sent = [];
  const window = { api: null };
  const ctx = load(fs.readFileSync(path.join(__dirname, '../public/signals-client.js'), 'utf8'), {
    file: 'public/signals-client.js', globals: { window, SessionState: require('../public/session-state') },
  });
  const sig = (needsYou) => ({ live: true, needsYou });
  ctx.applySessionSignal('a', sig(true)); // before answer-outside.js has loaded
  assert.deepEqual(Array.from(ctx.idsNeedingYou?.() ?? ['a']), ['a']);
  window.AnswerOutside = { waitingChanged: (ids) => sent.push([...ids]) };
  ctx.applySessionSignal('b', sig(false));
  ctx.applySessionSignal('b', sig(true));
  ctx.applySessionSignal('b', sig(true));
  ctx.applySessionSignal('a', null);
  assert.deepEqual(sent, [['a', 'b'], ['b']]);
});
