'use strict';
// What public/speech.js says, and what it keeps to itself: the real file with a
// fake voice, a fake store and a fake main.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { ROOT } = require('../test-support/source-cut');
const speechText = require('../public/speech-text');

const SOURCE = fs.readFileSync(path.join(ROOT, 'public', 'speech.js'), 'utf8');
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

/** The localStorage of the app: one for all windows, and a write is told to the others. */
function sharedStore(initial = {}) {
  const held = new Map(Object.entries(initial));
  const pages = [];
  return {
    pages,
    of: (page) => ({
      getItem: (key) => held.get(key) ?? null,
      setItem: (key, value) => {
        held.set(key, value);
        for (const other of pages) if (other !== page) for (const fn of other.heard.storage || []) fn({ key });
      },
    }),
  };
}

async function openWindow({ settings = {}, store = sharedStore({ speechEnabled: 'true' }), newText } = {}) {
  const page = { heard: {} };
  store.pages.push(page);
  const spoken = [];
  const opts = [];
  let canceled = 0;
  const window = {
    localStorage: store.of(page),
    addEventListener: (type, fn) => (page.heard[type] ||= []).push(fn),
    speechText,
    tts: {
      isAvailable: () => true, isSpeaking: () => true, cancel: () => { canceled += 1; },
      speak: (text, o) => { spoken.push(text); opts.push(o); return true; },
    },
    api: {
      getEffectiveSettings: async () => ({ speakReplies: 'focused', speakAlerts: true, ...settings }),
      speechNewText: newText || (async () => ({ text: 'Done.', bytes: 1 })),
    },
  };
  vm.runInContext(SOURCE, vm.createContext({ window }), { filename: 'public/speech.js' });
  await flush();
  return { speech: window.speech, window, spoken, opts, settings, canceled: () => canceled };
}

test('with Speak Alerts off, no background session is announced', async () => {
  const off = await openWindow({ settings: { speakAlerts: false } });
  assert.equal(off.speech.announceFinished('a', 'Harbor'), false);
  assert.equal(off.speech.announceAttention('a', 'Harbor', 'Claude needs your permission'), false);
  assert.deepEqual(off.spoken, []);
  await off.speech.speakReply('a');
  assert.deepEqual(off.spoken, ['Done.'], 'the reply is another setting');

  const on = await openWindow();
  on.speech.announceFinished('a', 'Harbor');
  assert.deepEqual(on.spoken, ['Harbor finished.']);
});
