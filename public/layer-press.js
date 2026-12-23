// layer-press.js: a press is for what lay under the pointer when it began.
//
// Two ways in which it was not. Whoever double-clicks an entry of a menu or a button of
// the status bar opens a box with the first click, and the second one met the ground
// beside that box and closed it: something flashed, and nothing was there. And whoever
// selected text in a box and let go beside it had clicked on the ground, as the browser
// sees it: the box closed, and what was typed in it was gone.
//
// So the second click of a double click counts only in the layer the first one was in, and
// on its ground only when the first was there too: a box that got smaller with the first
// click has its ground there now. A click on the ground counts only when it was pressed
// there. A menu that is drawn anew after each press is no layer here: two quick clicks in
// it are two.
//
// Heard on the window before all others, so that no box needs a rule of its own.

(function () {
  'use strict';

  /** The grounds: a box over the page lies in one of these. */
  const GROUNDS = '.modal-overlay, .add-project-overlay, .new-session-overlay, .task-confirm-overlay, .gg-overlay, .process-view-overlay, .quick-switch-overlay';

  /** listen(type, heard) puts a listener ahead of all others. */
  function watchPresses(listen) {
    let first = null;   // the layer of the first press of a row, or null for the page itself
    let onGround = false; // that press was beside the box
    let pressed = null; // what the last press began on

    const layerOf = (el) => el?.closest?.(GROUNDS) || null;
    const isGround = (el) => !!el?.matches?.(GROUNDS);
    /** A later click of a row, on something else than the first one. */
    const isStray = (e) => e.detail > 1 && (layerOf(e.target) !== first || (isGround(e.target) && !onGround));
    const drop = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };

    listen('mousedown', (e) => {
      pressed = e.target;
      if (!(e.detail > 1)) { first = layerOf(e.target); onGround = isGround(e.target); }
      else if (isStray(e)) drop(e); // preventDefault: the box keeps the keyboard
    });
    for (const type of ['click', 'dblclick']) {
      listen(type, (e) => {
        if (isStray(e)) drop(e);
        // detail 0: a key or a program pressed it.
        else if (e.detail > 0 && isGround(e.target) && e.target !== pressed) drop(e);
      });
    }
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { watchPresses, GROUNDS };
  else watchPresses((type, heard) => window.addEventListener(type, heard, true));
})();
