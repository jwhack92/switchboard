'use strict';

// What the bench makes of its samples. Pure.

/** null without a sample. */
function summarize(samples) {
  if (!samples.length) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
  return { median, min: sorted[0], max: sorted.at(-1), count: sorted.length };
}

/**
 * pauses: [{ at, ms }], `at` the moment one ended. The time is cut into equal windows, so that one run
 * gives several samples. A window without a pause gives 0: too short to be noted is an answer too.
 */
function longestPerWindow(pauses, { from, to, windows }) {
  const longest = new Array(windows).fill(0);
  for (const { at, ms } of pauses) {
    if (at < from || at >= to) continue;
    const i = Math.floor((at - from) / ((to - from) / windows));
    longest[i] = Math.max(longest[i], ms);
  }
  return longest;
}

// Of one processor. The app always does a little (a timer, a drawing), and so does the bench by asking.
const BUSY_SAMPLE = 0.4;
const BUSY_STRETCH = 0.1;

/**
 * samples: [{ from, to, cores }] in order. The start of the first stretch of stretchMs in which nothing was
 * going on, or null when there is none yet.
 */
function quietAt(samples, { stretchMs }) {
  let first = 0;
  let work = 0; // cores * ms since samples[first]
  const drop = () => { work -= samples[first].cores * (samples[first].to - samples[first].from); first++; };
  for (let i = 0; i < samples.length; i++) {
    const { from, to, cores } = samples[i];
    if (cores > BUSY_SAMPLE) { first = i + 1; work = 0; continue; }
    work += cores * (to - from);
    while (first < i && to - samples[first + 1].from >= stretchMs) drop();
    const length = to - samples[first].from;
    if (length >= stretchMs && work / length <= BUSY_STRETCH) return samples[first].from;
  }
  return null;
}

const shown = (n) => (Math.abs(n) >= 100 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(1));

/** One line per number, below a heading. misses: how many samples are not there; missing: why the last of them. */
function formatTable(metrics) {
  const width = Math.max(...metrics.map((m) => m.name.length));
  const lines = [`${''.padEnd(width)}  ${'median'.padStart(10)}  ${'spread'.padStart(17)}  samples`];
  for (const { name, unit, samples, misses, missing } of metrics) {
    const s = summarize(samples);
    if (!s) { lines.push(`${name.padEnd(width)}  not measured: ${missing || 'no sample'}`); continue; }
    const spread = s.count > 1 ? `${shown(s.min)} – ${shown(s.max)}` : '–';
    lines.push(`${name.padEnd(width)}  ${`${shown(s.median)} ${unit}`.padStart(10)}  ${spread.padStart(17)}  ${String(s.count).padStart(7)}${misses ? ` (and ${misses} missing: ${missing})` : ''}`);
  }
  return lines;
}

module.exports = { summarize, longestPerWindow, quietAt, formatTable };
