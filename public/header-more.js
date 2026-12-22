// "…" at the end of the terminal header: what belongs to the session on screen and is
// not needed all the time. The buttons beside it are for what is used every hour. The
// entries have the words they have in the menu of the session's row (sidebar-menu.js).
//
// Reads when called: activeSessionId, sessionMap, openSessions (app.js), showContextMenu,
// PICONS (projects-view.js), ICONS (icons.js), AppKeys (app-keys.js), showJsonlViewer
// (jsonl-viewer.js), openSessionWork (work-page.js), AgentsPage (agents-page.js),
// NextMessages (next-messages.js).
(function () {
  'use strict';

  /** For showContextMenu. act: one function per entry. next: the entry of next-messages.js, in a list. */
  function headerMoreItems(act, { next = [], icons = {}, agentsKey = '' } = {}) {
    return [
      { label: 'Message history', icon: icons.messages, onClick: act.messages },
      { label: 'Work of this session', icon: icons.work, onClick: act.work },
      { label: 'Agents', icon: icons.agents, hint: agentsKey, onClick: act.agents },
      ...next,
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
      messages: () => showJsonlViewer(session),
      work: () => openSessionWork(id),
      agents: () => window.AgentsPage.open(id),
    }, {
      next: window.NextMessages.menuItems(session),
      icons: { messages: PICONS.messages(14), work: ICONS.work(14), agents: ICONS.agents(14) },
      agentsKey: AppKeys.label('agents'),
    }), { anchor: button });
  });

  const sessionOf = (id) => (id && (sessionMap.get(id) || openSessions.get(id)?.session)) || null;

  /** The header is about this session now. A terminal has none of it, and a task's log belongs to no session. */
  function showInHeader(id) {
    if (!button.firstChild) {
      button.innerHTML = PICONS.dots(14); // not at the start: projects-view.js loads later
      document.getElementById('terminal-header-controls').append(button); // after all the others
    }
    button.hidden = !id || sessionOf(id)?.type === 'terminal';
    header.classList.toggle('of-session', !!id);
  }

  window.HeaderMore = { showInHeader };
})();
