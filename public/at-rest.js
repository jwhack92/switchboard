// at-rest.js: no animation runs in a window that nobody works in. Each frame of the
// ring beside a working session is drawn, ten a second in every window, also in the
// two that stand beside the one with the keyboard.
//
// A window is at rest when it has not had the keyboard for a minute, and at once
// when it cannot be seen: hidden, minimized or covered by others. The mark is a class of the
// page; what stands still then is in at-rest.css. What the rows say goes on.
(function () {
  'use strict';

  const REST_AFTER_MS = 60 * 1000;

  /** show(on): called when it changes. Nothing polls: one timer, from the moment the keyboard goes. */
  function createRest({ window, document, show, setTimeout, clearTimeout }) {
    let resting = false;
    let timer = null;

    function set(on) {
      clearTimeout(timer);
      timer = null;
      if (on === resting) return;
      resting = on;
      show(on);
    }

    function look() {
      if (document.hidden) { set(true); return; }
      if (document.hasFocus()) { set(false); return; }
      // Uncovered, but the keyboard is elsewhere: it is looked at, and rests a minute later.
      set(false);
      timer = setTimeout(() => set(!document.hasFocus()), REST_AFTER_MS);
    }

    window.addEventListener('focus', look);
    window.addEventListener('blur', look);
    document.addEventListener('visibilitychange', look);
    look();
    return { isResting: () => resting };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createRest, REST_AFTER_MS };
  if (typeof document === 'undefined') return;

  createRest({
    window, document, setTimeout: window.setTimeout.bind(window), clearTimeout: window.clearTimeout.bind(window),
    show: (on) => document.documentElement.classList.toggle('at-rest', on),
  });
})();
