// window-parts.js: a key that takes the keyboard from one part of the window to the next
// (part-next and part-prev in app-keys.js): the sidebar, the main view, the file panel
// beside a session, the status bar.
//
// A terminal keeps Tab for its program, so without this nothing but a mouse led from a
// session to the list or to the status bar. Each part is asked for the place that is
// most wanted there: the row the keyboard was on, the terminal, the first button.
//
// Depends on globals when a key is pressed: openSessions, activeSessionId (app.js),
// focusSessionView (open-failure.js), isTerminalShown (terminal-manager.js).
(function () {
  'use strict';

  /** Which of the parts comes next. here: the one with the keyboard, -1 for none. there: whether each is on screen. */
  function nextPart(here, there, step) {
    const n = there.length;
    for (let i = 1; i <= n; i++) {
      const at = here < 0 ? (step > 0 ? i - 1 : n - i) : (((here + i * step) % n) + n) % n;
      if (there[at]) return at;
    }
    return -1;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { nextPart };
  if (typeof window === 'undefined') return;

  const seen = (el) => !!el?.getClientRects().length;
  const byId = (id) => document.getElementById(id);
  const firstStop = (root, not = null) => [...root.querySelectorAll('button, input, select, textarea, a[href], [tabindex="0"]')]
    .find((el) => !el.disabled && el.tabIndex >= 0 && seen(el) && !not?.contains(el));

  function mainStop() {
    const main = byId('main');
    const entry = activeSessionId && isTerminalShown(activeSessionId) ? openSessions.get(activeSessionId) : null;
    if (entry) return { focus: () => focusSessionView(entry) };
    // What was chosen in a list, before the first button of the bar above it.
    return [...main.querySelectorAll('[role="tabpanel"] [tabindex="0"], #jsonl-viewer-body')].find(seen) || firstStop(main, byId('file-panel'));
  }

  // The file panel lies in the main view, so it is looked at before that.
  const PARTS = [
    { root: () => byId('sidebar'), stop: (root) => [...root.querySelectorAll('#sidebar-content [tabindex="0"], [aria-current]:not(.sidebar-tab), .sidebar-tab.active')].find(seen) || firstStop(root) },
    { root: () => byId('main'), stop: mainStop, not: () => byId('file-panel') },
    { root: () => byId('file-panel'), stop: (root) => {
      if (!root.classList.contains('open')) return null; // closed it is there, 0 pixels wide
      const text = root.querySelector('.cm-content');
      return seen(text) ? text : firstStop(root);
    } },
    { root: () => byId('status-bar'), stop: (root) => firstStop(root) },
  ];

  function go(step) {
    const at = document.activeElement;
    const roots = PARTS.map((part) => part.root());
    const stops = PARTS.map((part, i) => (seen(roots[i]) ? part.stop(roots[i]) : null));
    const here = PARTS.findIndex((part, i) => roots[i]?.contains(at) && !part.not?.()?.contains(at));
    const to = nextPart(here, stops.map(Boolean), step);
    if (to >= 0) stops[to].focus();
  }

  window.WindowParts = { go };
})();
