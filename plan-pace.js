'use strict';
// plan-pace.js: how fast the limits of the plan fill up, and whether they last.
//
// Only readings the app had anyway (usage-source.js) go in, and all times are
// instants, so a change of the clock's hour makes no difference. The service
// gives mostly whole percents: a rise of 1 can be next to nothing or nearly 2. So
// something is said only when it holds for both ends of that, a time only when
// they are not far apart, and nothing about what is further away than HORIZON_MS:
// half an hour of work, or of a break, does not go on for days.

const PACE_MS = 30 * 60 * 1000;
const SPAN_MIN_MS = 15 * 60 * 1000;
const READINGS_MIN = 3;
const HORIZON_MS = 5 * 60 * 60 * 1000 + SPAN_MIN_MS; // the five hours limit always ends within it
const RISE_MIN = 3;                   // whole percents, to name a time
const OLD_MS = 12 * 60 * 1000;        // the status bar asks every 5 minutes: two in a row failed
const SAME_RESET_MS = 5 * 60 * 1000;  // the service names one end a second earlier or later each time
const KEEP_MS = 8 * 60 * 60 * 1000;

const LIMITS = { five: ['five_hour', 'session'], week: ['seven_day', 'weekly_all'] };

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const sameReset = (a, b) => Math.abs(a - b) <= SAME_RESET_MS;

/** { atMs, five, week } of a verdict of usage-source.js, each { percent, resetsAtMs } or null; null when it has no numbers. */
function readingOf(verdict) {
  if (!verdict || !Array.isArray(verdict.buckets) || !isNumber(verdict.fetchedAtMs)) return null;
  const of = (names) => {
    for (const name of names) {
      const bucket = verdict.buckets.find((one) => one.key === name && !one.model && isNumber(one.percent) && isNumber(one.resetsAtMs));
      if (bucket) return { percent: Math.max(0, bucket.percent), resetsAtMs: bucket.resetsAtMs };
    }
    return null;
  };
  const reading = { atMs: verdict.fetchedAtMs, five: of(LIMITS.five), week: of(LIMITS.week) };
  return reading.five || reading.week ? reading : null;
}

const isPart = (part) => part === null || (!!part && isNumber(part.percent) && isNumber(part.resetsAtMs));

/** What was saved, without what is damaged, too old or from the future. */
function cleanReadings(saved, nowMs) {
  if (!Array.isArray(saved)) return [];
  return saved.filter((one) => one && isNumber(one.atMs) && one.atMs <= nowMs && one.atMs > nowMs - KEEP_MS && isPart(one.five) && isPart(one.week))
    .sort((a, b) => a.atMs - b.atMs);
}

/** Adds a reading. The same one again changes nothing: then the list itself comes back. */
function addReading(readings, reading) {
  const last = readings.at(-1);
  if (!reading || (last && last.atMs === reading.atMs)) return readings;
  // Later than this one: the clock was set back since.
  return [...readings.filter((one) => one.atMs < reading.atMs && one.atMs > reading.atMs - KEEP_MS), reading];
}

/**
 * How a limit ('five' or 'week') does at the pace of the last 30 minutes:
 *   { kind: 'reached' }        it is used up
 *   { kind: 'lasts' }          until it begins anew
 *   { kind: 'until', atMs }    it is used up about then
 *   null                       not enough is known to say
 */
function paceOf(readings, key, nowMs) {
  const last = readings.at(-1);
  const now = last?.[key];
  if (!now || nowMs < last.atMs || nowMs - last.atMs > OLD_MS || now.resetsAtMs <= nowMs) return null;
  if (now.percent >= 100) return { kind: 'reached' };
  const same = readings.filter((one) => one.atMs >= last.atMs - PACE_MS && one[key] && sameReset(one[key].resetsAtMs, now.resetsAtMs));
  const spanMs = last.atMs - same[0].atMs;
  if (same.length < READINGS_MIN || spanMs < SPAN_MIN_MS) return null;
  const rise = now.percent - same[0][key].percent;
  // It went down: the plan was changed, or the service corrected itself.
  if (same.some((one, i) => i > 0 && one[key].percent < same[i - 1][key].percent)) return null;
  const slack = same.every((one) => Number.isInteger(one[key].percent)) ? 1 : 0;
  const fullAt = (by) => (by <= 0 ? Infinity : last.atMs + ((100 - now.percent) * spanMs) / by);
  const horizon = last.atMs + HORIZON_MS;
  if (fullAt(rise + slack) >= now.resetsAtMs) return now.resetsAtMs <= horizon ? { kind: 'lasts' } : null;
  if (rise >= RISE_MIN * slack && fullAt(rise) <= horizon && fullAt(rise - slack) < now.resetsAtMs) return { kind: 'until', atMs: Math.max(nowMs, fullAt(rise)) };
  return null;
}

module.exports = { readingOf, cleanReadings, addReading, paceOf, sameReset, KEEP_MS };
