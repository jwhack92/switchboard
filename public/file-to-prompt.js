// file-to-prompt.js: "Put at the prompt" for the file beside a terminal, with the lines that are
// selected in it, in the menu of the file (file-panel.js). Before, one read the numbers of the
// lines, copied the path, went to the terminal and wrote both down.
//
// The path goes the way of a file that is dropped on the terminal (session-paste.js): quoted for
// whoever reads it there, never into a question, and nothing is sent.
//
// Reads when called: openSessions (app.js), SessionPaste, ToAnother (to-another.js: the same for another session).
(function () {
  'use strict';

  /** The first and last selected line, or null. A selection that ends at the start of a line does not have that line. */
  function selectedLines({ doc, selection: { main: { from, to } } }) {
    if (from === to) return null;
    const first = doc.lineAt(from), last = doc.lineAt(to);
    return { first: first.number, last: last.from === to ? last.number - 1 : last.number };
  }

  const linesText = ({ first, last }) => (first === last ? `line ${first}` : `lines ${first} to ${last}`);

  /**
   * For the menu of a file or folder of the panel. panel: the ViewerPanel that shows it, or null. Not when its
   * text is not saved: the numbers of the lines are others than on the disk.
   */
  function items(sessionId, path, panel = null) {
    const entry = typeof openSessions !== 'undefined' && openSessions.get(sessionId);
    if (!entry || entry.closed || !path) return [];
    // A shell has no use for lines.
    const lines = entry.session.type !== 'terminal' && panel && panel.lineInView() !== null ? selectedLines(panel.editorView.state) : null;
    const said = lines ? linesText(lines) : '';
    return [{
      label: 'Put at the prompt', hint: said,
      onClick: () => {
        entry.terminal.focus();    // to go on writing there
        return window.SessionPaste.pastePaths(entry, [path], said && `${said} `, { isApart: true });
      },
    }, window.ToAnother?.fileItem(sessionId, path, said)].filter(Boolean);
  }

  const api = { items, selectedLines };
  if (typeof window !== 'undefined') window.FileToPrompt = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
