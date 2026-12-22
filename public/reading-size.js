'use strict';
// --- Text size in files and messages ---
//
// One size, in percent, for the file editor, the previews and the message history:
// the global setting readingSize. Ctrl+wheel over one of them changes it, and Ctrl+plus,
// Ctrl+minus and Ctrl+0 while the keyboard or the pointer is there. Anywhere else those
// keys are the menu's and change the whole window: it gets a key the page did not take.
//
// The style sheets read --read-scale (reading-size.css, codemirror-setup.js). The
// terminals have a size of their own (terminal-font.js).

(function (root) {
  const DEFAULT = 100;
  const MIN = 60;
  const MAX = 250;
  const STEP = 10;
  const NOTCH_PX = 40; // as in terminal-font.js: a touchpad sends many small events
  const SAVE_DELAY_MS = 300;
  const PLACES = '.cm-editor, .viewer-panel-editor, .markdown-preview, #jsonl-viewer-body';

  function clean(value) {
    const n = Math.round(Number(value));
    return value !== '' && value != null && Number.isFinite(n) ? Math.min(MAX, Math.max(MIN, n)) : DEFAULT;
  }

  /** What a key does to the size: 1, -1, 0 for the normal size, or null. */
  function keyStep(e, mac) {
    if (!(mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) || e.altKey) return null;
    if (e.key === '+' || e.key === '=') return 1;
    if (e.key === '-') return -1;
    return e.key === '0' ? 0 : null;
  }

  /** show(size): the page has it from now on. save(size): once it has stopped changing. */
  function createReadingSize({ show, save, setTimer = setTimeout, clearTimer = clearTimeout }) {
    let size = DEFAULT;
    let timer = 0;
    let wheel = 0;

    function use(next) {
      if (next === size) return;
      size = next;
      show(size);
    }

    function step(by) {
      const next = by ? clean(size + by * STEP) : DEFAULT;
      if (next === size) return;
      use(next);
      clearTimer(timer);
      timer = setTimer(() => { timer = 0; save(size); }, SAVE_DELAY_MS);
    }

    return {
      step,
      /** A saved setting. One that is changing here is newer, and is saved in a moment. */
      apply(value) { if (!timer) use(clean(value)); },
      /** True when the event was a Ctrl+wheel. */
      onWheel(e) {
        if (!e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return false;
        if (!e.deltaY) return true;
        if (Math.sign(e.deltaY) !== Math.sign(wheel)) wheel = 0;
        wheel += e.deltaMode ? Math.sign(e.deltaY) * NOTCH_PX : e.deltaY;
        if (Math.abs(wheel) < NOTCH_PX) return true;
        step(wheel < 0 ? 1 : -1);
        wheel = 0;
        return true;
      },
    };
  }

  const api = { createReadingSize, clean, keyStep, DEFAULT, MIN, MAX };
  if (typeof module !== 'undefined' && module.exports) { module.exports = api; return; }

  // --- The page ---

  root.ReadingSize = api;

  /** What stands at the top of a list stays there. An editor sees to that itself. */
  function holdPlaces() {
    const held = [];
    for (const box of document.querySelectorAll('.markdown-preview, #jsonl-viewer-body')) {
      const { left, top, width, height } = box.getBoundingClientRect();
      if (!width || !height || !box.scrollTop) continue;
      const el = document.elementsFromPoint(left + width / 2, top + Math.min(24, height / 2)).find((one) => one !== box && box.contains(one));
      if (el) held.push({ box, el, at: el.getBoundingClientRect().top });
    }
    return () => { for (const { box, el, at } of held) box.scrollTop += el.getBoundingClientRect().top - at; };
  }

  const reading = createReadingSize({
    show(size) {
      const back = holdPlaces();
      document.documentElement.style.setProperty('--read-scale', String(size / 100));
      back();
      // An editor measures its lines anew only when it is told.
      for (const el of document.querySelectorAll('.cm-editor')) root.CMEditorView?.findFromDOM(el)?.requestMeasure();
    },
    save: (size) => root.api.mergeSetting('global', { readingSize: size }),
  });

  const isThere = (el) => !!el?.closest?.(PLACES);
  const take = (e) => { e.preventDefault(); e.stopPropagation(); };
  // Both before anything below: the editor would scroll, and a terminal send the key.
  root.addEventListener('wheel', (e) => { if (e.ctrlKey && isThere(e.target) && reading.onWheel(e)) take(e); }, { capture: true, passive: false });
  root.addEventListener('keydown', (e) => {
    const by = keyStep(e, root.api.platform === 'darwin');
    if (by === null || !(isThere(document.activeElement) || document.querySelector(PLACES.split(', ').map((one) => `${one}:hover`).join()))) return;
    take(e);
    reading.step(by);
  }, true);

  root.api.onSettingsChanged?.((patch) => { if ('readingSize' in patch) reading.apply(patch.readingSize); });
  root.api.getSetting('global').then((global) => reading.apply(global?.readingSize), () => {});
})(typeof window !== 'undefined' ? window : globalThis);
