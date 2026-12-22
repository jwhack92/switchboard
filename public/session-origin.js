// --- The session another one was forked from ----------------------------------------
//
// The transcript of a fork says it, in one of two ways: Claude Code 2.1.354 begins it
// with { type: 'derived-from', sessionId, sessions: [{ type: 'claude_code_session', id }] },
// others put forkedFrom: { sessionId } on the messages they copy. Some write neither, and
// then nothing is said here. The index keeps the id (harnesses/claude.js).
//
// Reads when called: sessionMap (app.js), cleanDisplayName (utils.js), PICONS
// (projects-view.js), openSessionHere (quick-switcher.js)

(function () {
  'use strict';

  const ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

  /** The id a line of the transcript of `ownId` names as its source, or null. */
  function sourceOf(entry, ownId) {
    let id = null;
    // A fork of a fork can have the line of the one before it as well: that names its own session.
    if (entry?.type === 'derived-from') {
      if (entry.sessionId === ownId && Array.isArray(entry.sessions)) id = entry.sessions.find((one) => one?.type === 'claude_code_session')?.id;
    } else id = entry?.forkedFrom?.sessionId;
    return typeof id === 'string' && ID.test(id) && id !== ownId ? id : null;
  }

  const api = { sourceOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // --- The page ---

  window.SessionOrigin = api;

  /** { id, session, name }, session null when it is not in the lists any more; or null. */
  function originOf(id) {
    const from = sessionMap.get(id)?.forkedFrom;
    if (!from) return null;
    const session = sessionMap.get(from) || null;
    return { id: from, session, name: session && (cleanDisplayName(session.name || session.aiTitle || session.summary) || from.slice(0, 8)) };
  }

  // Asked again at the click: the list may have been read anew.
  const go = (id) => { const session = sessionMap.get(id); if (session) openSessionHere(session); };

  api.menuItems = (id) => {
    const origin = originOf(id);
    if (!origin?.session) return [];
    return [{ label: 'Go to the session it was forked from', icon: PICONS.fork(14), title: origin.name, onClick: () => go(origin.id) }];
  };

  /** For the details card. */
  api.cardLinks = (id) => {
    const origin = originOf(id);
    if (!origin) return [];
    return [origin.session ? { text: origin.name, title: 'Go to this session', run: () => go(origin.id) } : { text: `${origin.id.slice(0, 8)}, not in the list any more` }];
  };
})();
