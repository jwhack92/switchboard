// closed-window.js: says that the sessions of a closed window run on, and opens
// that window again with all of them (window-return.js in the root).
//
// Depends on globals: showStatusNote, clearStatusNote (status-note.js)

const ClosedWindow = (() => {
  const NOTE_MS = 20000;
  let waiting = 0; // sessions the last closed window would bring back

  const noteText = (n) => (n === 1 ? 'Window closed. Its session keeps running.' : `Window closed. Its ${n} sessions keep running.`);

  async function reopen() {
    const { ok } = await window.api.reopenClosedWindow();
    if (!ok) showStatusNote({ key: 'closed-window', text: 'Nothing to open: its sessions have ended or are shown in another window.', ms: 6000 });
  }

  /** count: what main says now. told: a window has just been closed. */
  function update(count, told) {
    waiting = count;
    if (!count) clearStatusNote('closed-window');
    else if (told) showStatusNote({ key: 'closed-window', text: noteText(count), ms: NOTE_MS, action: { label: 'Open the window again', run: reopen } });
  }

  if (typeof window !== 'undefined' && window.api?.onClosedWindow) {
    window.api.onClosedWindow(update);
    window.api.closedWindowSessions().then((count) => update(count, false)).catch(() => {}); // closed before this one opened
  }
  return { noteText, reopen, update, canReopen: () => waiting > 0 };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ClosedWindow;
