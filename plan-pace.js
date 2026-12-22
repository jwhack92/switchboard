'use strict';
// plan-pace.js: how fast the limits of the plan fill up, and whether they last.
//
// Only readings the app had anyway (usage-source.js) go in, and all times are
// instants, so a change of the clock's hour makes no difference. The service
// gives mostly whole percents: a rise of 1 can be next to nothing or nearly 2. So
// something is said only when it holds for both ends of that, a time only when
// they are not far apart, and nothing about what is further away than HORIZON_MS:
// an hour of work, or of a break, does not go on for days. A week has its own pace:
// what was used since it began, with its nights and breaks (averageOf).
//
// A plan can have more limits than the two everybody knows, one for a model for
// example. They are in `others` of a reading, under the names the service gives them.

const PACE_MS = 60 * 60 * 1000;
const SPAN_MIN_MS = 15 * 60 * 1000;
const READINGS_MIN = 3;
const HORIZON_MS = 5 * 60 * 60 * 1000 + SPAN_MIN_MS; // the five hours limit always ends within it
const RISE_MIN = 3;                   // whole percents, to name a time
const OLD_MS = 12 * 60 * 1000;        // the status bar asks every 5 minutes: two in a row failed
const SAME_RESET_MS = 5 * 60 * 1000;  // the service names one end a second earlier or later each time
const KEEP_MS = 8 * 60 * 60 * 1000;

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
const OTHERS_MAX = 8;

const LIMITS = { five: ['five_hour', 'session'], week: ['seven_day', 'weekly_all'] };

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const sameReset = (a, b) => Math.abs(a - b) <= SAME_RESET_MS;
const partOf = (reading, key) => reading?.[key] ?? reading?.others?.find((one) => one.key === key) ?? null;
const isWeekly = (key) => key === 'week' || /^(weekly|seven_day)/.test(key);

/** The name of a limit nobody here knows: "Week (Opus)" for one of a model, else what the service calls it. */
function nameOf({ key, model }) {
  if (model) return isWeekly(key) ? `Week (${model})` : `${model} (${words(key)})`;
  const rest = /^(?:seven_day|weekly)_(.+)/.exec(key)?.[1];
  const text = words(rest || key);
  return rest ? `Week (${text})` : text;
}
const words = (key) => {
  const text = String(key).replace(/[_\s]+/g, ' ').trim().slice(0, 40);
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** The limits beside the two. One that the service names in both places of its answer is there once. */
function othersOf(buckets) {
  const known = new Set(Object.values(LIMITS).flat());
  const others = new Map();
  const isUsable = (one) => isNumber(one.percent) && isNumber(one.resetsAtMs) && (one.model || !known.has(one.key));
  const isRow = (one) => one.source === 'limits';
  const all = buckets.filter(isUsable);
  for (const one of [...all.filter(isRow), ...all.filter((other) => !isRow(other))]) {
    // Rounded in one of the two places.
    const isTwin = (row) => Math.abs(row.percent - one.percent) < 1 && sameReset(row.resetsAtMs, one.resetsAtMs);
    if (!isRow(one) && all.some((row) => isRow(row) && isTwin(row))) continue;
    const key = one.model ? `${one.key}:${one.model}` : one.key;
    if (!others.has(key)) others.set(key, { key, name: nameOf(one), percent: Math.max(0, one.percent), resetsAtMs: one.resetsAtMs });
  }
  return [...others.values()].slice(0, OTHERS_MAX);
}

/**
 * { atMs, five, week } of a verdict of usage-source.js, each { percent, resetsAtMs } or null; null when it has no numbers.
 * others: [{ key, name, percent, resetsAtMs }], only when there are any. fiveRests: no five hours are running now.
 */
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
  const others = othersOf(verdict.buckets);
  if (others.length) reading.others = others;
  if (!reading.five && verdict.buckets.some((one) => LIMITS.five.includes(one.key) && one.percent === 0)) reading.fiveRests = true;
  return reading.five || reading.week || others.length ? reading : null;
}

const isPart = (part) => part === null || (!!part && isNumber(part.percent) && isNumber(part.resetsAtMs));

/** What was saved, without what is damaged, too old or from the future. */
function cleanReadings(saved, nowMs) {
  if (!Array.isArray(saved)) return [];
  return saved.filter((one) => one && isNumber(one.atMs) && one.atMs <= nowMs && one.atMs > nowMs - KEEP_MS && isPart(one.five) && isPart(one.week)
    && (one.others === undefined || (Array.isArray(one.others) && one.others.every((other) => other && isPart(other) && typeof other.key === 'string' && typeof other.name === 'string'))))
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
 * How a limit ('five', 'week' or the key of another) does at the pace of the last hour:
 *   { kind: 'reached' }        it is used up
 *   { kind: 'lasts' }          until it begins anew
 *   { kind: 'until', atMs }    it is used up about then
 *   null                       not enough is known to say
 * The last two with spanMs: how much of the hour is known.
 */
function paceOf(readings, key, nowMs) {
  const last = readings.at(-1);
  const now = partOf(last, key);
  if (!now || nowMs < last.atMs || nowMs - last.atMs > OLD_MS || now.resetsAtMs <= nowMs) return null;
  if (now.percent >= 100) return { kind: 'reached' };
  const same = readings.filter((one) => one.atMs >= last.atMs - PACE_MS && sameReset(partOf(one, key)?.resetsAtMs, now.resetsAtMs)).map((one) => ({ atMs: one.atMs, percent: partOf(one, key).percent }));
  const spanMs = last.atMs - same[0].atMs;
  if (same.length < READINGS_MIN || spanMs < SPAN_MIN_MS) return null;
  const rise = now.percent - same[0].percent;
  // It went down: the plan was changed, or the service corrected itself.
  if (same.some((one, i) => i > 0 && one.percent < same[i - 1].percent)) return null;
  const slack = same.every((one) => Number.isInteger(one.percent)) ? 1 : 0;
  const fullAt = (by) => (by <= 0 ? Infinity : last.atMs + ((100 - now.percent) * spanMs) / by);
  const horizon = last.atMs + HORIZON_MS;
  if (fullAt(rise + slack) >= now.resetsAtMs) return now.resetsAtMs <= horizon ? { kind: 'lasts', spanMs } : null;
  if (rise >= RISE_MIN * slack && fullAt(rise) <= horizon && fullAt(rise - slack) < now.resetsAtMs) return { kind: 'until', atMs: Math.max(nowMs, fullAt(rise)), spanMs };
  return null;
}

/**
 * How a limit of a week does when the rest of it goes like what has passed:
 *   { kind: 'lasts', percent, isWhole: true }   so much is used when it begins anew
 *   { kind: 'until', atMs, isWhole: true }      it is used up about then
 *   null                                        not in its first day, and when the rounding would decide
 */
function averageOf(readings, key, nowMs) {
  const last = readings.at(-1);
  const now = partOf(last, key);
  if (!now || !isWeekly(key) || now.percent >= 100 || nowMs < last.atMs || nowMs - last.atMs > OLD_MS || now.resetsAtMs <= nowMs) return null;
  const beganMs = now.resetsAtMs - WEEK_MS;
  const passedMs = last.atMs - beganMs;
  if (passedMs < DAY_MS) return null;
  const slack = Number.isInteger(now.percent) ? 1 : 0;
  const atEnd = (percent) => (percent * WEEK_MS) / passedMs;
  if (atEnd(now.percent + slack) <= 100) return { kind: 'lasts', percent: Math.round(atEnd(now.percent)), isWhole: true };
  if (atEnd(now.percent - slack) > 100) return { kind: 'until', atMs: Math.max(nowMs, beganMs + (100 * passedMs) / now.percent), isWhole: true };
  return null;
}

module.exports = { nameOf, readingOf, cleanReadings, addReading, paceOf, averageOf, sameReset, KEEP_MS };
