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

  /** Where the session worked last, when that is not the folder it stands under. keyOf: samePathKey of worktree-groups.js. */
  const worksInText = (folderNow, projectPath, keyOf) => (projectPath && keyOf(folderNow) !== keyOf(projectPath) ? folderNow : '');

  /** memory: { bytes, processes } of process-view.js. format: that of the process view. */
  const memoryText = (memory, format) => `${format(memory.bytes)} in ${memory.processes === 1 ? '1 process' : `${memory.processes} processes`}`;

  /** turn: the last one, with the files it changed (session-files.js). */
  function changedText(turn) {
    const n = turn?.files?.length;
    return n ? `${n} ${n === 1 ? 'file' : 'files'} in ${turn.state === 'open' ? 'this turn' : 'the last turn'}` : '';
  }

  /**
   * [label, value] for each line that has something to say. The value is a text,
   * or for links a list of { text, title, run, row }; with row each has a line of its own.
   * agents: [{ id, line }], their names as such links (runAgent).
   */
  function detailsLines(session, { st, name, tokens, tokensAtEnd, scheduleName, marks = [], links = [], tasks = '', tokensUsed = '', agents = null, place = null, worksIn = '', memoryUsed = '', turn = null, shared = '', keepLines = [], nowMs = Date.now() }) {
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
      ['Folder', session.projectPath],
      ['Works in', worksIn],
      ['Labels', (session.labels || []).join(', ')],
      ['Branch', branchText(place)],
      ['State', state.filter(Boolean).join(' · ')],
      ['Tasks', tasks],
      ['Agents', agents || workLines(st, 'agent', nowMs).join('\n')],
      ['Shells', workLines(st, 'shell', nowMs).join('\n')],
      ['Not listed', st.work?.more ? `${st.work.more} more running` : ''],
      ['Changed', changedText(turn)],
      ['Shared files', shared],
      ['Context', tokens ? `${tokens.toLocaleString('en-US')} tokens` : tokensAtEnd ? `${tokensAtEnd.toLocaleString('en-US')} tokens at the end` : ''],
      ['Tokens', tokensUsed],
      ['Memory', memoryUsed],
      ['Last activity', timeText(session.modified)],
      ['Started', timeText(session.created)],
      ...keepLines,
      ['Messages', session.messageCount ? String(session.messageCount) : ''],
      ['Session ID', session.sessionId],
      ['Workflows', workflows.join(', ')],
      ['Scheduled task', scheduleName],
      ['Marks', marks.join(', ')],
      ...links,
    ].filter(([, value]) => value?.length);
  }

  const api = { DETAILS_DELAY_MS, detailsLines, lengthText, branchText, changedText, worksInText, memoryText };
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
  let waits = false;       // the timer is the one that opens the card
  let reached = false;     // the pointer has left the row for the card
  let shown = '';          // what the card says, so that a link is not replaced under a click

  let asked = {};          // what main answered for this card: { place, folderNow, memory, turn, keep, used, contextEnd }
  const hasEnded = (id) => !isSessionRunning(id) && !elsewhereTitle(id);

  function hide() {
    clearTimeout(timer);
    waits = false;
    reached = false;
    asked = {};    // an answer that is still on its way is for a card that is gone
    card.hidden = true;
    document.getElementById('si-' + restingOn)?.removeAttribute('aria-describedby');
  }

  /** Once for a card: a git for the branch, the end of the transcript for the files, the folder and the context, and the list of processes. */
  function open() {
    waits = false;
    if (document.hidden) return;
    show();
    const session = !card.hidden && sessionMap.get(restingOn);
    if (!session) return;
    const mine = asked = {};
    const ask = async (what, question) => {
      let answer = null;
      try { answer = await question; } catch {}
      if (asked !== mine || !answer || answer.error) return;
      mine[what] = answer;
      show();
    };
    ask('memory', window.api?.sessionMemoryOf?.(session.sessionId));
    if (session.type === 'terminal') return;
    ask('folderNow', window.api?.sessionFolderNow?.(session.sessionId));
    ask('place', window.api?.sessionBranch(session.sessionId));
    ask('turn', window.api?.sessionTurnFiles(session.sessionId));
    if (hasEnded(session.sessionId)) ask('contextEnd', window.api?.sessionContextEnd?.(session.sessionId));
    ask('keep', window.api?.sessionKeepInfo(session.sessionId));
    ask('used', window.SessionChains?.askTokens(session));
  }

  function cellOf(value) {
    const cell = document.createElement('span');
    if (typeof value === 'string') { cell.textContent = value; return cell; }
    cell.append(...value.map(({ text, title, run, row }) => {
      const link = document.createElement(run ? 'button' : 'span');
      link.textContent = text;
      if (title) link.title = title;
      if (!run) return link;
      link.className = row ? 'details-agent' : 'details-link';
      link.type = 'button';
      link.tabIndex = -1;    // for the keyboard they are in the menu of the row
      link.addEventListener('click', () => { hide(); run(); });
      return link;
    }));
    return cell;
  }

  function show() {
    if (card.matches?.(':active')) return; // a button in it is being pressed
    const row = document.getElementById('si-' + restingOn);
    const session = sessionMap.get(restingOn);
    if (!row || !session) { hide(); return; }
    const nowMs = Date.now(), st = stateForSession(session);
    const id = restingOn;
    // A name leads to the agent. The keyboard has the menu of the row for that.
    const agents = workOf(st, 'agent', nowMs).map((agent) => ({
      text: agent.line, title: 'Show what this agent does', row: true, run: () => window.AgentsPage.open(id, { task: agent.id }),
    }));
    const lines = detailsLines(session, {
      st, nowMs, agents,
      name: cleanDisplayName(window.SessionChains ? window.SessionChains.titleOf(session) : session.name || session.aiTitle || session.summary),
      tokens: handoffContextFill(session.sessionId)?.tokens,
      tokensAtEnd: hasEnded(session.sessionId) ? asked.contextEnd : 0,
      scheduleName: scheduleById(session.scheduleId)?.name,
      tasks: window.TaskList?.cardText(session.sessionId),
      ...asked,
      shared: window.SharedFiles?.cardText(session.sessionId),
      keepLines: window.SessionKeep?.keepLines(asked.keep),
      worksIn: asked.folderNow ? worksInText(asked.folderNow, session.projectPath, samePathKey) : '',
      memoryUsed: asked.memory ? memoryText(asked.memory, formatProcessMemory) : '',
      tokensUsed: window.SessionChains?.tokensOf(session, asked.used),
      // A narrow row has no room for all of them.
      marks: [
        session.starred && (window.PinColors?.pinText(session) || 'Pinned'),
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
    const parts = window.SessionChains?.partsOf(session) || [];
    const says = JSON.stringify([restingOn, lines, parts]);
    if (says !== shown) {
      shown = says;
      card.replaceChildren(...lines.flat().map(cellOf));
      if (parts.length > 1) window.SessionChains.addParts(card, session);
      card.classList.toggle('has-links', parts.length > 1 || lines.some(([, value]) => typeof value !== 'string' && value.some((link) => link.run)));
    }
    row.setAttribute('aria-describedby', card.id);    // a render takes it off
    card.hidden = false;    // first, for its height
    // The list is sorted when the pointer leaves it, and the card would go away with its row.
    if (reached) return;
    const lowest = window.innerHeight - card.offsetHeight - GAP_PX;
    card.style.left = document.getElementById('sidebar').getBoundingClientRect().right + GAP_PX + 'px';
    card.style.top = Math.max(GAP_PX, Math.min(row.getBoundingClientRect().top, lowest)) + 'px';
  }

  /** After a render: a card that is open says what is true now. */
  api.refresh = () => { if (!card.hidden) show(); };
  /** Main says something new about a session. */
  api.signalled = (sessionId) => { if (sessionId === restingOn) api.refresh(); };

  function restOn(sessionId) {
    if (sessionId === restingOn) {    // it does not come back after a click on the same row
      if (reached) { clearTimeout(timer); reached = false; }    // back from the way to the card
      return;
    }
    hide();
    restingOn = sessionId;
    if (sessionId) wait();
  }
  function wait() {
    waits = true;
    timer = setTimeout(open, DETAILS_DELAY_MS);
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
  // The keyboard stays in the list: leaving it takes the card away, before the press is a click.
  card.addEventListener('mousedown', (e) => e.preventDefault());
  card.addEventListener('click', (e) => {
    const part = sessionMap.get(e.target.closest('.details-part')?.dataset.part);
    if (!part) return;
    restOn(null);
    showJsonlViewer(part);
  });
  // The keyboard on a row (sidebar-keys.js): what the row has no room for is to be had without a pointer too.
  list.addEventListener('focusin', (e) => { if (e.target.matches(':focus-visible')) restOn(e.target.closest('.session-item')?.dataset.sessionId || null); });
  list.addEventListener('focusout', () => restOn(null));
  // A press: a click, a right-click or the start of a drag.
  list.addEventListener('pointerdown', hide);
  // One that is still to come does so when the list stands: a row the keyboard goes to is often scrolled to first.
  list.addEventListener('scroll', () => {
    const wasWaiting = waits;
    hide();
    if (wasWaiting) wait();
  }, { passive: true });
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); });

  window.SidebarDetails = api;
})();
