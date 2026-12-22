'use strict';

/** A clock that stands still until a test moves it on. Its timers run in the order of their times. */
function fakeClock() {
  let now = 1791000000000;
  let seq = 0;
  const timers = new Map();
  function earliest(limit) {
    let best = null;
    for (const t of timers.values()) {
      if (t.at > limit) continue;
      if (!best || t.at < best.at || (t.at === best.at && t.id < best.id)) best = t;
    }
    return best;
  }
  return {
    now: () => now,
    setTimeout: (fn, ms) => { const id = ++seq; timers.set(id, { id, fn, at: now + Math.max(0, ms || 0) }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
    count: () => timers.size,
    advance(ms) {
      const target = now + ms;
      for (let t = earliest(target); t; t = earliest(target)) {
        timers.delete(t.id);
        if (t.at > now) now = t.at;
        t.fn();
      }
      now = target;
    },
  };
}

module.exports = { fakeClock };
