// "…" in the header of the message history: what is wanted now and then. Find, the
// own messages and the bookmarks there are have their buttons beside it.
//
// Reads when called: showContextMenu, PICONS (projects-view.js), ICONS (icons.js), copyText
// (copy-text.js), jsonlViewerSessionId (app.js), openHistoryExport (history-save.js),
// HistoryMarks (history-marks.js), historyAgents (history-agents.js), PageRefresh (page-refresh.js),
// goInViewHistory (view-history.js).
(function () {
  'use strict';

  /** For showContextMenu. hasMarks: the bookmarks have a button of their own. isAgent: the conversation of an agent has none. */
  function historyMoreItems(act, { hasMarks = false, isAgent = false, refresh = null, icons = {} } = {}) {
    return [
      ...(refresh ? [refresh] : []),
      { label: 'Export\u2026', icon: icons.save, title: 'Save the conversation as a Markdown file', onClick: act.save },
      ...(hasMarks || isAgent ? [] : [{ label: 'Bookmarks', onClick: act.marks }]),
      { label: isAgent ? 'Copy agent ID' : 'Copy session ID', icon: icons.copy, onClick: act.copyId },
      { sep: true },
      { label: 'Close', hint: 'Esc', title: 'Back to what was on screen before', onClick: act.close },
    ];
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { historyMoreItems };
  if (typeof document === 'undefined') return;

  const button = document.getElementById('history-more-btn');
  button.innerHTML = window.ICONS.more(14);
  button.addEventListener('mousedown', (e) => e.preventDefault()); // the selection stays: the export can be about it
  button.addEventListener('click', () => {
    const { sessionId, agentKey } = historyAgents.shown();
    showContextMenu(historyMoreItems({
      save: () => window.openHistoryExport(),
      marks: () => HistoryMarks.openList(),
      close: () => goInViewHistory(-1),
      copyId: () => copyText(agentKey ? jsonlViewerSessionId.textContent.replace(/^agent /, '') : sessionId),
    }, {
      hasMarks: !document.getElementById('history-marks-btn').hidden, isAgent: !!agentKey, refresh: window.PageRefresh.entry(),
      icons: { save: window.ICONS.save(14), copy: window.ICONS.copy(14) },
    }), { anchor: button });
  });
})();
