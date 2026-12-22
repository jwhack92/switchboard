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
  const CROSSING_MS = 300; // from the row to the names in the card

  const timeText = (iso) => (iso ? new Date(iso).toLocaleString() : '');

  /** '40s', '12m', '2h 5m'. */
  function lengthText(ms) {
    const minutes = Math.floor(Math.max(0, ms) / 60000);
    if (minutes < 1) return `${Math.floor(Math.max(0, ms) / 1000)}s`;
    return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`;
  }

  /** The agents or the shells of a session (session-work.js): [{ id, line }]. */
  function workOf(st, kind, nowMs) {
    // One the turn waited for cannot go on without the turn, whatever its transcript left out.
    const turnRuns = ['running', 'long', 'attention'].includes(st.state) && !st.behind;
    const tasks = (st.work?.list || []).filter((task) => task.kind === kind && (turnRuns || !task.front || task.endMs !== null));
    return tasks.map(({ id, name, startedMs, endMs, status }) => ({
      id, line: `${name} · ${endMs === null ? `running for ${lengthText(nowMs - startedMs)}` : `${status} after ${lengthText(endMs - startedMs)}`}`,
    }));
  }
  const workLines = (...args) => workOf(...args).map(({ line }) => line);

  /** place: git.js folderBranch(). */
  function branchText(place) {
    if (!place) return '';
    const branch = place.branch || (place.detached ? 'none (detached HEAD)' : 'no commit yet');
    return branch + (place.worktree ? ' · in a worktree' : '');
  }

  /** turn: the last one, with the files it changed (session-files.js). */
  function changedText(turn) {
    const n = turn?.files?.length;
    return n ? `${n} ${n === 1 ? 'file' : 'files'} in ${turn.state === 'open' ? 'this turn' : 'the last turn'}` : '';
  }

  /** [label, value] for each line that has something to say. */
  function detailsLines(session, { st, name, tokens, scheduleName, marks = [], place = null, turn = null, nowMs = Date.now() }) {
    const state = [
      SessionState.stateText(st),
      st.longMinutes === null ? '' : `${st.longMinutes}m`,
      st.waiting ? 'waiting on workflows' : '',
      st.behind ? 'its own turn has ended' : '',
    ];
    // By the name of their folder: nothing on disk has a better one.
    const workflows = (st.workflows?.list || []).map((wf) => `${wf.id} ${wf.finished}/${wf.started}`);
    return [
      ['Name', name],
      ['Project', session.projectPath],
      ['Branch', branchText(place)],
      ['State', state.filter(Boolean).join(' · ')],
      ['Agents', workLines(st, 'agent', nowMs).join('\n')],
      ['Shells', workLines(st, 'shell', nowMs).join('\n')],
      ['Not listed', st.work?.more ? `${st.work.more} more running` : ''],
      ['Changed', changedText(turn)],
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

  const api = { DETAILS_DELAY_MS, detailsLines, lengthText, branchText, changedText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // Not inside the sidebar, which is narrower than the card.
  const card = document.createElement('div');
  card.id = 'sidebar-details-card';
  card.hidden = true;
  card.setAttribute('role', 'tooltip');
  document.body.append(card);

  let restingOn = null;    // the session whose row the pointer is on
  let timer = null;
  let leaving = 0;
  let asked = {};          // what main answered for this card: { place, turn }

  function hide() {
    clearTimeout(timer);
    clearTimeout(leaving);
    asked = {};    // an answer that is still on its way is for a card that is gone
    card.hidden = true;
    document.getElementById('si-' + restingOn)?.removeAttribute('aria-describedby');
  }

  /** Once for a card: a git for the branch, and the end of the transcript for the files. */
  function open() {
    if (document.hidden) return;
    show();
    const session = !card.hidden && sessionMap.get(restingOn);
    if (!session || session.type === 'terminal') return;
    const mine = asked = {};
    const ask = async (what, question) => {
      let answer = null;
      try { answer = await question; } catch {}
      if (asked !== mine || !answer || answer.error) return;
      mine[what] = answer;
      show();
    };
    ask('place', window.api?.sessionBranch(session.sessionId));
    ask('turn', window.api?.sessionTurnFiles(session.sessionId));
  }

  function show() {
    const row = document.getElementById('si-' + restingOn);
    const session = sessionMap.get(restingOn);
    if (!row || !session) { hide(); return; }
    const nowMs = Date.now(), st = stateForSession(session);
    const agents = workOf(st, 'agent', nowMs);
    const lines = detailsLines(session, {
      st, nowMs,
      name: cleanDisplayName(session.name || session.aiTitle || session.summary),
      tokens: handoffContextFill(session.sessionId)?.tokens,
      scheduleName: scheduleById(session.scheduleId)?.name,
      ...asked,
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
    card.className = agents.length ? 'has-links' : '';
    // A name leads to the agent. The keyboard has the menu of the row for that.
    if (agents.length) card.children[2 * lines.findIndex(([label]) => label === 'Agents') + 1].replaceChildren(...agents.map(({ id, line }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.tabIndex = -1;
      button.className = 'details-agent';
      button.textContent = line;
      button.title = 'Show what this agent does';
      button.addEventListener('click', () => { const from = restingOn; hide(); window.AgentsPage.open(from, { task: id }); });
      return button;
    }));
    row.setAttribute('aria-describedby', card.id);    // a render takes it off
    card.hidden = false;    // first, for its height
    const lowest = window.innerHeight - card.offsetHeight - GAP_PX;
    card.style.left = document.getElementById('sidebar').getBoundingClientRect().right + GAP_PX + 'px';
    card.style.top = Math.max(GAP_PX, Math.min(row.getBoundingClientRect().top, lowest)) + 'px';
  }

  /** After a render: a card that is open says what is true now. */
  api.refresh = () => { if (!card.hidden) show(); };
  /** Main says something new about a session. */
  api.signalled = (sessionId) => { if (sessionId === restingOn) api.refresh(); };

  function restOn(sessionId) {
    clearTimeout(leaving);
    if (!sessionId && !card.hidden && card.className === 'has-links') { leaving = setTimeout(letGo, CROSSING_MS); return; }
    if (sessionId) moveTo(sessionId); else letGo();
  }
  const letGo = () => moveTo(null);

  function moveTo(sessionId) {
    if (sessionId === restingOn) return;    // so it does not come back after a click on the same row
    hide();
    restingOn = sessionId;
    if (sessionId) timer = setTimeout(open, DETAILS_DELAY_MS);
  }

  card.addEventListener('pointerenter', () => clearTimeout(leaving));
  card.addEventListener('pointerleave', letGo);
  const list = document.getElementById('sidebar-content');
  list.addEventListener('pointerover', (e) => restOn(e.target.closest('.session-item')?.dataset.sessionId || null));
  list.addEventListener('pointerleave', () => restOn(null));
  // The keyboard on a row (sidebar-keys.js): what the row has no room for is to be had without a pointer too.
  list.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) restOn(e.target.closest('.session-item')?.dataset.sessionId || null); });
  list.addEventListener('focusout', () => restOn(null));
  // A press: a click, a right-click or the start of a drag.
  list.addEventListener('pointerdown', hide);
  list.addEventListener('scroll', hide, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); });

  window.SidebarDetails = api;
})();
