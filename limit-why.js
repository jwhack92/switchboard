'use strict';
// limit-why.js: main's half of "what used my limit" (public/limit-why.js). The history of the
// limits and the tokens are in the token store; this file says what is asked of it, and
// tells once when the limit of the week rises much faster than it usually does.
//
// Nothing here has a clock: noted() is called with each reading the status bar asked for
// anyway (plan-use.js), and the store answers on a thread of its own.

const { sameReset } = require('./plan-pace');
const { familyOf } = require('./public/limit-why');

const MIN_MS = 60 * 1000;
const HOUR_MS = 60 * MIN_MS;
const DAY_MS = 24 * HOUR_MS;
const FIVE_MS = 5 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

const RISE = { week: 4, five: 25 };  // points within an hour: less is not worth a line
const TIMES_USUAL = 2.5;
const TIMES_UNKNOWN = 2;             // of RISE, while nobody knows what is usual
const QUIET_MS = HOUR_MS;

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const partOf = (reading, key) => (key === 'five' || key === 'week' ? reading?.[key] : reading?.others?.find((one) => one.key === key)) || null;

/** What goes into the history: each limit of a reading. Five hours that do not run are at 0. */
function partsOf(reading) {
  const parts = ['five', 'week'].filter((key) => reading[key]).map((key) => ({ key, ...reading[key] }));
  if (reading.fiveRests) parts.push({ key: 'five', percent: 0, resetsAtMs: null });
  for (const { key, percent, resetsAtMs } of reading.others || []) parts.push({ key, percent, resetsAtMs });
  return parts;
}

/**
 * The span a page asks for, or null: { fromMs, toMs, exact, stepMs, binsFromMs }.
 * range: 'hour', 'today', 'five', 'week', or { fromMs, toMs }. A limit began five hours or seven days before its end.
 */
function spanOf(range, key, reading, at) {
  const hourOf = (ms) => new Date(ms).setMinutes(0, 0, 0);
  const stepped = (span, stepMs) => {
    const hour = hourOf(span.fromMs);
    return { ...span, stepMs, binsFromMs: hour + Math.floor((span.fromMs - hour) / stepMs) * stepMs };
  };
  if (range && typeof range === 'object') {
    const { fromMs, toMs } = range;
    if (!isNumber(fromMs) || !isNumber(toMs) || !(toMs > fromMs) || toMs - fromMs > WEEK_MS) return null;
    return stepped({ fromMs, toMs, exact: true }, HOUR_MS);
  }
  if (range === 'hour') return stepped({ fromMs: at - HOUR_MS, toMs: at, exact: true }, 5 * MIN_MS);
  if (range === 'today') return stepped({ fromMs: new Date(at).setHours(0, 0, 0, 0), toMs: at, exact: true }, HOUR_MS);
  const [own, length, stepMs] = range === 'week' ? [key && key !== 'five' ? key : 'week', WEEK_MS, HOUR_MS] : ['five', FIVE_MS, 15 * MIN_MS];
  const end = partOf(reading, own)?.resetsAtMs;
  const exact = end > at && end - length <= at;
  return stepped({ fromMs: exact ? end - length : at - length, toMs: at, exact }, stepMs);
}

/**
 * { points, fromMs, toMs } of the last hour in one span of the limit, or null when it did not rise. Also null when a
 * number in it went down: one of them was wrong, or the plan is another one.
 */
function lastRise(readings, key) {
  const last = readings.at(-1);
  const now = partOf(last, key);
  if (!now) return null;
  const recent = readings.filter((one) => one.atMs >= last.atMs - HOUR_MS && one.atMs <= last.atMs && partOf(one, key));
  const same = recent.slice(1 + recent.findLastIndex((one) => !sameReset(partOf(one, key).resetsAtMs, now.resetsAtMs))); // another account was read before
  if (same.some((one, i) => i > 0 && Math.floor(partOf(one, key).percent) < Math.floor(partOf(same[i - 1], key).percent))) return null;
  // The last one of those with the lowest number: before it nothing rose.
  const lowest = Math.min(...same.map((one) => Math.floor(partOf(one, key).percent)));
  const first = same.filter((one) => Math.floor(partOf(one, key).percent) === lowest).at(-1);
  const points = Math.floor(now.percent) - lowest;
  return points > 0 ? { points, fromMs: first.atMs, toMs: last.atMs } : null;
}

const isFast = (points, key, usual) => points >= (usual === null ? RISE[key] * TIMES_UNKNOWN : Math.max(RISE[key], usual * TIMES_USUAL));

/**
 * store     { noteLimits(parts, atMs), recent(q), limit(q) } of token-usage.js
 * tell(rise)   shows the line in one window; false: there is none
 * toldAtMs  when it was told last, before this start
 * onTold(atMs)
 */
function createLimitWhy({ store, log, now, noticeOn, tell, titleOf, toldAtMs = 0, onTold = () => {} }) {
  let told = toldAtMs;
  let isAsking = false;
  let readings = [];
  let startMs = -Infinity; // the last reading of the run before: what rose while the app was closed is no news
  let unsure = null;       // a rise that the tokens here did not explain: they can be written late, so it is looked at once more

  /** While the tokens on disk are not all counted, what is missing of them would seem to be from elsewhere. */
  const isCounted = (answer) => answer.scan?.isCounted !== false;

  /** Who used it in this span. */
  async function used(range, key = null) {
    const span = spanOf(range, key, readings.at(-1), now());
    if (!span) return { error: 'bad request: no such span' };
    const { fromMs, toMs, exact } = span;
    return { exact, ...await store.recent({ fromMs, toMs, ...(familyOf(key) && { family: familyOf(key) }) }) };
  }

  /** How the limit rose in this span, hour by hour. */
  async function rose(range, key) {
    const span = spanOf(range, key, readings.at(-1), now());
    if (!span || typeof key !== 'string') return { error: 'bad request: no such span' };
    const { exact, ...rest } = span;
    const answer = await store.limit({ key, family: familyOf(key), lengthMs: key === 'five' ? FIVE_MS : WEEK_MS, ...rest });
    return answer.error || isCounted(answer) ? answer : { ...answer, here: null, outside: null };
  }

  async function tellRise() {
    told = Math.min(told, now()); // the clock was set back: the hour begins again
    if (isAsking || !noticeOn() || now() - told < QUIET_MS) return;
    const key = readings.at(-1)?.week ? 'week' : 'five';
    const latest = lastRise(readings.filter((one) => one.atMs > startMs), key);
    const before = unsure;
    unsure = null;
    if (!latest || latest.points < RISE[key]) return;
    const isAgain = before?.key === key && before.fromMs >= latest.fromMs;
    const rise = isAgain ? before : { key, ...latest };
    isAsking = true;
    try {
      const span = { fromMs: rise.fromMs, toMs: rise.toMs };
      const known = await rose(span, key);
      if (known.error || !isCounted(known) || !isFast(rise.points, key, known.usual)) return;
      const who = await used(span, key);
      if (who.error || !noticeOn()) return;
      const [first] = who.sessions;
      if (!isAgain && (known.outside !== 0 || !(first?.share > 0))) { unsure = rise; return; }
      const isShown = tell({
        key, points: rise.points, ...span, outside: known.outside,
        session: first?.share > 0 ? { sessionId: first.sessionId, title: titleOf(first.sessionId) || first.title || '', share: first.share } : null,
      });
      if (!isShown) return;
      told = now();
      onTold(told);
    } catch (err) {
      log.warn('[plan] what used the limit could not be read:', err.message);
    } finally { isAsking = false; }
  }

  return {
    used, rose,
    /** all: the readings of the last hours; isNew: the last of them came just now. */
    noted(all, isNew = true) {
      readings = all;
      if (!isNew) startMs = all.at(-1)?.atMs ?? startMs;
      if (!isNew || !all.length) return;
      store.noteLimits(partsOf(all.at(-1)), all.at(-1).atMs);
      tellRise();
    },
  };
}

module.exports = { createLimitWhy, spanOf, lastRise, isFast, partsOf };
