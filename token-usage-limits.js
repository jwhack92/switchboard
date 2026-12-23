'use strict';
// token-usage-limits.js: how the limits of the plan rose, and how much of that was used on
// this computer. The history is a table of the token store (token-usage.js): one row for each
// number the service gave, with when it was first and last seen. It goes with the store.
//
//   prepareHistory(db)   main's half: note(parts, atMs) keeps a reading
//   createLimitUse(...)  the query, on the thread of the other queries
//
// The service says whole percents and not how it counts. What a token weighs here is its price
// (token-usage-recent.js). How many points of a limit such a weight is, is learned from the last
// eight days: where the limit rose least for what was used here, nothing else used it much. What
// it rose beyond that was used elsewhere. If something else always uses it, that is not
// seen, and the part from elsewhere is told too small. So: whole points, and only when there are enough.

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
const LOW_SHARE = 0.25;              // not the very lowest: that one is chance
const OUTSIDE_MIN = 1.5;             // points, and ...
const OUTSIDE_SHARE = 0.2;           // ... of the rise: below both it can be the rounding, or the prices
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

/** parts of note(): [{ key, percent, resetsAtMs }], resetsAtMs null for a limit that has not begun. */
function prepareHistory(db) {
  const future = db.prepare('DELETE FROM limit_readings WHERE limit_key = ? AND at_ms > ?'); // the clock was set back since
  const last = db.prepare('SELECT at_ms, seen_ms, percent, resets_ms FROM limit_readings WHERE limit_key = ? ORDER BY at_ms DESC LIMIT 1');
  const seen = db.prepare('UPDATE limit_readings SET seen_ms = ? WHERE limit_key = ? AND at_ms = ?');
  const add = db.prepare('INSERT OR REPLACE INTO limit_readings (limit_key, at_ms, seen_ms, percent, resets_ms) VALUES (?, ?, ?, ?, ?)');
  const old = db.prepare('DELETE FROM limit_readings WHERE seen_ms < ?');
  return db.transaction((parts, atMs) => {
    for (const { key, percent, resetsAtMs } of parts) {
      future.run(key, atMs);
      const before = last.get(key);
      const whole = Math.floor(percent);
      if (before && before.percent === whole && isSameSpan(before.resets_ms, resetsAtMs)) {
        if (before.seen_ms !== atMs) seen.run(atMs, key, before.at_ms);
        continue;
      }
      add.run(key, atMs, atMs, whole, resetsAtMs);
      old.run(atMs - KEPT_MS);
    }
  });
}

/**
 * Each rise: { fromMs, toMs, points, isGap, isLost }. A number that is the same after a gap
 * means that nothing was used in it. isLost: a limit began anew in the gap, and nobody knows how
 * far the one before had come. lengthMs: how long the limit counts.
 */
function risesOf(rows, lengthMs) {
  const rises = [];
  rows.forEach((row, i) => {
    const before = rows[i - 1];
    const isSame = !!before && isSameSpan(before.resets_ms, row.resets_ms);
    const points = isSame ? row.percent - before.percent : row.percent;
    const began = row.resets_ms === null ? row.at_ms : row.resets_ms - lengthMs;
    const fromMs = Math.min(row.at_ms, before ? before.seen_ms : began);
    const isGap = row.at_ms - fromMs > GAP_MS;
    const isLost = isGap && !!before && !isSame && before.resets_ms !== null && before.percent < 100;
    if (points > 0 || isLost) rises.push({ fromMs, toMs: row.at_ms, points: Math.max(0, points), isGap, isLost });
  });
  return rises;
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

/** Points of the limit for each unit of weight, or null while too little is known. */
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
  const low = pieces.sort((a, b) => a - b)[Math.floor((pieces.length - 1) * LOW_SHARE)];
  return Number.isFinite(low) ? low : null;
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
 *   outside   the others, whole points; 0: none that could be told from the rounding
 *   usual     points in an hour of work before the last one, or null
 *   gaps      [{ fromMs, toMs, points, isLost }]: nobody looked then
 *   bins      [{ atMs, share, points, isGap }] of stepMs each; share: of all that was used here in the span
 */
function limitUse(rows, weight, { nowMs = 0, fromMs, toMs, stepMs, binsFromMs, lengthMs }) {
  const rises = risesOf(rows, lengthMs);
  const touched = rises.filter((rise) => rise.toMs > fromMs && rise.fromMs < toMs);
  const isKnown = rows.length > 0 && rows[0].at_ms <= toMs;
  const inside = (rise) => rise.points * partIn(rise, fromMs, toMs, weight);
  const points = isKnown ? touched.reduce((sum, rise) => sum + inside(rise), 0) : null;
  const per = pointsPerWeight(rises, weight, nowMs - LEARN_MS);
  let here = null, outside = null;
  if (points !== null && per !== null && !touched.some((rise) => rise.isLost)) {
    const rest = points - Math.min(points, per * weight(fromMs, toMs));
    outside = rest >= OUTSIDE_MIN && rest >= OUTSIDE_SHARE * points ? Math.round(rest) : 0;
    here = Math.max(0, points - outside);
  }
  const bins = [];
  for (let at = binsFromMs; at < toMs && bins.length < BINS_MAX; at += stepMs) {
    const end = at + stepMs;
    const during = touched.filter((rise) => rise.toMs > at && rise.fromMs < end);
    bins.push({
      atMs: at, weight: weight(Math.max(at, fromMs), Math.min(end, toMs)), isGap: during.some((rise) => rise.isGap),
      points: during.filter((rise) => !rise.isGap).reduce((sum, rise) => sum + rise.points * partIn(rise, at, end, weight), 0),
    });
  }
  const all = weight(fromMs, toMs);
  return {
    points, here, outside,
    usual: usualOf(rises, weight, Math.max(rows[0]?.at_ms ?? toMs, toMs - LEARN_MS), toMs - HOUR_MS),
    gaps: touched.filter((rise) => rise.isGap).map(({ isGap, ...rise }) => rise),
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
