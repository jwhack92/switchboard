'use strict';
// log-repeats.js: an error or a warning that comes back all the time is written
// three times, and then once in ten minutes with how often it came in between.
// main.js loads this file after its reloader line: a change here needs an app restart.

const TIMES = 3;
const AGAIN_MS = 10 * 60 * 1000;
const MOST = 200;       // texts remembered; the one seen first is forgotten
const TEXT_MAX = 300;

const textOf = (data) => data.map((part) => (part instanceof Error ? `${part.name}: ${part.message}` : String(part)))
  .join(' ').slice(0, TEXT_MAX);

/** A hook of electron-log: the message to write, or false. It is asked once for each transport. */
function createRepeatHook({ now = () => performance.now() } = {}) {
  const seen = new Map();
  return (message, transport, name) => {
    if (message.level !== 'error' && message.level !== 'warn') return message;
    try {
      const key = `${name || transport?.level} ${textOf(message.data)}`;
      let entry = seen.get(key);
      if (!entry) {
        entry = { times: 0, left: 0, at: 0 };
        seen.set(key, entry);
        if (seen.size > MOST) seen.delete(seen.keys().next().value);
      }
      if (entry.times >= TIMES && now() - entry.at < AGAIN_MS) {
        entry.left++;
        return false;
      }
      const { left } = entry;
      Object.assign(entry, { times: entry.times + 1, left: 0, at: now() });
      return left ? { ...message, data: [...message.data, `(and ${left} more times before)`] } : message;
    } catch { return message; }
  };
}

module.exports = { createRepeatHook };
