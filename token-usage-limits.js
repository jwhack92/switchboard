'use strict';
// token-usage-limits.js: how the limits of the plan rose, and how much of that was used on
// this computer. The history is a table of the token store (token-usage.js): one row for each
// number the service gave, with when it was first and last seen. It goes with the store.
//
//   prepareHistory(db)   main's half: note(parts, atMs) keeps a reading
//   createLimitUse(...)  the query, on the thread of the other queries
//
// The service says whole percents and not how it counts. What a token weighs here is its price
// (token-usage-recent.js), and the service can weigh it differently: an hour of another kind of work
// then looks like use from elsewhere. So how many points such a weight is, is learned from the last
// eight days with the spread it had, and only what is beyond that spread is told to be from elsewhere.
// If something else always uses it, that is not seen. In doubt nothing is said (outside: null).

const { sameReset } = require('./plan-pace');
const { createPrices } = require('./token-usage-recent');

const MIN_MS = 60 * 1000;
const HOUR_MS = 60 * MIN_MS;
const DAY_MS = 24 * HOUR_MS;
const KEPT_MS = 15 * DAY_MS;
const LEARN_MS = 8 * DAY_MS;
const GAP_MS = 15 * MIN_MS;          // the status bar asks every 5 minutes: three in a row are missing
const SLICE_MS = 5 * MIN_MS;         // the tokens are added up in such slices
const TAIL_MS = 2 * HOUR_MS;         // what is newer is always read anew ...
const SUMS_TIMES = 60;               // ... and the rest after that many times what it took: a week of 500,000 answers takes a second,
const SUMS_KEPT_MS = [5000, 10 * MIN_MS]; // and what a walk finds of yesterday is soon in it
const BINS_MAX = 400;

const PIECE_POINTS = 4;              // of rounded percents a smaller rise says too little
const PIECES_MIN = 4;
const HIGH_SHARE = 0.75;             // so many of the pieces rose no more for their weight: the spread
const LATE_MS = 10 * MIN_MS;         // the limit can move before the answer is written, and be read after it
const OUTSIDE_MIN = 1.5;             // points, and ...
const OUTSIDE_SHARE = 0.2;           // ... of the rise: below both it can be the rounding, or the prices
const CORRECTED_POINTS = 2;          // so far down is a correction; further, and it is another plan or account
const BEGAN_SLACK_MS = 5 * MIN_MS;
const USUAL_HOURS = 5;

const TABLE_SQL = `
CREATE TABLE IF NOT EXISTS limit_readings (
  limit_key  TEXT NOT NULL,
  at_ms      INTEGER NOT NULL,
  seen_ms    INTEGER NOT NULL,
  percent    INTEGER NOT NULL,
  resets_ms  INTEGER,
  PRIMARY KEY (limit_key, at_ms)
) WITHOUT ROWID;
`;

const HISTORY_SQL = 'SELECT at_ms, seen_ms, percent, resets_ms FROM limit_readings WHERE limit_key = ? ORDER BY at_ms';
const SUMS_SQL = `
  SELECT ts_ms / ${SLICE_MS} AS slice, model, SUM(input) AS input, SUM(output) AS output, SUM(cache_write_5m) AS cache_write_5m,
    SUM(cache_write_1h) AS cache_write_1h, SUM(cache_read) AS cache_read
  FROM responses WHERE ts_ms >= ? AND ts_ms <= ? GROUP BY 1, 2`;

const isSameSpan = (a, b) => (a === null || b === null ? a === b : sameReset(a, b));
/** Five hours that rest say the same after a night, and a whole span can have passed in it. */
const restedUnseen = (before, atMs) => before.resets_ms === null && atMs - before.seen_ms > GAP_MS;

/** parts of note(): [{ key, percent, resetsAtMs }], resetsAtMs null for a limit that has not begun. */
function prepareHistory(db) {
  const future = db.prepare('DELETE FROM limit_readings WHERE limit_key = ? AND at_ms > ?'); // the clock was set back since
  const last = db.prepare('SELECT at_ms, seen_ms, percent, resets_ms FROM limit_readings WHERE limit_key = ? ORDER BY at_ms DESC LIMIT 1');
  const seen = db.prepare('UPDATE limit_readings SET seen_ms = ? WHERE limit_key = ? AND at_ms = ?');
  const add = db.prepare('INSERT OR REPLACE INTO limit_readings (limit_key, at_ms, seen_ms, percent, resets_ms) VALUES (?, ?, ?, ?, ?)');
  const old = db.prepare('DELETE FROM limit_readings WHERE seen_ms < ?');
  return db.transaction((parts, atMs) => {
    let isMore = false;
    for (const { key, percent, resetsAtMs } of parts) {
      future.run(key, atMs);
      const before = last.get(key);
      const whole = Math.floor(percent);
      if (before && before.percent === whole && isSameSpan(before.resets_ms, resetsAtMs) && !restedUnseen(before, atMs)) {
        if (before.seen_ms !== atMs) seen.run(atMs, key, before.at_ms);
        continue;
      }
      add.run(key, atMs, atMs, whole, resetsAtMs);
      isMore = true;
    }
    if (isMore) old.run(atMs - KEPT_MS); // it reads the whole table: once
  });
}

/** Without the readings that were wrong for a moment: a 0, or another number, between two that fit each other. */
function withoutStray(rows) {
  const kept = [];
  rows.forEach((row, i) => {
    const before = kept.at(-1), next = rows[i + 1];
    const fits = !!before && !!next && isSameSpan(before.resets_ms, next.resets_ms) && next.percent >= before.percent;
    const isBetween = !!before && isSameSpan(before.resets_ms, row.resets_ms) && row.percent >= before.percent && row.percent <= next?.percent;
    if (!fits || isBetween || row.seen_ms - row.at_ms > GAP_MS) kept.push(row);
  });
  return kept;
}

/**
 * Each rise: { fromMs, toMs, points, isGap, isLost }. A number that is the same after a gap
 * means that nothing was used in it. isLost: how far the limit rose then nobody knows, as one began
 * anew in a gap; with isOther too: another account or plan is read from here on, whose points
 * weigh something else. lengthMs: how long the limit counts.
 */
function risesOf(all, lengthMs) {
  const rises = [];
  const rows = withoutStray(all);
  let top = 0; // the highest number of this span
  rows.forEach((row, i) => {
    const before = rows[i - 1];
    const began = row.resets_ms === null ? row.at_ms : row.resets_ms - lengthMs;
    const isSame = !!before && isSameSpan(before.resets_ms, row.resets_ms);
    const isOther = !!before && (isSame ? row.percent < top - CORRECTED_POINTS : before.resets_ms !== null && began < before.resets_ms - BEGAN_SLACK_MS && row.resets_ms !== null);
    if (isOther) {
      rises.push({ fromMs: before.seen_ms, toMs: row.at_ms, points: 0, isGap: row.at_ms - before.seen_ms > GAP_MS, isLost: true, isOther });
      top = row.percent;
      return;
    }
    if (!isSame || row.resets_ms === null) top = 0;
    // What the limit before this one did until this one began.
    const wasOpen = before && (before.resets_ms === null ? began - before.seen_ms >= lengthMs : !isSame && before.percent < 100);
    if (wasOpen && began - before.seen_ms > GAP_MS) rises.push({ fromMs: before.seen_ms, toMs: began, points: 0, isGap: true, isLost: true });
    const points = row.percent - top;
    top = Math.max(top, row.percent);
    if (points <= 0) return;
    const fromMs = Math.min(row.at_ms - 1, isSame ? before.seen_ms : Math.max(began, before?.seen_ms ?? began));
    rises.push({ fromMs, toMs: row.at_ms, points, isGap: row.at_ms - fromMs > GAP_MS, isLost: false });
  });
  return rises;
}

/** The time in a span of which nothing was read: before the history, and after the last reading. */
function unreadIn(rows, lengthMs, fromMs, toMs) {
  const began = rows[0].resets_ms === null ? rows[0].at_ms : Math.min(rows[0].at_ms, rows[0].resets_ms - lengthMs);
  return [[fromMs, Math.min(began, toMs)], [Math.max(rows.at(-1).seen_ms, fromMs), toMs]].filter(([from, to]) => to - from > GAP_MS)
    .map(([from, to]) => ({ fromMs: from, toMs: to, points: 0, isGap: true, isLost: true }));
}

/** The weight of what was used between two moments, from slices: [[number of the slice, weight]], in order. */
function weightsOf(slices) {
  const starts = slices.map(([slice]) => slice * SLICE_MS);
  const sums = [0];
  for (const [, weight] of slices) sums.push(sums.at(-1) + weight);
  const until = (ms) => {
    let low = 0, high = starts.length; // the first slice that begins at ms or later
    while (low < high) {
      const middle = (low + high) >> 1;
      if (starts[middle] < ms) low = middle + 1; else high = middle;
    }
    if (!low) return 0;
    return sums[low - 1] + slices[low - 1][1] * Math.min(1, (ms - starts[low - 1]) / SLICE_MS);
  };
  return (fromMs, toMs) => (toMs > fromMs ? until(toMs) - until(fromMs) : 0);
}

/** How much of a rise lies in a span: by what was used here, else by the time. */
function partIn({ fromMs, toMs }, start, end, weight) {
  if (fromMs >= start && toMs <= end) return 1;
  const from = Math.max(fromMs, start), to = Math.min(toMs, end);
  if (to < from || (to === from && toMs > fromMs)) return 0;
  const all = weight(fromMs, toMs);
  return all > 0 ? weight(from, to) / all : (to - from) / (toMs - fromMs);
}

/** Points of the limit for each unit of weight, { usual, high }, or null while too little is known. */
function pointsPerWeight(rises, weight, sinceMs) {
  const pieces = [];
  let began = null, points = 0;
  for (const rise of rises) {
    if (rise.fromMs < sinceMs) continue; // the tokens of then are not added up
    if (rise.isLost) { began = rise.toMs; points = 0; continue; }
    began ??= rise.fromMs;
    points += rise.points;
    if (points < PIECE_POINTS) continue;
    const used = weight(began, rise.toMs);
    pieces.push(used > 0 ? points / used : Infinity);
    began = rise.toMs;
    points = 0;
  }
  if (pieces.length < PIECES_MIN) return null;
  pieces.sort((a, b) => a - b);
  const [usual, high] = [0.5, HIGH_SHARE].map((share) => pieces[Math.floor((pieces.length - 1) * share)]);
  return Number.isFinite(usual) ? { usual, high } : null;
}

/** The points that were not used here: whole ones, 0 when all fits, null when it cannot be told. */
function outsideOf(points, per, used) {
  const rest = points - (used > 0 ? per.usual * used : 0);
  if (rest < OUTSIDE_MIN || rest < OUTSIDE_SHARE * points) return 0;
  return points > (used > 0 ? per.high * used : 0) + OUTSIDE_MIN ? Math.round(Math.min(rest, points)) : null;
}

/** Points of the limit in an hour in which something was used here, on average, or null. */
function usualOf(rises, weight, fromMs, toMs) {
  let points = 0, hours = 0;
  for (let at = fromMs; at + HOUR_MS <= toMs; at += HOUR_MS) {
    if (rises.some((rise) => rise.isGap && rise.fromMs < at + HOUR_MS && rise.toMs > at)) continue;
    if (!(weight(at, at + HOUR_MS) > 0)) continue;
    hours++;
    for (const rise of rises) points += rise.points * partIn(rise, at, at + HOUR_MS, weight);
  }
  return hours >= USUAL_HOURS ? points / hours : null;
}

/**
 * What became of a limit between two moments:
 *   points    how far it rose, null when nothing is known of it
 *   here      the points of these that were used on this computer, null when it cannot be told
 *   outside   the others, whole points; 0: all of it fits what was used here; null: it cannot be told
 *   usual     points in an hour of work before the last one, or null
 *   isOther   another account or plan was read from some moment in it on
 *   gaps      [{ fromMs, toMs, points, isLost }]: nobody looked then
 *   bins      [{ atMs, share, points, isGap }] of stepMs each; share: of all that was used here in the span
 */
function limitUse(rows, weight, { nowMs = 0, fromMs, toMs, stepMs, binsFromMs, lengthMs }) {
  const rises = risesOf(rows, lengthMs);
  const isKnown = rows.some((row) => row.at_ms <= toMs && row.seen_ms >= fromMs) || rises.some((rise) => rise.points > 0 && rise.toMs > fromMs && rise.fromMs < toMs);
  const touched = [...rises, ...(rows.length ? unreadIn(rows, lengthMs, fromMs, toMs) : [])].filter((rise) => rise.toMs > fromMs && rise.fromMs < toMs);
  const inside = (rise) => rise.points * partIn(rise, fromMs, toMs, weight);
  const points = isKnown ? touched.reduce((sum, rise) => sum + inside(rise), 0) : null;
  const changedMs = rises.findLast((rise) => rise.isOther)?.toMs ?? 0; // the points of another account say nothing of these
  const per = fromMs < changedMs ? null : pointsPerWeight(rises, weight, Math.max(nowMs - LEARN_MS, changedMs));
  let here = null, outside = null;
  if (points !== null && per !== null && !touched.some((rise) => rise.isLost)) {
    outside = outsideOf(points, per, weight(fromMs - LATE_MS, toMs + LATE_MS));
    here = outside === null ? null : Math.max(0, points - outside);
  }
  const bins = [];
  for (let at = binsFromMs; at < toMs && bins.length < BINS_MAX; at += stepMs) {
    const start = Math.max(at, fromMs), end = Math.min(at + stepMs, toMs);
    const during = touched.filter((rise) => rise.toMs > start && rise.fromMs < end);
    bins.push({
      atMs: at, weight: weight(start, end), isGap: during.some((rise) => rise.isGap),
      points: during.filter((rise) => !rise.isGap).reduce((sum, rise) => sum + rise.points * partIn(rise, start, end, weight), 0),
    });
  }
  const all = weight(fromMs, toMs);
  return {
    points, here, outside, isOther: touched.some((rise) => rise.isOther),
    usual: usualOf(rises, weight, Math.max(rows[0]?.at_ms ?? toMs, toMs - LEARN_MS), toMs - HOUR_MS),
    gaps: touched.filter((rise) => rise.isGap).map(({ isGap, isOther, ...rise }) => rise),
    bins: bins.map(({ weight: used, ...bin }) => ({ ...bin, share: all > 0 ? used / all : 0 })),
  };
}

/** The query. rowsOf(name, ...values) runs one of SQL; prices(): token-prices.js; family: only models with this in their id. */
function createLimitUse({ rowsOf, prices }) {
  let sums = null; // { atMs, keptMs, table, untilSlice, slices: [[slice, model, weight]] }

  function weigh(rows, priced) {
    return rows.map((row) => {
      const price = priced.of(row.model);
      return [row.slice, price.id, prices().weightedTokens(row, price.w) * price.usd];
    });
  }

  /** From the start of LEARN_MS on. */
  function slicesAt(nowMs) {
    const priced = createPrices(prices());
    const table = prices().loadPriceTable();
    const untilSlice = Math.floor((nowMs - TAIL_MS) / SLICE_MS);
    if (!sums || sums.table !== table || nowMs < sums.atMs || nowMs - sums.atMs > sums.keptMs) {
      const began = performance.now();
      const slices = weigh(rowsOf('limitSums', Math.floor((nowMs - LEARN_MS) / SLICE_MS) * SLICE_MS, untilSlice * SLICE_MS - 1), priced);
      const keptMs = Math.min(SUMS_KEPT_MS[1], Math.max(SUMS_KEPT_MS[0], (performance.now() - began) * SUMS_TIMES));
      sums = { atMs: nowMs, keptMs, table, untilSlice, slices };
    }
    return [...sums.slices, ...weigh(rowsOf('limitSums', sums.untilSlice * SLICE_MS, nowMs), priced)];
  }

  return ({ key, family, nowMs, ...span }) => {
    const bySlice = new Map();
    for (const [slice, model, weight] of slicesAt(nowMs)) {
      if (!family || model.includes(family)) bySlice.set(slice, (bySlice.get(slice) || 0) + weight);
    }
    const weight = weightsOf([...bySlice].sort((a, b) => a[0] - b[0]));
    return limitUse(rowsOf('limitHistory', key), weight, { nowMs, ...span });
  };
}

module.exports = { TABLE_SQL, SQL: { limitHistory: HISTORY_SQL, limitSums: SUMS_SQL }, prepareHistory, createLimitUse, limitUse, risesOf, weightsOf, LEARN_MS };
