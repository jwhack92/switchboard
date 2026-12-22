// The one menu of a session row in the Sessions list, the few buttons the row
// shows under the pointer, and the menu of a project's header: which items there
// are and in what order. What they do is given by the caller (sidebar.js), so
// node can test this.
(function () {
  'use strict';

  const STOP_ICON = '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>';
  const BACK_ICON = '<svg width="13" height="13" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2 2 4.5 4.5 7M2 4.5h5a2.8 2.8 0 0 1 0 5.6H5"/></svg>';
  const LABEL_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><path d="M7.5 7.5h.01"/></svg>';
  const GROUP_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="3" width="14" height="11" rx="2"/><path d="M17 18v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2"/></svg>';
  const DISMISS_ICON = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 3l6 6M9 3l-6 6"/></svg>';

  // Asked when a menu is built: projects-view.js, whose glyphs these are, loads later.
  function glyphs({ unread, muted }) {
    if (typeof ICONS === 'undefined' || typeof PICONS === 'undefined') return {};
    return {
      rename: PICONS.pencil(14),
      fork: PICONS.fork(14),
      messages: PICONS.messages(14),
      unread: unread ? ICONS.markRead(14) : ICONS.markUnread(14),
      files: PICONS.list(14),
      agents: ICONS.agents(14),
      config: ICONS.launchConfig(14),
      pin: ICONS.pin(14),
      mute: muted ? ICONS.speakerOn(14) : ICONS.speakerMuted(14),
      window: PICONS.open(14),
      archive: ICONS.archive(14),
      tasks: PICONS.play(12),
      schedule: ICONS.schedule(14),
      search: PICONS.search(14),
      aside: PICONS.clock(14),
      labels: LABEL_ICON,
      copy: ICONS.copy(14),
      settings: ICONS.gear(14),
      remove: PICONS.trash(14),
    };
  }

  /** For both menus of a session. aside: 'until 3:00 PM' or 'set aside' for one that is set aside, else ''. */
  function asideItems({ aside, canSetAside }, act) {
    const icon = glyphs({}).aside;
    return [
      aside && { label: 'Take it back', icon, hint: aside, onClick: act.takeBack },
      (aside || canSetAside) && { label: aside ? 'Set aside until another time…' : 'Set aside…', icon, onClick: act.setAside },
    ].filter(Boolean);
  }

  /** What was chosen for it at its start, and is used again at the next one. A click leads to where it is changed. */
  function startedWithItem(session, alive, onClick) {
    const options = typeof StartOptions === 'undefined' ? null : StartOptions.describe(session.startOptions);
    return options && { label: `Started with: ${options.short}`, title: `${options.long}\n\nUsed again when it is started from its row.`, muted: true, disabled: alive, onClick };
  }

  /**
   * facts: { alive, dismissible, unread, starred, muted, isTerminal, archived, aside, canSetAside }: the last two for asideItems
   * act: one function per item. The items are for showContextMenu (projects-view.js).
   * parts: a menu of the parts of its work (session-chains.js), when there is more than one
   * copyItems: what can be copied of it, the same as on the Projects tab.
   */
  function sessionItems(session, facts, act, copyItems = [{ label: 'Copy session ID', onClick: act.copyId }], parts = []) {
    const { alive, dismissible, unread, starred, muted, isTerminal, archived, keepCopy } = facts;
    const icon = glyphs(facts);
    const claude = !isTerminal;
    const sections = [
      [
        alive ? { label: 'Stop', icon: STOP_ICON, onClick: act.stop }
          : dismissible && { label: 'Dismiss', icon: DISMISS_ICON, onClick: act.dismiss },
      ],
      [
        // Without opening it, as a double-click on the name does.
        { label: 'Rename…', icon: icon.rename, onClick: act.rename },
        claude && { label: 'Fork', icon: icon.fork, onClick: act.fork },
        claude && { label: 'View messages', icon: icon.messages, onClick: act.viewMessages },
        claude && { label: 'Agents', icon: icon.agents, onClick: act.agents },
        parts.length > 1 && { label: 'All parts', icon: icon.messages, submenu: parts },
        claude && { label: 'Changed files', icon: icon.files, onClick: act.changedFiles },
        ...asideItems(facts, act),
        claude && act.labels && { label: 'Labels…', icon: icon.labels, onClick: act.labels },
        { label: unread ? 'Mark as read' : 'Mark as unread', icon: icon.unread, onClick: act.toggleUnread },
        // A session that runs is not to be started a second time.
        claude && { label: 'Resume with config…', icon: icon.config, disabled: alive, onClick: act.resumeWithConfig },
        claude && startedWithItem(session, alive, act.resumeWithConfig),
      ],
      [
        { label: starred ? 'Unpin' : 'Pin', icon: icon.pin, onClick: act.togglePin },
        // A pinned one has a copy anyway: this is for one that is not, or no longer.
        claude && act.keepCopy && { label: keepCopy ? 'Stop keeping a copy' : 'Keep a copy', icon: icon.copy, hint: starred ? 'pinned: has one' : '', onClick: act.keepCopy },
        { label: muted ? 'Unmute' : 'Mute', icon: icon.mute, onClick: act.toggleMute },
        // Only a running one has a terminal to hand over.
        { label: 'Move to window…', icon: icon.window, disabled: !alive, onClick: act.moveToWindow },
        ...copyItems,
      ],
      [
        claude && { label: archived ? 'Unarchive' : 'Archive', icon: icon.archive, onClick: act.toggleArchive },
        claude && archived && act.deleteForGood && { label: 'Delete for good…', icon: icon.remove, danger: true, disabled: alive, onClick: act.deleteForGood },
      ],
    ];
    return sections.map((items) => items.filter(Boolean)).filter((items) => items.length)
      .flatMap((items, i) => (i ? [{ sep: true }, ...items] : items));
  }

  /** The buttons of a row under the pointer. The menu behind 'more' has the rest. */
  function rowActions({ alive, dismissible, isTerminal, aside }) {
    return [
      aside && 'back',
      alive ? 'stop' : dismissible && 'dismiss',
      !isTerminal && 'archive',
      'more',
    ].filter(Boolean);
  }

  /** The menu of a project's or a worktree's header. */
  function headerItems(project, act) {
    const icon = glyphs({});
    return [
      { label: 'Tasks…', icon: icon.tasks, onClick: act.tasks },
      { label: 'Create scheduled task…', icon: icon.schedule, onClick: act.schedule },
      { label: 'Search in this project', icon: icon.search, onClick: act.search },
      { label: 'Project settings…', icon: icon.settings, onClick: act.settings },
      act.star, // a row of project-stars.js
      { label: 'Group…', icon: GROUP_ICON, onClick: act.group },
      { sep: true },
      { label: 'Archive all sessions…', icon: icon.archive, disabled: project.sessions.every((s) => s.archived), onClick: act.archiveAll },
    ].filter(Boolean);
  }

  const api = { LABEL_ICON, GROUP_ICON, BACK_ICON, STOP_ICON, DISMISS_ICON, asideItems, startedWithItem, sessionItems, rowActions, headerItems };

  if (typeof window !== 'undefined') window.SidebarMenu = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
