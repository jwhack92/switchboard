// viewer-follow.js: a file on screen gets the text another program wrote.
//
// Someone reads it while a session writes it. So only what differs is replaced
// (text-changes.js): the line that is read stays where it is, and so does the
// cursor. What is new is marked for a moment. Who stands at the end of a file
// that grows stays at its end, as in a terminal.
//
// Uses, when it runs: TextChanges, and cmSetDiskMarks of the CodeMirror bundle.
(function (root) {
  const MARK_MS = 3000;
  // Two lines: a notice above the text can take that much of it.
  const AT_END_PX = 40;

  const timers = new WeakMap(); // editor view or preview element -> what takes its marks off

  function later(key, run) {
    clearTimeout(timers.get(key));
    timers.set(key, setTimeout(run, MARK_MS));
  }

  const isAtEnd = el => !!el && el.scrollHeight > el.clientHeight + AT_END_PX
    && el.scrollTop + el.clientHeight >= el.scrollHeight - AT_END_PX;

  function scrollToEnd(view) {
    const toEnd = () => { if (view.dom.isConnected) view.scrollDOM.scrollTop = view.scrollDOM.scrollHeight; };
    toEnd();
    // Once more when the editor has measured the lines there.
    root.requestAnimationFrame?.(toEnd);
  }

  /**
   * Side by side both editors are as tall as their text, and what is around them
   * scrolls (`_around`, createDiffEditor in codemirror-setup.js). Answers what puts
   * the first line in view back, or null.
   */
  function holdAround(view, edits) {
    const around = view._around;
    if (!around?.scrollTop) return null;
    const topOf = pos => view.documentTop + view.lineBlockAt(pos).top;
    const { from } = view.lineBlockAtHeight(around.getBoundingClientRect().top - view.documentTop);
    const before = topOf(from);
    const now = edits.mapPos(from, 1);
    const put = () => { if (view.dom.isConnected) around.scrollTop += topOf(now) - before; };
    // Once more when both sides have been put level.
    return () => { put(); root.requestAnimationFrame?.(() => root.requestAnimationFrame(put)); };
  }

  /** Put `text` in the editor as one edit, so that one undo takes it back. */
  function followInEditor(view, text) {
    const before = view.state.doc.toString();
    const changes = root.TextChanges.changesBetween(before, text);
    if (!changes.length) return;
    const last = changes.at(-1);
    const stayAtEnd = isAtEnd(view.scrollDOM) && last.to === before.length && !!last.insert;
    // The first line in view stays the first, whatever came above it. At the very
    // top there is nothing to hold on to: new first lines are to be seen.
    const edits = view.state.changes(changes);
    const place = view.scrollDOM?.scrollTop > 0 && !stayAtEnd ? view.scrollSnapshot?.().map(edits) : null;
    const hold = holdAround(view, edits);
    view.dispatch({ changes: edits, ...(place ? { effects: place } : {}) });
    hold?.();
    // An old bundle has no marks.
    if (root.cmSetDiskMarks) {
      root.cmSetDiskMarks(view, root.TextChanges.placesAfter(changes));
      later(view, () => { if (view.dom.isConnected) root.cmSetDiskMarks(view, []); });
    }
    if (stayAtEnd) scrollToEnd(view);
  }

  /** The place in the new list of what was at `index` in the old one. */
  function placeOf(index, parts) {
    let shift = 0;
    for (const [aFrom, aTo, bFrom, bTo] of parts) {
      if (index < aFrom) break;
      if (index < aTo) return Math.min(bFrom + index - aFrom, Math.max(bFrom, bTo - 1));
      shift = bTo - aTo;
    }
    return index + shift;
  }

  /** Draw a preview anew with `render()`: the block that is read stays in place, the new ones are marked. */
  function followInPreview(el, render) {
    const keys = () => [...el.children].map(block => block.textContent);
    const before = keys();
    const stayAtEnd = isAtEnd(el);
    const topOf = block => block.getBoundingClientRect().top - el.getBoundingClientRect().top;
    const { scrollTop } = el;
    const read = scrollTop > 0 ? [...el.children].findIndex(block => topOf(block) + block.offsetHeight > 0) : -1;
    const offset = read >= 0 ? topOf(el.children[read]) : 0;
    render();
    const parts = root.TextChanges.differingParts(before, keys());
    const blocks = [...el.children];
    for (const [, , from, to] of parts) for (const block of blocks.slice(from, to)) block.classList.add('from-disk');
    if (parts.length) later(el, () => { for (const block of [...el.children]) block.classList.remove('from-disk'); });
    if (stayAtEnd) el.scrollTop = el.scrollHeight;
    else if (read >= 0) {
      const block = blocks[placeOf(read, parts)];
      if (block) el.scrollTop += topOf(block) - offset;
    } else el.scrollTop = scrollTop;
  }

  const api = { followInEditor, scrollToEnd, followInPreview, placeOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.ViewerFollow = api;
})(typeof window !== 'undefined' ? window : globalThis);
