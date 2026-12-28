// shared-files.js: which of the running sessions changed the same files in the last hour,
// said in the Sessions list: the name of the file in the row of each of them, a count over
// the list, and a line in the details card. Before, only the header of the one on screen
// said so, and the others had to be opened one after the other.
//
// Main finds them (workers/session-files.js) and tells every window; session-files.js
// (public) has the answer and calls changed(). Nothing is asked or read here.
//
// Names and paths come from transcripts: only ever set as text.
//
// Reads when called: sessionFilesOverlaps, sessionFilesName (session-files.js), SidebarMotion,
// sessionMap (app.js), goToSession and showQuickSwitchNote (quick-switcher.js).
(function () {
  'use strict';

  const fileName = (path) => path.split(/[\\/]/).pop();
  const quoted = (names) => names.map((name) => `\u201c${name}\u201d`).join(', ');

  /** [{ path, others }] of one session -> { text, title, card }, or null. card: [{ text, id }], with an id the name of that session. */
  function sharedWords(shared, nameOf) {
    if (!shared?.length) return null;
    const lines = shared.map(({ path, others }) => `${fileName(path)}: also ${quoted(others.map((other) => nameOf(other.sessionId)))}`);
    return {
      text: fileName(shared[0].path) + (shared.length > 1 ? ` +${shared.length - 1}` : ''),
      title: `Changed in the last hour by this session and by another one\n${lines.slice(0, 10).join('\n')}${lines.length > 10 ? `\nand ${lines.length - 10} more` : ''}`,
      card: [
        ...shared.slice(0, 3).flatMap(({ path, others }, i) => [
          { text: `${i ? '\n' : ''}${fileName(path)}: also ` },
          ...others.flatMap(({ sessionId }, n) => [...(n ? [{ text: ', ' }] : []), { text: quoted([nameOf(sessionId)]), id: sessionId }]),
        ]),
        ...(lines.length > 3 ? [{ text: `\nand ${lines.length - 3} more` }] : []),
      ],
    };
  }

  /** "4 share files", or ''. overlaps: { session id: [...] } */
  function countWords(overlaps) {
    const n = Object.keys(overlaps).length;
    // One alone: its own change is older than an hour, so the other one has nothing to say of it.
    return !n ? '' : n === 1 ? '1 shares a file' : `${n} share files`;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { sharedWords, countWords };
  if (typeof document === 'undefined') return;

  // The list can be drawn before session-files.js is there.
  const overlapsNow = () => (typeof sessionFilesOverlaps === 'undefined' ? {} : sessionFilesOverlaps);
  const wordsOf = (id) => sharedWords(overlapsNow()[id], sessionFilesName);

  /** For a row, behind its pill, or null. */
  function buildMark(id) {
    const words = wordsOf(id);
    if (!words) return null;
    const mark = document.createElement('span');
    mark.className = 'session-shared';
    mark.textContent = words.text;
    mark.title = words.title;
    return mark;
  }

  /** Its part of the count beside the gear, a button that goes to the next of these rows (sidebar-layout.js), or null. */
  function buildCount() {
    const text = countWords(overlapsNow());
    if (!text) return null;
    const button = document.createElement('button');
    button.dataset.part = 'shared';
    // As the others there: without room for the words the number stands alone.
    const words = document.createElement('span');
    words.className = 'count-words';
    words.textContent = text.replace(/^\d+/, '');
    button.append(/^\d+/.exec(text)[0], words);
    button.title = 'Sessions that changed the same files in the last hour. Show the next one in the list';
    return button;
  }

  /** Asked again at the click, for the list may have been read anew. */
  function goTo(id) {
    const session = sessionMap.get(id);
    return session ? goToSession({ session, running: true }) : showQuickSwitchNote('That session is not in the list any more');
  }

  window.SharedFiles = {
    buildMark, buildCount,
    /**
     * For the details card: the names lead there, to the window that shows it. All of them ran when main
     * said this: one that has ended since is not started again, nor one that has got a new id.
     */
    cardLinks: (id) => (wordsOf(id)?.card || []).map((part) => (sessionMap.has(part.id)
      ? { ...part, title: 'Go to this session', run: () => goTo(part.id) } : part)),
    /** No row gets another height or place for it, so it needs no pointer to leave the list. */
    changed() { if (typeof projectsLoadedOnce !== 'undefined' && projectsLoadedOnce) window.SidebarMotion?.drawSoon({ atOnce: false }); },
  };
})();
