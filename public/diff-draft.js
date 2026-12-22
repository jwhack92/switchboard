// --- What the user has changed in an open diff, before Accept ---
// Loaded by index.html before file-panel.js; test/pending-diffs.test.js loads it too.
//
// The editor and its text go with the page: when the session moves to another
// window, on a reload, when the window is closed. So main is told the text soon
// after each change and gives it to the page that opens the session next
// (mcp-bridge.js keepDiffDraft). At most the last DRAFT_WAIT_MS are lost.
(function (root) {
  const DRAFT_WAIT_MS = 400;
  // All the ways a text can change: typing, undo by key, paste, drag, and the
  // buttons Accept and Reject of a single chunk. Those act on the press and are
  // gone before the click, so there is none.
  const CHANGES = ['input', 'keyup', 'cut', 'paste', 'drop', 'mousedown', 'click'];

  /** The text of the diff as it is in the editor now, or null while it has none. */
  function diffText(tab) {
    if (!tab.editorView) return null;
    const editor = tab._diffMode === 'inline' ? tab.editorView : tab.editorView.b;
    return editor ? editor.state.doc.toString() : null;
  }

  /**
   * Watches the editor the tab has now. send(text) is called with every changed
   * text. Returns a function that looks at once, for a caller about to remove
   * the editor.
   */
  function watchDiffDraft(tab, send, later = setTimeout) {
    // Not compared with newContent: the editor turns CRLF into LF by itself.
    let last = diffText(tab);
    let waiting = false;
    const look = () => {
      waiting = false;
      const text = tab.resolved ? null : diffText(tab);
      if (text === null || text === last) return;
      last = tab.draft = text;
      send(text);
    };
    for (const change of CHANGES) {
      tab.editorView.dom.addEventListener(change, () => {
        if (waiting) return;
        waiting = true;
        later(look, DRAFT_WAIT_MS);
      });
    }
    return look;
  }

  const api = { diffText, watchDiffDraft, DRAFT_WAIT_MS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.DiffDraft = api;
})(typeof window !== 'undefined' ? window : globalThis);
