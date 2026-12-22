'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createPlanUse, AFTER_MS } = require('../plan-use');
const { againAfter, paceText, hintText, goOnText, linesOf, percent } = require('../public/plan-use');
const { sessionStateOf, pillFor, stateText } = require('../public/session-state');

const MIN = 60000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-12-22T12:00:00Z');
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((resolve) => setImmediate(resolve)); };

function boot({ saved = null, notice = true } = {}) {
  const h = {
    T: T0, map: new Map(), sent: [], limits: [], timers: [], ends: {}, usage: null, stop: '', saved, notice, queries: [], heard: new Map(), windows: [1, 2], focused: 2,
  };
  const win = (id) => ({ id, isFocused: () => h.focused === id });
  const ownerOf = (id) => h.map.get(id)?.window ?? null;
  h.ownerOf = ownerOf;
  h.plan = createPlanUse({
    activeSessions: h.map, log: { info() {}, warn() {}, error() {} },
    registry: {
      broadcast: (...a) => h.sent.push(['all', ...a]), allWindows: () => h.windows.map(win), windowById: (id) => (h.windows.includes(id) ? win(id) : null),
      sendTo: (id, ...a) => { if (!h.windows.includes(id)) return false; h.sent.push([id, ...a]); return true; },
      ownerId: ownerOf, windowIdOf: (event) => event.window,
    },
    load: () => h.saved, save: (value) => { h.saved = structuredClone(value); },
    findSession: (id) => ({ id, session: h.map.get(id) || null }),
    noteLimit: (session, id, limit) => { session.sig.limit = limit; h.limits.push([id, limit?.untilMs ?? null]); if (h.map.get(id) === session) h.plan.signals(id, { live: true, busy: session.sig.busy }); },
    readLimit: async (id) => h.ends[id] ?? null,
    lastUsage: () => h.usage, recent: async (q) => { h.queries.push(q); return { sessions: [], hints: [], guessed: [] }; },
    titleOf: (id) => `title of ${id}`, noticeOn: () => h.notice, halted: () => h.stop, programId: (session) => session.program ?? null,
    now: () => h.T,
    setTimer: (fn, ms) => { const timer = { fn, at: h.T + ms }; h.timers.push(timer); return timer; },
    clearTimer: (timer) => { h.timers = h.timers.filter((one) => one !== timer); },
  });
  h.plan.registerIpc({ handle: (name, fn) => h.heard.set(name, fn), on: (name, fn) => h.heard.set(name, fn) });
  h.add = (id, window = 1) => { h.map.set(id, { window, projectPath: '/p', sig: { busy: false } }); h.plan.signals(id, { live: true, busy: false }); };
  h.busy = (id, busy) => { const { sig } = h.map.get(id); sig.busy = busy; if (busy) sig.limit = null; h.plan.signals(id, { live: true, busy }); };
  /** To that moment, with everything that is due on the way. */
  h.goTo = async (at) => {
    for (;;) {
      await settle();
      const next = h.timers.filter((one) => one.at <= at).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      h.timers = h.timers.filter((one) => one !== next);
      h.T = Math.max(h.T, next.at);
      next.fn();
    }
    h.T = at;
  };
  h.read = (five, week = null) => {
    const bucket = (key, part) => ({ key, percent: part[0], resetsAtMs: part[1] });
    h.usage = { kind: 'ok', fetchedAtMs: h.T, buckets: [bucket('five_hour', five), ...(week ? [bucket('seven_day', week)] : [])] };
    h.plan.noteUsage(h.usage);
  };
  /** A turn that ends at a limit. */
  h.stopAt = async (id, untilMs, which = 'five') => {
    h.busy(id, true);
    h.T += 1000;
    h.ends[id] = { limit: { which, atMs: h.T, untilMs }, atMs: h.T };
    h.busy(id, false);
    await h.goTo(h.T + 500);
  };
  h.typed = () => h.sent.filter(([, channel]) => channel === 'plan-go-on').map(([to, , request, id, text]) => ({ to, request, id, text }));
  h.answer = (request, answer, window = 1) => { h.heard.get('plan-went-on')({ window }, request, answer); return settle(); };
  h.notSent = () => h.sent.filter(([, channel]) => channel === 'plan-use-not-sent').map((one) => one.slice(2));
  /** The same terminal under another id, as after /clear. */
  h.rekey = (from, to) => { const one = h.map.get(from); h.map.delete(from); h.map.set(to, one); h.plan.signals(from, null); h.plan.signals(to, { live: true, busy: false }); };
  h.row = (id) => h.plan.state().stopped.find((one) => one.sessionId === id);
  return h;
}

test('a turn that ends at a limit is seen once its transcript says so; another end is not looked at twice', async () => {
  const h = boot();
  h.add('a');
  h.busy('a', true);
  const began = h.T;
  h.ends.a = { limit: null, atMs: began - 5000 }; // the last line is not written yet
  h.busy('a', false);
  await h.goTo(h.T + 500);
  assert.equal(h.row('a'), undefined);
  h.ends.a = { limit: { which: 'five', atMs: h.T, untilMs: T0 + HOUR }, atMs: h.T };
  await h.goTo(h.T + 2500);
  assert.equal(h.row('a').untilMs, T0 + HOUR);

  h.busy('a', true);
  h.ends.a = { limit: null, atMs: h.T + 1 };
  h.busy('a', false);
  await h.goTo(h.T + 500);
  assert.equal(h.row('a'), undefined);
  assert.equal(h.timers.length, 0, 'nothing is waited for any more');
});

test('each session that was ticked gets the message once, a minute after its limit, one after the other', async () => {
  const h = boot();
  for (const id of ['a', 'b', 'c']) { h.add(id); await h.stopAt(id, T0 + HOUR); }
  h.plan.setWords('  go\non ');
  for (const id of ['a', 'b']) assert.deepEqual(h.plan.setGoOn(id, true), { ok: true });
  await h.goTo(T0 + HOUR + AFTER_MS - 1);
  assert.deepEqual(h.typed(), []);
  await h.goTo(T0 + HOUR + AFTER_MS + 300);
  assert.deepEqual(h.typed().map(({ to, id, text }) => [to, id, text]), [[1, 'a', 'go on']]);
  await h.goTo(h.T + 2000);
  assert.deepEqual(h.typed().map(({ id }) => id), ['a', 'b']);
  await h.answer(h.typed()[0].request, { ok: true });
  assert.equal(h.row('a').said.ok, true);
  await h.goTo(h.T + 24 * HOUR);
  assert.equal(h.typed().length, 2, 'never again');
});

test('one that was not typed says why, in the page and in a line', async () => {
  const h = boot();
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  await h.goTo(T0 + HOUR + 2 * MIN);
  const [{ request }] = h.typed();
  await h.answer(request, { ok: true }, 2); // a window that was not asked
  assert.equal(h.row('a').said, null);
  await h.answer(request, { ok: false, why: 'There is text at the prompt already.' });
  assert.equal(h.row('a').said.why, 'There is text at the prompt already.');
  assert.equal(h.row('a').goOn, false);
  assert.deepEqual(h.notSent(), [['title of a', 'There is text at the prompt already.', 0]]);
});

test('no window, the global stop, a window that gives no answer: nothing is typed, or not a second time', async () => {
  const h = boot();
  for (const id of ['a', 'b', 'c']) { h.add(id, id === 'a' ? null : 1); await h.stopAt(id, T0 + HOUR); h.plan.setGoOn(id, true); }
  await h.goTo(T0 + HOUR + AFTER_MS + 300);
  assert.match(h.row('a').said.why, /No window/);
  await h.goTo(h.T + 2000);
  h.stop = 'by hand';
  await h.goTo(h.T + 2000);
  assert.deepEqual(h.typed().map(({ id }) => id), ['b']);
  assert.match(h.row('c').said.why, /stopped: by hand/);
  await h.goTo(h.T + 10 * MIN);
  assert.match(h.row('b').said.why, /did not answer/);
  assert.equal(h.typed().length, 1);
});

test('the user went on by hand, or took the tick off: no message', async () => {
  const h = boot();
  for (const id of ['a', 'b']) { h.add(id); await h.stopAt(id, T0 + HOUR); h.plan.setGoOn(id, true); }
  h.busy('a', true);
  h.plan.setGoOn('b', false);
  await h.goTo(T0 + 2 * HOUR);
  assert.deepEqual(h.typed(), []);
  assert.equal(h.plan.setGoOn('a', true).ok, false);
});

test('another conversation in the same terminal gets nothing, and has stopped at no limit', async () => {
  const h = boot();
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  h.rekey('a', 'b');
  assert.equal(h.row('b'), undefined);
  assert.equal(h.plan.waiting(), 0);
  await h.goTo(T0 + 2 * HOUR);
  assert.deepEqual(h.typed(), []);
});

test('a /clear that only the program knows of yet: nothing is typed', async () => {
  const h = boot();
  h.add('a');
  h.map.get('a').program = 'a';
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  h.map.get('a').program = 'new';
  await h.goTo(T0 + 2 * HOUR);
  assert.deepEqual(h.typed(), []);
  assert.match(h.row('a').said.why, /another conversation/);
});

test('a session that was moved to another window loses its tick, and that is said at once', async () => {
  const h = boot();
  h.add('a');
  h.add('b');
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  h.map.get('a').window = 2;
  h.busy('b', true); // any news of any session
  assert.equal(h.row('a').goOn, false);
  assert.match(h.notSent()[0][1], /moved to another window/);
  await h.goTo(T0 + 2 * HOUR);
  assert.deepEqual(h.typed(), []);
  // Without any news in between it is seen when the time has come.
  const quiet = boot();
  quiet.add('a');
  await quiet.stopAt('a', T0 + HOUR);
  quiet.plan.setGoOn('a', true);
  quiet.map.get('a').window = 2;
  await quiet.goTo(T0 + 2 * HOUR);
  assert.deepEqual(quiet.typed(), []);
  assert.equal(quiet.notSent().length, 1);
});

test('a limit that moved while the message waited for its turn: it waits on', async () => {
  const h = boot();
  for (const id of ['a', 'b']) { h.add(id); await h.stopAt(id, T0 + HOUR); h.plan.setGoOn(id, true); }
  await h.goTo(T0 + HOUR + AFTER_MS + 300);
  h.read([5, T0 + 6 * HOUR], [100, T0 + 30 * HOUR]);
  await h.goTo(T0 + 2 * HOUR);
  assert.deepEqual(h.typed().map(({ id }) => id), ['a']);
  assert.equal(h.row('b').goOn, true);
  await h.goTo(T0 + 31 * HOUR);
  assert.deepEqual(h.typed().map(({ id }) => id), ['a', 'b']);
});

test('the message about the limit before is not taken for the end of this turn', async () => {
  const h = boot();
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  h.T = T0 + 2 * HOUR;
  h.busy('a', true);
  h.T += 1000;
  h.busy('a', false); // the last line of the transcript is still the old one
  await h.goTo(h.T + 500);
  assert.equal(h.row('a'), undefined);
  h.ends.a = { limit: { which: 'week', atMs: h.T, untilMs: T0 + 50 * HOUR }, atMs: h.T };
  await h.goTo(h.T + 2500);
  assert.equal(h.row('a').untilMs, T0 + 50 * HOUR);
});

test('the request ends when main gives up on it', async () => {
  const h = boot();
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  await h.goTo(T0 + HOUR + AFTER_MS + 300);
  assert.match(h.plan.setGoOn('a', true).error, /on its way/, 'not a second one next to it');
  const until = h.sent.find(([, channel]) => channel === 'plan-go-on')[5];
  await h.goTo(until - 1);
  assert.equal(h.row('a').said, null);
  await h.goTo(until);
  assert.match(h.row('a').said.why, /did not answer/);
  assert.equal(h.plan.setGoOn('a', true).ok, true);
});

test('what was ticked when the app was closed is said once, and not ticked', async () => {
  const h = boot();
  for (const id of ['a', 'b', 'c']) { h.add(id); await h.stopAt(id, T0 + HOUR); }
  h.plan.setGoOn('a', true);
  h.plan.setGoOn('b', true);
  h.plan.shutdown();
  const next = boot({ saved: h.saved });
  next.add('a');
  assert.equal(next.plan.waiting(), 0);
  next.plan.noteUsage({ kind: 'unknown' }); // a window is there and asks
  next.read([5, T0 + 5 * HOUR]);
  assert.equal(next.notSent().length, 1);
  assert.equal(next.notSent()[0][0], 'title of a');
  assert.equal(next.notSent()[0][2], 1, 'one more');
  assert.match(next.notSent()[0][1], /closed/);
  await next.goTo(T0 + 3 * HOUR);
  assert.deepEqual(next.typed(), []);
  const third = boot({ saved: next.saved });
  third.plan.noteUsage({ kind: 'unknown' });
  assert.deepEqual(third.notSent(), []);
});

test('a timer that comes late after sleep gives the network its moment first, whoever is first', async () => {
  const h = boot();
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  h.T = T0 + 5 * HOUR; // the old timer comes now
  await h.goTo(h.T + 5000);
  h.read([3, T0 + 9 * HOUR]); // a reading does not hurry it
  await h.goTo(h.T + 5000);
  assert.deepEqual(h.typed(), []);
  h.plan.wake();
  await h.goTo(h.T + 16000);
  assert.equal(h.typed().length, 1);
});

test('a clock set back or forward: once, and not before the time it shows', async () => {
  const h = boot();
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  const shift = (ms) => { h.T += ms; for (const timer of h.timers) timer.at += ms; };
  shift(-30 * MIN);
  await h.goTo(T0 + HOUR);
  assert.deepEqual(h.typed(), []);
  await h.goTo(T0 + HOUR + 2 * MIN);
  assert.equal(h.typed().length, 1);
  shift(-HOUR);
  await h.goTo(T0 + 3 * HOUR);
  assert.equal(h.typed().length, 1);
});

test('a computer that slept past the time sends when it wakes', async () => {
  const h = boot();
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  h.plan.setGoOn('a', true);
  h.T = T0 + 5 * HOUR; // no timer ran
  h.plan.wake();
  h.timers = h.timers.slice(-1); // only this one runs
  await h.goTo(h.T + 16000);
  assert.equal(h.typed().length, 1);
  await h.goTo(h.T + HOUR);
  assert.equal(h.typed().length, 1);
});

test('the time: the exact one of the service, and the later one when the week is used up too', async () => {
  const h = boot();
  h.add('a');
  h.read([100, T0 + HOUR + 1234], [80, T0 + 50 * HOUR]);
  await h.stopAt('a', T0 + HOUR);
  assert.equal(h.row('a').untilMs, T0 + HOUR + 1234);
  h.plan.setGoOn('a', true);
  h.T += 5 * MIN;
  h.read([100, T0 + HOUR + 1234], [100, T0 + 50 * HOUR]);
  assert.equal(h.row('a').untilMs, T0 + 50 * HOUR);
  await h.goTo(T0 + 10 * HOUR);
  assert.deepEqual(h.typed(), []);
  await h.goTo(T0 + 51 * HOUR);
  assert.equal(h.typed().length, 1);
});

test('without a time in the message only a limit that is used up gives one; a new span does not move it', async () => {
  const h = boot();
  h.add('a');
  h.read([40, T0 + HOUR]);
  await h.stopAt('a', null, 'other');
  assert.equal(h.row('a').untilMs, null);
  assert.equal(h.plan.setGoOn('a', true).ok, false);
  h.T += MIN;
  h.read([100, T0 + HOUR]);
  assert.equal(h.row('a').untilMs, T0 + HOUR);
  await h.goTo(T0 + 2 * HOUR);
  h.read([3, T0 + 6 * HOUR]);
  assert.equal(h.row('a').untilMs, T0 + HOUR);
});

test('the rows hear when a limit is over, once', async () => {
  const h = boot();
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  const before = h.limits.length;
  await h.goTo(T0 + 3 * HOUR);
  assert.equal(h.limits.length, before + 1);
});

test('the note: once for a span, to the window in front, only when the limit is met more than 45 minutes early', async () => {
  const h = boot();
  const early = () => h.sent.filter(([, channel]) => channel === 'plan-use-early');
  const pace = (from, step, resetsAtMs, n = 7) => { for (let i = 0; i < n; i++) { h.read([from + i * step, resetsAtMs]); h.T += 5 * MIN; } };
  pace(40, 1, T0 + 5 * HOUR); // 6 in 30 minutes, 54 left: 4.5 hours from then, that is after the end
  assert.equal(early().length, 0);
  h.T = T0 + 6 * HOUR;
  pace(40, 4, T0 + 11 * HOUR);
  assert.equal(early().length, 1);
  assert.equal(early()[0][0], 2);
  assert.equal(early()[0][2].key, 'five');
  const again = boot({ saved: h.saved }); // the app started again
  again.T = h.T;
  again.read([70, T0 + 11 * HOUR]);
  assert.equal(again.sent.filter(([, channel]) => channel === 'plan-use-early').length, 0);
  const off = boot({ notice: false });
  for (let i = 0; i < 7; i++) { off.read([40 + i * 4, T0 + 5 * HOUR]); off.T += 5 * MIN; }
  assert.equal(off.sent.filter(([, channel]) => channel === 'plan-use-early').length, 0);
});

test('one that is opened again while a limit is used up is found; an old limit is not', async () => {
  const h = boot();
  h.read([100, T0 + HOUR]);
  h.ends.a = { limit: { which: 'five', atMs: T0 - HOUR, untilMs: T0 + HOUR }, atMs: T0 - HOUR };
  h.ends.b = { limit: { which: 'five', atMs: T0 - 30 * HOUR, untilMs: T0 - 26 * HOUR }, atMs: T0 - 30 * HOUR };
  h.add('a');
  h.add('b');
  await h.goTo(T0 + 3000);
  assert.ok(h.row('a'));
  assert.equal(h.row('b'), undefined);
});

test('who used it is asked for the span the limit counts, else for the last hours', async () => {
  const h = boot();
  assert.equal((await h.plan.used('five')).exact, false);
  assert.deepEqual(h.queries.pop(), { fromMs: T0 - 5 * HOUR, toMs: T0 });
  h.read([10, T0 + HOUR], [10, T0 + 24 * HOUR]);
  assert.equal((await h.plan.used('five')).exact, true);
  assert.deepEqual(h.queries.pop(), { fromMs: T0 - 4 * HOUR, toMs: T0 });
  await h.plan.used('week');
  assert.deepEqual(h.queries.pop(), { fromMs: T0 - 6 * 24 * HOUR, toMs: T0 });
});

test('hidden hints stay hidden over a restart and can be brought back', () => {
  const h = boot();
  h.plan.hideHint('cache');
  h.plan.hideHint('nonsense');
  const next = boot({ saved: h.saved });
  assert.deepEqual(next.plan.state().hintsOff, ['cache']);
  next.plan.hideHint(null);
  assert.deepEqual(next.plan.state().hintsOff, []);
});

test('a fault here does not reach the usage in the status bar or the signals', () => {
  const h = boot();
  h.windows = null;
  assert.doesNotThrow(() => { for (let i = 0; i < 7; i++) { h.read([40 + i * 4, T0 + 5 * HOUR]); h.T += 5 * MIN; } });
  h.map = null;
  assert.doesNotThrow(() => h.plan.signals('a', null));
});

test('the words of the page', () => {
  assert.equal(paceText(null, T0), '');
  assert.match(paceText({ kind: 'lasts' }, T0), /^Lasts, at the pace/);
  assert.match(paceText({ kind: 'until', atMs: T0 + 92 * MIN }, T0), /^Lasts until about .*30/);
  assert.equal(percent(0.004), '<1%');
  assert.match(hintText({ kind: 'context', tokens: 412345, share: 0.18 }, 'Fix it').text, /“Fix it” has 412,000 tokens .* 18% of what was used here/);
  assert.match(hintText({ kind: 'agents', agents: 12, model: 'Opus 5.5', share: 0.2 }, '').text, /^12 agents .* Opus 5\.5/);
  assert.match(goOnText([], 'continue', T0), /^Tick/);
  assert.match(goOnText([{ dueMs: T0 + MIN }, { dueMs: T0 + HOUR }], 'continue', T0), /^2 sessions get “continue” from /);
});

test('a long query is asked for less often', () => {
  assert.deepEqual([0, 80, 2300, 60000].map(againAfter), [10000, 10000, 69000, 5 * MIN]);
});

test('the line breaks where the limit began anew and where readings are missing', () => {
  const at = (minutes, value, resetsAtMs = T0) => ({ atMs: T0 + minutes * MIN, five: { percent: value, resetsAtMs }, week: null });
  const lines = linesOf([at(-120, 90), at(-60, 10), at(-55, 20), at(-50, 95), at(-45, 1, T0 + 5 * HOUR)], 'five', T0 - 100 * MIN, T0);
  assert.deepEqual(lines.map((line) => line.map((one) => one.percent)), [[10, 20, 95], [1]]);
  assert.deepEqual([lines[0][0].x, lines[0][0].y], [0.4, 0.9]);
});

test('the row of a session that stopped says so while it rests, also under a menu, and not while it works', () => {
  const shown = (signals) => { const st = sessionStateOf({ signals: { live: true, ...signals }, alive: true, responseReady: false, nowMs: T0 }); return [pillFor(st)?.text || '', stateText(st)]; };
  assert.match(shown({ limit: { untilMs: T0 + HOUR } })[0], /^limit until /);
  assert.match(shown({ limit: { untilMs: T0 + HOUR }, needsYou: true })[1], /^Needs you · stopped, limit until /);
  assert.deepEqual(shown({ limit: { untilMs: T0 } }), ['limit over', 'Idle · stopped, limit over']);
  assert.equal(shown({ limit: { untilMs: null } })[0], 'limit reached');
  assert.equal(shown({ limit: { untilMs: T0 + HOUR }, busy: true, busySinceMs: T0 })[0], '');
});
