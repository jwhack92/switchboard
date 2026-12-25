// note-hit.js: a note or a plan that a search listed opens where the words stand, as the
// message history does. It opened at its top, and the line under it in the list was nowhere.
//
//   NoteHit.placeOf(text, words)   { from, to } of the first place, or null
//   NoteHit.placeOfLine(shown, source, n)   the same for line n of the file, in the text of its preview
//   NoteHit.showLine(open, n)      goes to that line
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
    mark(previewEl, (text) => placeOf(text, words));
  }

  const PLAIN = /\p{L}[\p{L}\p{M}\p{N}]*|\p{N}+/gu;
  const LINE_WORDS = [12, 6, 3, 1];   // fewer when they are not found: something in the line can part it in the preview
  /** The words of a line as the preview has them: a link shows its name and not its address. */
  const wordsOf = (line) => line.replace(/\]\([^)]*\)/g, ']').match(PLAIN) || [];

  /**
   * Line n of the file in the text of its preview. The same words can stand there more than once:
   * then it is the one with as many before it as in the file. An empty line: the one above it.
   */
  function placeOfLine(shown, source, n) {
    const lines = source.split(/\r?\n/);
    let at = Math.min(n, lines.length) - 1;
    while (at > 0 && !wordsOf(lines[at]).length) at--;
    const words = wordsOf(lines[at] || '');
    const above = lines.slice(0, at).map((line) => wordsOf(line).join(' ')).join(' ');
    if (!words.length) return null;
    for (const many of new Set(LINE_WORDS.map((most) => Math.min(most, words.length)))) {
      const part = many === 1 ? [words.reduce((a, b) => (b.length > a.length ? b : a))] : words.slice(0, many);
      const pattern = new RegExp(`(?<![\\p{L}\\p{N}])${part.join('[^\\p{L}\\p{N}]+')}(?![\\p{L}\\p{N}])`, 'gu');
      const found = [...shown.matchAll(pattern)];
      if (!found.length) continue;
      const hit = found[Math.min([...above.matchAll(pattern)].length, found.length - 1)];
      return { from: hit.index, to: hit.index + hit[0].length };
    }
    return null;
  }

  function showLine(open, n) {
    if (!open || !(n > 0)) return;
    const { panel, previewEl } = open;
    if (panel && !panel.previewMode) { panel.goTo(n, 1, null, { focus: false }); return; }
    mark(previewEl, (text) => placeOfLine(text, panel ? panel.getContent() : open.text || '', n));
  }

  /** find(text of the preview): the place that is marked there and brought into view. */
  function mark(previewEl, find) {
    const index = root.FindInView.textIndex(previewEl);
    const at = find(index.text);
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

  const api = { placeOf, placeOfLine, show, showLine };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NoteHit = api;
})(typeof window !== 'undefined' ? window : globalThis);
