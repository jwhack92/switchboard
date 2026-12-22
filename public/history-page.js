// history-page.js: the page of a message history, written in slices.
//
// A long one has tens of thousands of messages. The newest are written at once
// and fill the view, the others follow above them in short turns, so that the
// window stays usable. A slice that is out of view is not laid out by the
// browser until it comes near it (content-visibility, .jsonl-slice in
// style.css): its height is an estimate until then. So a place in the history
// is kept as a message and its distance from the top, not as a scroll offset.
//
// Depends on globals: jsonlViewerBody (app.js).

const HISTORY_TURN_MS = 10;
const HISTORY_SLICE_ENTRIES = 100;
const HISTORY_ENTRY_PX = 80; // about the height of one, for slices not laid out yet

/**
 * render(i) gives the element of entry i, or null. beforeAdd() runs before
 * something is added above; isTall() says whether the first turn is enough.
 */
function createHistoryPage({
  total, render, beforeAdd, isTall,
  make = () => document.createElement('div'), now = () => performance.now(), later = (fn) => setTimeout(fn, 0),
}) {
  const waiting = [];
  let next = total - 1;
  let stopped = false;
  const page = { el: make(), count: 0, loading: true, whenDone, stop, start };
  page.el.className = 'jsonl-page';

  function whenDone(fn) {
    if (stopped) return;
    if (page.loading) waiting.push(fn); else fn();
  }

  function stop() {
    stopped = true;
    waiting.length = 0;
  }

  /** One slice, or less when its time is over. */
  function write(until, laidOut) {
    const some = [];
    while (next >= 0 && some.length < HISTORY_SLICE_ENTRIES) {
      let el = null;
      try { el = render(next); } catch (err) { console.error('[history] an entry could not be shown', err); }
      next--;
      if (el) some.unshift(el);
      if (now() >= until) break;
    }
    if (some.length) {
      const slice = make();
      slice.className = 'jsonl-slice';
      slice.style.containIntrinsicHeight = `auto ${some.length * HISTORY_ENTRY_PX}px`;
      if (laidOut) slice.style.contentVisibility = 'visible';
      slice.append(...some);
      beforeAdd();
      page.el.prepend(slice);
      page.count += some.length;
    }
  }

  function turn() {
    if (stopped) return;
    if (next >= 0) {
      write(now() + HISTORY_TURN_MS);
      later(turn);
      return;
    }
    page.loading = false;
    for (const fn of waiting.splice(0)) fn();
  }

  /** The first screen, now. The page has to be in the document for isTall(). */
  function start() {
    while (next >= 0 && !isTall()) write(now() + HISTORY_TURN_MS, true);
    later(turn);
  }

  return page;
}

/** Which result belongs to which tool call, whatever the order they are rendered in. */
function historyResults(entries) {
  const calls = new Map(), results = new Map();
  for (const entry of entries) {
    const blocks = entry && (entry.message?.content || entry.content);
    if (!Array.isArray(blocks)) continue;
    for (const block of blocks) {
      if (!block) continue;
      if (block.type === 'tool_use' && block.id && !calls.has(block.id)) calls.set(block.id, block);
      if (block.type === 'tool_result' && block.tool_use_id) results.set(block.tool_use_id, block.content || block.output || '');
    }
  }
  return {
    has: (call) => calls.get(call.id) === call && results.has(call.id),
    of: (call) => results.get(call.id),
    shownWithCall: (result) => calls.has(result.tool_use_id),
  };
}

// --- Places ---

/** Has the slices around a node laid out, for a position that can be relied on. */
function historyLayOut(node) {
  const slice = (node.nodeType === 1 ? node : node.parentElement).closest('.jsonl-slice');
  for (const one of slice ? [slice.previousElementSibling, slice, slice.nextElementSibling] : []) {
    if (one) one.style.contentVisibility = 'visible';
  }
}

/** The first message that reaches into the view, or null. */
function historyFirstInView() {
  const top = jsonlViewerBody.getBoundingClientRect().top;
  const first = (list) => {
    let low = 0, high = list.length;
    while (low < high) {
      const mid = (low + high) >> 1;
      if (list[mid].getBoundingClientRect().bottom <= top) low = mid + 1; else high = mid;
    }
    return list[low] || null;
  };
  const slice = first(jsonlViewerBody.querySelectorAll('.jsonl-slice'));
  return slice && (first(slice.children) || slice.lastElementChild);
}

function historyPlace() {
  const entry = historyFirstInView();
  return entry && { entry, from: entry.getBoundingClientRect().top - jsonlViewerBody.getBoundingClientRect().top };
}

function historyGoTo(place) {
  if (!place) return;
  historyLayOut(place.entry);
  jsonlViewerBody.scrollTop += place.entry.getBoundingClientRect().top - jsonlViewerBody.getBoundingClientRect().top - place.from;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { createHistoryPage, historyResults };
}
