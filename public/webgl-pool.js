'use strict';
// --- WebGL context pool ---
//
// Which terminals draw with WebGL. Chromium keeps at most 16 WebGL contexts in
// a renderer process and drops the oldest beyond that, and a terminal whose
// context was dropped used to stay on the slow DOM renderer until it closed.
// So a context is held only while it is worth something:
//   - terminals on screen get one first (up to maxContexts);
//   - the most recently seen hidden ones keep theirs, so switching back and
//     forth stays instant (keepLive, counting the visible ones);
//   - the rest are released, and get a new one when they are shown again.
//
// The pool knows nothing about sessions, tabs or grid cards. It watches each
// terminal's element with an IntersectionObserver, which covers single view
// (display:none), grid cards scrolled away and a hidden terminal area alike.
// reveal() does the same synchronously, for the caller that is about to
// measure a terminal it has just shown.
//
// Loaded before terminal-manager.js, which creates the window's one pool.

(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WebglPool = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
  // Below Chromium's 16, with room for a context the pool does not own.
  const MAX_CONTEXTS = 12;
  const KEEP_LIVE = 8;
  // A context that keeps getting lost (a failing GPU driver) is not asked for
  // again at once: after MAX_LOSSES losses within LOSS_WINDOW_MS, or when one
  // cannot be created at all, wait RETRY_MS.
  const MAX_LOSSES = 3;
  const LOSS_WINDOW_MS = 60000;
  const RETRY_MS = 60000;

  /** Is any part of the element inside the window right now? Forces layout. */
  function isOnScreen(element) {
    const rect = element.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0
      && rect.bottom > 0 && rect.right > 0
      && rect.top < window.innerHeight && rect.left < window.innerWidth;
  }

  function canvasesOf(terminal) {
    return terminal.element ? Array.from(terminal.element.querySelectorAll('canvas')) : [];
  }

  /**
   * @param {object} deps
   * @param {() => object} deps.createAddon  a new, not yet loaded WebglAddon
   * @param {() => void} [deps.onWorking]    the first context is there: WebGL can be used here
   */
  function createWebglPool({
    createAddon,
    onWorking = () => {},
    maxContexts = MAX_CONTEXTS,
    keepLive = KEEP_LIVE,
    onScreen = isOnScreen,
    Observer = typeof IntersectionObserver === 'function' ? IntersectionObserver : null,
    now = Date.now,
    warn = (...args) => console.warn(...args),
  }) {
    const items = new Map();      // element -> item
    let clock = 0;                // orders items by when they were last seen
    let noContextsUntil = 0;
    let works = false;            // there has been a context

    const observer = Observer ? new Observer((records) => {
      for (const record of records) {
        const item = items.get(record.target);
        if (!item || item.visible === record.isIntersecting) continue;
        item.visible = record.isIntersecting;
        item.seen = ++clock;
      }
      rebalance();
    }) : null;

    const live = () => [...items.values()].filter(item => item.addon);
    const oldestHidden = () => live()
      .filter(item => !item.visible)
      .reduce((oldest, item) => (!oldest || item.seen < oldest.seen ? item : oldest), null);

    function attach(item) {
      const { terminal } = item;
      const before = new Set(canvasesOf(terminal));
      let addon = null;
      try {
        addon = createAddon();
        addon.onContextLoss(() => onLoss(item, addon));
        terminal.loadAddon(addon);
      } catch (e) {
        try { if (addon) addon.dispose(); } catch {}
        noContextsUntil = now() + RETRY_MS;
        warn('[terminal] WebGL addon failed, falling back to DOM renderer', e);
        return;
      }
      item.addon = addon;
      // getContext returns the context a canvas already has, and null when that
      // is a 2d one (the addon's link layer).
      item.gl = canvasesOf(terminal).filter(canvas => !before.has(canvas))
        .map(canvas => canvas.getContext('webgl2')).find(Boolean) || null;
      if (works) return;
      works = true;
      onWorking();
    }

    function detach(item) {
      const { addon, gl } = item;
      item.addon = null;
      item.gl = null;
      if (!addon) return;
      try { addon.dispose(); } catch (e) { warn('[terminal] WebGL addon did not dispose cleanly', e); }
      // The addon only removes its canvas, and the context counts against the
      // limit until that is garbage collected. After dispose, so that the addon
      // does not take this for a loss.
      try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
    }

    function onLoss(item, addon) {
      if (item.addon !== addon) return;
      detach(item);
      const at = now();
      item.losses = item.losses.filter(t => at - t < LOSS_WINDOW_MS).concat(at);
      if (item.losses.length >= MAX_LOSSES) item.blockedUntil = at + RETRY_MS;
      rebalance();
    }

    function rebalance() {
      const wanting = [...items.values()]
        .filter(item => item.visible && !item.addon && item.blockedUntil <= now())
        .sort((a, b) => b.seen - a.seen);
      for (const item of wanting) {
        if (noContextsUntil > now()) break;
        if (live().length >= maxContexts) {
          const victim = oldestHidden();
          if (!victim) break;
          detach(victim);
        }
        attach(item);
      }
      for (let extra = live().length - keepLive; extra > 0; extra--) {
        const victim = oldestHidden();
        if (!victim) break;
        detach(victim);
      }
    }

    return {
      /** Take over a terminal's renderer. `owner` has `terminal` (opened) and `element`. */
      add(owner) {
        if (items.has(owner.element)) return;
        items.set(owner.element, {
          terminal: owner.terminal, addon: null, gl: null,
          visible: false, seen: 0, losses: [], blockedUntil: 0,
        });
        observer?.observe(owner.element);
      },

      /**
       * The caller has just shown these terminals: give them their contexts now rather
       * than when the observer reports, one frame later. Does nothing for one whose
       * element is not on screen (a grid card further down).
       */
      reveal(...owners) {
        // All are looked at first: a context changes the page, and the next look would lay it out again.
        const shown = owners.filter((owner) => items.has(owner.element) && onScreen(owner.element));
        if (!shown.length) return;
        for (const { element } of shown) {
          const item = items.get(element);
          item.visible = true;
          item.seen = ++clock;
          // onScreen() does not see clipping by a scroll container, and the
          // observer only reports changes. Observing anew makes it report once
          // more, which corrects a wrong guess.
          observer?.unobserve(element);
          observer?.observe(element);
        }
        rebalance();
      },

      /** Forget a terminal. Call it after terminal.dispose(), so no DOM renderer is built for it. */
      remove(owner) {
        const item = items.get(owner.element);
        if (!item) return;
        observer?.unobserve(owner.element);
        items.delete(owner.element);
        detach(item);
        rebalance();
      },

      has: owner => !!items.get(owner.element)?.addon,
      get size() { return live().length; },
    };
  }

  return { createWebglPool, isOnScreen, MAX_CONTEXTS, KEEP_LIVE, MAX_LOSSES, LOSS_WINDOW_MS, RETRY_MS };
});
