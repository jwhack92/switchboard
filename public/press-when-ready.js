// press-when-ready.js: until all scripts of the page have run, a press reaches nobody.
//
// The scripts run one by one, and a press can come between two of them. Many listeners are
// there from the moment their script runs, and use what a later script brings: such a press
// ended in an error. What main sends waits for the same reason (preload.js). A press does
// not wait: what lies under the pointer is another thing by then.
//
// It comes before all listeners on the window. What the browser does with a key by itself,
// a letter in a field or the Tab key, it still does.

(function () {
  'use strict';

  const PRESSES = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu',
    'keydown', 'keyup', 'copy', 'pointerover'];

  function waitForScripts(win, doc) {
    if (doc.readyState !== 'loading' && doc.readyState !== 'interactive') return; // deferred scripts run in the second
    const stop = (e) => e.stopImmediatePropagation();
    for (const type of PRESSES) win.addEventListener(type, stop, { capture: true });
    doc.addEventListener('DOMContentLoaded', () => {
      for (const type of PRESSES) win.removeEventListener(type, stop, { capture: true });
    }, { once: true });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { waitForScripts, PRESSES };
  else waitForScripts(window, document);
})();
