// The details card: what a one-line row has no room for, beside the sidebar once
// the pointer has rested on the row. Everything in it that needs attention is on
// the row as well.
//
// Loaded before sidebar.js; what belongs to a later file is looked up when a card
// is shown.
(function () {
  'use strict';

  const SessionState = typeof window !== 'undefined' ? window.SessionState : require('./session-state.js');
  const DETAILS_DELAY_MS = 500;
  const GAP_PX = 8;
  const WAY_MS = 400;    // for the pointer, from the row to a link in the card

  const timeText = (iso) => (iso ? new Date(iso).toLocaleString() : '');

  /**
   * [label, value] for each line that has something to say. The value is a text,
   * or for links: [label, [{ text, title, run }]] a list of { text, title, run }.
   */
  function detailsLines(session, { st, name, tokens, scheduleName, marks = [], links = [] }) {
    const state = [
      SessionState.stateText(st),
      st.longMinutes === null ? '' : `${st.longMinutes}m`,
      st.waiting ? 'waiting on workflows' : '',
    ];
    // By the name of their folder: nothing on disk has a better one.
    const workflows = (st.workflows?.list || []).map((wf) => `${wf.id} ${wf.finished}/${wf.started}`);
    return [
      ['Name', name],
      ['Project', session.projectPath],
      ['State', state.filter(Boolean).join(' · ')],
      ['Context', tokens ? `${tokens.toLocaleString('en-US')} tokens` : ''],
      ['Last activity', timeText(session.modified)],
      ['Started', timeText(session.created)],
      ['Messages', session.messageCount ? String(session.messageCount) : ''],
      ['Session id', session.sessionId],
      ['Workflows', workflows.join(', ')],
      ['Schedule', scheduleName],
      ['Marks', marks.join(', ')],
      ...links,
    ].filter(([, value]) => value?.length);
  }

  const api = { DETAILS_DELAY_MS, detailsLines };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // Not inside the sidebar, which is narrower than the card.
  const card = document.createElement('div');
  card.id = 'sidebar-details-card';
  card.hidden = true;
  document.body.append(card);

  let restingOn = null;    // the session whose row the pointer is on
  let timer = null;
  let reached = false;     // the pointer has left the row for the card
  let shown = '';          // what the card says, so that a link is not replaced under a click

  function hide() {
    clearTimeout(timer);
    reached = false;
    card.hidden = true;
  }

  function cellOf(value) {
    const cell = document.createElement('span');
    if (typeof value === 'string') { cell.textContent = value; return cell; }
    cell.append(...value.map(({ text, title, run }) => {
      const link = document.createElement(run ? 'button' : 'span');
      link.textContent = text;
      if (title) link.title = title;
      if (!run) return link;
      link.className = 'details-link';
      link.type = 'button';
      link.tabIndex = -1;    // for the keyboard they are in the menu of the row
      link.addEventListener('click', () => { hide(); run(); });
      return link;
    }));
    return cell;
  }

  function show() {
    const row = document.getElementById('si-' + restingOn);
    const session = sessionMap.get(restingOn);
    if (!row || !session) { hide(); return; }
    const lines = detailsLines(session, {
      st: stateForSession(session),
      name: cleanDisplayName(session.name || session.aiTitle || session.summary),
      tokens: handoffContextFill(session.sessionId)?.tokens,
      scheduleName: scheduleById(session.scheduleId)?.name,
      // A narrow row has no room for all of them.
      marks: [
        session.starred && 'Pinned',
        window.speech?.isMuted(session.sessionId) && 'Muted',
        handoffBoltState(session.sessionId) && 'Ultracode',
        window._isOwnedElsewhere?.(session.sessionId) && 'Open in another window',
        unreadByHand.has(session.sessionId) && 'Marked as unread',
        didNotOpen(session.sessionId) && 'Failed to start',
        elsewhereTitle(session.sessionId),
        window.RemoteLink?.titleOf(session.sessionId),
      ].filter(Boolean),
      links: [
        ['Forked from', window.SessionOrigin?.cardLinks(session.sessionId)],
        ['Pull requests', window.PullRequests?.cardLinks(session.sessionId)],
      ],
    });
    const says = JSON.stringify([restingOn, lines]);
    if (says !== shown) {
      shown = says;
      card.replaceChildren(...lines.flat().map(cellOf));
      card.classList.toggle('has-links', lines.some(([, value]) => typeof value !== 'string' && value.some((link) => link.run)));
    }
    card.hidden = false;    // first, for its height
    // The list is sorted when the pointer leaves it, and the card would go away with its row.
    if (reached) return;
    const lowest = window.innerHeight - card.offsetHeight - GAP_PX;
    card.style.left = document.getElementById('sidebar').getBoundingClientRect().right + GAP_PX + 'px';
    card.style.top = Math.max(GAP_PX, Math.min(row.getBoundingClientRect().top, lowest)) + 'px';
  }

  /** After a render: a card that is open says what is true now. */
  api.refresh = () => { if (!card.hidden) show(); };

  function restOn(sessionId) {
    if (sessionId === restingOn) {    // it does not come back after a click on the same row
      if (reached) { clearTimeout(timer); reached = false; }    // back from the way to the card
      return;
    }
    restingOn = sessionId;
    hide();
    if (sessionId) timer = setTimeout(show, DETAILS_DELAY_MS);
  }

  const list = document.getElementById('sidebar-content');
  list.addEventListener('pointerover', (e) => restOn(e.target.closest('.session-item')?.dataset.sessionId || null));
  // Into the card, when there is a link in it to go to.
  list.addEventListener('pointerleave', () => {
    if (card.hidden || !card.classList.contains('has-links')) { restOn(null); return; }
    clearTimeout(timer);
    reached = true;
    timer = setTimeout(() => restOn(null), WAY_MS);
  });
  card.addEventListener('pointerenter', () => clearTimeout(timer));
  card.addEventListener('pointerleave', () => restOn(null));
  // The keyboard on a row (sidebar-keys.js): what the row has no room for is to be had without a pointer too.
  list.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) restOn(e.target.closest('.session-item')?.dataset.sessionId || null); });
  list.addEventListener('focusout', () => restOn(null));
  // A press: a click, a right-click or the start of a drag.
  list.addEventListener('pointerdown', hide);
  list.addEventListener('scroll', hide, { passive: true });

  window.SidebarDetails = api;
})();
