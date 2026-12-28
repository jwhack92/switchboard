// Where the things are now that were elsewhere, or had another name, in the version of
// 22 December 2026 (4184f0d5). For whoever knows the app from then: "Where is it now?"
// in Help (help-view.js), the quick switcher (switcher-actions.js) and the filter of the
// settings (settings-find.js) find a thing by the name it had, and say where it is.
//
//   names  what it was called there, each as it stood on the screen
//   place  where that was, as the end of a sentence
//   now    where it is, or what is there in its place
//   also   other words one would type for it
//   show   what "Show me" opens, as in help-news.js
//
// Used most first. A thing that moves again gets its new place here: the smoke check
// --moved-things opens each of these places, and test/moved-things.test.js wants a look
// for each entry there. No page in here, so node can test it.
(function () {
  'use strict';

  const MOVED_THINGS = [
    { id: 'stop-last', names: ['Stop', 'Archive'], place: 'at the end of the menu of a session', now: 'The same menu, in the other order: Stop is last now, and Archive stands above it', also: 'end kill swapped' },
    { id: 'no-save', names: ['Save', 'Cancel'], place: 'in the settings', now: 'Not needed any more: a change is saved as you make it, and Undo at the top takes it back', also: 'store apply button', show: 'settings' },
    { id: 'enter-cancels', names: ['Enter for yes'], place: 'in a question before something is lost', now: 'Enter is Cancel there. Tab goes to the other button, or click it', also: 'confirm key dialog return' },
    { id: 'handoff', names: ['Hand off', 'Update', 'Auto handoff', 'Ultracode'], place: 'in the terminal header', now: 'Behind … in the terminal header. Update is called Write the handoff again. Hand off is a button once the limit is near, Ultracode while it is on', also: 'context limit' },
    { id: 'header', names: ['Git history', 'Session ID', 'IDE emulation'], place: 'in the terminal header', now: 'Behind … in the terminal header', also: 'commits log copy identifier' },
    { id: 'details', names: ['Last AI message', 'Details of a session'], place: 'beside a session while the pointer rested on it', now: 'Details, in the menu of the session and behind … in the terminal header', also: 'hover tooltip preview card' },
    { id: 'grid-card', names: ['Stop session', 'Running', 'Stopped'], place: 'on a card of the session grid', now: 'Stop is last in the menu … of the card. The sign before its name says how it stands, and a word behind it says more', also: 'overview square footer date time state' },
    { id: 'fork', names: ['Fork', 'Move to project'], place: 'in the menu of a session', now: 'Under More in the same menu', also: 'branch copy file' },
    { id: 'voice', names: ['Voice off'], place: 'in the status bar', now: 'Voice, under More in the View menu. While it is on, the status bar says so', also: 'speech speak aloud read' },
    { id: 'file-tools', names: ['Open…', 'Go to symbol', 'Go to line', 'Toggle line wrapping', 'Copy file path', 'Copy the text'], place: 'over a file, a plan or a note', now: 'Behind … over it, and the rarer ones under More there', also: 'editor outside wrap toolbar' },
    { id: 'diff-layout', names: ['Side by side', 'Inline'], place: 'over a change that Claude proposes', now: 'Behind … over it, with Save changes', also: 'diff columns ide' },
    { id: 'claude-file', names: ['A file that Claude opens'], place: 'beside the terminal, by itself', now: 'The status bar says that Claude opened it: press Show', also: 'panel ide appears' },
    { id: 'changes', names: ['One file', 'All files', 'By kind', 'By session', 'By folder', 'Inline', 'Side by side', 'Wrap lines'], place: 'over the changes in the Git tab', now: 'Behind ⋯ beside Next, over the changes', also: 'diff group layout', show: 'git-changes' },
    { id: 'changed-file', names: ['Open here', 'Open…', 'Add to .gitignore'], place: 'at a changed file in the Git tab', now: 'Behind ⋯ of the file: Open file, Open outside Switchboard… and Add to .gitignore', also: 'ignore editor', show: 'git-changes' },
    { id: 'git-history', names: ['Refresh', 'Remote branches', 'Tags'], place: 'over the Git history', now: 'Behind ⋯ over it. F5 reads it again', also: 'reload commits' },
    { id: 'worktrees', names: ['Terminal', 'Open folder', 'Size', 'Remove…'], place: 'at a worktree in the Git tab', now: 'Behind ⋯ of the worktree', also: 'disk delete shell', show: 'git-worktrees' },
    { id: 'worktrees-all', names: ['Clean up…', 'Read again', 'Fetch'], place: 'over the worktrees in the Git tab', now: 'Behind ⋯ over them. Read again is called Refresh', also: 'reload origin tidy', show: 'git-worktrees' },
    { id: 'projects-tab', names: ['Projects', 'New project'], place: 'among the tabs of the list', now: 'Every folder has a page now: Open project page, in its menu. The tab is there once a project was made by hand, with New project… in the quick switcher', also: 'missing gone' },
    { id: 'plans', names: ['Plans'], place: 'among the tabs of the list', now: 'Notes, the tab with the notebook. The button Plans over its list shows them alone', also: 'plan mode icon', show: 'notes' },
    { id: 'agent-files', names: ['Agent files'], place: 'among the tabs of the list', now: 'Notes, the tab with the notebook. The buttons Memory, Handoffs and Knowledge over its list show each kind alone', also: 'claude.md memory brain icon', show: 'notes' },
    { id: 'project-page', names: ['New track', 'Attach folder…', 'Tasks', 'Scheduled tasks'], place: 'on the page of a project', now: 'Behind … beside New session there. Attach folder… and New scheduled task… are under More', also: 'add schedule' },
    { id: 'folder-menu', names: ['New scheduled task…', 'Star', 'Color', 'Group…', 'Folder settings…', 'Open repository in the browser', 'Copy path'], place: 'in the menu of a folder', now: 'Under More in the same menu', also: 'preferences github schedule' },
    { id: 'terminal-menu', names: ['Select all', 'Repaint and save a report', 'Clear the scrollback'], place: 'in the menu of a terminal', now: 'Under More in the same menu', also: 'redraw right click empty' },
    { id: 'message-history', names: ['Export', 'Bookmarks'], place: 'over the message history', now: 'Behind … over it. Bookmarks is a button again once there is one', also: 'markdown save transcript' },
    { id: 'tokens', names: ['Count again', 'Turn off'], place: 'over the tokens in Stats', now: 'Behind … over them', also: 'rebuild usage disable', show: 'stats' },
    { id: 'settings-groups', names: ['Claude', 'Folders and shell', 'From other programs', 'Another computer', 'Updates and log', 'Context handoff'], place: 'among the groups of the settings', now: 'New sessions, List and folders, Notifications, Keys, Updates and data, and Handoff. The old names find them in Find a setting', also: 'preferences options export import shell', show: 'settings' },
    { id: 'totals', names: ['Number of sessions and folders'], place: 'in the status bar', now: 'Rest the pointer on the line over the list that counts the sessions', also: 'total count how many' },
    { id: 'start-unsent', names: ['Put at the prompt'], place: 'in the field for a new session', now: 'Start without sending, at the same place', also: 'unsent' },
    { id: 'scratch', names: ['New Scratch session'], place: 'over the list of sessions', now: 'The same +, called New session without a project', also: 'temporary plus' },
    { id: 'group-apart', names: ['Dissolve the group'], place: 'in the menu of a group of folders', now: 'Take the group apart, in the same menu', also: 'ungroup remove' },
    { id: 'unarchive', names: ['Take out of the archive'], place: 'in Tidy up sessions', now: 'Unarchive, at the same place', also: 'restore' },
  ];

  /** "Fork, Move to project: in the menu of a session" */
  const textOf = ({ names, place }) => `${names.join(', ')}: ${place}`;

  const MOST_FOUND = 3;
  const wordsOf = (text) => String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);

  /**
   * For what is typed anywhere but in Help: [{ entry, name }], the name first that says it best.
   * Every word begins one of a name or its place, and one of them is of the name itself. Not
   * before three letters: these come behind what is there, and are for who misses something.
   */
  function find(query, most = MOST_FOUND) {
    const words = wordsOf(query);
    if (words.join('').length < 3) return [];
    const begins = (list, word) => list.some((one) => one.startsWith(word));
    const found = [];
    for (const entry of MOVED_THINGS) {
      const place = wordsOf(entry.place);
      let best = null;
      for (const name of entry.names) {
        const own = wordsOf(name);
        const hits = words.filter((word) => begins(own, word)).length;
        if (!hits || !words.every((word) => begins(own, word) || begins(place, word))) continue;
        const isWhole = own.join(' ') === words.join(' ');
        const points = (isWhole ? 100 : 0) + hits * 10 - own.length;
        if (!best || points > best.points) best = { entry, name, points };
      }
      if (best) found.push(best);
    }
    return found.sort((a, b) => b.points - a.points).slice(0, most).map(({ entry, name }) => ({ entry, name }));
  }

  const api = { MOVED_THINGS, textOf, find };
  if (typeof window !== 'undefined') window.MovedThings = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
