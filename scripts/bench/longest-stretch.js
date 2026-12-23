'use strict';

// What a processor profile says of its longest stretch without a pause: which functions
// were at work in it, each with what it called. Pure.

const IDLE = new Set(['(idle)', '(root)']);

/** profile: as Profiler.stop answers it. { ms, top: [{ name, ms, own }] }, the most first. */
function longestStretch(profile, { most = 14, gapMs = 3 } = {}) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map();
  for (const node of profile.nodes) for (const child of node.children || []) parent.set(child, node.id);
  let best = { from: 0, to: 0, ms: 0 };
  let from = -1, busy = 0, idle = 0;
  const { samples, timeDeltas } = profile;
  for (let i = 0; i < samples.length; i++) {
    const ms = (timeDeltas[i + 1] || 0) / 1000; // the time until the next sample is that of this one
    if (IDLE.has(nodes.get(samples[i]).callFrame.functionName)) {
      idle += ms;
      if (idle > gapMs) { from = -1; busy = 0; }
      continue;
    }
    if (from < 0) from = i;
    idle = 0;
    busy += ms;
    if (busy > best.ms) best = { from, to: i, ms: busy };
  }
  const sums = new Map();
  for (let i = best.from; i <= best.to; i++) {
    const ms = (timeDeltas[i + 1] || 0) / 1000;
    const seen = new Set();
    for (let id = samples[i], isOwn = true; id !== undefined; id = parent.get(id), isOwn = false) {
      const { functionName, url, lineNumber } = nodes.get(id).callFrame;
      const name = `${functionName || '(anonymous)'} ${url ? `${url.split('/').pop()}:${lineNumber + 1}` : ''}`.trim();
      if (seen.has(name) || IDLE.has(functionName)) continue;
      seen.add(name);
      const sum = sums.get(name) || { name, ms: 0, own: 0 };
      sum.ms += ms;
      if (isOwn) sum.own += ms;
      sums.set(name, sum);
    }
  }
  const all = [...sums.values()];
  const by = (what) => all.toSorted((a, b) => b[what] - a[what]).slice(0, most);
  return { ms: best.ms, top: by('ms'), own: by('own') };
}

/**
 * What a trace (devtools.timeline) says of the longest task of the page: { ms, parts: [{ name, ms, count }] }, the most
 * first. For what a processor profile has as "(program)": style, layout and painting.
 */
function longestTask(events) {
  const whole = events.filter((e) => e.ph === 'X' && e.dur);
  // Several processes are in it. The page is the thread with the most layout.
  const layouts = new Map();
  for (const e of whole) if (e.name === 'Layout' || e.name === 'UpdateLayoutTree') layouts.set(`${e.pid} ${e.tid}`, (layouts.get(`${e.pid} ${e.tid}`) || 0) + e.dur);
  const thread = [...layouts].sort((a, b) => b[1] - a[1])[0]?.[0];
  const mine = whole.filter((e) => `${e.pid} ${e.tid}` === thread);
  const task = mine.filter((e) => e.name === 'RunTask').sort((a, b) => b.dur - a.dur)[0];
  if (!task) return { ms: 0, parts: [] };
  const sums = new Map();
  for (const e of mine) {
    if (e === task || e.ts < task.ts || e.ts + e.dur > task.ts + task.dur) continue;
    const sum = sums.get(e.name) || { name: e.name, ms: 0, count: 0 };
    sum.ms += e.dur / 1000;
    sum.count++;
    sums.set(e.name, sum);
  }
  return { ms: task.dur / 1000, parts: [...sums.values()].sort((a, b) => b.ms - a.ms) };
}

module.exports = { longestStretch, longestTask };
