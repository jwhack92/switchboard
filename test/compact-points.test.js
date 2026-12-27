'use strict';
// At how many tokens a session is compacted: read out of its transcript (session-compact-read.js), and what is
// said of one whose transcript does not tell it (compact-points.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { compactFacts } = require('../session-compact-read');
const { createFilesOfSessions } = require('../workers/session-files');
const { createCompactPoints, settingFor, ownPoint, RESERVE } = require('../compact-points');

const M = 'claude-opus-5-6';
let clock = Date.now() - 3600_000;
const stamp = () => new Date(clock += 1000).toISOString();
const answer = (model = M) => ({ type: 'assistant', timestamp: stamp(), message: { model, content: [{ type: 'text', text: 'x' }] } });
const compacted = (preTokens, trigger = 'auto') => ({ type: 'system', subtype: 'compact_boundary', timestamp: stamp(), compactMetadata: { trigger, preTokens } });
const told = (words) => ({ type: 'user', timestamp: stamp(), message: { role: 'user', content: `<local-command-stdout>Auto-compact window for ${words}</local-command-stdout>` } });

function transcript(t, entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compact-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 's1.jsonl');
  fs.writeFileSync(file, '');
  const add = (...more) => fs.appendFileSync(file, more.map((entry) => (typeof entry === 'string' ? entry : `${JSON.stringify(entry)}\n`)).join(''));
  add(...entries);
  return { file, add };
}
const pointOf = async (t, ...entries) => { const point = ownPoint(await compactFacts(transcript(t, entries).file), 0); return point && [point.at, point.isMeasured]; };

test('the newest compaction by itself, not one the user asked for', async (t) => {
  assert.deepEqual(await pointOf(t, answer(), compacted(380_000), answer(), compacted(367_000), answer(), compacted(90_000, 'manual'), answer()), [367_000, true]);
  assert.equal(await pointOf(t, answer(), compacted(90_000, 'manual'), answer()), null);
  assert.equal(await pointOf(t, answer(), { type: 'user', message: { content: '"subtype":"compact_boundary"' } }), null, 'text that only names one');
});

// Claude Code also compacts a conversation that rests: 54 to 57 minutes after its last answer, at any size.
const HOUR_ALMOST = 55 * 60_000;
const rested = (preTokens, more) => { clock += HOUR_ALMOST; const entry = compacted(preTokens); Object.assign(entry.compactMetadata, more); return entry; };

test('a compaction because the session rested does not tell where it is full', async (t) => {
  assert.deepEqual(await pointOf(t, answer(), compacted(367_000), answer(), rested(288_866), answer()), [367_000, true]);
  assert.equal(await pointOf(t, answer(), rested(288_866), answer(), rested(215_000), answer()), null, 'then the settings say it');
  assert.deepEqual(await pointOf(t, answer(), rested(367_202, { precomputed: true }), answer()), [367_202, true], 'one that was full and had its summary ready');
  assert.deepEqual(await pointOf(t, answer(), told('Opus 5.6 set to 700k tokens'), rested(288_866), answer()), [700_000 - RESERVE, false]);
});

test('the same for one that is added while the session is watched', async (t) => {
  const { file, add } = transcript(t, [answer(), compacted(367_000), answer()]);
  const first = await compactFacts(file);
  add(rested(288_866));
  const second = await compactFacts(file, structuredClone(first));
  assert.equal(second.autos[M].at, 367_000, 'its last answer was read the time before');
  add(answer(), rested(215_000), answer(), compacted(371_000));
  assert.equal((await compactFacts(file, second)).autos[M].at, 371_000);
});

test('a window that was set later counts instead, one set before does not', async (t) => {
  assert.deepEqual(await pointOf(t, answer(), compacted(367_000), answer(), told('Opus 5.6 set to 700k tokens'), answer()), [700_000 - RESERVE, false]);
  assert.deepEqual(await pointOf(t, answer(), told('Opus 5.6 unchanged: 1m tokens (from settings)')), [1_000_000 - RESERVE, false]);
  assert.deepEqual(await pointOf(t, answer(), told('Opus 5.6 set to 700k tokens'), answer(), compacted(367_000), answer()), [367_000, true]);
  assert.deepEqual(await pointOf(t, answer(), told('Opus 5.6 set to 400k tokens'), compacted(372_000), answer()), [372_000, true], 'compacted right after it was set');
  assert.equal(await pointOf(t, answer(), compacted(367_000), answer(), told('Opus 5.6 set to auto'), answer()), null, 'then nobody can say');
});

test('what was measured or set for another model says nothing', async (t) => {
  assert.equal(await pointOf(t, answer('claude-opus-5'), compacted(585_000), answer(), told('Opus 5 set to 1m tokens'), answer()), null);
  assert.deepEqual(await pointOf(t, answer(), compacted(367_000), answer('claude-opus-5'), compacted(585_000), answer('claude-opus-5'), answer()), [367_000, true]);
});

test('the second time only what was added is read, also a line that was half written', async (t) => {
  const { file, add } = transcript(t, [answer(), compacted(380_000), answer()]);
  const line = `${JSON.stringify(compacted(367_000))}\n`;
  add(line.slice(0, 50));
  const first = await compactFacts(file);
  assert.equal(first.read, fs.statSync(file).size - 50);
  add(line.slice(50), answer('claude-opus-5-20990101'));
  const second = await compactFacts(file, structuredClone(first));
  assert.deepEqual([second.read, second.model, second.autos[M].at], [fs.statSync(file).size, 'claude-opus-5-20990101'.replace(/-20\d{6}$/, ''), 367_000]);
  fs.writeFileSync(file, `${JSON.stringify(answer())}\n`);
  assert.deepEqual((await compactFacts(file, second)).autos, {}, 'it is shorter now: read anew');
});

test('the thread answers for it, and null without a transcript', async (t) => {
  const { file } = transcript(t, [answer(), compacted(367_000), answer()]);
  const posted = [];
  const { handle } = createFilesOfSessions({ post: (msg) => posted.push(msg) });
  await handle({ type: 'compact-facts', ask: 1, dir: file.slice(0, -6), known: null });
  await handle({ type: 'compact-facts', ask: 2, dir: path.join(path.dirname(file), 'none'), known: null });
  assert.deepEqual([posted[0].list.autos[M].at, posted[1].list], [367_000, null]);
});

test('the settings of Claude Code have a window for each model', () => {
  const settings = { autoCompactWindow: 500_000, modelSettings: { [`${M}[1m]`]: { autoCompactWindow: 400_000 }, 'claude-x': { autoCompactWindow: 'auto' } } };
  assert.equal(settingFor(settings, M).window, 400_000);
  assert.equal(settingFor(settings, 'claude-y').window, 500_000);
  assert.equal(settingFor(settings, 'claude-x').window, null);
  assert.deepEqual([settingFor(null, M).window, settingFor({ autoCompactEnabled: false, autoCompactWindow: 400_000 }, M).isOff], [null, true]);
});

function setup({ settings = null, size = 1_000_000, stored = null } = {}) {
  const h = { facts: new Map(), reads: [], sent: [], timers: [], settings, size, stored };
  h.points = createCompactPoints({
    registry: { broadcast: (...args) => h.sent.push(args) }, log: { warn() {}, error() {} },
    readFacts: async (id, known) => { h.reads.push([id, !!known]); return h.facts.get(id) ?? null; },
    claudeSettings: async () => h.settings, windowSize: async () => h.size, startedAt: () => h.startedMs || 0,
    load: () => h.stored, save: (map) => { h.stored = structuredClone(map); },
    setTimer: (fn) => { h.timers.push(fn); return h.timers.length; }, clearTimer() {},
  });
  return h;
}
const facts = (at, ms = Date.now() - 1000, more) => ({ read: 1, model: M, autos: at ? { [M]: { at, ms } } : {}, sets: {}, ...more });

test('one that was never compacted: as another one with the same windows, else by the setting, else it is not named', async () => {
  const h = setup({ settings: { autoCompactWindow: 400_000 } });
  h.facts.set('new', facts(0));
  assert.deepEqual(await h.points.points(['new', 'none', 5]), { new: { at: 368_000, isMeasured: false } });
  h.facts.set('old', facts(366_500));
  assert.deepEqual(await h.points.points(['old']), { old: { at: 366_500, isMeasured: true } });
  h.facts.set('new2', facts(0));
  assert.deepEqual(await h.points.points(['new2']), { new2: { at: 366_500, isMeasured: false } });
  h.settings = { autoCompactWindow: 700_000 };
  h.facts.set('new3', facts(0));
  assert.deepEqual(await h.points.points(['new3']), { new3: { at: 668_000, isMeasured: false } }, 'the setting is another one since');
  Object.assign(h, { settings: null, size: 200_000 });
  h.facts.set('new4', facts(0));
  assert.deepEqual(await h.points.points(['new4']), {});
  h.settings = { autoCompactWindow: 400_000 };
  h.facts.set('new5', facts(0));
  assert.deepEqual(await h.points.points(['new5']), { new5: { at: 168_000, isMeasured: false } }, 'the window of the model is smaller');
});

test('a value of more than a week ago in another session does not count', async () => {
  const h = setup({ settings: { autoCompactWindow: 400_000 }, stored: { [M]: { at: 350_000, ms: Date.now() - 8 * 24 * 3600_000, window: 400_000, size: 1_000_000 } } });
  h.facts.set('new', facts(0));
  assert.equal((await h.points.points(['new'])).new.at, 368_000);
});

test('read once, then only when there is more, and told when it is another number', async () => {
  const h = setup({});
  h.facts.set('a', facts(366_000));
  await h.points.points(['a']);
  await h.points.points(['a']);
  assert.deepEqual(h.reads, [['a', false]]);
  for (const name of ['p/a.jsonl', 'p/a.jsonl', 'p/other.jsonl', 'p/a/subagents/agent-1.jsonl']) h.points.noteTranscript(name);
  assert.equal(h.timers.length, 1);
  await h.timers.shift()();
  assert.deepEqual([h.reads.at(-1), h.sent], [['a', true], []]);
  h.facts.set('a', facts(371_000));
  h.points.noteTranscript('p\\a.jsonl');
  await h.timers.shift()();
  assert.deepEqual(h.sent, [['compact-point', { sessionId: 'a', at: 371_000, isMeasured: true }]]);
  h.points.shutdown();
  h.points.noteTranscript('p/a.jsonl');
  assert.equal(h.timers.length, 0);
});

test('a compaction under another window than the one set now says nothing of other sessions', async () => {
  const h = setup({ settings: { modelSettings: { [M]: { autoCompactWindow: 400_000 } } } });
  h.facts.set('before', facts(468_000));
  h.facts.set('own', facts(668_000, Date.now(), { sets: { [M]: { window: 700_000, ms: 1 } } }));
  h.facts.set('new', facts(0));
  assert.deepEqual(await h.points.points(['before', 'own']), { before: { at: 468_000, isMeasured: true }, own: { at: 668_000, isMeasured: true } });
  assert.deepEqual(await h.points.points(['new']), { new: { at: 368_000, isMeasured: false } });
  h.facts.set('late', facts(371_000, Date.now() - 5000));
  h.facts.set('new2', facts(0));
  await h.points.points(['late']);
  assert.equal((await h.points.points(['new2'])).new2.at, 371_000, 'one under the window of now does');
  const free = setup({});
  free.facts.set('own', facts(668_000, Date.now(), { sets: { [M]: { window: 700_000, ms: 1 } } }));
  free.facts.set('new', facts(0));
  await free.points.points(['own']);
  assert.deepEqual(await free.points.points(['new']), {}, 'its own window, and none is in the settings');
});

test('one that rests hears of a new setting and of a new measure, without its transcript being read again', async () => {
  const h = setup({ settings: { autoCompactWindow: 400_000 } });
  h.facts.set('rests', facts(0));
  h.facts.set('works', facts(0));
  await h.points.points(['rests', 'works']);
  const reads = h.reads.length;
  const more = async () => { h.points.noteTranscript('p/works.jsonl'); await h.timers.shift()(); };
  h.settings = { autoCompactWindow: 700_000 };
  assert.equal((await h.points.points(['rests'])).rests.at, 668_000, 'asked again');
  h.settings = { autoCompactWindow: 500_000 };
  await more();
  const told = () => Object.fromEntries(h.sent.splice(0).map(([, { sessionId, ...point }]) => [sessionId, point]));
  assert.deepEqual(told(), { rests: { at: 468_000, isMeasured: false }, works: { at: 468_000, isMeasured: false } });
  h.facts.set('works', facts(471_000));
  await more();
  assert.deepEqual(told(), { rests: { at: 471_000, isMeasured: false }, works: { at: 471_000, isMeasured: true } });
  h.settings = { autoCompactEnabled: false };
  await more();
  assert.deepEqual(told(), { rests: { at: 0, isMeasured: false }, works: { at: 0, isMeasured: false } }, 'it never compacts by itself now');
  await more();
  assert.deepEqual(told(), {});
  assert.deepEqual(h.reads.slice(reads).map(([id]) => id), ['works', 'works', 'works', 'works']);
});

test('a session that was started again after its own measure has the window of now, one that runs since before keeps its own', async () => {
  const h = setup({ settings: { autoCompactWindow: 700_000 } });
  const ms = Date.now() - 60_000;
  h.facts.set('old', facts(367_000, ms));
  h.startedMs = ms - 1000;
  assert.deepEqual(await h.points.points(['old']), { old: { at: 367_000, isMeasured: true } });
  const again = setup({ settings: { autoCompactWindow: 700_000 } });
  again.facts.set('old', facts(367_000, ms));
  again.startedMs = ms + 1000;
  assert.deepEqual(await again.points.points(['old']), { old: { at: 668_000, isMeasured: false } });
  const same = setup({ settings: { autoCompactWindow: 400_000 } });
  same.facts.set('old', facts(371_000, ms));
  same.startedMs = ms + 1000;
  assert.equal((await same.points.points(['old'])).old.at, 371_000, 'the same window: the measure is the better number');
  // The window of an own /autocompact goes the same way.
  for (const [startedMs, at] of [[ms - 1000, 368_000], [ms + 1000, 168_000]]) {
    const own = setup({ settings: { autoCompactWindow: 200_000 } });
    own.facts.set('set', facts(0, ms, { sets: { [M]: { window: 400_000, ms } } }));
    own.startedMs = startedMs;
    assert.deepEqual(await own.points.points(['set']), { set: { at, isMeasured: false } });
  }
});
