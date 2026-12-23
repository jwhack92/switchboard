// editor-load.js: the editor's bundle (codemirror-setup.js, 1.7 MB) is loaded
// when the first file, diff or colored code needs it, and not at the start.
//
//   needEditor(place)            a promise of '' once it is there, or of the reason
//                                why it is not, as a sentence for the user. The next
//                                call then tries again.
//   readWithEditor(read, place)  the same beside the read of a file: a promise of
//                                its answer, or of { ok: false, error }.
//
// Every use of a name the bundle puts on window comes after one of these two.
// test/editor-load.test.js has the list of the places and fails for a new one.
//
// `place` is the element that waits: it says so when that takes longer than
// 200 ms. Without one the status bar does.
//
// Depends on, when it runs: showStatusNote, clearStatusNote (status-note.js).
(function (root) {
  const SAY_AFTER_MS = 200;
  const KEYS_FOR_MS = 1000; // a file that is read slower than the editor loads
  const WAITS = 'The editor is loading…';
  const MISSING = 'The editor could not be loaded: public/codemirror-bundle.js is missing or damaged. "npm run bundle:codemirror" makes it.';

  const isThere = () => typeof root.createEditableViewer === 'function';
  let loading = null;

  function load() {
    return loading ||= new Promise((resolve) => {
      const loaded = keepKeys(); // here, and so once for all who wait
      const script = document.createElement('script');
      const end = () => {
        const why = isThere() ? '' : MISSING;
        if (why) { script.remove(); loading = null; }
        loaded();
        resolve(why);
      };
      script.addEventListener('load', end);
      script.addEventListener('error', end);
      script.src = 'codemirror-bundle.js';
      document.head.append(script);
    });
  }

  /** Says that the place waits. Answers what takes that away again. */
  function sayWaits(place) {
    if (!place) {
      root.showStatusNote?.({ key: 'editor-load', text: WAITS });
      return () => root.clearStatusNote?.('editor-load');
    }
    if (place.querySelector?.('.editor-waits')) return () => {}; // two files at once: it goes with the same load
    const line = document.createElement('div');
    line.className = 'editor-waits';
    line.setAttribute('role', 'status');
    line.textContent = WAITS;
    place.append(line);
    return () => line.remove();
  }

  const takesText = (el) => !!el?.closest?.('input, textarea, select, [contenteditable="true"]');

  /**
   * Letters typed while the file is on its way go into the editor that then takes
   * the keyboard. Only those that nobody had a use for, and only until the user
   * does something else: a click into another file is not a place for them.
   * Answers what to call when the editor is loaded.
   */
  function keepKeys() {
    let typed = '';
    const end = () => {
      for (const [type, heard] of Object.entries(heardBy)) root.removeEventListener(type, heard, type !== 'keydown');
    };
    const heardBy = {
      keydown(e) { // last of all, so defaultPrevented says whether somebody took it
        if (/^(?:Shift|Control|Alt|AltGraph|Meta|CapsLock)$/.test(e.key)) return;
        if (e.key.length !== 1 || e.ctrlKey || e.altKey || e.metaKey) { end(); return; }
        const isPress = e.key === ' ' && e.target?.closest?.('button, a, [role="button"]');
        if (!e.defaultPrevented && !isPress && !takesText(e.target)) typed += e.key;
      },
      pointerdown: end,
      focusin(e) {
        if (!e.target.closest?.('.cm-content')) return;
        end();
        // The one who opened the file may still put the cursor somewhere.
        if (typed) setTimeout(() => { if (e.target.contains(document.activeElement)) document.execCommand('insertText', false, typed); });
      },
    };
    for (const [type, heard] of Object.entries(heardBy)) root.addEventListener(type, heard, type !== 'keydown');
    return () => setTimeout(end, KEYS_FOR_MS);
  }

  async function needEditor(place = null) {
    if (isThere()) return '';
    let unsay = null;
    const slow = setTimeout(() => { unsay = sayWaits(place); }, SAY_AFTER_MS);
    try { return await load(); } finally {
      clearTimeout(slow);
      unsay?.();
    }
  }

  async function readWithEditor(read, place) {
    const [result, why] = await Promise.all([read, needEditor(place)]);
    return why ? { ok: false, error: why } : result;
  }

  Object.assign(root, { needEditor, readWithEditor });
})(window);
