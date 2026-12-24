'use strict';
// What happens when a limit of the plan is over: the notice, "Continue all", the
// setting that lets sessions go on by themselves, and that one is sent first
// (plan-use.js, go-on-queue.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { AFTER_MS } = require('../plan-use');
const { boot, T0 } = require('../test-support/plan-use-boot');
const { sessionStateOf, pillFor, stateText } = require('../public/session-state');

const MIN = 60000;
const HOUR = 60 * MIN;
const OVER = T0 + HOUR + AFTER_MS + 300;

const noticeOf = (h) => h.heard.get('after-limit')();
const goAll = (h, ids = null) => h.heard.get('after-limit-continue')({}, ids);
const ids = (h) => h.typed().map(({ id }) => id);
/** Answers the newest request as its window does, and the session begins to work. */
async function goesOn(h, works = true) {
  await h.goTo(h.T); // its transcript is looked at first
  const { request, to, id } = h.typed().at(-1);
  await h.answer(request, { ok: true }, to);
  if (works) h.busy(id, true);
}
async function stopped(names, options, untilMs = T0 + HOUR) {
  const h = boot(options);
  for (const name of names) { h.add(name); await h.stopAt(name, untilMs); }
  return h;
}

test('the notice comes once the limit is over, in every window, and goes when it was dismissed', async () => {
  const h = await stopped(['a', 'b', 'c']);
  await h.goTo(T0 + HOUR + AFTER_MS - 1000);
  assert.equal(noticeOf(h), null);
  await h.goTo(OVER);
  assert.deepEqual(h.sent.filter(([, channel]) => channel === 'after-limit').at(-1), ['all', 'after-limit', { kind: 'over', count: 3 }]);
  assert.deepEqual(h.typed(), [], 'the setting is off');
  h.busy('a', true); // by hand
  assert.deepEqual(noticeOf(h), { kind: 'over', count: 2 });
  h.heard.get('after-limit-dismiss')();
  assert.equal(noticeOf(h), null);
  await h.goTo(T0 + 5 * HOUR);
  assert.equal(noticeOf(h), null);
});

test('"Continue all" sends one first, and the others a few seconds apart once it works', async () => {
  const h = await stopped(['a', 'b', 'c']);
  await h.goTo(OVER);
  assert.deepEqual(goAll(h), { ok: true, count: 3 });
  assert.equal(goAll(h).ok, false, 'a second click, or one in another window');
  assert.equal(noticeOf(h), null);
  assert.equal(h.row('b').goOn, true);
  await goesOn(h, false);
  await h.goTo(h.T + 5000);
  assert.deepEqual(ids(h), ['a']);
  h.busy('a', true);
  await h.goTo(h.T + 15000);
  assert.deepEqual(ids(h), ['a'], 'a session that meets the limit works for a moment too');
  await h.goTo(h.T + 9000);
  assert.deepEqual(ids(h), ['a', 'b']);
  await goesOn(h);
  await h.goTo(h.T + 2000);
  assert.deepEqual(ids(h), ['a', 'b']);
  await h.goTo(h.T + 1500);
  assert.deepEqual(ids(h), ['a', 'b', 'c']);
});

test('a short turn that ends well counts as work', async () => {
  const h = await stopped(['a', 'b']);
  await h.goTo(OVER);
  goAll(h);
  await goesOn(h);
  h.T += 1000;
  h.ends.a = { limit: null, atMs: h.T };
  h.busy('a', false);
  await h.goTo(h.T + 4000);
  assert.deepEqual(ids(h), ['a', 'b']);
});

test('the first one meets a limit again: the others get nothing, and it is said until when', async () => {
  const h = await stopped(['a', 'b', 'c']);
  await h.goTo(OVER);
  goAll(h);
  await goesOn(h);
  await h.stopAt('a', T0 + 40 * HOUR, 'week');
  await h.goTo(h.T + 5 * MIN);
  assert.deepEqual(ids(h), ['a']);
  assert.deepEqual(noticeOf(h), { kind: 'again', untilMs: T0 + 40 * HOUR, count: 2, goOn: 0 });
  assert.equal(h.row('b').untilMs, T0 + 40 * HOUR);
  assert.equal(h.row('b').goOn, false, 'the user said now, not then');
  await h.goTo(T0 + 40 * HOUR + AFTER_MS + 300);
  assert.deepEqual(noticeOf(h), { kind: 'over', count: 3 });
  assert.deepEqual(ids(h), ['a']);
});

test('"met again" goes when it holds for no session any more, and never hides that a later limit is over', async () => {
  const h = await stopped(['a']);
  await h.goTo(OVER);
  goAll(h);
  await goesOn(h);
  await h.stopAt('a', T0 + 40 * HOUR, 'week');
  assert.equal(noticeOf(h).kind, 'again');
  const other = h.T;
  h.add('b');
  await h.stopAt('b', other + 5 * MIN);
  assert.equal(noticeOf(h).kind, 'again');
  await h.goTo(other + 5 * MIN + AFTER_MS + 300);
  assert.deepEqual(noticeOf(h), { kind: 'over', count: 1 });
  h.busy('b', true);
  assert.equal(noticeOf(h).kind, 'again');
  h.busy('a', true); // the user went on by hand
  assert.equal(noticeOf(h), null);
});

test('one that is refused is no proof: the next one is the first', async () => {
  const h = await stopped(['a', 'b', 'c']);
  await h.goTo(OVER);
  goAll(h);
  await h.goTo(h.T);
  await h.answer(h.typed()[0].request, { ok: false, why: 'There is text at the prompt already.' });
  await h.goTo(h.T + 4000);
  assert.deepEqual(ids(h), ['a', 'b']);
  await goesOn(h, false); // it never begins
  await h.goTo(h.T + 50000);
  assert.deepEqual(ids(h), ['a', 'b']);
  await h.goTo(h.T + 14000);
  assert.deepEqual(ids(h), ['a', 'b', 'c']);
  assert.equal(noticeOf(h), null, 'what was tried is not offered again');
});

test('the setting: every session goes on by itself, in whichever window it is, and the row says so', async () => {
  const h = await stopped(['a', 'b'], { auto: true });
  assert.equal(h.map.get('a').sig.limit.goOn, true);
  h.map.get('a').window = 2;
  await h.goTo(OVER);
  assert.equal(noticeOf(h), null);
  assert.deepEqual(h.typed().map(({ to, id }) => [to, id]), [[2, 'a']]);
  await goesOn(h);
  await h.goTo(h.T + 25000);
  assert.deepEqual(ids(h), ['a', 'b']);
});

test('taken back by hand it stays taken back; the notice has it then', async () => {
  const h = await stopped(['a', 'b'], { auto: true });
  h.plan.setGoOn('a', false);
  assert.equal(h.map.get('a').sig.limit.goOn, false);
  h.read([100, T0 + HOUR]); // the same limit
  assert.equal(h.row('a').goOn, false);
  await h.goTo(OVER);
  assert.deepEqual(ids(h), ['b']);
  assert.deepEqual(noticeOf(h), { kind: 'over', count: 1 });
});

test('the setting is turned on and off while sessions wait', async () => {
  const h = await stopped(['a', 'b']);
  h.plan.setGoOn('a', true);
  h.auto = true;
  h.plan.settingsSaved({ goOnAfterLimit: true });
  assert.deepEqual([h.row('a').goOn, h.row('b').goOn], [true, true]);
  h.auto = false;
  h.plan.settingsSaved({ goOnAfterLimit: false });
  assert.deepEqual([h.row('a').goOn, h.row('b').goOn], [true, false], 'the tick of the user stays');
});

test('a week that is used up too: the ones the setting ticked wait on by themselves', async () => {
  const h = await stopped(['a', 'b', 'c'], { auto: true });
  await h.goTo(OVER);
  await goesOn(h);
  await h.stopAt('a', T0 + 40 * HOUR, 'week');
  assert.deepEqual(noticeOf(h), { kind: 'again', untilMs: T0 + 40 * HOUR, count: 2, goOn: 2 });
  await h.goTo(T0 + 40 * HOUR);
  assert.deepEqual(ids(h), ['a']);
  await h.goTo(T0 + 40 * HOUR + AFTER_MS + 300);
  assert.equal(ids(h).length, 2);
});

test('this clock is ahead: "resets 3pm" just after three is not tomorrow', async () => {
  const h = await stopped(['a', 'b'], { auto: true });
  await h.goTo(OVER);
  await goesOn(h);
  await h.stopAt('a', T0 + 25 * HOUR);
  const { untilMs } = h.row('a');
  assert.ok(untilMs > h.T && untilMs < h.T + 6 * MIN, new Date(untilMs).toISOString());
  assert.equal(h.row('b').untilMs, untilMs);
  await h.goTo(untilMs + AFTER_MS + 300);
  assert.equal(ids(h).length, 2, 'it is tried again');
  // Said a second time it is believed: no message every few minutes.
  const { id } = h.typed().at(-1);
  await goesOn(h);
  await h.stopAt(id, T0 + 25 * HOUR);
  assert.equal(h.row(id).untilMs, T0 + 25 * HOUR);
  await h.goTo(T0 + 24 * HOUR);
  assert.equal(ids(h).length, 2);
});

test('a limit that is over in the moment it is met is not answered by itself: that would never end', async () => {
  const h = boot({ auto: true });
  h.add('a');
  await h.stopAt('a', T0 - MIN);
  await h.goTo(T0 + HOUR);
  assert.deepEqual(h.typed(), []);
  assert.deepEqual(noticeOf(h), { kind: 'over', count: 1 });
  goAll(h);
  await goesOn(h);
  await h.stopAt('a', T0 - MIN);
  await h.goTo(h.T + HOUR);
  assert.equal(h.typed().length, 1);
});

test('no time in the message: never by itself, only by hand', async () => {
  const h = await stopped(['a'], { auto: true }, null);
  await h.goTo(T0 + 30 * HOUR);
  assert.deepEqual(h.typed(), []);
  assert.equal(noticeOf(h), null);
  assert.deepEqual(goAll(h, ['a']), { ok: true, count: 1 });
  await h.goTo(h.T);
  assert.deepEqual(ids(h), ['a']);
});

test('one that is set aside gets nothing and is not counted', async () => {
  const h = await stopped(['a', 'b'], { auto: true });
  h.aside.add('a');
  await h.goTo(OVER + 10000);
  assert.deepEqual(ids(h), ['b']);
  assert.deepEqual(h.notSent(), []);
  assert.equal(goAll(h, ['a']).ok, false);
});

test('after a start of the app nothing goes on by itself: the notice comes, also for a limit that ended meanwhile', async () => {
  const h = await stopped(['a', 'b', 'c'], { auto: true });
  h.plan.shutdown();
  h.map.delete('a');
  h.plan.signals('a', null); // the sessions end after it
  const next = boot({ saved: h.saved, auto: true });
  next.T = T0 + 9 * HOUR;
  next.ends = { ...h.ends, c: { limit: null, atMs: T0 + 2 * HOUR } }; // c went on elsewhere
  for (const name of ['a', 'b', 'c']) next.add(name);
  await next.goTo(next.T + 5000);
  assert.deepEqual(noticeOf(next), { kind: 'over', count: 2 });
  assert.deepEqual(next.typed(), []);
  // The same before the limit is over.
  const early = boot({ saved: h.saved, auto: true });
  early.ends = h.ends;
  early.add('a');
  await early.goTo(OVER);
  assert.deepEqual(early.typed(), []);
  assert.deepEqual(noticeOf(early), { kind: 'over', count: 1 });
});

test('what was dismissed is not said again by the next start', async () => {
  const h = await stopped(['a']);
  await h.goTo(OVER);
  h.heard.get('after-limit-dismiss')();
  h.plan.shutdown();
  const next = boot({ saved: h.saved });
  next.T = h.T;
  next.ends = h.ends;
  next.add('a');
  await next.goTo(next.T + 5000);
  assert.equal(noticeOf(next), null);
});

test('a computer that slept over the time sends one first when it wakes', async () => {
  const h = await stopped(['a', 'b'], { auto: true });
  h.T = T0 + 8 * HOUR;
  h.plan.wake();
  await h.goTo(h.T + 14000);
  assert.deepEqual(h.typed(), []);
  await h.goTo(h.T + 3000);
  assert.deepEqual(ids(h), ['a']);
});

test('the global stop: the click is answered, nothing is typed', async () => {
  const h = await stopped(['a']);
  await h.goTo(OVER);
  h.stop = 'by hand';
  assert.match(goAll(h).error, /stopped: by hand/);
  assert.deepEqual(noticeOf(h), { kind: 'over', count: 1 });
});

test('one that waits for its turn can be taken back, and one the user went on with is left out', async () => {
  const h = await stopped(['a', 'b', 'c']);
  await h.goTo(OVER);
  goAll(h);
  h.plan.setGoOn('b', false);
  h.busy('c', true);
  await goesOn(h);
  await h.goTo(h.T + MIN);
  assert.deepEqual(ids(h), ['a']);
});

test('a tick for one that waits for its turn already does not send it twice', async () => {
  const h = await stopped(['a', 'b']);
  await h.goTo(OVER);
  goAll(h);
  assert.equal(h.plan.setGoOn('b', true).ok, true);
  await goesOn(h);
  await h.goTo(h.T + 25000);
  await goesOn(h, false);
  await h.goTo(h.T + 5 * MIN);
  assert.deepEqual(ids(h), ['a', 'b']);
});

test('the list says what each was doing, and which can go on', async () => {
  const h = await stopped(['a']);
  h.add('b');
  await h.stopAt('b', T0 + 9 * HOUR, 'week');
  await h.goTo(OVER);
  const list = await h.heard.get('after-limit-list')();
  assert.deepEqual(list.map(({ sessionId, isOver, doing }) => [sessionId, isOver, doing]), [['a', true, 'work of a'], ['b', false, 'work of b']]);
});

test('the row says that it goes on by itself, and until when it waits', () => {
  const shown = (limit) => sessionStateOf({ signals: { live: true, limit }, alive: true, responseReady: false, nowMs: T0 });
  const waits = shown({ untilMs: T0 + HOUR, goOn: true });
  assert.match(pillFor(waits).text, /^goes on \d/);
  assert.equal(pillFor(waits).goesOn, true);
  assert.match(stateText(waits), /^Idle · stopped, goes on \d/);
  assert.equal(pillFor(shown({ untilMs: T0 - 1, goOn: true })).text, 'goes on soon');
  assert.equal(pillFor(shown({ untilMs: T0 + HOUR })).goesOn, undefined);
});

// --- The words of the page ---

const page = require('../public/after-limit');

test('the notice in words', () => {
  assert.equal(page.noticeText({ kind: 'over', count: 7 }), 'The usage limit is over. 7 sessions were stopped by it.');
  assert.equal(page.noticeText({ kind: 'over', count: 1 }), 'The usage limit is over. 1 session was stopped by it.');
  assert.match(page.noticeText({ kind: 'again', untilMs: T0 + HOUR, count: 6, goOn: 0 }, T0), /^A limit was met again, until \d.*\. 6 sessions did not get the message\.$/);
  assert.match(page.noticeText({ kind: 'again', untilMs: T0 + HOUR, count: 1, goOn: 1 }, T0), /1 session did not get the message, and goes on after that\.$/);
  assert.equal(page.noticeText({ kind: 'again', untilMs: null, count: 0, goOn: 0 }, T0), 'A limit was met again. It was not said until when.');
});

test('the entry in the menu of a session: later, not any more, or now; none for one that works or is set aside', () => {
  const entry = (limit, more, isAside = false) => page.choiceFor({ live: true, busy: false, limit, ...more }, isAside, T0);
  assert.match(entry({ untilMs: T0 + HOUR }).label, /^Go on after \d/);
  assert.equal(entry({ untilMs: T0 + HOUR }).does, 'wait');
  assert.match(entry({ untilMs: T0 + HOUR, goOn: true }).label, /^Do not go on after \d/);
  assert.deepEqual(entry({ untilMs: T0 - 1 }), { label: 'Continue now', does: 'now' });
  assert.deepEqual(entry({ untilMs: null }), { label: 'Continue now', does: 'now' });
  assert.equal(entry({ untilMs: null }, { busy: true, turnOverMs: 5 }).does, 'now', 'only its workflow runs');
  for (const none of [entry(undefined), entry({ untilMs: null }, { live: false }), entry({ untilMs: null }, { busy: true }), entry({ untilMs: null }, {}, true)]) assert.equal(none, null);
});

test('in the list those are ticked whose limit is over', () => {
  const row = (more) => page.rowState({ untilMs: T0 - HOUR, isOver: true, isAside: false, isWaiting: false, ...more }, T0);
  assert.deepEqual(row(), { text: '', can: true, ticked: true });
  assert.deepEqual([row({ isAside: true }).can, row({ isWaiting: true }).can], [false, false]);
  assert.deepEqual([row({ isOver: false, untilMs: null }).ticked, row({ isOver: false, untilMs: null }).can], [false, true]);
});
