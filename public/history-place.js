// history-place.js: a message history opens where it was left.
//
// Reading back in a long one, a look at the terminal and back again meant
// scrolling to the place once more. A history that was left at its end opens
// at its end, with what is new.
//
// The pages in front are read until the message is there (history-page.js).
//
// And it stays at its place when the view gets another width. Every message has another
// height then, and what was read was thousands of pixels away.
//
// Depends on globals: jsonlViewerBody (app.js), historyPage (jsonl-viewer.js),
// historyAgents (history-agents.js), historyPlace, historyGoTo, historyLayOut (history-page.js)

const HistoryLeft = (() => {
  const jsonlViewer = document.getElementById('jsonl-viewer'); // app.js comes later
  const SETTLED_MS = 150;
  const AT_END_PX = 40;
  const MAX = 50;
  const places = new Map(); // session id -> { uuid, from }
  let want = null; // { page, uuid, from } while it is looked for
  let timer = 0;
  let standing = null; // where the reader stands: { entry, from, height }, or { isEnd }
  let width = 0;       // that of the view when it was noted

  /** The page scrolled. Noted once it stands still: when the view is hidden it is too late to ask. */
  function scrolled() {
    clearTimeout(timer);
    timer = setTimeout(() => { if (jsonlViewerBody.clientHeight && !want) keep(); }, SETTLED_MS);
    // Not when it is the new width that scrolled it: that comes to resized() in this frame.
    if (jsonlViewerBody.clientHeight && (!width || width === jsonlViewerBody.clientWidth)) stand();
  }

  // The lower edge of a part from far up is not the end (history-later.js).
  const isAtEnd = () => !historyPage?.behind && jsonlViewerBody.scrollHeight - jsonlViewerBody.scrollTop - jsonlViewerBody.clientHeight <= AT_END_PX;

  function stand() {
    const place = isAtEnd() ? null : historyPlace();
    standing = place ? { ...place, height: place.entry.getBoundingClientRect().height } : { isEnd: true };
  }

  function resized([{ target: body }]) { // app.js names it later
    const { clientWidth, clientHeight } = body;
    if (!clientHeight || clientWidth === width) return;
    const isFirst = !width;
    width = clientWidth;
    if (isFirst || !standing) return;
    const { entry, from, height, isEnd } = standing;
    const page = historyPage;
    const again = () => {
      if (historyPage !== page) return;
      if (isEnd) { body.scrollTop = body.scrollHeight; return; }
      if (!entry.isConnected) return;
      historyLayOut(entry);
      // In the middle of a long message: as far down in it as before.
      historyGoTo({ entry, from: from < 0 && height ? from * entry.getBoundingClientRect().height / height : from });
    };
    again();
    // What was only an estimate of a height is right with the next frame.
    requestAnimationFrame(() => { again(); });
  }
  new ResizeObserver(resized).observe(document.getElementById('jsonl-viewer-body'));

  function keep() {
    const { sessionId, agentKey } = historyAgents.shown();
    // The page of an agent has a way back of its own, and on the Agents page nothing is of the session itself.
    if (!sessionId || agentKey || window.AgentsPage?.isOpen()) return;
    places.delete(sessionId);
    if (isAtEnd()) return;
    const place = historyPlace();
    const uuid = place?.entry.dataset.uuid;
    if (!uuid) return;
    places.set(sessionId, { uuid, from: place.from });
    if (places.size > MAX) places.delete(places.keys().next().value);
  }

  function reset() {
    want = standing = null;
    clearTimeout(timer);
  }

  /** Whether the page has to read on for it. Asked after every part that was written. */
  function needs(page) {
    if (!want || want.page !== page) return false;
    const entry = page.el.querySelector(`[data-uuid="${CSS.escape(want.uuid)}"]`);
    if (!entry) return true;
    const place = { entry, from: want.from };
    want = null;
    historyGoTo(place);
    // What was only an estimate of a height is right with the next frame.
    requestAnimationFrame(() => { if (entry.isConnected) historyGoTo(place); });
    return false;
  }

  /** The message this session's history was left at, or undefined when it was at its end. */
  const uuidOf = (sessionId) => places.get(sessionId)?.uuid;

  /** The history of this session has just been written, at its end or around that message. */
  function goBack(sessionId) {
    const place = places.get(sessionId);
    const page = historyPage;
    if (!place || !page) return;
    want = { page, ...place };
    if (!needs(page)) return;
    page.whenDone(() => { if (want?.page === page && needs(page)) reset(); }); // it is gone: a rewound conversation
    page.readOn();
  }

  // The reader moves by himself: he is not taken elsewhere when the place is found.
  for (const type of ['wheel', 'pointerdown', 'keydown']) jsonlViewer.addEventListener(type, () => { want = null; }, { capture: true, passive: true });

  return { scrolled, reset, needs, goBack, uuidOf };
})();
