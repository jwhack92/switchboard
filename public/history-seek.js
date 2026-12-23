// history-seek.js: goes to one tool call in the message history.
//
// The history is read from its end, a page at a time (history-page.js). The
// pages in front are asked for until the call is there, and no further.
//
// Depends on globals: jsonlViewer, jsonlViewerBody (app.js), historyPage
// and showHistoryPlace (jsonl-viewer.js), historyGoTo (history-page.js).

const historySeek = (() => {
  if (typeof document === 'undefined') return null;
  const HISTORY_SEEK_NOTE_MS = 6000;
  const HISTORY_SEEK_FROM_TOP = 48;
  let want = null; // { page, id } while it is looked for
  let clearing = 0;

  const note = document.createElement('span');
  note.id = 'history-seek-note';
  note.setAttribute('role', 'status');
  document.getElementById('history-find-btn').before(note);

  function say(text) {
    clearTimeout(clearing);
    note.textContent = text;
  }

  function reset() {
    want = null;
    say('');
  }

  /** Whether the page has to read on for it. Asked after every part that was written. */
  function needs(page) {
    if (!want || want.page !== page) return false;
    const call = page.el.querySelector(`[data-tool-use-id="${CSS.escape(want.id)}"]`);
    if (!call) return true;
    reset();
    for (const el of page.el.querySelectorAll('.history-sought')) el.classList.remove('history-sought');
    call.classList.add('history-sought');
    call.tabIndex = -1;
    // It gets the keyboard, and a screen reader says what it is on.
    call.setAttribute('role', 'group');
    call.setAttribute('aria-label', ['name', 'summary'].map((part) => call.querySelector(`.jsonl-tool-${part}`)?.textContent.trim()).filter(Boolean).join(' ') || 'Tool call');
    const go = () => historyGoTo({ entry: call, from: HISTORY_SEEK_FROM_TOP });
    go();
    call.focus({ preventScroll: true });
    // What was only an estimate of a height is right with the next frame.
    requestAnimationFrame(() => { if (call.isConnected) go(); });
    return false;
  }

  /** In the history that is on screen. */
  async function start(id) {
    let page = historyPage;
    if (!page) return;
    const mine = want = { page, id };
    say('Looking for the place\u2026');
    if (!needs(page)) return;
    if (await showHistoryPlace(page, { call: id })) {
      if (!historyPage || (want && want !== mine)) return;
      page = historyPage;
      want = { page, id };
      if (!needs(page)) return;
    }
    if (want?.page !== page) return; // something else is wanted by now
    page.whenDone(() => {
      if (!want || want.page !== page || !needs(page)) return;
      want = null;
      say('This place is not in the message history any more.');
      clearing = setTimeout(() => say(''), HISTORY_SEEK_NOTE_MS);
    });
    page.readOn();
  }

  return { start, needs, reset };
})();
