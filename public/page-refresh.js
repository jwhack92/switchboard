// page-refresh.js: F5 and "Refresh" on the pages one reads: the message history, Stats, Plans
// and the agent files. The Git tab has the same in git-page-menu.js. What reads itself again
// (Agents, Since you were away, Processes, Scheduled tasks) needs none.
//
//   PageRefresh.entry()     the entry for the menu of a page
//   PageRefresh.actions()   the same for the quick switcher (switcher-actions.js)
//
// The place, the selection and what is folded stay: a history only gets what is new at its end.
//
// Depends on globals, at a click or a key: activeTab, cachedPlans, searchInput, runSearch, sessionMap,
// jsonlViewer, jsonlViewerBody, statsViewer, settingsViewer (app.js), isViewShown (view-history.js),
// isDialogOpen (dialogs.js), GitPageMenu (git-page-menu.js), AgentsPage (agents-page.js), AskPage (ask-page.js),
// ChangesPage (changes-page.js),
// historyAgents (history-agents.js), historyPage, showJsonlViewer (jsonl-viewer.js), historyGrow
// (history-grow.js), historySay (history-read.js), loadStats (stats-view.js), renderPlans,
// loadMemories (plans-memory-view.js).

(function (root) {
  /**
   * What of the last page of a transcript is not on screen yet, or null when that cannot be told: the page
   * then has to be opened anew. newest: the uuid of the last message that is shown.
   */
  function newSince(entries, newest) {
    const at = newest ? entries.findLastIndex((entry) => entry?.uuid === newest) : -1;
    return at < 0 ? null : entries.slice(at + 1).filter((entry) => entry?.uuid); // without one it is no message
  }

  const api = { newSince };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof document === 'undefined') return;

  let isReading = false; // F5 pressed twice adds nothing twice
  async function readHistoryOn() {
    if (isReading) return;
    isReading = true;
    try {
      const page = historyPage, { sessionId } = historyAgents.shown();
      const session = sessionMap.get(sessionId) || { sessionId };
      if (!page?.newest || page.behind) { await showJsonlViewer(session); return; } // it opens where it was left
      const [got, agents] = await Promise.all([
        root.api.readSessionJsonl(sessionId).catch((err) => ({ error: err.message })),
        root.api.listSessionAgents(sessionId).catch(() => []),
      ]);
      if (historyPage !== page || !isViewShown(jsonlViewer)) return;
      if (got.error) { historySay(`The messages could not be read: ${got.error}`); return; }
      const fresh = newSince(got.entries, page.newest);
      if (!fresh) { await showJsonlViewer(session); return; }
      if (!fresh.length) { historySay('No new messages'); return; }
      page.newest = fresh.at(-1).uuid;
      historyAgents.setList(agents);
      historyGrow.append(page, fresh, agents);
      const isAtEnd = jsonlViewerBody.scrollHeight - jsonlViewerBody.scrollTop - jsonlViewerBody.clientHeight < 2;
      if (!isAtEnd) historySay('New messages are at the end');
    } finally {
      isReading = false;
    }
  }

  async function readListAgain(tab) {
    if (tab === 'plans') cachedPlans = await root.api.getPlans();
    if (activeTab !== tab) return;
    if (searchInput.value.trim()) runSearch();
    else if (tab === 'plans') renderPlans();
    else loadMemories();
  }

  /** What reads the page on screen again, or null. */
  function run() {
    if (isViewShown(settingsViewer) || root.AskPage?.isOpen() || root.FolderPage?.isOpen()) return null;
    if (root.ChangesPage?.isOpen()) return root.ChangesPage.project() ? null : root.ChangesPage.refresh; // with a folder: git-page-menu.js
    if (isViewShown(jsonlViewer)) return root.AgentsPage?.isOpen() || historyAgents.shown().agentKey ? null : readHistoryOn;
    if (activeTab === 'stats') return isViewShown(statsViewer) ? loadStats : null;
    return activeTab === 'plans' || activeTab === 'memory' ? () => readListAgain(activeTab) : null;
  }

  root.PageRefresh = Object.assign(api, {
    entry() {
      const now = run();
      return now && root.GitPageMenu.refresh(() => now());
    },
    actions() {
      const now = run();
      return now ? [{ id: 'page-refresh', name: 'Refresh this page', also: 'read again reload', shortcut: 'F5', run: () => now() }] : [];
    },
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'F5' || e.defaultPrevented || e.repeat || e.ctrlKey || e.shiftKey || e.altKey || e.metaKey) return;
    if (isDialogOpen() || document.activeElement?.closest('.cm-editor, #terminals')) return; // they have their own keys
    const now = run();
    if (!now) return;
    e.preventDefault();
    now();
  });
})(typeof window !== 'undefined' ? window : globalThis);
