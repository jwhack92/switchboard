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
// Depends on globals: jsonlViewer, jsonlViewerBody (app.js).

const HISTORY_TURN_MS = 10;
const HISTORY_SLICE_ENTRIES = 100;
const HISTORY_FIRST_ENTRIES = 25; // of the first screen, which is laid out at once: more than fill it only cost time
const HISTORY_ENTRY_PX = 80; // about the height of one, for slices not laid out yet

/**
 * render(i) gives the element of entry i, or null, or [the element, the line of a new day after it]. beforeAdd() runs before
 * something is added above, and what it returns runs after that; isTall()
 * says whether the view is full. dress(slice) sees each slice before it is added.
 *
 * earlier() reads the page in front and answers { total, more }: from then on
 * render(i) is about its entries. It is only called while near() or all()
 * says so; readOn() asks them again. head stays above everything.
 * page.loading is true until the whole conversation is written. written() runs
 * each time a page has been.
 *
 * goOn({ total, more }, head): once all is written, something is wanted in front
 * of it after all. As after earlier(), render(i) is about that from then on.
 *
 * behind: messages are missing below too (history-later.js). page.behind is that until
 * complete() says that they are written. whenBegun(fn) waits only for what is above, page.begun says that it ran.
 */
function createHistoryPage({
  total, render, beforeAdd, isTall, dress = () => {},
  earlier = null, more = !!earlier, near = () => false, all = () => false, head = null, written = () => {}, behind = false,
  make = () => document.createElement('div'), now = () => performance.now(), later = (fn) => setTimeout(fn, 0),
  // The browser corrects the scroll offset with the next frame.
  afterFrame = (fn) => requestAnimationFrame(() => setTimeout(fn, 0)),
}) {
  const waiting = [], beginning = [];
  let next = total - 1;
  let writing = true, reading = false, full = false;
  let stopped = false;
  const page = { el: make(), count: 0, loading: true, behind, begun: false, whenDone, whenBegun, complete, stop, start, readOn, goOn };
  page.el.className = 'jsonl-page';
  if (head) page.el.append(head);

  function whenDone(fn) {
    if (stopped) return;
    if (page.loading) waiting.push(fn); else fn();
  }

  const isBegun = () => !writing && !more;

  function whenBegun(fn) {
    if (stopped) return;
    if (isBegun()) fn(); else beginning.push(fn);
  }

  /** What was missing below is there. */
  function complete() {
    page.behind = false;
    if (stopped || !isBegun() || !page.loading) return;
    page.loading = false;
    for (const fn of waiting.splice(0)) fn();
  }

  function stop() {
    page.stopped = stopped = true;
    waiting.length = beginning.length = 0;
  }

  /** One slice, or less when its time is over. */
  function write(until, laidOut) {
    const some = [], most = laidOut ? HISTORY_FIRST_ENTRIES : HISTORY_SLICE_ENTRIES;
    let count = 0;
    while (next >= 0 && count < most) {
      let el = null;
      try { el = render(next); } catch (err) { console.error('[history] an entry could not be shown', err); }
      next--;
      if (el) { count++; some.unshift(...(Array.isArray(el) ? el : [el])); }
      if (now() >= until) break;
    }
    if (some.length) {
      const slice = make();
      slice.className = 'jsonl-slice';
      slice.style.containIntrinsicHeight = `auto ${count * HISTORY_ENTRY_PX}px`;
      if (laidOut) slice.style.contentVisibility = 'visible';
      slice.append(...some);
      dress(slice);
      const after = beforeAdd();
      if (head) head.after(slice); else page.el.prepend(slice);
      page.count += count;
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
    if (!more && !page.behind) page.loading = false;
    written();
    if (more) {
      if (all()) readOn(); else afterFrame(readOn);
      return;
    }
    page.begun = true;
    for (const fn of beginning.splice(0)) fn();
    if (!page.loading) for (const fn of waiting.splice(0)) fn();
  }

  /** Reads the page in front, if there is one and it is wanted now. */
  async function readOn() {
    if (page.behind) page.later?.readOn();
    if (stopped || writing || reading || !more || !(all() || near())) return;
    reading = true;
    const got = await earlier();
    reading = false;
    next = got.total - 1;
    more = got.more;
    writing = true;
    turn();
  }

  function goOn(got, top = null) {
    if (stopped || !isBegun()) return;
    head = top;
    if (head) page.el.prepend(head);
    next = got.total - 1;
    more = got.more;
    page.loading = writing = true;
    page.begun = false;
    later(turn);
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
  const calls = new Map(), results = new Map(), times = new Map();
  for (const entry of entries) {
    const blocks = entry && (entry.message?.content || entry.content);
    if (!Array.isArray(blocks)) continue;
    for (const block of blocks) {
      if (!block) continue;
      if (block.type === 'tool_use' && block.id && !calls.has(block.id)) calls.set(block.id, block);
      if (block.type === 'tool_result' && block.tool_use_id) {
        results.set(block.tool_use_id, block.content || block.output || '');
        times.set(block.tool_use_id, entry.timestamp);
      }
    }
  }
  // Asked each time: below, one can be shown by itself while this page is written (history-later.js).
  return {
    has: (call) => calls.get(call.id) === call && (loose.has(call.id) || times.has(call.id)),
    of: (call) => (loose.get(call.id) || { data: results.get(call.id) }).data,
    /** When the result came: a timestamp, or undefined. */
    at: (call) => (loose.get(call.id) || { at: times.get(call.id) }).at,
    shownWithCall: (result) => calls.has(result.tool_use_id),
    shownAlone(result, el) {
      const id = result.tool_use_id;
      if (!id) return;
      if (!loose.has(id)) loose.set(id, { data: results.get(id), at: times.get(id), els: [] });
      loose.get(id).els.push(el);
    },
    /** The result is under its call now, and no longer by itself. */
    joined(call) {
      if (loose.has(call.id)) times.set(call.id, loose.get(call.id).at); // asked for once more, by the reader
      historyTakeLoose(loose, call.id);
    },
  };
}

/** A result that stood by itself goes away. */
function historyTakeLoose(loose, id) {
  for (const el of loose.get(id)?.els || []) {
    const entry = el.parentElement;
    historyTouched(el);
    el.remove();
    // A time alone says nothing.
    if (entry && [...entry.children].every((c) => /\bjsonl-ts\b/.test(c.className))) entry.remove();
  }
  loose.delete(id);
}

// --- Keys ---

/**
 * Whether a key is for the history: 'inside' it, 'beside' it (on the page or in
 * the sidebar), or null. A terminal and the file panel have their own keys, a
 * dialog has the keyboard to itself.
 */
function historyKeyPlace(e) {
  if (typeof jsonlViewer === 'undefined') return null;    // the page is still loading: app.js names it
  if (e.defaultPrevented || e._handled || e.isComposing || !jsonlViewer.getClientRects().length) return null;
  if (jsonlViewer.contains(e.target)) return 'inside';
  return e.target === document.body || (e.target.closest && e.target.closest('#sidebar')) ? 'beside' : null;
}

/** Whether something lies over the history. Not every dialog takes the focus. */
function historyIsCovered() {
  const box = jsonlViewer.getBoundingClientRect();
  return !jsonlViewer.contains(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2));
}

// --- Places ---

const historyChanged = new WeakSet(); // the slices whose text is another one than the search has read (history-find.js)
function historyTouched(el) {
  const slice = el.closest('.jsonl-slice');
  if (slice) historyChanged.add(slice);
}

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
