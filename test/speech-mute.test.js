'use strict';
// A mute (public/speech.js) belongs to the session, and every window keeps its
// own copy of the list: a session muted in one can be moved to another.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const [QUEUE, SPEECH] = ['voice-queue.js', 'speech.js'].map((name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8'));

/** Windows of one app. As in the browser, a write is reported to all of them but the one that wrote. */
function windows(count) {
  const store = new Map();
  const all = Array.from({ length: count }, () => {
    const listeners = [];
    const page = { drawn: 0 };
    const window = {
      addEventListener: (type, fn) => { if (type === 'storage') listeners.push(fn); },
      localStorage: {
        getItem: (key) => store.get(key) ?? null,
        setItem: (key, value) => { store.set(key, value); for (const other of all) if (other !== page) other.stored(key); },
      },
    };
    page.stored = (key) => listeners.forEach((fn) => fn({ key }));
    vm.runInNewContext(`${QUEUE}\n${SPEECH}`, { window }, { filename: 'public/speech.js' });
    page.speech = window.speech;
    page.speech.onChanged(() => { page.drawn++; });
    return page;
  });
  return all;
}

test('a mute set or taken back in one window holds in the others, and their rows show it', () => {
  const [a, b] = windows(2);
  a.speech.toggleMuted('s');
  assert.equal(b.speech.isMuted('s'), true);
  assert.equal(b.drawn, 1);
  a.speech.rekey('s', 's-new');
  assert.deepEqual([b.speech.isMuted('s'), b.speech.isMuted('s-new')], [false, true]);
  b.speech.toggleMuted('s-new');
  assert.equal(a.speech.isMuted('s-new'), false);
  assert.equal(a.drawn, 1);
});

test('the voice switch counts in every window: they share one stored value', () => {
  const [a, b] = windows(2);
  a.speech.setEnabled(true);
  assert.deepEqual([b.speech.isEnabled(), b.drawn], [true, 1]);
  b.speech.setEnabled(false);
  assert.deepEqual([a.speech.isEnabled(), a.drawn], [false, 1]);
});
