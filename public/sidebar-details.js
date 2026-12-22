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

  const timeText = (iso) => (iso ? new Date(iso).toLocaleString() : '');

  /** [label, value] for each line that has something to say. */
  function detailsLines(session, { st, name, tokens, scheduleName, marks = [] }) {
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
    ].filter(([, value]) => value);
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

  function hide() {
    clearTimeout(timer);
    card.hidden = true;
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
    });
    card.replaceChildren(...lines.flat().map((text) => {
      const cell = document.createElement('span');
      cell.textContent = text;
      return cell;
    }));
    card.hidden = false;    // first, for its height
    const lowest = window.innerHeight - card.offsetHeight - GAP_PX;
    card.style.left = document.getElementById('sidebar').getBoundingClientRect().right + GAP_PX + 'px';
    card.style.top = Math.max(GAP_PX, Math.min(row.getBoundingClientRect().top, lowest)) + 'px';
  }

  /** After a render: a card that is open says what is true now. */
  api.refresh = () => { if (!card.hidden) show(); };

  function restOn(sessionId) {
    if (sessionId === restingOn) return;    // so it does not come back after a click on the same row
    restingOn = sessionId;
    hide();
    if (sessionId) timer = setTimeout(show, DETAILS_DELAY_MS);
  }

  const list = document.getElementById('sidebar-content');
  list.addEventListener('pointerover', (e) => restOn(e.target.closest('.session-item')?.dataset.sessionId || null));
  list.addEventListener('pointerleave', () => restOn(null));
  // The keyboard on a row (sidebar-keys.js): what the row has no room for is to be had without a pointer too.
  list.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) restOn(e.target.closest('.session-item')?.dataset.sessionId || null); });
  list.addEventListener('focusout', () => restOn(null));
  // A press: a click, a right-click or the start of a drag.
  list.addEventListener('pointerdown', hide);
  list.addEventListener('scroll', hide, { passive: true });

  window.SidebarDetails = api;
})();
