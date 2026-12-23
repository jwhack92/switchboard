// note-hit.js: a note or a plan that a search listed opens where the words stand, as the
// message history does. It opened at its top, and the line under it in the list was nowhere.
//
//   NoteHit.placeOf(text, words)   { from, to } of the first place, or null
//   NoteHit.show(open, words)      goes there. open: noteOnScreen() of note-view.js
//
// Uses, when it runs: SearchRank (search-rank.js), FindInView (find-in-view.js)
(function (root) {
  const searchRank = () => (typeof require === 'function' ? require('./search-rank.js') : root.SearchRank);

  /** All words one after the other, else the longest that is there: what the list shows (bestMatch in search-text.js). words: folded, as main answers them. */
  function placeOf(text, words) {
    const { unmarked } = searchRank();
    const plain = unmarked(text.toLowerCase());
    if (!words.length || plain.length !== text.length) return null; // or the places would be off
    const parts = words.map((word) => unmarked(word).replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&').replace(/ /g, '\\s+'));
    const patterns = [parts.join('\\s+'), ...[...parts].sort((a, b) => b.length - a.length)];
    for (const pattern of patterns) {
      const found = new RegExp(pattern, 'u').exec(plain);
      if (found) return { from: found.index, to: found.index + found[0].length };
    }
    return null;
  }

  /** The keyboard stays where it is, in the list. */
  function show(open, words) {
    if (!open) return;
    const { panel, previewEl } = open;
    if (panel && !panel.previewMode) {
      const text = panel.getContent();
      const at = placeOf(text, words);
      if (!at) return;
      const before = text.slice(0, at.from);
      const line = before.split('\n').length;
      panel.goTo(line, at.from - before.lastIndexOf('\n'), null, { length: at.to - at.from, focus: false });
      return;
    }
    const index = root.FindInView.textIndex(previewEl);
    const at = placeOf(index.text, words);
    if (!at) return;
    const ends = root.FindInView.locate(index.parts, [at.from, at.to]);
    const range = root.document.createRange();
    range.setStart(ends.start, ends.startOffset);
    range.setEnd(ends.end, ends.endOffset);
    const selection = root.getSelection();
    selection.removeAllRanges();
    selection.addRange(range); // so that it is seen
    // By hand: scrollIntoView would also shift the app around the note.
    previewEl.scrollTop += range.getBoundingClientRect().top - previewEl.getBoundingClientRect().top - previewEl.clientHeight / 2;
  }

  const api = { placeOf, show };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteHit = api;
})(typeof window !== 'undefined' ? window : globalThis);
