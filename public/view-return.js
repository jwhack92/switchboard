// What the Settings page covered, so that closing it brings that back.
//
// It opens over whatever is on screen: a terminal, the grid, a task log, a
// plan, Stats. Working out from the active session and the grid flag what had
// been there showed the terminal in most of these cases.
(function () {
  /** Every element openSettingsViewer hides. The project page is left as it is. */
  const COVERED = ['placeholder', 'terminal-area', 'plan-viewer', 'stats-viewer', 'memory-viewer', 'jsonl-viewer', 'ask-viewer', 'folder-viewer', 'overview-viewer', 'changes-viewer'];

  /** The display value of each, by id. */
  function coveredViews(displayOf) {
    return Object.fromEntries(COVERED.map((id) => [id, displayOf(id)]));
  }

  /**
   * The display values to set, by id.
   *   seen                 what coveredViews gave when settings opened, or null
   *   terminal, grid, task what the terminal pane has to show now: an open
   *                        active session, the grid, a task log
   *   projectPage          the project page is there, under settings
   */
  function viewsAfterSettings(seen, { terminal, grid, task, projectPage }) {
    const pane = terminal || grid || task;
    if (seen && (projectPage || Object.values(seen).some((display) => display !== 'none'))) {
      // What the pane showed can have ended behind settings.
      return seen['terminal-area'] !== 'none' && !pane ? { ...seen, placeholder: '' } : { ...seen };
    }
    if (!pane) return { placeholder: '' };
    return terminal && !grid ? { 'terminal-area': '', 'terminal-header': '' } : { 'terminal-area': '' };
  }

  const api = { coveredViews, viewsAfterSettings };
  if (typeof window !== 'undefined') window.ViewReturn = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
