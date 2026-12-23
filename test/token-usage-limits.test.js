'use strict';
// How the limits rose and how much of it was used here (token-usage-limits.js): the numbers
// by themselves, and the store with its history in a real database, in Electron started as Node.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const OPUS = 'claude-opus-5-5', HAIKU = 'claude-haiku-4-5';
const T0 = Date.parse('2026-12-22T12:00:00Z');

if (process.env.LIMITS_DIR) child();
else {
  const { createThreadHost } = require('../test-support/thread-host');
  const { limitUse, risesOf, weightsOf, LEARN_MS } = require('../token-usage-limits');
  const WEEK = 7 * DAY;
  const RESETS = T0 + DAY;
  const row = (at, percent, seen = at, resets = RESETS) => ({ at_ms: at, seen_ms: seen, percent, resets_ms: resets });

  test('a rise lies between the last look at the old number and the first at the new one', () => {
    const rows = [row(T0 - 5 * HOUR, 10, T0 - 2 * HOUR), row(T0 - 2 * HOUR + 5 * MIN, 12, T0 - HOUR), row(T0, 13)];
    assert.deepEqual(risesOf(rows, WEEK), [
      { fromMs: RESETS - WEEK, toMs: T0 - 5 * HOUR, points: 10, isGap: true, isLost: false }, // before the history began
      { fromMs: T0 - 2 * HOUR, toMs: T0 - 2 * HOUR + 5 * MIN, points: 2, isGap: false, isLost: false },
      { fromMs: T0 - HOUR, toMs: T0, points: 1, isGap: true, isLost: false },
    ]);
  });

  test('a limit that begins anew starts from 0; how far the old one came in a gap nobody knows; a number that goes down is no rise', () => {
    const next = RESETS + WEEK;
    const [, seen] = risesOf([row(RESETS - 5 * MIN, 60), row(RESETS + 5 * MIN, 2, undefined, next)], WEEK);
    assert.deepEqual(seen, { fromMs: RESETS, toMs: RESETS + 5 * MIN, points: 2, isGap: false, isLost: false });
    const [, missed, since] = risesOf([row(RESETS - 5 * HOUR, 60), row(RESETS + 5 * HOUR, 2, undefined, next)], WEEK);
    assert.deepEqual(missed, { fromMs: RESETS - 5 * HOUR, toMs: RESETS, points: 0, isGap: true, isLost: true });
    assert.deepEqual(since, { fromMs: RESETS, toMs: RESETS + 5 * HOUR, points: 2, isGap: true, isLost: false }, 'the new one has all of its points');
    assert.equal(risesOf([row(T0 - HOUR, 60), row(T0 - HOUR + 5 * MIN, 58)], WEEK).length, 1);
  });

  /** 30 hours of work with 2 points each; `more` points an hour and `used` weight as told by the two functions. */
  function history({ hours = 30, points = () => 2, used = () => 100 } = {}) {
    const rows = [], slices = [];
    let percent = 0;
    const start = T0 - hours * HOUR;
    rows.push(row(start, 0, start, start + WEEK));
    for (let i = 0; i < hours; i++) {
      for (let at = 0; at < 12; at++) slices.push([(start + i * HOUR) / (5 * MIN) + at, used(i) / 12]);
      for (let n = 1; n <= points(i); n++) {
        const at = start + i * HOUR + Math.round((n / points(i)) * 12) * 5 * MIN;
        rows.at(-1).seen_ms = at - 5 * MIN;
        rows.push(row(at, ++percent, at, start + WEEK));
      }
    }
    rows.at(-1).seen_ms = T0;
    return { rows, weight: weightsOf(slices), start };
  }
  const span = (fromMs, toMs = T0) => ({ nowMs: T0, fromMs, toMs, stepMs: HOUR, binsFromMs: fromMs, lengthMs: WEEK });

  test('what rises beyond what the tokens here explain is named as not from this computer, in whole points', () => {
    const { rows, weight, start } = history({ points: (i) => (i === 29 ? 9 : 2) }); // the last hour: 7 points more with the same use here
    const last = limitUse(rows, weight, span(T0 - HOUR));
    assert.deepEqual([last.points, last.outside, last.here], [9, 7, 2]);
    assert.equal(last.usual, 2, 'the last hour is not part of what is usual');
    const all = limitUse(rows, weight, span(start));
    assert.deepEqual([all.points, all.outside], [67, 0], 'of 67 points 7 can be the rounding or the prices');
    assert.equal(all.bins.length, 30);
    assert.equal(Math.round(all.bins[29].points), 9);
    assert.ok(Math.abs(all.bins.reduce((sum, bin) => sum + bin.share, 0) - 1) < 1e-9);
  });

  test('a jump from this computer is one of this computer', () => {
    const { rows, weight } = history({ points: (i) => (i === 29 ? 10 : 2), used: (i) => (i === 29 ? 500 : 100) });
    const last = limitUse(rows, weight, span(T0 - HOUR));
    assert.deepEqual([last.points, last.outside, last.here], [10, 0, 10]);
  });

  test('all of it from elsewhere, and too little history to tell', () => {
    const { rows, weight } = history({ used: (i) => (i === 29 ? 0 : 100), points: (i) => (i === 29 ? 6 : 2) });
    const last = limitUse(rows, weight, span(T0 - HOUR + 5 * MIN));
    assert.equal(last.outside, Math.round(last.points));
    const short = history({ hours: 4 });
    const told = limitUse(short.rows, short.weight, span(short.start));
    assert.deepEqual([told.points, told.here, told.outside, told.usual], [8, null, null, null]);
  });

  test('without a history nothing is told of the limit, and the hours are there all the same', () => {
    const { weight } = history();
    const told = limitUse([], weight, span(T0 - 3 * HOUR));
    assert.deepEqual([told.points, told.here, told.outside, told.gaps], [null, null, null, []]);
    assert.equal(told.bins.length, 3);
  });

  test('a gap is named with its times and its points, and gives no hour a jump', () => {
    const { rows, weight } = history();
    const held = rows.filter((one) => one.at_ms <= T0 - 10 * HOUR || one.at_ms > T0 - 4 * HOUR).map((one) => ({ ...one }));
    const told = limitUse(held, weight, span(T0 - 12 * HOUR));
    assert.equal(told.gaps.length, 1);
    assert.ok(told.gaps[0].points >= 12 && told.gaps[0].toMs - told.gaps[0].fromMs > 6 * HOUR);
    assert.ok(told.bins.slice(3, 7).every((bin) => bin.isGap && bin.points === 0));
    assert.ok(Math.abs(told.points - 24) <= 1, 'the points of the gap count');
    // A span that begins in the middle of it has its part by what was used here.
    const half = limitUse(held, weight, span(T0 - 7 * HOUR));
    assert.ok(half.points > 10 && half.points < 17, String(half.points));
  });

  test('what is older than the tokens that were added up teaches nothing', () => {
    const old = [row(T0 - LEARN_MS - 2 * HOUR, 5, T0 - LEARN_MS - HOUR, T0 - LEARN_MS + DAY), row(T0 - LEARN_MS - HOUR + 5 * MIN, 40, T0 - LEARN_MS, T0 - LEARN_MS + DAY)];
    const { rows, weight } = history();
    assert.equal(limitUse([...old, ...rows], weight, span(T0 - HOUR)).outside, 0);
  });

  const ofRows = (rows, fromMs, toMs = T0) => limitUse(rows, () => 0, { ...span(fromMs, toMs), binsFromMs: Math.floor(fromMs / HOUR) * HOUR });

  test('a reading that is wrong for a moment, or corrected by a point or two, is no rise', () => {
    const at = T0 - 2 * HOUR;
    for (const between of [[row(at + 5 * MIN, 0)], [row(at + 5 * MIN, 59)], [row(at + 5 * MIN, 90)], [row(at + 5 * MIN, 0, undefined, null)], [row(at + 5 * MIN, 70, undefined, RESETS + 2 * DAY)], [row(at + 5 * MIN, 58, at + 30 * MIN), row(at + 35 * MIN, 59, at + 60 * MIN)]]) {
      const told = ofRows([row(T0 - 6 * HOUR, 60, at), ...between, row(at + 65 * MIN, 60, T0)], T0 - 3 * HOUR);
      assert.equal(told.points, 0, JSON.stringify(between));
      assert.ok(told.bins.every((bin) => bin.points === 0));
    }
  });

  test('another account, or another plan, does not bring its points with it, and nothing is said of elsewhere', () => {
    const at = T0 - 2 * HOUR;
    const account = [row(T0 - 6 * HOUR, 40, at), row(at + 5 * MIN, 70, T0 - HOUR, RESETS + 2 * DAY), row(T0 - 55 * MIN, 73, T0, RESETS + 2 * DAY)];
    assert.deepEqual([ofRows(account, T0 - 3 * HOUR).points, ofRows(account, T0 - 3 * HOUR).isOther], [3, true]);
    const plan = [row(T0 - 6 * HOUR, 60, at), row(at + 5 * MIN, 12, T0 - HOUR), row(T0 - 55 * MIN, 14, T0)];
    assert.equal(ofRows(plan, T0 - 3 * HOUR).points, 2);
    // What the points of the one weighed says nothing of the other.
    const { rows, weight } = history();
    const other = rows.at(-1).resets_ms + 2 * DAY;
    const both = [...rows.filter((one) => one.at_ms <= T0 - 2 * HOUR).map((one) => ({ ...one, seen_ms: Math.min(one.seen_ms, T0 - 2 * HOUR) })), row(T0 - 115 * MIN, 5, T0 - HOUR, other), row(T0 - 55 * MIN, 25, T0, other)];
    assert.deepEqual([limitUse(both, weight, span(T0 - HOUR)).points, limitUse(both, weight, span(T0 - HOUR)).outside], [20, null]);
  });

  test('time in which nothing was read is not told as one in which the limit stood still', () => {
    const rows = [row(T0 - 30 * HOUR, 50, T0 - 3 * HOUR)];
    assert.equal(ofRows(rows, T0 - HOUR).points, null, 'the readings failed since');
    const longer = ofRows(rows, T0 - 5 * HOUR);
    assert.deepEqual([longer.points, longer.gaps], [0, [{ fromMs: T0 - 3 * HOUR, toMs: T0, points: 0, isLost: true }]]);
    const five = (all, fromMs) => limitUse(all, () => 0, { ...span(fromMs), lengthMs: 5 * HOUR });
    assert.deepEqual(five([row(T0 - HOUR, 10, T0, T0 + 3 * HOUR)], T0 - 6 * HOUR).gaps.find((gap) => gap.isLost), { fromMs: T0 - 6 * HOUR, toMs: T0 - 2 * HOUR, points: 0, isLost: true }, 'before the history');
    // At rest in the evening and in the morning: a whole span can have been between.
    assert.equal(five([row(T0 - 12 * HOUR, 0, T0 - 11 * HOUR, null), row(T0 - 5 * MIN, 0, T0, null)], T0 - 12 * HOUR).gaps[0].isLost, true);
  });

  test('a limit that begins in the middle of an hour has all its points, and its hours add up', () => {
    const began = T0 - 2 * HOUR - 28 * MIN;
    const told = ofRows([row(began - 3 * HOUR, 60, began - 2 * MIN, began), row(began + 3 * MIN, 3, T0, began + WEEK)], began);
    assert.equal(told.points, 3);
    assert.deepEqual(told.bins.map((bin) => bin.points), [3, 0, 0]);
  });

  test('work whose tokens the service weighs otherwise is not told to be from elsewhere', () => {
    // Each third hour is of a kind that counts nearly twice its price.
    const { rows, weight } = history({ points: (i) => (i % 3 === 2 ? 7 : 4) });
    for (let i = 3; i < 29; i++) assert.ok(!limitUse(rows, weight, span(T0 - 30 * HOUR + i * HOUR, T0 - 29 * HOUR + i * HOUR)).outside, `hour ${i}`);
  });

  test('a limit that moves some minutes before or after the answer is written is not from elsewhere', () => {
    const { rows, weight } = history({ points: (i) => (i === 28 ? 0 : i === 29 ? 0 : 2), used: (i) => (i === 29 ? 0 : i === 28 ? 1200 : 100) });
    const late = [...rows, row(T0 - 57 * MIN, rows.at(-1).percent + 3, T0, rows[0].resets_ms)];
    late.at(-2).seen_ms = T0 - 60 * MIN;
    assert.equal(limitUse(late, weight, span(T0 - HOUR)).outside, 0);
  });

  const host = createThreadHost({ execPath: require('electron'), cwd: path.join(__dirname, '..'), env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
  test('the store keeps one row for each number, answers from them, and a rebuild empties them', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'limits-'));
    try {
      const r = await host.run({ file: __filename, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', LIMITS_DIR: dir, SWITCHBOARD_DATA_DIR: dir }, timeout: 60000 });
      assert.equal(r.status, 0, r.stderr);
      const said = JSON.parse(r.stdout);
      assert.deepEqual(said.rows, [
        { limit_key: 'five', at_ms: T0 - 60 * MIN, seen_ms: T0 - 50 * MIN, percent: 0, resets_ms: null },
        { limit_key: 'week', at_ms: T0 - 60 * MIN, seen_ms: T0 - 55 * MIN, percent: 38, resets_ms: T0 + DAY },
        { limit_key: 'week', at_ms: T0 - 50 * MIN, seen_ms: T0 - 50 * MIN, percent: 40, resets_ms: T0 + DAY + 1000 },
      ]);
      assert.equal(said.afterClockSetBack, 1, 'readings from the future are gone');
      assert.deepEqual([said.answer.points, said.answer.bins.length, said.answer.bins.at(-1).share], [2, 2, 1]);
      assert.equal(said.ofOpus, 1);
      assert.equal(said.ofHaiku, 0, 'nothing of this model');
      assert.match(said.bad, /bad request/);
      assert.equal(said.afterRebuild, 0);
      assert.equal(said.off, 0, 'nothing is kept while the counting is off');
      assert.equal(said.isCounted, false, 'nothing was read from the disk yet');
      assert.deepEqual(said.rests, [T0 + 2 * MIN, T0 + 12 * HOUR], 'at rest after a night is another row');
      assert.equal(said.many, 1, 'a week with more agents than a call takes arguments');
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

function child() {
  const store = require('../token-usage');
  const dir = process.env.LIMITS_DIR;
  let now = T0;
  const clock = { now: () => now, setTimeout: () => null, clearTimeout() {} };
  const part = (key, percent, resetsAtMs) => ({ key, percent, resetsAtMs });
  store.noteLimits([part('five', 0, null), part('week', 38.4, T0 + DAY)], T0 - 60 * MIN); // the store is not open yet
  fs.mkdirSync(path.join(dir, 'projects'));
  store.init({ projectsDir: path.join(dir, 'projects'), dataDir: dir, clock, createWorker() { throw new Error('none'); }, createQueryWorker() { throw new Error('none'); } });
  store.noteLimits([part('week', 38.9, T0 + DAY + 1000)], T0 - 55 * MIN);
  store.noteLimits([part('five', 0, null), part('week', 40, T0 + DAY + 1000)], T0 - 50 * MIN);
  const db = store._handle();
  const out = { rows: db.prepare('SELECT * FROM limit_readings ORDER BY limit_key, at_ms').all() };
  const add = db.prepare(`INSERT INTO responses (message_id, file_id, session_id, kind, slug, agent_id, owner_birth_ms, model, ts_ms, local_day, input, output, cache_write, cache_read, finalized)
    VALUES (?, 1, 's', ?, 'P', ?, 0, ?, ?, '2026-12-22', 100, 0, 0, 0, 1)`);
  add.run('m1', 'main', null, OPUS, T0 - 52 * MIN);
  db.transaction(() => { for (let i = 0; i < 200000; i++) add.run(`a${i}`, 'subagent', `a${i}`, OPUS, T0 - 2 * DAY); })();
  const ask = (more) => store.limit({ key: 'week', family: '', fromMs: T0 - 57 * MIN, toMs: T0 - 50 * MIN, stepMs: 5 * MIN, binsFromMs: T0 - 60 * MIN + 5 * MIN - 5 * MIN, lengthMs: 7 * DAY, ...more });
  (async () => {
    out.answer = await ask();
    out.ofOpus = (await ask({ family: 'opus' })).bins.at(-1).share;
    out.ofHaiku = (await ask({ family: 'haiku' })).bins.at(-1).share;
    out.bad = (await ask({ stepMs: 'x' })).error;
    out.many = (await store.recent({ fromMs: T0 - 3 * DAY, toMs: T0 })).sessions?.length;
    store.noteLimits([part('week', 39, T0 + DAY)], T0 - 58 * MIN);
    out.afterClockSetBack = db.prepare("SELECT COUNT(*) AS n FROM limit_readings WHERE limit_key = 'week' AND at_ms > ?").get(T0 - 60 * MIN).n;
    const count = () => store._handle().prepare('SELECT COUNT(*) AS n FROM limit_readings').get().n;
    await store.rescan();
    out.afterRebuild = count();
    store.disable();
    store.noteLimits([part('week', 41, T0 + DAY)], T0);
    store.enable();
    out.off = count();
    out.isCounted = store.status().isCounted;
    for (const at of [2 * MIN, 12 * MIN, 12 * HOUR]) store.noteLimits([part('five', 0, null)], T0 + at);
    out.rests = store._handle().prepare("SELECT at_ms FROM limit_readings WHERE limit_key = 'five' ORDER BY at_ms").all().map((one) => one.at_ms);
    store.close();
    process.stdout.write(JSON.stringify(out));
  })().catch((err) => { process.stderr.write(err.stack); process.exit(1); });
}
