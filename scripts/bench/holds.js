'use strict';

// What held a thread up, out of its processor profile: every stretch without a
// break, how long it was and which code it was. Pure.

/** Frames that are no work of the app: V8 has no JavaScript to show for them. */
const NOTHING = new Set(['(idle)', '(program)', '(root)']);

/** "db.js:732 getAllCached" for the app's own code, null for anything else. */
function placeOf({ url, functionName, lineNumber }, appDir) {
  const file = url.replace(/^file:\/\//, '');
  if (!file.startsWith(appDir + '/') || file.includes('/node_modules/')) return null;
  return `${file.slice(appDir.length + 1)}:${lineNumber + 1} ${functionName || '(anonymous)'}`;
}

/**
 * profile: what Profiler.stop answers. Answers [{ at, ms, path, self }] of the stretches of fromMs or more, in
 * order. at: ms since the profile began. path: the app's functions down the heaviest branch, outermost first.
 * self: where the time itself went, the three largest, also outside the app.
 */
function holdsOf(profile, { fromMs = 8, appDir }) {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const parents = new Map();
  for (const node of profile.nodes) for (const child of node.children || []) parents.set(child, node.id);
  const holds = [];
  let ms = 0, startedAt = 0, own = new Map();

  function end() {
    if (ms >= fromMs) holds.push({ at: startedAt, ms, ...describe(own) });
    ms = 0;
    own = new Map();
  }

  function describe(ownTimes) {
    const total = new Map(); // node id → its time with all below it
    const self = new Map();
    for (const [id, time] of ownTimes) {
      for (let at = id; at !== undefined; at = parents.get(at)) total.set(at, (total.get(at) || 0) + time);
      const { callFrame } = nodes.get(id);
      const name = placeOf(callFrame, appDir) || callFrame.functionName || '(anonymous)';
      self.set(name, (self.get(name) || 0) + time);
    }
    const path = [];
    let at = [...total.keys()].find((id) => !parents.has(id));
    while (at !== undefined) {
      const place = placeOf(nodes.get(at).callFrame, appDir);
      if (place && place !== path.at(-1)) path.push(place);
      const below = (nodes.get(at).children || []).filter((id) => total.has(id)).sort((a, b) => total.get(b) - total.get(a))[0];
      at = total.get(below) >= total.get(at) * 0.4 ? below : undefined;
    }
    const top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name, time]) => `${name} ${time.toFixed(1)}`);
    return { path, self: top };
  }

  let at = 0;
  profile.samples.forEach((id, i) => {
    // A delta is the time since the sample before: it belongs to that one.
    at += profile.timeDeltas[i] / 1000;
    const time = (profile.timeDeltas[i + 1] || 0) / 1000;
    if (NOTHING.has(nodes.get(id).callFrame.functionName)) { end(); return; }
    if (!ms) startedAt = at;
    ms += time;
    own.set(id, (own.get(id) || 0) + time);
  });
  end();
  return holds;
}

/** Holds of the same work as one line, those that cost most first: { what, count, total, longest, self }. */
function groupHolds(holds, depth = 3) {
  const groups = new Map();
  for (const { ms, path, self } of holds) {
    const what = path.slice(0, depth).join(' > ') || self[0]?.replace(/ [\d.]+$/, '') || '?';
    const group = groups.get(what) || { what, count: 0, total: 0, longest: 0, self };
    group.count++;
    group.total += ms;
    if (ms > group.longest) { group.longest = ms; group.self = self; }
    groups.set(what, group);
  }
  return [...groups.values()].sort((a, b) => b.total - a.total);
}

module.exports = { holdsOf, groupHolds };
