'use strict';

// What the comparison of two versions (features.js) makes of its numbers. Pure.

/** Worse by more than a tenth, and by more than what `least` calls noise. All numbers are better when they are smaller. */
function verdict(before, after, least = 0) {
  if (before === undefined || after === undefined) return after === undefined ? 'gone' : 'new';
  const more = after - before;
  if (Math.abs(more) <= least) return '';
  if (more > Math.abs(before) * 0.1) return 'WORSE';
  return -more > Math.abs(before) * 0.1 ? 'better' : '';
}

/**
 * What one opening leaves behind. counts: [{ times, ...numbers }], one per look, the first after some
 * openings that filled caches. It leaks when it went up in both halves; `least` per opening is noise.
 */
function leftBehind(counts, least) {
  const [first, middle, last] = counts;
  const out = {};
  for (const name of Object.keys(least)) {
    const early = (middle[name] - first[name]) / (middle.times - first.times);
    const late = (last[name] - middle[name]) / (last.times - middle.times);
    out[name] = { each: (last[name] - first[name]) / (last.times - first.times), grows: early > least[name] && late > least[name] };
  }
  return out;
}

const shown = (n) => (n === undefined ? '–' : Math.abs(n) >= 100 || Number.isInteger(n) ? String(Math.round(n)) : n.toFixed(Math.abs(n) < 1 ? 2 : 1));

/** results: [{ label, numbers: [{ group, name, unit, value, least }] }], one or two of them. */
function compareTable(results) {
  const [before, after] = results.length > 1 ? results : [null, results[0]];
  const key = (n) => `${n.group}\n${n.name}`;
  const old = new Map((before?.numbers || []).map((n) => [key(n), n]));
  const rows = after.numbers.map((n) => ({ ...n, before: old.get(key(n))?.value, was: old.has(key(n)) }));
  for (const n of before?.numbers || []) if (!after.numbers.some((m) => key(m) === key(n))) rows.push({ ...n, before: n.value, value: undefined });
  const width = Math.max(...rows.map((r) => r.name.length + r.unit.length + 5));
  const lines = [`${''.padEnd(width)}${results.map((r) => r.label.padStart(12)).join('')}`];
  let group = null;
  for (const r of rows) {
    if (r.group !== group) { group = r.group; lines.push('', group); }
    const cells = (before ? [r.before, r.value] : [r.value]).map((v) => shown(v).padStart(12)).join('');
    lines.push(`${`  ${r.name}${r.unit ? `, ${r.unit}` : ''}`.padEnd(width)}${cells}${before ? `  ${verdict(r.before, r.value, r.least)}` : ''}`.trimEnd());
  }
  return lines;
}

module.exports = { verdict, leftBehind, compareTable };
