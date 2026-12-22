'use strict';
// The sound when a session needs an answer (public/question-sound.js): off at
// first, once for a question, and not when the voice says it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load, ROOT } = require('../test-support/source-cut');

async function boot(settings = { questionSound: true }) {
  const page = { now: 0, played: 0, closed: 0, notes: 0, tell: null };
  class AudioContext {
    constructor() { page.played += 1; Object.assign(this, { currentTime: 5, destination: {} }); }
    createOscillator() { const tone = { frequency: {}, connect: (next) => next, start: () => { page.notes += 1; }, stop: () => { page.last = tone; } }; return tone; }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect: (next) => next }; }
    close() { page.closed += 1; }
  }
  const window = { api: { getSetting: async () => settings, onSettingsChanged: (fn) => { page.tell = fn; } } };
  load(fs.readFileSync(path.join(ROOT, 'public/question-sound.js'), 'utf8'), { file: 'public/question-sound.js', globals: { window, AudioContext, Date: { now: () => page.now }, console } });
  await new Promise(setImmediate);
  const { ask, waitingChanged } = window.questionSound;
  return Object.assign(page, { waitingChanged, ask: (id, how) => { page.now += 5000; ask(id, how); return page.played; } });
}

test('it is off at first, and follows the setting at once', async () => {
  const page = await boot({});
  assert.equal(page.ask('a'), 0);
  page.tell({ questionSound: true });
  assert.equal(page.ask('b'), 1);
  page.tell({ theme: 'x' });
  assert.equal(page.ask('c'), 2, 'another setting changes nothing');
  page.tell({ questionSound: false });
  assert.equal(page.ask('d'), 2);
});

test('once for a question, again for the next one', async () => {
  const page = await boot();
  assert.equal(page.ask('a'), 1);
  assert.equal(page.ask('a'), 1, 'Claude Code told of it again');
  page.waitingChanged(['a', 'b']);
  assert.equal(page.ask('a'), 1);
  page.waitingChanged(['b']);
  assert.equal(page.ask('a'), 2);
});

test('not when the voice says it, also when it is told again; two at once are one sound', async () => {
  const page = await boot();
  assert.equal(page.ask('a', { byVoice: true }), 0);
  assert.equal(page.ask('a'), 0);
  page.ask('b');
  page.now -= 5000; // within the same second
  assert.equal(page.ask('c'), 1);
});

test('nothing of it stays when it is over', async () => {
  const page = await boot();
  page.ask('a');
  assert.equal(page.notes, 2);
  page.last.onended();
  assert.equal(page.closed, 1);
});
