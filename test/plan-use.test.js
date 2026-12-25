'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { AFTER_MS } = require('../plan-use');
const { boot, T0 } = require('../test-support/plan-use-boot');
const { againAfter, paceText, aheadChip, hintText, goOnText, allTick, linesOf, percent } = require('../public/plan-use');
const { sessionStateOf, pillFor, stateText, limitText } = require('../public/session-state');

const MIN = 60000;
const HOUR = 60 * MIN;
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

test('a turn that the service ended for another reason is told too, once, and only when it was watched', async () => {
  const h = boot();
  h.add('a');
  h.ends.a = { limit: null, atMs: h.T, failed: 'API Error: 500' };
  await h.goTo(h.T + 5000);
  assert.equal(h.failed, undefined, 'one from before is not told');
  h.busy('a', true);
  h.ends.a = { limit: null, atMs: h.T, failed: 'API Error: 529 Overloaded' };
  h.busy('a', false);
  await h.goTo(h.T + 5000);
  assert.deepEqual(h.failed, [['a', 'API Error: 529 Overloaded']]);
  assert.equal(h.row('a'), undefined, 'it is at no limit');
});

test('a turn that failed while the app was closed is told at the return, and at once', async () => {
  const h = boot();
  for (const id of ['failed', 'fine', 'works', 'limit']) h.add(id);
  h.ends = { failed: { limit: null, atMs: h.T - HOUR, failed: 'API Error: 500' }, fine: { limit: null, atMs: h.T - HOUR }, works: { limit: null, atMs: h.T - HOUR, failed: 'API Error: 500' },
    limit: { limit: { which: 'five', atMs: h.T - 9 * HOUR, untilMs: h.T - 6 * HOUR }, atMs: h.T - 9 * HOUR } };
  h.busy('works', true);
  h.plan.cameBack(['failed', 'fine', 'works', 'limit', 'gone']);
  await h.goTo(h.T + 1);
  assert.deepEqual(h.failed, [['failed', 'API Error: 500']]);
  assert.deepEqual(h.limits, [], 'a limit is seen to elsewhere');
});

test('one tick stands for all sessions that can have one, from three on', () => {
  const stopped = [{ sessionId: 'a', untilMs: 1, goOn: true }, { sessionId: 'b', untilMs: 1, goOn: false }, { sessionId: 'c', untilMs: 1, goOn: false }, { sessionId: 'd', untilMs: null, goOn: false }];
  assert.equal(allTick(stopped.slice(1)), null, 'two of these can have a tick');
  const all = allTick(stopped);
  assert.deepEqual([all.checked, all.some], [false, true]);
  assert.deepEqual([true, false].map((on) => all.change(on).map((one) => one.sessionId)), [['b', 'c'], ['a']]);
  assert.equal(allTick(stopped.map((one) => ({ ...one, goOn: one.untilMs !== null }))).checked, true);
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
  await h.answer(h.typed()[0].request, { ok: true });
  assert.equal(h.row('a').said.ok, true);
  await h.goTo(h.T + 10000);
  assert.equal(h.typed().length, 1, 'the second one waits until the first one works');
  h.busy('a', true);
  await h.goTo(h.T + 24000);
  assert.deepEqual(h.typed().map(({ id }) => id), ['a', 'b']);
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
  await h.goTo(h.T + 3000);
  h.stop = 'by hand';
  assert.deepEqual(h.typed().map(({ id }) => id), ['b']);
  await h.goTo(h.T + 10 * MIN);
  assert.match(h.row('b').said.why, /did not answer/);
  assert.match(h.row('c').said.why, /stopped: by hand/);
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

test('one whose work goes on in a new session is not told to go on as well, until it meets another limit', async () => {
  const h = boot({ auto: true });
  h.add('a');
  await h.stopAt('a', T0 + HOUR);
  assert.equal(h.row('a').goOn, true, 'by the setting');
  h.plan.handedOn('a');
  h.plan.handedOn('nobody');
  assert.equal(h.row('a').goOn, false);
  h.read([100, T0 + HOUR]); // the setting looks again with each reading
  assert.equal(h.row('a').goOn, false);
  await h.goTo(T0 + 2 * HOUR);
  assert.deepEqual(h.typed(), []);
  assert.equal(h.heard.get('after-limit')(), null, 'and the notice does not offer it');
  await h.stopAt('a', T0 + 4 * HOUR); // used again since
  assert.equal(h.row('a').goOn, true);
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

test('today begins at midnight here, and the first answer of a new day is short', async () => {
  const h = boot();
  const midnight = new Date(T0).setHours(0, 0, 0, 0);
  assert.equal((await h.plan.used('today')).exact, true);
  assert.deepEqual(h.queries.pop(), { fromMs: midnight, toMs: T0 });
  h.T = midnight;
  await h.plan.used('today');
  assert.deepEqual(h.queries.pop(), { fromMs: midnight, toMs: midnight });
});

test('a reading that fails says why once, and the last numbers stay with their time', () => {
  const h = boot();
  h.read([40, T0 + HOUR]);
  h.sent = [];
  h.T += 5 * MIN;
  const told = () => h.sent.filter(([, channel]) => channel === 'plan-use-changed').length;
  h.plan.noteUsage({ kind: 'unknown', reason: 'network' });
  h.plan.noteUsage({ kind: 'unknown', reason: 'network' });
  assert.equal(told(), 1);
  let state = h.plan.state();
  assert.deepEqual([state.problem, state.asOfMs, state.limits[0].percent], ['network', T0, 40]);
  h.plan.noteUsage({ kind: 'ok', fetchedAtMs: h.T, buckets: [{ key: 'new_shape', percent: 3, resetsAtMs: null }] });
  assert.equal(h.plan.state().problem, 'no_five_hour', 'an answer without a limit that can be read');
  h.read([41, T0 + HOUR]);
  state = h.plan.state();
  assert.deepEqual([state.problem, state.limits[0].percent], [null, 41]);
});

test('the status bar says the time of the limit that ends the work first, and nothing when they last', () => {
  const rising = (step, weekStep = 0) => {
    const h = boot();
    for (let i = 0; i < 7; i++) { if (i) h.T += 5 * MIN; h.read([50 + i * step, T0 + 5 * HOUR], [60 + i * weekStep, T0 + 100 * HOUR]); }
    return h.plan.ahead();
  };
  assert.equal(rising(0), null);
  assert.equal(boot().plan.ahead(), null);
  const five = rising(2);
  assert.deepEqual([five.name, five.kind, five.atMs], ['Five hours', 'until', T0 + 30 * MIN + 95 * MIN]);
  assert.equal(rising(2, 4).name, 'Week');
  assert.match(aheadChip(five, T0).text, /^5h full at /);
  const h = boot();
  h.read([100, T0 + HOUR], [100, T0 + 30 * HOUR]);
  assert.deepEqual([h.plan.ahead().name, h.plan.ahead().resetsAtMs], ['Week', T0 + 30 * HOUR], 'the one that keeps waiting longest');
  assert.match(aheadChip(h.plan.ahead(), T0).text, /^Week again at /);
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
  assert.equal(paceText({ kind: 'lasts', spanMs: HOUR }, T0), 'At the pace of the last hour: lasts until then.');
  assert.match(paceText({ kind: 'until', atMs: T0 + 92 * MIN, spanMs: 21 * MIN }, T0), /^At the pace of the last 20 minutes: full at about .*30/);
  assert.equal(paceText({ kind: 'lasts', percent: 80, isWhole: true }, T0), 'At the pace since it began: about 80% used by then.');
  assert.match(paceText({ kind: 'until', atMs: T0 + 50 * HOUR, isWhole: true }, T0), /^At the pace since it began: full around [A-Z][a-z]+/);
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

test('in the evening a limit that ends in the night says its time without a day, and a later one with it', () => {
  const now = new Date(2026, 11, 22, 23, 40).getTime();
  const text = (untilMs, more) => limitText({ untilMs, ...more }, now);
  const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  assert.equal(text(now + HOUR), `limit until ${clock(now + HOUR)}`);
  assert.equal(text(now + HOUR, { goOn: true }), `goes on ${clock(now + HOUR)}`);
  assert.equal(text(now + 11 * HOUR), `limit until ${clock(now + 11 * HOUR)}`);
  assert.match(text(now + 13 * HOUR), /^limit until tomorrow /, 'twelve hours on, the same time by the clock could be meant');
  assert.match(text(now + 72 * HOUR), /^limit until \p{L}/u);
});

test('a tick stays when the session only changed its model or effort, and goes with a turn', async () => {
  const h = boot();
  for (const id of ['a', 'b']) { h.add(id); await h.stopAt(id, T0 + HOUR); h.plan.setGoOn(id, true); }
  h.busy('a', true); // /effort: busy for a moment, and the transcript still ends at that limit
  h.T += 1000;
  h.busy('a', false);
  await h.goTo(h.T + 3000);
  assert.deepEqual([h.row('a').goOn, h.row('a').untilMs], [true, T0 + HOUR]);
  await h.stopAt('b', T0 + 2 * HOUR); // a turn of the user, which met another one
  assert.equal(h.row('b').goOn, false);
  await h.goTo(T0 + HOUR + 2 * MIN);
  assert.deepEqual(h.typed().map(({ id }) => id), ['a']);
});

/** What a turn of this session ends with, just now. */
const endsAt = (h, id, untilMs) => { h.T += 1000; h.ends[id] = { limit: { which: 'five', atMs: h.T, untilMs }, atMs: h.T }; h.T += 1; };
const failsWith = (h, id, failed) => { h.T += 1000; h.ends[id] = { limit: null, atMs: h.T, failed }; h.T += 1; };

test('a limit is seen when the turn ends, though a workflow runs on, and it goes on by itself in time', async () => {
  const h = boot({ auto: true });
  h.add('a');
  h.turn('a', 'runs');
  endsAt(h, 'a', T0 + HOUR);
  h.turn('a', 'over');
  await h.goTo(h.T + 500);
  assert.deepEqual([h.row('a')?.untilMs, h.row('a')?.goOn], [T0 + HOUR, true]);
  const told = h.limits.length;
  for (let i = 0; i < 5; i++) { h.plan.signals('a', { live: true, busy: true, turnOverMs: h.map.get('a').sig.turnOverMs }); await h.goTo(h.T + MIN); }
  assert.equal(h.limits.length, told, 'the workflow says something all the time, and nothing is looked for again');
  await h.goTo(T0 + HOUR + AFTER_MS + 300);
  assert.deepEqual(h.typed().map(({ id }) => id), ['a']);
  await h.answer(h.typed()[0].request, { ok: true });
  h.turn('a', 'unsure');
  h.turn('a', 'runs');
  await h.goTo(h.T + MIN);
  h.ends.a = { limit: null, atMs: h.T };
  h.T += 1;
  h.turn('a', 'over');
  await h.goTo(h.T + MIN);
  h.busy('a', false); // the workflow ends, and no turn began
  await h.goTo(h.T + HOUR);
  assert.deepEqual([h.typed().length, h.row('a'), h.notSent()], [1, undefined, []]);
});

test('while a workflow runs one turn after the other can meet the limit: each time one tick, and one message', async () => {
  const h = boot({ auto: true });
  h.add('a');
  h.turn('a', 'runs');
  for (let i = 0; i < 3; i++) {
    endsAt(h, 'a', T0 + HOUR);
    h.turn('a', 'over');
    await h.goTo(h.T + MIN);
    assert.equal(h.row('a')?.goOn, true, `turn ${i}`);
    // The next one begins by itself. Its beginning and its end can be read in one go.
    if (i) h.turn('a', 'runs'); else { h.map.get('a').sig.limit = null; }
  }
  endsAt(h, 'a', T0 + HOUR);
  h.turn('a', 'over');
  await h.goTo(h.T + MIN);
  h.busy('a', false);
  await h.goTo(T0 + 3 * HOUR);
  assert.equal(h.typed().length, 1);
});

test('a turn that failed is told at its end, once for each, while a workflow runs on', async () => {
  const h = boot();
  h.add('a');
  h.turn('a', 'runs');
  failsWith(h, 'a', 'API Error: 529 Overloaded');
  h.turn('a', 'over');
  await h.goTo(h.T + 500);
  assert.deepEqual(h.failed, [['a', 'API Error: 529 Overloaded']]);
  h.busy('a', false);
  await h.goTo(h.T + 5 * MIN);
  assert.equal(h.failed.length, 1, 'the end of the workflow is the end of no turn');
  h.turn('a', 'runs');
  failsWith(h, 'a', 'API Error: 500');
  h.turn('a', 'over');
  await h.goTo(h.T + 5 * MIN);
  assert.deepEqual(h.failed.slice(1), [['a', 'API Error: 500']]);
});

test('one that failed while the app was closed is told, too, when only its workflow runs', async () => {
  const h = boot();
  h.add('a');
  h.ends.a = { limit: null, atMs: h.T - HOUR, failed: 'API Error: 500' };
  h.turn('a', 'runs'); // so it looks until its transcript is read
  h.plan.cameBack(['a']);
  await h.goTo(h.T + MIN);
  assert.equal(h.failed, undefined);
  h.turn('a', 'over');
  await h.goTo(h.T + 5 * MIN);
  assert.deepEqual(h.failed, [['a', 'API Error: 500']]);
});

test('in doubt whether a turn runs nothing is typed, and the notice has it; an Enter alone proves nothing for the others', async () => {
  const h = boot();
  for (const id of ['a', 'b']) {
    h.add(id);
    h.turn(id, 'runs');
    endsAt(h, id, T0 + HOUR);
    h.turn(id, 'over');
    await h.goTo(h.T + 500);
    h.plan.setGoOn(id, true);
  }
  h.turn('a', 'unsure');
  await h.goTo(T0 + HOUR + AFTER_MS + 10000);
  assert.deepEqual([h.typed().map(({ id }) => id), h.notSent()], [['b'], []]);
  assert.deepEqual(h.heard.get('after-limit')(), { kind: 'over', count: 1 }, 'a can still be sent by hand');

  const two = boot();
  for (const id of ['a', 'b']) { two.add(id); two.turn(id, 'runs'); endsAt(two, id, T0 + HOUR); two.turn(id, 'over'); await two.goTo(two.T + 500); two.plan.setGoOn(id, true); }
  await two.goTo(T0 + HOUR + AFTER_MS + 300);
  await two.answer(two.typed()[0].request, { ok: true });
  two.turn('a', 'unsure');
  await two.goTo(two.T + 30000);
  assert.equal(two.typed().length, 1, 'nothing shows yet that the limit is over');
  two.turn('a', 'runs');
  await two.goTo(two.T + 25000);
  assert.equal(two.typed().length, 2);
});

test('without a workflow the others go on as soon as the first one says that it works, before its transcript shows it', async () => {
  const h = boot();
  for (const id of ['a', 'b']) { h.add(id); await h.stopAt(id, T0 + HOUR); h.plan.setGoOn(id, true); }
  await h.goTo(T0 + HOUR + AFTER_MS + 300);
  await h.answer(h.typed()[0].request, { ok: true });
  h.turn('a', 'unsure'); // it says "busy" after the end that the transcript has
  await h.goTo(h.T + 25000);
  assert.deepEqual(h.typed().map(({ id }) => id), ['a', 'b']);
});

test('a limit that a session met counts until its time, unless the service says since then that there is room', async () => {
  for (const [five, isUp] of [[100, true], [3, false]]) {
    const h = boot();
    h.read([99, T0 + HOUR], [60, T0 + 50 * HOUR]);
    h.add('a');
    await h.stopAt('a', T0 + HOUR);
    assert.equal(h.plan.isUsedUp('claude-haiku-5-5'), true, 'the session was told so');
    await h.goTo(h.T + 60_000);
    h.read([five, T0 + HOUR], [60, T0 + 50 * HOUR]);
    assert.equal(h.plan.isUsedUp('claude-haiku-5-5'), isUp);
    await h.goTo(T0 + HOUR + 1000);
    assert.equal(h.plan.isUsedUp('claude-haiku-5-5'), false);
  }
});

test('used up for every model are the two limits everybody has; that of one model is told with the session', async () => {
  const h = boot();
  h.read([40, T0 + HOUR], [60, T0 + 50 * HOUR]);
  assert.equal(h.plan.isUsedUp(), false);
  h.add('a');
  h.busy('a', true);
  h.ends.a = { limit: { which: 'other', atMs: h.T, untilMs: T0 + HOUR, isOfModel: true }, atMs: h.T };
  h.busy('a', false);
  await h.goTo(h.T + 2500);
  assert.equal(h.map.get('a').sig.limit.isOfModel, true);
  assert.equal(h.plan.isUsedUp(), false);
  h.read([100, T0 + HOUR], [60, T0 + 50 * HOUR]);
  assert.equal(h.plan.isUsedUp(), true);
});
