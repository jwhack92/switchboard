// Work that only matters on screen: it runs on a clock while the window can be
// seen, rests while it cannot (minimized, or fully covered), and what is
// overdue runs in the moment the window comes back.
(function () {
  'use strict';

  function create({ doc, now = Date.now, setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id) }) {
    /**
     * Runs `run` every `everyMs`, the first time after that long.
     *   keepsOn()   true: go on while the window is hidden, for work that is under way
     *   always         run on every return to the screen, overdue or not
     * Returns wake(): asks keepsOn again, for work that began in a hidden window.
     */
    return function whileVisible(run, everyMs, { keepsOn = () => false, always = false } = {}) {
      let timer = null;
      let lastAt = now();

      const rests = () => doc.hidden === true && !keepsOn();
      function arm() {
        clearTimer(timer);
        timer = rests() ? null : setTimer(turn, Math.min(everyMs, Math.max(0, lastAt + everyMs - now())));
      }
      function turn() {
        timer = null;
        // Hidden since the timer was set: it waits for the window.
        if (rests()) return;
        lastAt = now();
        try { run(); } finally { arm(); }
      }
      doc.addEventListener('visibilitychange', () => {
        if (doc.hidden) return;
        const since = now() - lastAt;
        // Below 0 the clock was set back, and nobody knows how long it rested.
        if (always || since < 0 || since >= everyMs) { clearTimer(timer); turn(); }
        else if (timer === null) arm();
      });
      arm();
      return function wake() { if (timer === null) arm(); };
    };
  }

  if (typeof window !== 'undefined' && typeof document !== 'undefined' && document.addEventListener) {
    window.whileVisible = create({ doc: document });
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { create };
})();
