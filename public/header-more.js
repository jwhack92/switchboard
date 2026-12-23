// "…" at the end of the terminal header: what belongs to the session on screen and is
// not needed all the time. The buttons beside it are for what is used every hour, and for
// what goes on just now. The entries have the words and the order they have in the menu of
// the session's row (sidebar-menu.js).
//
// Reads when called: activeSessionId, sessionMap, openSessions, terminalHeaderName,
// terminalHeaderPtyTitle (app.js), showContextMenu,
// PICONS (projects-view.js), ICONS (icons.js), AppKeys (app-keys.js), showJsonlViewer
// (jsonl-viewer.js), openSessionWork (work-page.js), AgentsPage (agents-page.js),
// NextMessages (next-messages.js), openSessionHistory (git-graph-panel.js), handoffMenuItems
// (ctx-handoff.js), ideEmulationItems (file-panel.js), copyText (copy-text.js),
// SidebarDetails (sidebar-details.js), SidebarMenu (sidebar-menu.js).
(function () {
  'use strict';

  /**
   * For showContextMenu. act: one function per entry. next, handoff, ide: the entries of
   * next-messages.js, ctx-handoff.js and file-panel.js. A terminal has only a folder and an ID.
   */
  function headerMoreItems(act, { next = [], handoff = [], ide = [], icons = {}, agentsKey = '', isTerminal = false } = {}) {
    const git = { label: 'Git history', icon: icons.git, onClick: act.git };
    const id = { label: 'Copy session ID', icon: icons.copy, onClick: act.copyId };
    if (isTerminal) return [git, id];
    const does = [...next, ...handoff];
    return [
      ...does,
      ...(does.length ? [{ sep: true }] : []),
      { label: 'Message history', icon: icons.messages, onClick: act.messages },
      { label: 'Details', icon: icons.details, onClick: act.details },
      { label: 'Agents', icon: icons.agents, hint: agentsKey, onClick: act.agents },
      { label: 'Work of this session', icon: icons.work, onClick: act.work },
      git,
      ...ide,
      { sep: true },
      id,
    ];
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { headerMoreItems };
  if (typeof document === 'undefined') return;

  const header = document.getElementById('terminal-header');
  const button = document.createElement('button');
  button.id = 'header-more-btn';
  button.type = 'button';
  button.className = 'fp-toolbar-btn';
  button.title = 'More of this session';
  button.setAttribute('aria-label', 'More of this session');
  button.setAttribute('aria-haspopup', 'menu');
  button.hidden = true;
  button.addEventListener('click', () => {
    const id = activeSessionId;
    const session = sessionOf(id);
    if (!session) return;
    showContextMenu(headerMoreItems({
      details: () => {
        const { left, bottom } = button.getBoundingClientRect();
        window.SidebarDetails.open(id, { x: left, y: bottom });
      },
      messages: () => showJsonlViewer(session),
      work: () => openSessionWork(id),
      agents: () => window.AgentsPage.open(id),
      git: () => openSessionHistory(id),
      copyId: () => copyText(id),
    }, {
      isTerminal: session.type === 'terminal',
      next: window.NextMessages.menuItems(session),
      handoff: handoffMenuItems(id),
      ide: ideEmulationItems(id),
      icons: { details: window.SidebarMenu.DETAILS_ICON, messages: PICONS.messages(14), work: ICONS.work(14), agents: ICONS.agents(14), git: ICONS.gitGraph(14), copy: ICONS.copy(14) },
      agentsKey: AppKeys.label('agents'),
    }), { anchor: button });
  });

  // The whole name of one that is cut off, and what Claude calls its terminal.
  document.getElementById('terminal-header-info').addEventListener('pointerover', () => {
    terminalHeaderName.title = [terminalHeaderName.textContent, terminalHeaderPtyTitle.textContent].filter(Boolean).join('\n');
  });

  const sessionOf = (id) => (id && (sessionMap.get(id) || openSessions.get(id)?.session)) || null;

  /** The header is about this session now. A task's log belongs to none. */
  function showInHeader(id) {
    if (!button.firstChild) {
      button.innerHTML = PICONS.dots(14); // not at the start: projects-view.js loads later
      document.getElementById('terminal-header-controls').append(button); // after all the others
    }
    button.hidden = !id;
    header.classList.toggle('of-session', !!id);
    // What Claude calls its terminal is mostly the title once more. Of a terminal it is all there is.
    header.classList.toggle('of-claude', !!id && sessionOf(id)?.type !== 'terminal');
  }

  window.HeaderMore = { showInHeader };
})();
