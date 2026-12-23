// history-place.js: a message history opens where it was left.
//
// Reading back in a long one, a look at the terminal and back again meant
// scrolling to the place once more. A history that was left at its end opens
// at its end, with what is new.
//
// The pages in front are read until the message is there (history-page.js).
//
// Depends on globals: jsonlViewerBody (app.js), historyPage (jsonl-viewer.js),
// historyAgents (history-agents.js), historyPlace, historyGoTo (history-page.js)

const HistoryLeft = (() => {
  const jsonlViewer = document.getElementById('jsonl-viewer'); // app.js comes later
  const SETTLED_MS = 150;
  const AT_END_PX = 40;
  const MAX = 50;
  const places = new Map(); // session id -> { uuid, from }
  let want = null; // { page, uuid, from } while it is looked for
  let timer = 0;

  /** The page scrolled. Noted once it stands still: when the view is hidden it is too late to ask. */
  function scrolled() {
    clearTimeout(timer);
    timer = setTimeout(() => { if (jsonlViewerBody.clientHeight && !want) keep(); }, SETTLED_MS);
  }

  function keep() {
    const { sessionId, agentKey } = historyAgents.shown();
    // The page of an agent has a way back of its own, and on the Agents page nothing is of the session itself.
    if (!sessionId || agentKey || window.AgentsPage?.isOpen()) return;
    places.delete(sessionId);
    // The lower edge of a part from far up is not the end (history-later.js).
    if (!historyPage?.behind && jsonlViewerBody.scrollHeight - jsonlViewerBody.scrollTop - jsonlViewerBody.clientHeight <= AT_END_PX) return;
    const place = historyPlace();
    const uuid = place?.entry.dataset.uuid;
    if (!uuid) return;
    places.set(sessionId, { uuid, from: place.from });
    if (places.size > MAX) places.delete(places.keys().next().value);
  }

  function reset() {
    want = null;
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
