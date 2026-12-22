// When a window asks main which sessions run, and reads the screens of its own.
//
// Everything such a check can find is announced: a start, an end, a new id, a
// signal, output. So a check follows a change, and one more after it, because
// the change can still be on its way to the screen when the first one looks.
// A terminal that is still behind its output counts as a change (signals-client.js).
// With nothing changed there is only a slow check while the window can be seen,
// and none while it cannot.
(function () {
  'use strict';

  const CHECKS_PER_CHANGE = 2;

  function create({ fastMs, idleMs, isHidden = () => false }) {
    let left = 0;        // checks still to come after a change
    let changed = false; // since the last check began

    return {
      /** Something changed. True when the next check has to be set again. */
      changed() {
        const first = !changed;
        changed = true;
        return first;
      },
      /** A check begins. `byTimer`: nobody asked for it, so it is no change by itself. */
      begins(byTimer) {
        if (changed || !byTimer) left = CHECKS_PER_CHANGE;
        changed = false;
        if (left > 0) left -= 1;
      },
      /** How long until the next check; null: none before something changes or the window is seen. */
      delay(running) {
        if (changed || (left > 0 && running > 0)) return fastMs;
        return isHidden() ? null : idleMs;
      },
    };
  }

  const api = { create };
  if (typeof window !== 'undefined') window.SessionCheck = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
