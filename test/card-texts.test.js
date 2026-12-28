'use strict';
// When the text of where a session stands is written, and when not (card-texts.js). The clock and Claude are stand-ins.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const { createCardTexts, PAUSE_MS, APART_MS, WHILE_WORKING_MS, MOST_IN_AN_HOUR, HOUR_MS, MOST_KEPT } = require('../card-texts');

const MIN = 60_000;
const START = 1_900_000_000_000;
const rests = (more) => ({ busy: false, ...more });
const works = (sinceMs, more) => ({ busy: true, busySinceMs: sinceMs, ...more });

function setup({ stored = null, starts = null } = {}) {
  const h = { starts, nowMs: START, timers: new Map(), entries: {}, words: {}, reads: [], asked: [], sent: [], logged: [], stored, isHalted: false, isLimited: false, setting: {}, seen: true, running: 0, most: 0, answer: null, stops: 0 };
  let ids = 0;
  const page = Object.assign(new EventEmitter(), { id: 1 });
  h.page = page;
  h.texts = createCardTexts({
    registry: { broadcast: (...args) => h.sent.push(args), windowIdOf: ({ windowId = 1 }) => windowId },
    log: { warn: (text) => h.logged.push(text), error: (...text) => h.logged.push(text.join(' ')) },
    once: {
      async ask({ model, message }) {
        h.running += 1;
        h.most = Math.max(h.most, h.running);
        h.asked.push({ atMs: h.nowMs, model, message, title: /Title: (.*)/.exec(message)[1] });
        const { title } = h.asked.at(-1);
        await h.gate;
        h.running -= 1;
        return h.answer ? h.answer(title) : { text: JSON.stringify({ where: `${title} stands.`, now: 'Working', next: 'Yours' }) };
      },
      stop() { h.stops += 1; },
    },
    entryOf: (id) => h.entries[id] || null, titleOf: (id) => `T-${id}`,
    standing: async (id) => { h.reads.push(id); if (h.unreadable) { h.unreadable -= 1; return { error: 'the thread ended' }; } const { wordsMs, typedMs = 0 } = h.words[id] || {}; return wordsMs ? { pieces: [{ who: 'claude', text: `words of ${id}` }], wordsMs, typedMs } : null; },
    isLimited: () => h.isLimited, haltedNow: () => h.isHalted, settings: () => h.setting, isSeen: () => h.seen,
    load: () => h.stored, save: (list) => { h.stored = structuredClone(list); }, loadStarts: () => h.starts, saveStarts: (list) => { h.starts = [...list]; },
    now: () => h.nowMs, setTimer: (fn, ms) => { h.timers.set(++ids, { fn, atMs: h.nowMs + Math.max(0, ms) }); return ids; }, clearTimer: (id) => h.timers.delete(id),
  });
  const settle = async () => { for (let i = 0; i < 8; i++) await new Promise(setImmediate); };
  h.settle = settle;
  h.cards = async (list, windowId = 1) => { const said = h.texts.cards({ sender: page, windowId }, list); await settle(); return said; };
  /** Lets time go by, with every timer at its time. */
  h.pass = async (ms) => {
    const until = h.nowMs + ms;
    for (;;) {
      const next = [...h.timers].filter(([, one]) => one.atMs <= until).sort((a, b) => a[1].atMs - b[1].atMs)[0];
      if (!next) break;
      h.timers.delete(next[0]);
      h.nowMs = Math.max(h.nowMs, next[1].atMs);
      next[1].fn();
      await settle();
    }
    h.nowMs = until;
    await settle();
  };
  /** The session says or is told something. */
  h.say = async (id, { typed = false } = {}) => { h.words[id] = { wordsMs: h.nowMs, typedMs: typed ? h.nowMs : h.words[id]?.typedMs || 0 }; h.texts.noteTranscript(`p/${id}.jsonl`); await settle(); };
  h.is = async (id, entry) => { h.entries[id] = entry; h.texts.signals(id, entry); await settle(); };
  h.titles = () => h.asked.map((one) => one.title);
  return h;
}

/** One card of a session that rests and has said something. */
async function resting(h, ...ids) {
  for (const id of ids) { h.entries[id] = rests(); await h.say(id); }
  await h.cards(ids);
}

test('a turn that ended brings a text, once: its own words and those of the page bring no other', async () => {
  const h = setup();
  await resting(h, 'a');
  await h.pass(3000);
  assert.deepEqual(h.titles(), ['T-a']);
  assert.deepEqual(h.sent, [['card-text', { sessionId: 'a', where: 'T-a stands.', now: '', next: 'Yours', isYours: false, atMs: START }]], 'the turn is over: nothing under way');
  // The page draws it and asks again; the transcript is touched without a word; another program writes one of its own.
  for (let i = 0; i < 5; i++) {
    assert.equal((await h.cards(['a'])).texts.a.where, 'T-a stands.');
    h.texts.noteTranscript('p/a.jsonl');
    h.texts.noteTranscript('empty/run.jsonl');
    h.texts.noteTranscript('p/a/subagents/agent-1.jsonl');
    await h.is('a', rests({ workflows: { list: [] } }));
    await h.pass(10 * MIN);
  }
  assert.equal(h.asked.length, 1);
});

test('nobody looks: no run and no timer, whatever the sessions do', async () => {
  const h = setup();
  await resting(h, 'a');
  await h.pass(3000);
  await h.cards([]);
  for (let i = 0; i < 4; i++) { await h.is('a', works(h.nowMs)); await h.say('a', { typed: true }); await h.pass(11 * MIN); await h.say('a'); await h.is('a', rests()); }
  assert.deepEqual([h.asked.length, h.timers.size], [1, 0]);
  await h.cards(['a']);
  await h.pass(3000);
  assert.equal(h.asked.length, 2, 'what it said meanwhile, once');
  h.seen = false; // minimized: its page need not say so
  await h.say('a');
  await h.pass(30 * MIN);
  assert.deepEqual([h.asked.length, h.timers.size], [2, 0]);
  h.seen = true;
  h.texts.seen();
  await h.settle();
  assert.equal(h.asked.length, 3);
  await h.say('a');
  h.page.emit('render-process-gone');
  await h.pass(30 * MIN);
  assert.deepEqual([h.asked.length, h.timers.size], [3, 0]);
});

test('one at a time, and each text goes to its own session', async () => {
  const h = setup();
  let open;
  h.gate = new Promise((resolve) => { open = resolve; });
  await resting(h, 'a', 'b', 'c');
  await h.cards(['b', 'c'], 2);
  await h.pass(3000);
  assert.equal(h.running, 1);
  open();
  await h.pass(3000);
  assert.deepEqual([h.most, h.titles().sort()], [1, ['T-a', 'T-b', 'T-c']]);
  for (const [, { sessionId, where }] of h.sent) assert.equal(where, `T-${sessionId} stands.`);
  for (const { title, message } of h.asked) assert.deepEqual(message.match(/words of \w+/g), [`words of ${title.slice(2)}`]);
});

test('while it works: 20 seconds after a message of the user, then every 10 minutes when something was said', async () => {
  const h = setup();
  await h.cards(['a']);
  await h.is('a', works(h.nowMs));
  await h.say('a', { typed: true });
  await h.pass(19_000);
  assert.equal(h.asked.length, 0);
  await h.pass(2000);
  assert.equal(h.asked.length, 1);
  assert.equal(h.sent[0][1].now, 'Working');
  await h.pass(5 * MIN);
  await h.say('a');
  await h.pass(4 * MIN);
  assert.equal(h.asked.length, 1);
  await h.pass(2 * MIN);
  assert.deepEqual(h.asked.map((one) => one.atMs - START), [20_000, 20_000 + WHILE_WORKING_MS]);
  h.texts.noteTranscript('p/a.jsonl'); // only tools since
  await h.pass(40 * MIN);
  assert.equal(h.asked.length, 2);
  assert.ok(h.reads.length <= 7, `${h.reads.length} readings`);
});

test('a turn that began by itself waits for the 10 minutes', async () => {
  const h = setup();
  await resting(h, 'a');
  await h.pass(3000);
  await h.is('a', works(h.nowMs));
  await h.pass(5000);
  await h.say('a');
  await h.pass(9 * MIN);
  assert.equal(h.asked.length, 1);
  await h.pass(2 * MIN);
  assert.equal(h.asked.length, 2);
});

test('two texts of a session are 2 minutes apart, and an hour has 60', async () => {
  const h = setup();
  await resting(h, 'a');
  await h.pass(3000);
  await h.say('a');
  await h.pass(APART_MS - 5000);
  assert.equal(h.asked.length, 1);
  await h.pass(5000);
  assert.equal(h.asked.length, 2);
  const many = Array.from({ length: 80 }, (_, i) => `s${i}`);
  await resting(h, ...many);
  await h.pass(10 * MIN);
  assert.equal(h.asked.length, MOST_IN_AN_HOUR);
  await h.pass(HOUR_MS);
  assert.ok(h.asked.length > MOST_IN_AN_HOUR && h.asked.length <= 82, String(h.asked.length));
});

test('a failure: the old text stays, the same words are tried twice, and three in a row are a pause of 30 minutes', async () => {
  const h = setup();
  await resting(h, 'a');
  await h.pass(3000);
  h.answer = () => ({ error: 'empty' });
  await h.say('a');
  await h.pass(20 * MIN);
  assert.equal(h.asked.length, 3, 'one text, two tries');
  assert.equal((await h.cards(['a'])).texts.a.where, 'T-a stands.');
  await h.say('a');
  await h.pass(20 * MIN);
  assert.equal(h.asked.length, 4, 'the third in a row');
  await h.pass(PAUSE_MS);
  assert.equal(h.asked.length, 5, 'one try after the pause, and none after it for the same words');
  await h.pass(10 * HOUR_MS);
  assert.equal(h.asked.length, 5);
  h.answer = null;
  await h.say('a');
  await h.pass(PAUSE_MS);
  assert.equal(h.asked.length, 6);
  assert.doesNotMatch(h.logged.join(), /words of|think/);
});

test('while Claude is not reached the same words are tried again, now and then, and a text comes as soon as it is', async () => {
  for (const answer of [{ error: 'refused' }, { error: 'died' }, { error: 'long' }, { error: 'refused', isLogin: true }]) {
    const h = setup();
    h.answer = () => answer;
    await resting(h, 'a', 'b');
    await h.pass(5 * HOUR_MS);
    assert.ok(h.asked.length >= 6 && h.asked.length <= 14, String(h.asked.length));
    h.answer = null;
    await h.pass(2.5 * HOUR_MS);
    const { texts } = await h.cards(['a', 'b']);
    assert.deepEqual([texts.a?.where, texts.b?.where], ['T-a stands.', 'T-b stands.']);
    const { length } = h.asked;
    await h.pass(5 * HOUR_MS);
    assert.equal(h.asked.length, length);
  }
});

test('words that Claude refuses each time are not sent again more than about every two hours', async () => {
  const h = setup();
  h.answer = () => ({ error: 'refused' });
  await resting(h, 'a');
  await h.pass(24 * HOUR_MS);
  assert.ok(h.asked.length <= 16, String(h.asked.length));
  const { length } = h.asked;
  h.answer = null;
  await h.say('a');
  await h.is('a', works(h.nowMs));
  await h.is('a', rests(h.nowMs));
  await h.pass(3 * MIN);
  assert.equal(h.asked.length, length + 1, 'the end of another turn waits for nothing');
});

test('with many sessions a failure for all is 3 tries and then one in 30 minutes', async () => {
  const h = setup();
  h.answer = () => ({ error: 'refused', isLogin: true });
  await resting(h, 'a', 'b', 'c', 'd', 'e', 'f');
  await h.pass(29 * MIN);
  assert.equal(h.asked.length, 3);
  await h.pass(60 * MIN);
  assert.ok(h.asked.length <= 6, String(h.asked.length));
});

test('a usage limit, a stop of all starts and the setting hold it back, and it goes on after them', async () => {
  const h = setup();
  h.isLimited = true;
  await resting(h, 'a');
  await h.pass(10 * MIN);
  Object.assign(h, { isLimited: false, isHalted: true });
  await h.pass(10 * MIN);
  assert.equal(h.asked.length, 0);
  h.isHalted = false;
  await h.pass(2 * MIN);
  assert.equal(h.asked.length, 1);
  h.setting = { isOn: false };
  h.texts.settingsSaved({ cardTexts: false });
  await h.say('a');
  await h.pass(20 * MIN);
  assert.deepEqual([h.asked.length, h.stops, (await h.cards(['a'])).isOn], [1, 1, false]);
  h.setting = { isOn: true, model: 'claude-sonnet-5-6' };
  h.texts.settingsSaved({ cardTexts: true });
  await h.settle();
  assert.deepEqual(h.asked.map((one) => one.model), ['claude-haiku-5-5', 'claude-sonnet-5-6']);
  h.answer = () => ({ error: 'refused', isLimit: true });
  await h.say('a');
  await h.pass(29 * MIN);
  assert.equal(h.asked.length, 3, 'its own run met the limit: a pause at once');
});

test('turned off while a text is written: that run is ended, nothing more is started, and turned on it goes on', async () => {
  const h = setup();
  let ended;
  h.gate = new Promise((resolve) => { ended = resolve; });
  h.answer = () => ({ error: 'stopped' });
  await resting(h, 'a', 'b');
  await h.pass(5 * MIN);
  assert.equal(h.asked.length, 1, 'the first is being written');
  h.setting = { isOn: false };
  h.texts.settingsSaved({ cardTexts: false });
  assert.equal(h.stops, 1);
  ended();
  await h.settle();
  await h.say('a');
  await h.pass(60 * MIN);
  assert.deepEqual([h.asked.length, h.timers.size, h.sent, h.logged], [1, 0, [], []], 'no other run, no timer, no text and no failure');
  h.gate = h.answer = null;
  h.setting = { isOn: true };
  h.texts.settingsSaved({ cardTexts: true });
  await h.pass(5 * MIN);
  assert.deepEqual(h.titles().slice(1).sort(), ['T-a', 'T-b']);
});

test('while it is off no page is told of a text: not of one that came just before, and not that a turn has ended', async () => {
  const h = setup();
  let ended;
  h.gate = new Promise((resolve) => { ended = resolve; });
  await resting(h, 'a');
  await h.pass(3000);
  h.setting = { isOn: false };
  h.texts.settingsSaved({ cardTexts: false });
  ended(); // it had answered already
  await h.settle();
  assert.deepEqual([h.stored.map((one) => one.where), h.sent], [['T-a stands.'], []], 'it is kept, and nobody is told');
  const t = setup();
  await working(t);
  t.setting = { isOn: false };
  await t.is('a', rests());
  assert.deepEqual([t.stored[0].now, t.sent.length], ['', 1], 'only the text from before');
});

test('the kept texts are there after a start, the newest 200, and none is written for words it had', async () => {
  const h = setup({ stored: [null, { id: 'a', where: 'Old.', now: '', next: '', isYours: false, atMs: START - MIN, wordsMs: START }, { id: 'bad' }] });
  assert.deepEqual(await h.cards(['a', 7, 'b']), { ok: true, texts: { a: { where: 'Old.', now: '', next: '', isYours: false, atMs: START - MIN } }, isOn: true });
  await h.say('a');
  await h.pass(10 * MIN);
  assert.equal(h.asked.length, 0);
  h.nowMs += MIN;
  await h.say('a');
  await h.pass(3000);
  assert.match(h.asked[0].message, /Text of before: \{"where":"Old\."/);
  assert.equal(h.stored.length, 1);
  const many = setup({ stored: Array.from({ length: 300 }, (_, i) => ({ id: `s${i}`, where: 'x', now: '', next: '', atMs: i })) });
  await resting(many, 'a');
  await many.pass(3000);
  assert.deepEqual([many.stored.length, many.stored.at(-1).id], [MOST_KEPT, 'a']);
});

test('after the end nothing begins', async () => {
  const h = setup();
  await resting(h, 'a');
  assert.equal(h.asked.length, 1);
  h.texts.shutdown();
  await h.say('a');
  await h.is('a', works(h.nowMs));
  await h.cards(['a', 'b']);
  await h.pass(20 * MIN);
  assert.deepEqual([h.asked.length, h.timers.size, h.stops], [1, 0, 1]);
});

/** A session that works, with a text written 20 seconds after the message of the user. */
async function working(h) {
  await h.cards(['a']);
  await h.is('a', works(h.nowMs));
  await h.say('a', { typed: true });
  await h.pass(21_000);
}

test('what goes on now ends with the turn, also when nothing more was said', async () => {
  const h = setup();
  await working(h);
  const { atMs } = h.sent[0][1];
  assert.equal(h.sent[0][1].now, 'Working');
  await h.is('a', works(START, { workflows: { list: [] } }));
  assert.equal(h.sent.length, 1, 'the turn goes on');
  await h.is('a', works(START, { turnOverMs: h.nowMs }));
  const over = { where: 'T-a stands.', now: '', next: 'Yours', isYours: false, atMs };
  assert.deepEqual(h.sent.slice(1), [['card-text', { sessionId: 'a', ...over }]], 'at once, and it is no newer text');
  assert.deepEqual([(await h.cards(['a'])).texts.a, h.stored[0].now], [over, '']);
  await h.is('a', rests());
  await h.pass(HOUR_MS);
  assert.deepEqual([h.asked.length, h.sent.length], [1, 2]);
});

test('a text that was kept from before the start of the app has no "now": that turn is over', async () => {
  const h = setup({ stored: [{ id: 'a', where: 'Old.', now: 'Painting', next: '', atMs: START - MIN, wordsMs: START }] });
  assert.equal((await h.cards(['a'])).texts.a.now, '');
});

const READER = (title) => ({ text: JSON.stringify({ where: `${title} stands.`, now: 'Working', next: 'Your choice', who: 'reader' }) });

test('a text from the end of a turn is not written again when the turn is over, and says all the same that the next step is for the user', async () => {
  const h = setup();
  h.answer = READER;
  await working(h);
  assert.equal(h.sent.at(-1)[1].isYours, true);
  await h.is('a', rests());
  await h.pass(HOUR_MS);
  const { isYours, now } = h.texts.kept('a');
  assert.deepEqual([h.asked.length, isYours, now], [1, true, '']);
});

test('once the user has typed or chosen something the step is done, also while no text may be written, and a notice of a task is no answer', async () => {
  const h = setup();
  h.answer = READER;
  await resting(h, 'a');
  await h.pass(3000);
  h.isLimited = true;
  // A task reports, and Claude has nothing to say to it.
  await h.is('a', works(h.nowMs));
  await h.pass(MIN);
  await h.is('a', rests());
  await h.pass(10 * MIN);
  assert.equal(h.texts.kept('a').isYours, true);
  await h.is('a', works(h.nowMs));
  await h.say('a', { typed: true });
  await h.pass(5000);
  await h.is('a', rests());
  await h.pass(5000);
  assert.deepEqual([h.asked.length, h.texts.kept('a').isYours, h.sent.at(-1)[1].isYours, h.stored[0].isYours], [1, false, false, false]);
  const { length } = h.reads;
  await h.pass(10 * MIN);
  assert.ok(h.reads.length - length <= 10, 'it is not read over and over meanwhile');
  h.isLimited = false;
  await h.pass(5 * MIN);
  assert.deepEqual([h.asked.length, h.texts.kept('a').isYours], [2, true], 'the next text says it anew');
});

test('what the user did is not asked for any longer: the step goes at once, and the end of a short turn has its own text at once', async () => {
  const h = setup();
  h.answer = READER;
  await resting(h, 'a');
  await h.pass(3000);
  assert.deepEqual([h.asked.length, h.texts.kept('a').isYours], [1, true]);
  await h.is('a', works(h.nowMs));
  await h.say('a', { typed: true });
  await h.pass(3000);
  assert.deepEqual([h.asked.length, h.texts.kept('a').next, h.texts.kept('a').isYours, h.texts.kept('a').where], [1, '', false, 'T-a stands.']);
  await h.pass(12_000);
  await h.say('a');
  await h.is('a', rests());
  await h.pass(2000);
  assert.equal(h.asked.length, 2, 'not 2 minutes after the one before');

  // One text comes 20 seconds after a message, and the end of that turn has its own too.
  await h.pass(APART_MS);
  await h.is('a', works(h.nowMs));
  await h.say('a', { typed: true });
  await h.pass(40_000);
  await h.say('a');
  assert.equal(h.asked.length, 3);
  await h.pass(5000);
  await h.is('a', rests());
  await h.pass(2000);
  assert.equal(h.asked.length, 4);
  // A turn that began by itself waits.
  await h.pass(10_000);
  await h.is('a', works(h.nowMs));
  await h.say('a');
  await h.is('a', rests());
  const { length } = h.reads;
  await h.pass(60_000);
  assert.deepEqual([h.asked.length, h.reads.length - length], [4, 1], 'and it is read once for that');
  await h.pass(APART_MS);
  assert.equal(h.asked.length, 5);
});

test('words of the user that no text can be had for are tried again after 2 minutes, not at once', async () => {
  const h = setup();
  h.answer = () => ({ text: 'no object' });
  h.entries.a = rests();
  await h.say('a', { typed: true });
  await h.cards(['a']);
  await h.pass(60_000);
  assert.equal(h.asked.length, 1);
  await h.pass(APART_MS);
  assert.equal(h.asked.length, 2);
});

test('a step that is done goes while the text of another session is written, and after a reading that failed', async () => {
  const h = setup();
  h.answer = READER;
  await resting(h, 'a', 'b');
  await h.pass(3000);
  assert.equal(h.texts.kept('a').isYours, true);
  await h.pass(10 * MIN);
  let done;
  h.gate = new Promise((resolve) => { done = resolve; });
  await h.is('b', works(h.nowMs));
  await h.say('b', { typed: true });
  await h.is('b', rests());
  await h.pass(2000);
  assert.equal(h.running, 1);
  await h.is('a', works(h.nowMs));
  await h.say('a', { typed: true });
  await h.is('a', rests());
  h.unreadable = 1;
  await h.pass(5000);
  assert.deepEqual([h.running, h.texts.kept('a').isYours, h.texts.kept('a').next], [1, false, '']);
  done();
  await h.settle();
});

test('turns that begin by themselves have their step looked at once a minute and at their end, and many answers leave room for the others', async () => {
  const h = setup();
  h.answer = READER;
  await resting(h, 'a');
  await h.pass(3000);
  const { length } = h.reads;
  for (let i = 0; i < 60; i++) { await h.is('a', works(h.nowMs)); await h.pass(5000); await h.say('a'); await h.is('a', rests()); await h.pass(5000); }
  assert.equal(h.texts.kept('a').isYours, true);
  assert.ok(h.reads.length - length <= 60 + 10 + 10, String(h.reads.length - length));
  const many = setup();
  await resting(many, 'a');
  for (let i = 0; i < 60; i++) { await many.is('a', works(many.nowMs)); await many.say('a', { typed: true }); await many.pass(20_000); await many.say('a'); await many.is('a', rests()); await many.pass(40_000); }
  assert.ok(many.asked.length <= 50, String(many.asked.length));
});

test('a session the user went to does not call for its step any more, until it says something new', async () => {
  const h = setup();
  h.answer = READER;
  let see;
  h.texts.registerIpc({ handle() {}, on: (channel, fn) => { assert.equal(channel, 'card-text-seen'); see = (id) => fn({}, id); } });
  await resting(h, 'a');
  await h.pass(3000);
  see('a');
  assert.deepEqual([h.texts.kept('a').isYours, h.texts.kept('a').next, h.sent.at(-1)[1].isYours, h.stored[0].isYours], [false, 'Your choice', false, false]);
  const { length } = h.sent;
  for (const id of ['a', 'unknown', null, {}]) see(id);
  assert.equal(h.sent.length, length, 'said once');
  await h.pass(10 * MIN);
  await h.say('a');
  await h.pass(3000);
  assert.equal(h.texts.kept('a').isYours, true, 'something new');

  // It was opened after the last word, and before the text of it was there.
  await h.pass(10 * MIN);
  let done;
  h.gate = new Promise((resolve) => { done = resolve; });
  await h.say('a');
  await h.pass(1000);
  see('a');
  done();
  await h.settle();
  assert.deepEqual([h.texts.kept('a').isYours, h.texts.kept('a').next], [false, 'Your choice']);
});

test('a text of a version that did not know whose turn it is stands there, and is written once more', async () => {
  const h = setup({ stored: [{ id: 'a', where: 'Old.', now: '', next: 'Your choice', atMs: START - MIN, wordsMs: START }] });
  h.answer = READER;
  await h.say('a');
  assert.deepEqual((await h.cards(['a'])).texts.a, { where: 'Old.', now: '', next: 'Your choice', isYours: false, atMs: START - MIN });
  await h.pass(HOUR_MS);
  assert.deepEqual([h.asked.length, h.stored[0].isYours], [1, true]);
});

test('a turn that ends while its text is written leaves no "now" behind', async () => {
  const h = setup();
  let open;
  h.gate = new Promise((resolve) => { open = resolve; });
  await working(h);
  await h.is('a', rests());
  open();
  await h.settle();
  assert.deepEqual(h.sent.map(([, { now }]) => now), ['']);
});

test('a message sent while a text is written gets one of its own, not after 10 minutes', async () => {
  const h = setup();
  let open;
  h.gate = new Promise((resolve) => { open = resolve; });
  await working(h);
  await h.is('a', works(START, { turn: { promptAtMs: h.nowMs } }));
  await h.say('a', { typed: true });
  open();
  await h.pass(APART_MS + 1000);
  assert.equal(h.asked.length, 2);
});

test('words that could not be read are read again, three times at most', async () => {
  const h = setup();
  h.unreadable = 1;
  await resting(h, 'a');
  await h.pass(MIN);
  assert.deepEqual([h.reads.length, h.asked.length], [2, 1]);
  h.unreadable = Infinity;
  await h.say('a');
  await h.pass(HOUR_MS);
  assert.deepEqual([h.reads.length, h.asked.length], [5, 1]);
});

test('a start of the app is no new hour, and no way around the 2 minutes', async () => {
  const h = setup({ starts: Array.from({ length: MOST_IN_AN_HOUR }, (_, i) => START - 30 * MIN + i) });
  await resting(h, 'a');
  await h.pass(29 * MIN);
  assert.equal(h.asked.length, 0);
  await h.pass(2 * MIN);
  assert.equal(h.asked.length, 1);
  assert.equal(h.starts.at(-1), h.asked[0].atMs, 'and it is kept for the next start');
  const soon = setup({ stored: [{ id: 'a', where: 'x', now: '', next: '', atMs: START - 1000, wordsMs: 1 }] });
  await resting(soon, 'a');
  await soon.pass(APART_MS - 2000);
  assert.equal(soon.asked.length, 0);
  await soon.pass(2000);
  assert.equal(soon.asked.length, 1);
});

test('one session that is not answered as asked takes the texts of no other', async () => {
  const h = setup();
  const ids = ['bad', 'b', 'c'];
  for (const id of ids) { h.entries[id] = works(START); await h.say(id); }
  h.answer = (title) => ({ text: title === 'T-bad' ? 'I cannot say.' : JSON.stringify({ where: `${title} stands.`, now: '', next: '' }) });
  await h.cards(ids);
  for (let i = 0; i < 4 * 60; i++) { for (const id of ids) await h.say(id); await h.pass(MIN); }
  const count = (title) => h.titles().filter((one) => one === title).length;
  assert.deepEqual([count('T-b') >= 23, count('T-c') >= 23, count('T-bad') <= 25], [true, true, true], JSON.stringify(ids.map((id) => count(`T-${id}`))));
});

test('when no text can be had for the end of a turn, the one from its middle goes: what Claude wrote says more', async () => {
  const h = setup();
  await h.cards(['a']);
  await h.is('a', works(h.nowMs));
  await h.say('a', { typed: true });
  await h.pass(21_000);
  assert.equal(h.sent.at(-1)[1].where, 'T-a stands.');
  h.answer = () => ({ error: 'refused' });
  await h.pass(5 * MIN);
  await h.say('a');
  await h.is('a', rests());
  await h.pass(10 * MIN);
  assert.deepEqual(h.sent.at(-1), ['card-text', { sessionId: 'a' }]);
  assert.deepEqual([h.stored, (await h.cards(['a'])).texts], [[], {}]);
});

// --- A text that is for no card (folder-texts.js) ---

const other = (h, title = 'Harbor') => h.texts.askOther({ rules: 'r', message: `Title: ${title}` });

test('another text comes before the next card, never beside one, and counts in the hour', async () => {
  const h = setup();
  let open;
  h.gate = new Promise((done) => { open = done; });
  await resting(h, 'a', 'b');
  await h.pass(3000);
  const answer = other(h);
  assert.deepEqual(await other(h, 'Second'), { error: 'held' }, 'one waits already');
  await h.settle();
  assert.deepEqual(h.titles(), ['T-a']);
  open();
  await h.pass(60_000);
  assert.match((await answer).text, /Harbor stands/);
  assert.deepEqual(h.titles(), ['T-a', 'Harbor', 'T-b']);
  assert.equal(h.most, 1);
  assert.equal(h.starts.length, 3);
});

test('turned off, at the limit of an hour or in a pause there is no other text', async () => {
  const off = setup();
  off.setting = { isOn: false };
  assert.deepEqual(await other(off), { error: 'held' });
  const full = setup({ starts: Array.from({ length: MOST_IN_AN_HOUR }, () => START - 1000) });
  assert.deepEqual(await other(full), { error: 'held' });
  const limited = setup();
  limited.answer = () => ({ error: 'limit', isLimit: true });
  assert.equal((await other(limited)).error, 'limit');
  assert.deepEqual(await other(limited), { error: 'held' }, 'the pause is for all texts');
  assert.equal(limited.asked.length, 1);
});

test('one that waits when the app ends is answered', async () => {
  const h = setup();
  h.gate = new Promise(() => {});
  await resting(h, 'a');
  await h.pass(3000);
  const answer = other(h);
  h.texts.shutdown();
  assert.deepEqual(await answer, { error: 'stopped' });
});
