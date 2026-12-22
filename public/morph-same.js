'use strict';
// --- morphdom without the parts that are the same ---
//
// The session list is built anew on every change and morphdom puts the
// differences into the one on screen. To find them it asks every element for
// its attributes, and an attribute that a script has asked for stays an object
// of its own for as long as its element: 25 MB in each window for a list of
// 1,200 sessions, most of it for icons that never change.
//
// So a row that is the same in both is not looked into. isEqualNode() compares
// inside the browser and makes no such objects. Only rows and icons are asked
// about: the lists around them keep what the user has opened, which the new
// ones do not know (onBeforeElUpdated in sidebar.js).
//
// Loaded right after morphdom, in whose place it puts itself.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.morphdom = api.withoutTheSame(root.morphdom);
})(typeof window !== 'undefined' ? window : globalThis, function () {
  const isLeaf = (el) => el.localName === 'svg' || el.matches('.session-item');

  function withoutTheSame(morphdom) {
    return function (from, to, options = {}) {
      const { onBeforeElUpdated } = options;
      return morphdom(from, to, {
        ...options,
        onBeforeElUpdated(fromEl, toEl) {
          const go = onBeforeElUpdated ? onBeforeElUpdated(fromEl, toEl) : true;
          if (go === false) return false;
          return isLeaf(fromEl) && fromEl.isEqualNode(toEl) ? false : go;
        },
      });
    };
  }

  return { withoutTheSame };
});
