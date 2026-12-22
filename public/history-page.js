// history-page.js: the page of a message history, written in slices.
//
// A long one has tens of thousands of messages. The newest are written at once
// and fill the view, the others follow above them in short turns, so that the
// window stays usable. A slice that is out of view is not laid out by the
// browser until it comes near it (content-visibility, .jsonl-slice in
// style.css): its height is an estimate until then. So a place in the history
// is kept as a message and its distance from the top, not as a scroll offset.
//
// Main hands out a transcript in pages from the end (transcript-tail.js). An
// earlier one is asked for when the reader comes near the top, or when all of
// it is wanted, and is written above in the same way.
//
// Depends on globals: jsonlViewerBody (app.js).

const HISTORY_TURN_MS = 10;
const HISTORY_SLICE_ENTRIES = 100;
const HISTORY_ENTRY_PX = 80; // about the height of one, for slices not laid out yet

/**
 * render(i) gives the element of entry i, or null. beforeAdd() runs before
 * something is added above, and what it returns runs after that; isTall()
 * says whether the view is full. dress(slice) sees each slice before it is added.
 *
 * earlier() reads the page in front and answers { total, more }: from then on
 * render(i) is about its entries. It is only called while near() or all()
 * says so; readOn() asks them again. head stays above everything.
 * page.loading is true until the whole conversation is written.
 */
function createHistoryPage({
  total, render, beforeAdd, isTall, dress = () => {},
  earlier = null, near = () => false, all = () => false, head = null,
  make = () => document.createElement('div'), now = () => performance.now(), later = (fn) => setTimeout(fn, 0),
  // The browser corrects the scroll offset with the next frame.
  afterFrame = (fn) => requestAnimationFrame(() => setTimeout(fn, 0)),
}) {
  const waiting = [];
  let next = total - 1;
  let more = !!earlier;
  let writing = true, reading = false, full = false;
  let stopped = false;
  const page = { el: make(), count: 0, loading: true, whenDone, stop, start, readOn };
  page.el.className = 'jsonl-page';
  if (head) page.el.append(head);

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
      dress(slice);
      const after = beforeAdd();
      if (head) head.after(slice); else page.el.prepend(slice);
      page.count += some.length;
      if (after) after();
    }
  }

  function turn() {
    if (stopped) return;
    if (next >= 0) {
      full = full || isTall();
      write(now() + HISTORY_TURN_MS, !full);
      later(turn);
      return;
    }
    writing = false;
    if (more) {
      if (all()) readOn(); else afterFrame(readOn);
      return;
    }
    page.loading = false;
    for (const fn of waiting.splice(0)) fn();
  }

  /** Reads the page in front, if there is one and it is wanted now. */
  async function readOn() {
    if (stopped || writing || reading || !more || !(all() || near())) return;
    reading = true;
    const got = await earlier();
    reading = false;
    next = got.total - 1;
    more = got.more;
    writing = true;
    turn();
  }

  /** The first screen, now. The page has to be in the document for isTall(). */
  function start() {
    while (next >= 0 && !isTall()) write(now() + HISTORY_TURN_MS, true);
    later(turn);
  }

  return page;
}

/**
 * Which result belongs to which tool call, whatever the order they are rendered in.
 * loose is kept from page to page, last page first: tool_use_id -> { data, els } of
 * the results that are shown by themselves, because their call has not come yet.
 */
function historyResults(entries, loose = new Map()) {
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
  for (const id of calls.keys()) if (loose.has(id)) results.set(id, loose.get(id).data);
  return {
    has: (call) => calls.get(call.id) === call && results.has(call.id),
    of: (call) => results.get(call.id),
    shownWithCall: (result) => calls.has(result.tool_use_id),
    shownAlone(result, el) {
      const id = result.tool_use_id;
      if (!id) return;
      if (!loose.has(id)) loose.set(id, { data: results.get(id), els: [] });
      loose.get(id).els.push(el);
    },
    /** The result is under its call now, and no longer by itself. */
    joined(call) {
      for (const el of loose.get(call.id)?.els || []) {
        const entry = el.parentElement;
        el.remove();
        if (entry && !entry.children.length) entry.remove();
      }
      loose.delete(call.id);
    },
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
