// key-titles.js: the key in the title of a button, "Save changes (Ctrl+S)". It comes from
// the one list of keys (keyboard-keys.js), so it is that of this computer, and it
// follows a key that the user changes (app-keys.js).
//
//   KeyTitles.put(el, 'Save changes', 'save')   the key of the row `save`; a fourth
//                    argument is for a row with several: 1 is the second one
//   <button data-key-of="save" title="Save changes">   the same, in the page
//
// A button whose title says more than its name and its key writes the key itself.
(function () {
  'use strict';

  const { keysFor } = typeof window !== 'undefined' ? window.KeyboardKeys : require('./keyboard-keys.js');

  /** The keys of a row in their order. One that was taken away keeps its place, or Back would name the key of Forward. */
  const keysIn = (text) => (text.match(/`[^`]+`|no key/g) || []).map((one) => (one === 'no key' ? '' : one.slice(1, -1)));

  /** AppKeys: createAppKeys() of app-keys.js. */
  function createKeyTitles({ platform, AppKeys, all = () => [] }) {
    let labels = null; // row -> its keys, until one is changed

    /** " (Ctrl+S)" to put behind a text, or '' when there is no key. */
    function inBrackets(id, n = 0) {
      labels ||= new Map(keysFor(platform, AppKeys).flatMap(({ keys }) => keys.map((row) => [row.id, keysIn(row.key)])));
      const label = labels.get(id)?.[n];
      return label ? ` (${label})` : '';
    }

    const paint = (el) => { el.title = el.dataset.keyText + inBrackets(el.dataset.keyOf, Number(el.dataset.keyNumber) || 0); };

    function put(el, text, id, n = 0) {
      el.dataset.keyOf = id;
      el.dataset.keyText = text;
      if (n) el.dataset.keyNumber = String(n);
      paint(el);
    }

    AppKeys.onChange(() => { labels = null; all().forEach((el) => { if (el.dataset.keyText !== undefined) paint(el); }); });
    return { put, inBrackets };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { createKeyTitles };
  if (typeof window === 'undefined' || !window.AppKeys) return;

  const all = () => document.querySelectorAll('[data-key-of]');
  window.KeyTitles = createKeyTitles({ platform: window.api.platform, AppKeys: window.AppKeys, all });
  for (const el of all()) window.KeyTitles.put(el, el.title, el.dataset.keyOf);
})();
