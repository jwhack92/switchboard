// The one menu of a session row in the Sessions list, the few buttons the row
// shows under the pointer, and the menu of a folder's header: which items there
// are and in what order. What they do is given by the caller (sidebar.js), so
// node can test this.
(function () {
  'use strict';

  const STOP_ICON = '<svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><rect x="2" y="2" width="8" height="8" rx="1"/></svg>';
  const BACK_ICON = '<svg width="13" height="13" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 2 2 4.5 4.5 7M2 4.5h5a2.8 2.8 0 0 1 0 5.6H5"/></svg>';
  const LABEL_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12.6 2.6A2 2 0 0 0 11.2 2H4a2 2 0 0 0-2 2v7.2a2 2 0 0 0 .6 1.4l8.7 8.7a2.4 2.4 0 0 0 3.4 0l6.6-6.6a2.4 2.4 0 0 0 0-3.4z"/><path d="M7.5 7.5h.01"/></svg>';
  const GROUP_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="3" width="14" height="11" rx="2"/><path d="M17 18v1a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2"/></svg>';
  const DETAILS_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/></svg>';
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
      work: ICONS.work(14),
      page: ICONS.page(14),
      config: ICONS.launchConfig(14),
      pin: ICONS.pin(14),
      mute: muted ? ICONS.speakerOn(14) : ICONS.speakerMuted(14),
      window: PICONS.open(14),
      archive: ICONS.archive(14),
      tasks: PICONS.play(12),
      schedule: ICONS.schedule(14),
      search: PICONS.search(14),
      aside: PICONS.clock(14),
      goOn: PICONS.play(12),
      labels: LABEL_ICON,
      copy: ICONS.copy(14),
      settings: ICONS.gear(14),
      remove: PICONS.trash(14),
      folder: PICONS.folder(14),
      branch: PICONS.branch(14),
      more: PICONS.dots(14),
      plus: PICONS.plus(14),
      claude: ICONS.claude(14),
      terminal: ICONS.terminal(14),
    };
  }

  /** The groups that have something in them, with a line between. */
  function inGroups(groups) {
    return groups.map((items) => items.filter(Boolean)).filter((items) => items.length)
      .flatMap((items, i) => (i ? [{ sep: true }, ...items] : items));
  }

  /** Puts what is known later into items of inGroups: at the end of the first group, with what is done with a session. */
  function addToFirst(items, item) {
    const end = items.findIndex((one) => one.sep);
    items.splice(end < 0 ? items.length : end, 0, item);
  }

  const LOOKING = 'looking…';
  /**
   * An entry about which main has to be asked, in the first group. Opened before main has answered, the menu says
   * that it is being looked for, and then what came of it, in the same line: nothing under the pointer moves.
   * known: the entry as it was the last time, null when there was none, undefined when nobody has asked yet.
   * waiting: { label, icon } for that time. Answers settle(entry, why), to be called with the entry, or with
   * null and why there is none.
   */
  function addWhenKnown(items, known, waiting) {
    let write = null; // once it is on the screen
    const onRow = (change) => { write = change; };
    let item = known === undefined ? { ...waiting, disabled: true, hint: LOOKING, onRow } : known && { ...known, onRow };
    if (item) addToFirst(items, item);
    return (found, why = 'does not apply') => {
      if (write) { write(found ? { disabled: false, hint: '', title: '', ...found } : { disabled: true, hint: why }); return; }
      const at = items.indexOf(item);
      if (at >= 0) items.splice(at, 1);
      item = found && { ...found, onRow };
      if (item) addToFirst(items, item);
    };
  }

  /**
   * For the menu of a session: always one line, so that nothing below it moves. aside: 'until 3:00 PM' or
   * 'set aside' for one that is set aside, else ''. Until when it is set aside is changed behind "More".
   */
  function asideItem({ aside, canSetAside }, act) {
    const icon = glyphs({}).aside;
    if (aside) return { label: 'Bring back', icon, hint: aside, onClick: act.takeBack };
    return { label: 'Set aside…', icon, disabled: !canSetAside, title: canSetAside ? '' : 'It does not run and asks nothing: there is nothing to set aside', onClick: act.setAside };
  }

  /** What was chosen for it at its start, and is used again at the next one. A click leads to where it is changed. */
  function startedWithItem(session, alive, onClick) {
    const options = typeof StartOptions === 'undefined' ? null : StartOptions.describe(session.startOptions);
    return options && { label: `Started with: ${options.short}`, title: `${options.long}\n\nUsed again when it is started from its row.`, muted: true, disabled: alive, onClick };
  }

  /**
   * The menu of a session, the same on the Sessions and the Projects tab. All menus have one order: go
   * there, do something with it, look at it, copy, put it away, end it. What is rarely wanted is behind
   * "More", in the same order.
   *
   * The number of lines above Archive is the same whether the session runs or not. So Stop and Delete
   * never stand where another entry stood when the menu was open a moment before.
   *
   * facts: { alive, dismissible, unread, starred, muted, isTerminal, archived, aside, canSetAside, afterLimit }: aside and canSetAside for asideItem,
   *   afterLimit the entry of one that stopped at a limit (after-limit.js), or null
   * facts.color: the item of pin-colors.js, or null without a pin; facts.projectColor: the one for its folder
   * facts.nextMessages: the item of next-messages.js, in a list, or nothing
   * act: one function per item. The items are for showContextMenu (projects-view.js).
   * more: { act, look, copy }, lists of what else can be done with it, looked at and copied (projects-view.js). moves: { label, items } for where it can be filed, or null.
   * parts: a menu of the parts of its work (session-chains.js), when there is more than one
   */
  function sessionItems(session, facts, act, { more = {}, moves = null, parts = [] } = {}) {
    const { alive, dismissible, unread, starred, muted, isTerminal, archived, keepCopy, aside, afterLimit } = facts;
    const icon = glyphs(facts);
    const claude = !isTerminal;
    // One that runs is not to be started a second time, and only one that runs has a terminal to hand over.
    const go = alive ? { label: 'Move to window…', icon: icon.window, onClick: act.moveToWindow }
      : claude ? { label: 'Resume with options…', icon: icon.config, onClick: act.resumeWithOptions }
        // Its place is kept: without it "Dismiss" would come up to where "More" was.
        : { label: 'Move to window…', icon: icon.window, disabled: true, title: 'It does not run' };
    return inGroups([
      [
        afterLimit ? { icon: icon.goOn, ...afterLimit } : go,
        // Without opening it, as a double-click on the name does.
        { label: 'Rename…', icon: icon.rename, onClick: act.rename },
        { label: starred ? 'Unpin' : 'Pin', icon: icon.pin, onClick: act.togglePin },
        { label: unread ? 'Mark as read' : 'Mark as unread', icon: icon.unread, onClick: act.toggleUnread },
        asideItem(facts, act),
      ],
      [
        claude && { label: 'Message history', icon: icon.messages, onClick: act.messageHistory },
        claude && { label: 'Changed files', icon: icon.files, onClick: act.changedFiles },
        { label: 'Details', icon: DETAILS_ICON, onClick: act.details },
        { label: 'More', icon: icon.more, submenu: inGroups([
          [
            afterLimit && go,
            claude && alive && act.model && { label: 'Model and effort…', icon: icon.config, onClick: act.model },
            ...(facts.nextMessages || []),
            claude && { label: 'Fork', icon: icon.fork, onClick: act.fork },
            claude && act.startAgain && { label: 'New session with its first message…', icon: icon.plus, onClick: act.startAgain },
            moves && moves.items.length > 0 && { label: moves.label, icon: icon.folder, submenu: moves.items },
            aside && { label: 'Set aside until another time…', icon: icon.aside, onClick: act.setAside },
            claude && act.labels && { label: 'Labels…', icon: icon.labels, onClick: act.labels },
            facts.color, // of pin-colors.js, for a pinned one
            facts.projectColor, // and the one for its folder
            { label: muted ? 'Unmute' : 'Mute', icon: icon.mute, onClick: act.toggleMute },
            // A pinned one has a copy anyway: this is for one that is not, or no longer.
            claude && act.keepCopy && { label: keepCopy ? 'Stop keeping a copy' : 'Keep a copy', icon: icon.copy, hint: starred ? 'pinned: has one' : '', onClick: act.keepCopy },
            ...(more.act || []),
          ],
          [
            claude && act.agents && { label: 'Agents', icon: icon.agents, onClick: act.agents },
            claude && act.work && { label: 'Work of this session', icon: icon.work, onClick: act.work },
            parts.length > 1 && { label: 'All parts', icon: icon.messages, submenu: parts },
            claude && startedWithItem(session, alive, act.resumeWithOptions),
            ...(more.look || []),
          ],
          more.copy || [{ label: 'Copy session ID', onClick: act.copyId }],
        ]) },
      ],
      [
        claude && { label: archived ? 'Unarchive' : 'Archive', icon: icon.archive, onClick: act.toggleArchive },
        alive ? { label: 'Stop', icon: STOP_ICON, onClick: act.stop }
          : dismissible ? { label: 'Dismiss', icon: DISMISS_ICON, onClick: act.dismiss }
            // Its place is kept: without it "Delete for good…" would come up to where Stop was.
            : claude && archived && act.deleteForGood && { label: 'Stop', icon: STOP_ICON, disabled: true, title: 'It does not run' },
        claude && archived && act.deleteForGood && { label: 'Delete for good…', icon: icon.remove, danger: true, disabled: alive, title: alive ? 'Stop it first' : '', onClick: act.deleteForGood },
      ],
    ]);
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

  /** What starts in a folder. The same five, in this order, wherever a session can be started. */
  function newSessionItems(act) {
    const icon = glyphs({});
    return [
      { label: 'Claude', icon: icon.claude, onClick: act.claude },
      { label: 'Claude with options…', icon: icon.claude, onClick: act.options },
      { label: 'Claude with a saved prompt…', icon: icon.claude, onClick: act.prompt },
      { label: 'Several attempts…', icon: icon.fork, onClick: act.attempts },
      { label: 'Terminal', icon: icon.terminal, onClick: act.terminal },
    ];
  }

  /**
   * The menu of a folder's or a worktree's header. place: what leads to the folder outside the app,
   * { open, web, copy } of repo-link.js. "Stop all sessions…", which is not always there, is the last
   * one: nothing comes up into its place.
   */
  function headerItems(project, act, { open = [], web = [], copy = [] } = {}) {
    const icon = glyphs({});
    const allArchived = project.sessions.every((s) => s.archived);
    return inGroups([
      [{ label: 'Open project page', icon: icon.page, onClick: act.page }],
      [
        { label: 'New session', icon: icon.plus, submenu: newSessionItems(act.start) },
        { label: 'Tasks…', icon: icon.tasks, onClick: act.tasks },
        act.merge && { label: 'Merge into…', icon: icon.branch, onClick: act.merge },
      ],
      [
        { label: 'Search in this folder', icon: icon.search, onClick: act.search },
        ...open,
        { label: 'More', icon: icon.more, submenu: inGroups([
          [
            { label: 'New scheduled task…', icon: icon.schedule, onClick: act.schedule },
            act.star, // a row of project-stars.js
            act.color, // and one of pin-colors.js
            { label: 'Group…', icon: GROUP_ICON, onClick: act.group },
            { label: 'Folder settings…', icon: icon.settings, onClick: act.settings },
          ],
          web,
          copy,
          [act.unarchiveAll && { label: 'Unarchive all sessions', icon: icon.archive, hint: `${project.sessions.filter((s) => s.archived).length} archived`, onClick: act.unarchiveAll }],
        ]) },
      ],
      [
        { label: 'Archive all sessions…', icon: icon.archive, disabled: allArchived, title: allArchived ? 'None of its own is left to archive' : '', onClick: act.archiveAll },
        act.removeTree && { label: 'Remove worktree…', icon: icon.remove, onClick: act.removeTree },
        act.stopAll, // of folder-stop.js, while something runs there
      ],
    ]);
  }

  const api = { LABEL_ICON, GROUP_ICON, BACK_ICON, STOP_ICON, DETAILS_ICON, DISMISS_ICON, startedWithItem, sessionItems, newSessionItems, rowActions, headerItems, inGroups, addWhenKnown, addToFirst };

  if (typeof window !== 'undefined') window.SidebarMenu = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
