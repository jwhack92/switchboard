// history-find.js: Ctrl+F (Cmd+F) in the message history (jsonl-viewer.js).
//
// The search works on one text made of all text nodes of the page, built when
// the first search needs it and dropped when the bar closes. A search has the
// rest of the transcript loaded first: until then it says that it is loading. Matches are offsets in that text. They are marked with the CSS
// Custom Highlight API, which leaves the page as it is, and only the ones near
// what can be seen: a short word can have a hundred thousand of them.
//
// Depends on globals: jsonlViewer, jsonlViewerBody (app.js), isMac
// (terminal-manager.js), historyPage (jsonl-viewer.js), historyLayOut,
// historyFirstInView, historyGoTo, historyKeyPlace, historyIsCovered (history-page.js),
// historyUnfold (history-read.js), closeHistoryPanels (history-jump.js).

const HISTORY_BLOCK_GAP = '\u0000'; // between two blocks; nothing that can be typed matches it
const HISTORY_MARKED = 1000;        // how many matches are marked on each side of the reader
const HISTORY_TYPING_MS = 120;

/** parts: [{ node, block, text? }] in page order. Two nodes of one block are one run of text; `text` stands in for a node without one, a <br>. */
function historyTextIndex(parts) {
  const nodes = [], starts = [], texts = [];
  let at = 0, before;
  for (const { node, block, text = node.data } of parts) {
    if (nodes.length && block !== before) { texts.push(HISTORY_BLOCK_GAP); at++; }
    before = block;
    nodes.push(node);
    starts.push(at);
    texts.push(text);
    at += text.length;
  }
  return { text: texts.join(''), nodes, starts };
}

/** Every match as { starts, ends }, offsets in the index's text. */
function historyMatches(index, query) {
  const found = { starts: [], ends: [] };
  const wanted = query.trim().normalize('NFC');
  if (!wanted) return found;
  // Not toLowerCase() on both: that changes the length of some letters. An
  // accented letter may be stored as one character or as two.
  let pattern = '';
  for (const part of wanted.match(/\s+|\S/gu)) {
    const apart = part.normalize('NFD');
    pattern += /\s/.test(part) ? '\\s+' : apart !== part ? `(?:${part}|${apart})` : part.replace(/[.*+?^${}()|[\]\\/]/, '\\$&');
  }
  const re = new RegExp(pattern, 'giu');
  if (/^[\x21-\x7e]+$/.test(wanted)) {
    // Every match has the length of the word, and test() is the quicker one.
    while (re.test(index.text)) { found.ends.push(re.lastIndex); found.starts.push(re.lastIndex - wanted.length); }
  } else {
    for (const m of index.text.matchAll(re)) { found.starts.push(m.index); found.ends.push(m.index + m[0].length); }
  }
  return found;
}

/** The last position in a sorted list whose value is not above `value`, or -1. */
function historyLastAtOrBelow(list, value) {
  let low = 0, high = list.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (list[mid] <= value) low = mid + 1; else high = mid;
  }
  return low - 1;
}

/** The match to go to from an offset: the first from there on, else the last one above it. */
function historyMatchAt(matches, offset) {
  const next = historyLastAtOrBelow(matches.starts, offset - 1) + 1;
  return Math.min(next, matches.starts.length - 1);
}

/** The part of the index's text that belongs to the nodes for which isIn is true: { from, to }, or null. They follow one another. */
function historySpan(index, isIn) {
  const a = index.nodes.findIndex(isIn);
  if (a < 0) return null;
  let b = a + 1;
  while (b < index.nodes.length && isIn(index.nodes[b])) b++;
  return { from: index.starts[a], to: b < index.nodes.length ? index.starts[b] : index.text.length };
}

/** A match as the fields of a StaticRange, but with the nodes named for reading. */
function historyNodesOf(index, start, end) {
  const a = historyLastAtOrBelow(index.starts, start);
  const b = historyLastAtOrBelow(index.starts, end - 1);
  return {
    startNode: index.nodes[a], startOffset: start - index.starts[a],
    endNode: index.nodes[b], endOffset: end - index.starts[b],
  };
}

/** `count` nodes of the index from `from` on were replaced by `nodes`, which have the same text: a code block that was colored. */
function historyReplaceNodes(index, from, count, nodes) {
  let at = index.starts[from];
  const starts = nodes.map((node) => {
    const start = at;
    at += node.data.length;
    return start;
  });
  index.nodes.splice(from, count, ...nodes);
  index.starts.splice(from, count, ...starts);
}

// --- The page ---

const HISTORY_INLINE = new Set(['A', 'B', 'CODE', 'DEL', 'EM', 'I', 'S', 'SPAN', 'STRONG', 'SUB', 'SUP']);

// What is put on text later: a file name that opens (file-refs.js), the colors of
// code (viewer-toolbar.js). A code block has its language as a class.
const HISTORY_DRESS = /^(?:\s*(?:file-ref|file-ref-missing|code-[a-z]+|language-\S+))*\s*$/;

/** The element whose text reads on as one: past bold and code, up to a paragraph, a line of a tool, a cell. */
function historyBlockOf(node) {
  let el = node.parentElement;
  while (HISTORY_INLINE.has(el.tagName) && HISTORY_DRESS.test(el.className)) el = el.parentElement;
  return el;
}

function historyIndexOf(root) {
  // Neither the times, the words on a button nor the bar of a diagram are part of what was said.
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, (node) => {
    if (node.nodeType === Node.TEXT_NODE || node.tagName === 'BR') return NodeFilter.FILTER_ACCEPT;
    const { classList } = node;
    return ['jsonl-ts-msg', 'jsonl-earlier', 'jsonl-part', 'jsonl-fold-btn', 'md-diagram-bar'].some((name) => classList.contains(name)) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  });
  const parts = [];
  let parent = null, block = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement !== parent) { parent = node.parentElement; block = historyBlockOf(node); }
    parts.push(node.nodeType === Node.TEXT_NODE ? { node, block } : { node, block, text: '\n' });
  }
  return historyTextIndex(parts);
}

const historyFind = (() => {
  if (typeof document === 'undefined') return null;
  let bar = null, input, count;
  let index = null, matches = { starts: [], ends: [] }, now = -1;
  let typing = null, scrolling = null, linked = null;
  let waitsFor = null; // the page a search waits for
  let askedFor = null; // the uuid of the message a search from elsewhere was about
  let picked = null; // { node, offset }: what was selected, and in view, when the bar opened

  const isOpen = () => !!bar && !bar.hidden;
  /** Whether a search waits for all of this page (jsonl-viewer.js reads on while it does). */
  const needs = (page) => isOpen() && page === historyPage && !!input.value.trim();

  function build() {
    bar = document.createElement('div');
    bar.id = 'history-find';
    bar.className = 'terminal-search-bar';
    bar.setAttribute('role', 'search');
    bar.hidden = true;
    input = document.createElement('input');
    input.type = 'text';
    input.className = 'terminal-search-input';
    input.placeholder = 'Find…';
    input.setAttribute('aria-label', 'Find in the message history');
    count = document.createElement('span');
    count.className = 'terminal-search-count';
    count.setAttribute('role', 'status');
    bar.append(input, count);
    for (const [name, sign, title, run] of [
      ['prev', '\u25B2', 'Previous (Shift+Enter)', () => step(-1)],
      ['next', '\u25BC', 'Next (Enter)', () => step(1)],
      ['close', '\u00D7', 'Close (Esc)', () => close()],
    ]) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = `terminal-search-${name}`;
      button.textContent = sign;
      button.title = title;
      button.setAttribute('aria-label', title.split(' ')[0]);    // the text is only a sign
      button.addEventListener('click', run);
      bar.appendChild(button);
    }
    input.addEventListener('input', () => { clearTimeout(typing); typing = setTimeout(search, HISTORY_TYPING_MS); });
    jsonlViewer.appendChild(bar);
    // A code block that comes into view is colored, and has new text nodes then.
    jsonlViewerBody.addEventListener('code-colored', (e) => {
      const old = index ? index.nodes.findIndex((node) => !node.isConnected) : -1;
      if (old < 0) return;
      let end = old + 1;   // a very long text has more than one node
      while (end < index.nodes.length && !index.nodes[end].isConnected) end++;
      historyReplaceNodes(index, old, end - old, [...e.target.children].map((span) => span.firstChild).filter(Boolean));
      if (matches.starts.length) mark(now >= 0 ? matches.starts[now] : offsetInView());
    });
    // A name that became a link split its text (text-refs.js).
    jsonlViewerBody.addEventListener('text-linked', (e) => {
      const at = index ? index.nodes.indexOf(e.detail.node) : -1;
      if (at < 0) return;
      historyReplaceNodes(index, at, 1, e.detail.nodes);
      clearTimeout(linked);
      linked = setTimeout(() => { if (isOpen() && matches.starts.length) mark(now >= 0 ? matches.starts[now] : offsetInView()); });
    });
    jsonlViewerBody.addEventListener('scroll', () => {
      if (!isOpen() || scrolling || !matches.starts.length) return;
      scrolling = setTimeout(() => { scrolling = null; if (isOpen()) mark(offsetInView()); }, 100);
    }, { passive: true });
  }

  function open() {
    if (!bar) build();
    closeHistoryPanels(); // they have the same place
    const selection = getSelection();
    if (selection.rangeCount && !selection.isCollapsed && jsonlViewerBody.contains(selection.anchorNode)) {
      const range = selection.getRangeAt(0), at = range.getBoundingClientRect(), view = jsonlViewerBody.getBoundingClientRect();
      const words = selection.toString().trim();
      if (!words.includes('\n')) input.value = words;
      if (at.bottom > view.top && at.top < view.bottom) picked = { node: range.startContainer, offset: range.startOffset };
    }
    bar.hidden = false;
    input.focus();
    input.select();
    if (input.value) search();
  }

  /** Opens the bar on something that was found elsewhere: `find`, first of all in the message with this uuid. */
  function openAt({ find, uuid = null }) {
    if (!bar) build();
    bar.hidden = false;
    input.value = find;
    askedFor = uuid;
    input.focus();
    input.select();
    search();
  }

  function close({ focus = true } = {}) {
    if (!isOpen()) return;
    bar.hidden = true;
    clearTimeout(typing);
    typing = null;
    // The last match stays selected: visible, and ready to be copied.
    const at = now >= 0 ? rangeOf(now) : null;
    forget();
    if (!focus) return;
    jsonlViewerBody.focus({ preventScroll: true });
    if (at) getSelection().setBaseAndExtent(at.startContainer, at.startOffset, at.endContainer, at.endOffset);
  }

  /** For a page that is about to be written anew. */
  function reset() {
    close({ focus: false });
    closeHistoryPanels();
    if (input) input.value = '';
  }

  function forget() {
    index = null;
    matches = { starts: [], ends: [] };
    now = -1;
    picked = null;
    askedFor = null;
    count.textContent = '';
    CSS.highlights.delete('history-find');
    CSS.highlights.delete('history-find-now');
  }

  function search() {
    clearTimeout(typing);
    typing = null;
    if (historyPage && historyPage.loading) {
      if (!input.value.trim()) { count.textContent = ''; return; }
      // A number that is not the whole number would mislead.
      const page = historyPage;
      count.textContent = 'Loading\u2026';
      if (waitsFor !== page) page.whenDone(() => { waitsFor = null; if (isOpen() && historyPage === page) search(); });
      waitsFor = page;
      page.readOn();
      return;
    }
    if (!index) index = historyIndexOf(jsonlViewerBody);
    const asked = askedFor && jsonlViewerBody.querySelector(`[data-uuid="${CSS.escape(askedFor)}"]`);
    const span = asked && historySpan(index, (node) => asked.contains(node));
    askedFor = null;
    // While the word grows, stay at the match it was found at.
    const from = span ? span.from : now >= 0 ? matches.starts[now] : offsetPicked() ?? offsetInView();
    matches = historyMatches(index, input.value);
    go(historyMatchAt(matches, from));
    // The page shows a message without its Markdown signs, so what was found may not stand there in one
    // piece. The message is what was asked for: it is shown in any case.
    if (span && !(now >= 0 && matches.starts[now] >= span.from && matches.starts[now] < span.to)) historyGoTo({ entry: asked, from: 48 });
  }

  /** Something was put above all that was there: the search goes on over that too. */
  function again() {
    if (!isOpen()) return;
    forget();
    search();
  }

  function step(by) {
    if (typing) { search(); return; }
    const all = matches.starts.length;
    if (all) go((now + by + all) % all);
  }

  function go(at) {
    now = at;
    count.textContent = !input.value.trim() ? '' : at < 0 ? 'No results' : `${at + 1} of ${matches.starts.length}`;
    if (count.textContent && historyPage && historyPage.failed) count.textContent += ', not all loaded';
    if (at < 0) { mark(0); return; }
    const range = rangeOf(at);
    show(range);
    mark(matches.starts[at]);
  }

  function rangeOf(i, Kind = Range) {
    const n = historyNodesOf(index, matches.starts[i], matches.ends[i]);
    if (Kind === StaticRange) return new StaticRange({ startContainer: n.startNode, startOffset: n.startOffset, endContainer: n.endNode, endOffset: n.endOffset });
    const range = document.createRange();
    range.setStart(n.startNode, n.startOffset);
    range.setEnd(n.endNode, n.endOffset);
    return range;
  }

  function mark(offset) {
    const near = historyMatchAt(matches, offset);
    const some = [];
    for (let i = Math.max(0, near - HISTORY_MARKED); i < Math.min(matches.starts.length, near + HISTORY_MARKED); i++) {
      if (i !== now) some.push(rangeOf(i, StaticRange));
    }
    CSS.highlights.set('history-find', new Highlight(...some));
    CSS.highlights.set('history-find-now', now < 0 ? new Highlight() : new Highlight(rangeOf(now, StaticRange)));
  }

  /** Opens what the match is folded away in, and scrolls every box around it. */
  function show(range) {
    const inside = range.startContainer.parentElement;
    historyLayOut(inside);
    historyUnfold(inside);
    const folded = inside.closest('.jsonl-tool-body');
    if (folded && folded.style.display === 'none') folded.previousElementSibling.click();
    const drawn = inside.closest('.md-diagram');
    if (drawn) window.showDiagramSource(drawn, true);
    for (let box = inside; box && box !== jsonlViewer; box = box.parentElement) {
      const tall = box.scrollHeight > box.clientHeight, wide = box.scrollWidth > box.clientWidth;
      if ((!tall && !wide) || !/auto|scroll/.test(getComputedStyle(box).overflow)) continue;
      const view = box.getBoundingClientRect(), at = range.getBoundingClientRect();
      // The bar covers the top of the history.
      const top = view.top + (box === jsonlViewerBody ? 40 : 0);
      if (tall && (at.top < top || at.bottom > view.bottom)) box.scrollTop += (at.top + at.bottom - view.top - view.bottom) / 2;
      if (wide && (at.left < view.left || at.right > view.right)) box.scrollLeft += (at.left + at.right - view.left - view.right) / 2;
    }
  }

  function offsetPicked() {
    const at = picked ? index.nodes.indexOf(picked.node) : -1;
    return at < 0 ? null : index.starts[at] + picked.offset;
  }

  /** The offset of the first message that reaches into the view. */
  function offsetInView() {
    const entry = historyFirstInView();
    if (!entry) return 0;
    // The first of its texts: the nodes are in page order.
    let a = 0, b = index.nodes.length;
    while (a < b) {
      const mid = (a + b) >> 1;
      const order = entry.compareDocumentPosition(index.nodes[mid]);
      if (order & Node.DOCUMENT_POSITION_PRECEDING) a = mid + 1; else b = mid;
    }
    return a < index.starts.length ? index.starts[a] : 0;
  }

  function onKey(e) {
    const place = historyKeyPlace(e);
    if (!place) return;
    if (e.key.toLowerCase() === 'f' && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey) {
      if (historyIsCovered()) return;
      e.preventDefault();
      open();
    } else if (place !== 'inside' || !isOpen()) {
      return;
    } else if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'Enter' && e.target === input) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    }
  }
  document.addEventListener('keydown', onKey);
  const button = document.getElementById('history-find-btn');
  // Again closes it, as the buttons beside it do. The selection stays: it is what is looked for.
  button.addEventListener('mousedown', (e) => e.preventDefault());
  button.addEventListener('click', () => (isOpen() ? close() : open()));

  return { open, openAt, close, reset, needs, again };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { historyTextIndex, historyMatches, historyMatchAt, historyNodesOf, historySpan, historyReplaceNodes, historyBlockOf };
}
