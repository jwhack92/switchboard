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

const SOURCES = ['voice-queue.js', 'speech.js'].map((name) => [name, fs.readFileSync(path.join(ROOT, 'public', name), 'utf8')]);
const flush = async () => { for (let i = 0; i < 12; i++) await new Promise((resolve) => setImmediate(resolve)); };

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

async function openWindow({ settings = {}, store = sharedStore({ speechEnabled: 'true' }), newText, holds = false } = {}) {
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
      isAvailable: () => true, cancel: () => { canceled += 1; },
      speak: (text, { onend, onerror, ...o }) => { spoken.push(text); opts.push(o); if (!holds) onend(); return true; },
    },
    api: {
      getEffectiveSettings: async () => ({ speakReplies: 'focused', speakAlerts: true, ...settings }),
      speechNewText: newText || (async () => ({ text: 'Done.', bytes: 1 })),
    },
  };
  const ctx = vm.createContext({ window, setTimeout: () => 0, clearTimeout() {} });
  for (const [name, code] of SOURCES) vm.runInContext(code, ctx, { filename: `public/${name}` });
  await flush();
  return { speech: window.speech, window, spoken, opts, settings, canceled: () => canceled };
}

test('with Speak Alerts off, no background session is announced', async () => {
  const off = await openWindow({ settings: { speakAlerts: false } });
  assert.equal(off.speech.announceFinished('a', 'Harbor'), false);
  assert.equal(off.speech.announceAttention('a', 'Harbor', 'Claude needs your permission'), false);
  assert.deepEqual(off.spoken, []);
  await off.speech.speakReply('a');
  await flush();
  assert.deepEqual(off.spoken, ['Done.'], 'the reply is another setting');

  const on = await openWindow();
  on.speech.announceFinished('a', 'Harbor');
  await flush();
  assert.deepEqual(on.spoken, ['Harbor finished.']);
});

test('voice off in one window is voice off in all, at once', async () => {
  const store = sharedStore({ speechEnabled: 'true' });
  const [a, b] = [await openWindow({ store }), await openWindow({ store, holds: true })];
  b.speech.speakReply('s');
  await flush();
  let drawn = 0;
  b.speech.onChanged(() => { drawn += 1; });
  const before = b.canceled();
  a.speech.setEnabled(false);
  assert.equal(b.speech.isEnabled(), false);
  assert.ok(b.canceled() > before, 'what the other window is saying stops');
  assert.equal(b.speech.announceFinished('s', 'Harbor'), false);
  assert.ok(drawn > 0, 'its button is drawn again');

  a.speech.setEnabled(true);
  await flush();
  assert.equal(b.speech.isEnabled(), true);
  assert.deepEqual([a.spoken, b.spoken], [['Voice on.'], ['Done.']], 'only the window with the click confirms it');
});

test('a session muted in one window is muted in the window it moves to', async () => {
  const store = sharedStore({ speechEnabled: 'true' });
  const [a, b] = [await openWindow({ store }), await openWindow({ store, holds: true })];
  await b.speech.speakReply('s');
  await flush();
  const before = b.canceled();
  a.speech.toggleMuted('s');
  assert.equal(b.speech.isMuted('s'), true);
  assert.ok(b.canceled() > before, 'its reply stops where it is being read');
  assert.equal(b.speech.announceFinished('s', 'Harbor'), false);
  assert.equal(b.speech.toggleMuted('s'), false);
  assert.equal(a.speech.isMuted('s'), false);
});

test('a session left while its reply is still being fetched is not read aloud', async () => {
  const w = await openWindow();
  let settings;
  w.window.api.getEffectiveSettings = () => new Promise((resolve) => { settings = resolve; });
  const reading = w.speech.speakReply('s');
  w.speech.cancel(); // another session is shown
  settings({ speakReplies: 'focused' });
  await reading;
  await flush();
  assert.deepEqual(w.spoken, []);
});

test('a change in Settings counts for the next alert', async () => {
  const w = await openWindow();
  w.settings.speakAlerts = false;
  await w.speech.settingsChanged();
  assert.equal(w.speech.announceFinished('a', 'Harbor'), false);
  Object.assign(w.settings, { speakAlerts: true, speechRate: 2, speechVoice: 'Zira' });
  await w.speech.settingsChanged();
  w.speech.announceFinished('a', 'Harbor');
  await flush();
  assert.deepEqual({ ...w.opts.at(-1) }, { rate: 2, voice: 'Zira' });
});
