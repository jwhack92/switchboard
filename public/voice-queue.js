// One voice for all windows: what is to be said waits until the voice is free.
//
// Measured in this Electron with a real engine: the windows share one voice.
// Two texts from two windows follow each other, but speechSynthesis.cancel() in
// one window also ends what another is saying. So a text is spoken only while
// its window holds the lock, and nobody cancels what is not his own.
//
//   add(item)     { id, kind: 'attention'|'finished'|'reply'|'notice', prepare }
//                 prepare(item) is asked when its turn has come, and answers
//                 { text, opts } or null: by then it may no longer be true.
//   drop(test)    what waits and matches is not said any more
//   stop(test)    the same, and what is being said ends if it matches
//   rename(a, b)  what is a's is b's from now on
//   current()     the item being said, or null
//
// Nothing runs while nothing waits.

(function () {
  'use strict';

  const LOCK = 'switchboard-voice';

  /** Longer than any voice needs. An engine whose device went away may never say that it is done. */
  const longestMs = (text, rate) => 20000 + (text.length * 250) / Math.min(rate || 1, 1);

  function create({ tts, locks, onResult = () => {} }) {
    const waiting = [];
    let now = null;
    let running = false;

    function add(item) {
      if (item.kind === 'reply') stop((other) => other.kind === 'reply'); // the newest is the one on screen
      else drop((other) => other.kind === item.kind && other.id === item.id);
      // Somebody who waits for you comes before somebody who is done.
      const at = item.kind === 'attention' ? waiting.findIndex((other) => other.kind === 'finished') : -1;
      waiting.splice(at < 0 ? waiting.length : at, 0, item);
      run();
    }

    function drop(test) {
      for (let i = waiting.length - 1; i >= 0; i--) if (test(waiting[i])) waiting.splice(i, 1);
    }

    function stop(test) {
      drop(test);
      if (!now || !test(now)) return;
      now.over = true;
      if (now.done) { tts.cancel(); now.done(); }
    }

    async function run() {
      if (running) return;
      running = true;
      while (waiting.length) {
        if (locks) await locks.request(LOCK, sayNext).catch(() => { waiting.length = 0; });
        else await sayNext();
      }
      running = false;
    }

    async function sayNext() {
      const item = waiting.shift();
      if (!item) return; // it was dropped while another window spoke
      now = item;
      try {
        const said = await item.prepare(item);
        if (said && said.text && !item.over) await say(item, said);
      } catch (err) {
        console.error('[speech]', err);
      }
      now = null;
    }

    function say(item, { text, opts }) {
      return new Promise((resolve) => {
        const timer = setTimeout(() => { tts.cancel(); item.done(); onResult('timeout'); }, longestMs(text, opts && opts.rate));
        item.done = () => { clearTimeout(timer); resolve(); };
        const ok = tts.speak(text, {
          ...opts,
          onend: () => { item.done(); onResult(null); },
          onerror: (err) => {
            item.done();
            if (err !== 'interrupted' && err !== 'canceled') onResult(err);
          },
        });
        if (!ok) item.done();
      });
    }

    /** The session goes on under a new id. */
    function rename(oldId, newId) {
      for (const item of [now, ...waiting]) if (item && item.id === oldId) item.id = newId;
    }

    return { add, drop, stop, rename, current: () => now };
  }

  window.VoiceQueue = { create };
})();
