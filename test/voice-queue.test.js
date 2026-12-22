'use strict';
// Who speaks when (public/voice-queue.js, and public/speech.js on top of it):
// several sessions at once, several windows, and what is no longer true.
// The voice is a stand-in that behaves as measured in this Electron: the windows
// share it, and cancel() in one window ends what another one is saying.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const [TEXT, TTS, QUEUE, SPEECH] = ['speech-text.js', 'tts.js', 'voice-queue.js', 'speech.js'].map(read);
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };

/** The engine of the system, and navigator.locks: one of each for all windows. */
function computer() {
  const said = [];
  const cut = [];
  let line = [];
  const sound = () => { if (line[0] && !line[0].on) { line[0].on = true; said.push(line[0].text); } };
  const end = (event, error) => { const u = line.shift(); if (!u) return; if (error) u.onerror?.({ error }); else u.onend?.(); sound(); };
  const engine = {
    speak(u) { line.push(u); sound(); },
    cancel() { const all = line; line = []; for (const u of all) { cut.push(u.text); u.onerror?.({ error: 'interrupted' }); } },
    getVoices: () => [], addEventListener() {}, removeEventListener() {}, get speaking() { return line.length > 0; },
  };
  let tail = Promise.resolve();
  const locks = { request: (_name, work) => { const run = tail.then(work); tail = run.catch(() => {}); return run; } };
  return { said, cut, engine, locks, finish: async () => { end(); await settle(); }, fail: async (error) => { end(null, error); await settle(); } };
}

async function openWindow(pc, { settings = {}, api = {}, muted = [] } = {}) {
  const timers = [];
  const page = { settings: { speakReplies: 'focused', speakAlerts: true, ...settings }, timers };
  const window = {
    speechSynthesis: pc.engine,
    SpeechSynthesisUtterance: class { constructor(text) { this.text = text; } },
    localStorage: { getItem: (key) => (key === 'speechEnabled' ? 'true' : JSON.stringify(muted)), setItem() {} },
    addEventListener() {},
    api: { getEffectiveSettings: async () => page.settings, ...api },
  };
  const ctx = vm.createContext({ window, navigator: { locks: pc.locks }, console, setTimeout: (run, ms) => { timers.push({ run, ms }); return timers.length; }, clearTimeout: (n) => { if (n) timers[n - 1] = null; } });
  for (const [name, code] of Object.entries({ TEXT, TTS, QUEUE, SPEECH })) vm.runInContext(code, ctx, { filename: name });
  await settle();
  return Object.assign(page, { speech: window.speech, window });
}

/** The transcript answers with this reply. */
const replies = (text) => ({ speechNewText: async (_id, from) => (from === undefined ? { baseline: true, bytes: 0, text: '' } : { bytes: 9, text }) });
const readReply = async (page, id) => { await page.speech.speakReply(id); await page.speech.speakReply(id); await settle(); };

test('sessions that finish at the same moment are all named, one after the other', async () => {
  const pc = computer();
  const { speech } = await openWindow(pc);
  for (const name of ['Harbor', 'Pier', 'Gate']) speech.announceFinished(name, name);
  await settle();
  assert.deepEqual(pc.said, ['Harbor finished.']);
  await pc.finish();
  await pc.finish();
  assert.deepEqual(pc.said, ['Harbor finished.', 'Pier finished.', 'Gate finished.']);
  assert.deepEqual(pc.cut, []);
});

test('an alert waits until the reply has been read, and a question comes before a finish', async () => {
  const pc = computer();
  const page = await openWindow(pc, { api: replies('The build passed.') });
  await readReply(page, 'front');
  page.speech.announceFinished('a', 'Harbor');
  page.speech.announceAttention('b', 'Pier', 'Claude needs your permission');
  await settle();
  assert.deepEqual([pc.said, pc.cut], [['The build passed.'], []]);
  await pc.finish();
  await pc.finish();
  assert.deepEqual(pc.said.slice(1), ['Pier needs permission.', 'Harbor finished.']);
});

test('what is no longer true when its turn comes is not said', async () => {
  const pc = computer();
  const { speech } = await openWindow(pc);
  for (const name of ['Harbor', 'Pier', 'Gate']) speech.announceFinished(name, name);
  await settle();
  speech.dropAlert('Pier'); // looked at meanwhile
  speech.toggleMuted('Gate');
  await pc.finish();
  assert.deepEqual(pc.said, ['Harbor finished.']);
  assert.deepEqual(pc.cut, [], 'muting one session does not silence another');
});

test('three windows: nobody cuts another one off, and everything is said once', async () => {
  const pc = computer();
  const [a, b, c] = [await openWindow(pc, { api: replies('The build passed.') }), await openWindow(pc), await openWindow(pc)];
  await readReply(a, 'front');
  b.speech.announceFinished('b', 'Pier');
  c.speech.announceFinished('c', 'Gate');
  b.speech.show('other'); // a click in the list of that window
  await settle();
  assert.deepEqual([pc.said, pc.cut], [['The build passed.'], []]);
  await pc.finish();
  await pc.finish();
  assert.deepEqual(pc.said, ['The build passed.', 'Pier finished.', 'Gate finished.']);
});

test('another session on screen ends the reply, and not the alert of a third one', async () => {
  const pc = computer();
  const page = await openWindow(pc, { api: replies('The build passed.') });
  await readReply(page, 'front');
  page.speech.announceAttention('b', 'Pier', '');
  page.speech.show('other');
  await settle();
  assert.deepEqual(pc.cut, ['The build passed.']);
  assert.deepEqual(pc.said.at(-1), 'Pier needs your input.');
  page.speech.show('b');
  await settle();
  assert.equal(pc.cut.at(-1), 'Pier needs your input.', 'its alert ends when you go there');
});

test('Escape silences every window and forgets what waits', async () => {
  const pc = computer();
  const [a, b] = [await openWindow(pc, { api: replies('The build passed.') }), await openWindow(pc)];
  await readReply(a, 'front');
  b.speech.announceFinished('b', 'Pier');
  b.speech.cancel();
  await settle();
  assert.deepEqual([pc.said, pc.cut], [['The build passed.'], ['The build passed.']]);
});

test('a voice that never says it is done holds up the others for a while only', async () => {
  const pc = computer();
  const page = await openWindow(pc);
  page.speech.announceFinished('a', 'Harbor');
  page.speech.announceFinished('b', 'Pier');
  await settle();
  const limit = page.timers.findLast(Boolean);
  assert.ok(limit.ms >= 20000 && limit.ms < 60000, `${limit.ms} ms`);
  limit.run();
  await settle();
  assert.equal(pc.said.at(-1), 'Pier finished.');
});

test('"Speak Alerts" off: background sessions say nothing, and a changed voice speed counts at once', async () => {
  const pc = computer();
  const page = await openWindow(pc, { settings: { speakAlerts: false } });
  page.speech.announceFinished('a', 'Harbor');
  page.speech.announceAttention('b', 'Pier', '');
  await settle();
  assert.deepEqual(pc.said, []);
  page.settings = { speakAlerts: true, speechRate: 2 };
  await page.speech.settingsChanged();
  const spoken = [];
  const speak = page.window.tts.speak;
  page.window.tts.speak = (text, opts) => { spoken.push([text, opts.rate]); return speak(text, opts); };
  page.speech.announceFinished('a', 'Harbor');
  await settle();
  assert.deepEqual(spoken, [['Harbor finished.', 2]]);
});

/** A transcript on disk, as speech-ipc.js answers for it. */
function transcript() {
  const file = { size: null, text: '' };
  const api = {
    speechNewText: async (_id, from) => {
      if (file.size === null) return { error: 'no-transcript', text: '', bytes: 0 };
      if (from === undefined) return { baseline: true, bytes: file.size, text: '' };
      return { bytes: file.size, text: file.size > from ? file.text : '' };
    },
  };
  return { api, write: (text) => { file.size = (file.size || 0) + 100; file.text = text; } };
}

test('the first reply after the start is read, in an old session and in a new one', async () => {
  for (const isNew of [false, true]) {
    const pc = computer();
    const t = transcript();
    if (!isNew) t.write('History.');
    const { speech } = await openWindow(pc, { api: t.api });
    speech.noteTurn('front');
    await settle();
    t.write('The build passed.');
    speech.speakReply('front');
    await settle();
    assert.deepEqual(pc.said, ['The build passed.'], `new: ${isNew}`);
  }
});

test('"Speak Replies" switched off while a reply waits: it is not read', async () => {
  const pc = computer();
  const [a, b] = [await openWindow(pc), await openWindow(pc, { api: replies('The build passed.') })];
  a.speech.announceFinished('a', 'Harbor');
  await settle();
  await readReply(b, 'front');
  b.settings = { speakReplies: 'off' };
  await b.speech.settingsChanged();
  await pc.finish();
  assert.deepEqual(pc.said, ['Harbor finished.']);
});

test('a session that goes on under a new id in its turn is read as well', async () => {
  const pc = computer();
  const t = transcript();
  t.write('History.');
  const { speech } = await openWindow(pc, { api: t.api });
  speech.noteTurn('front');
  speech.rekey('front', 'front-2');
  await settle();
  t.write('The build passed.');
  speech.speakReply('front-2');
  await settle();
  assert.deepEqual(pc.said, ['The build passed.']);
});

test('a turn without a word to read is announced when nobody was looking', async () => {
  const pc = computer();
  const { speech } = await openWindow(pc, { api: { speechNewText: async () => ({ bytes: 9, text: '' }) } });
  let told = 0;
  await speech.speakReply('front', () => { told++; });
  await speech.speakReply('front');
  assert.equal(told, 1);
});

test('a muted session starts no helper', async () => {
  const pc = computer();
  let started = 0;
  const { speech } = await openWindow(pc, { muted: ['quiet'], api: { speechWarmUp: async () => { started++; } } });
  speech.warmUp('quiet');
  assert.equal(started, 0);
  speech.warmUp('front');
  assert.equal(started, 1);
});

test('while the voice fails it says why, and no summary is paid for', async () => {
  const pc = computer();
  let asked = 0;
  const api = { ...replies('One word after the other. '.repeat(60)), speechSummarize: async () => { asked++; return { summary: 'Short.' }; } };
  const page = await openWindow(pc, { api });
  let told = 0;
  page.speech.onChanged((what) => { if (what === 'voice') told++; });
  page.speech.announceFinished('a', 'Harbor');
  await settle();
  await pc.fail('audio-hardware');
  assert.deepEqual([page.speech.trouble(), told], ['audio-hardware', 1]);
  await readReply(page, 'front');
  assert.equal(asked, 0);
  assert.match(pc.said.at(-1), /^One word/, 'it is tried all the same');
  await pc.finish();
  assert.deepEqual([page.speech.trouble(), told], [null, 2]);
  await page.speech.speakReply('front');
  await settle();
  assert.equal(asked, 1);
});

test('a reply that still waits is dropped when its session begins the next turn', async () => {
  const pc = computer();
  const [a, b] = [await openWindow(pc, { api: replies('Answer one.') }), await openWindow(pc, { api: replies('Answer two.') })];
  await readReply(a, 'a');
  await readReply(b, 'b');
  b.speech.turnStarts('b');
  a.speech.turnStarts('a');
  assert.deepEqual(pc.cut, [], 'one that is being read is read to its end');
  await pc.finish();
  assert.deepEqual(pc.said, ['Answer one.']);
});
