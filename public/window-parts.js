// window-parts.js: F6 and Shift+F6 take the keyboard from part to part of the window, in the
// order they are seen: the sidebar, the terminal or page, the file panel beside it. What cannot
// be seen is passed over, and each part has the keyboard again where it was.
//
//   WindowParts.go(1)    the next one, go(-1) the one before (WINDOW_SHORTCUTS in grid-view.js)
//
// The header and the status bar are no parts: with them the way from the terminal to the list
// and back would not be one key.
//
// Reads when called: openSessions, activeSessionId (app.js), focusSessionView (open-failure.js),
// SidebarKeys (sidebar-keys.js), isDialogOpen (dialogs.js), closeOpenMenus (open-menus.js).
(function () {
  'use strict';

  /** at: -1 when the keyboard is in none of them. */
  function nextPart(at, step, count) {
    if (at < 0) return step > 0 ? 0 : count - 1;
    return (at + step + count) % count;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { nextPart };
  if (typeof window === 'undefined') return;

  const STOPS = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';
  // Where a part is read or typed in. Without one its first stop is taken.
  const PLACES = '.cm-content, [role="listbox"], [role="region"][tabindex="0"]';
  const part = (id) => document.getElementById(id);
  const isSeen = (el) => !!el && el.getClientRects().length > 0;
  const canHave = (el) => isSeen(el) && !el.disabled && el.tabIndex >= 0 && getComputedStyle(el).visibility !== 'hidden';
  const had = new Map(); // part -> what had the keyboard there last. Not held on to: it may be in a terminal that is closed since

  /** Gives it to what had it there, else to its place, else to its first stop. False without any. */
  function enter(box, isOther = () => false) {
    const before = had.get(box)?.deref();
    const first = (selector) => [...box.querySelectorAll(selector)].find((one) => canHave(one) && !isOther(one));
    const el = before?.isConnected && isSeen(before) && !isOther(before) ? before : first(PLACES) || first(STOPS);
    el?.focus();
    return !!el && box.contains(document.activeElement);
  }

  const inPanel = (el) => !!part('file-panel')?.contains(el);
  const PARTS = [
    { box: () => part('sidebar'), enter: (box) => window.SidebarKeys.enter() || enter(box) },
    { box: () => part('main'), has: (el) => part('main').contains(el) && !inPanel(el), enter(box) {
      const entry = openSessions.get(activeSessionId);
      if (!entry || !isSeen(entry.element)) return enter(box, inPanel);
      focusSessionView(entry);
      return true;
    } },
    { box: () => part('file-panel'), enter: (box) => enter(box) },
  ];

  function go(step) {
    const from = document.activeElement;
    const parts = PARTS.filter(({ box }) => isSeen(box()));
    if (!parts.length) return;
    let at = parts.findIndex(({ box, has = (el) => box().contains(el) }) => has(from));
    if (at >= 0) had.set(parts[at].box(), new WeakRef(from));
    // One with nothing in it for the keyboard is passed over.
    for (let left = parts.length; left > 0; left--) {
      at = nextPart(at, step, parts.length);
      if (parts[at].enter(parts[at].box())) return;
    }
  }

  window.WindowParts = { go };
  // Pressed in a preview, a page of its own: main hears it there (frame-keys.js).
  window.api?.onWindowPart?.((step) => { if (!isDialogOpen()) { closeOpenMenus(); go(step); } });
})();
