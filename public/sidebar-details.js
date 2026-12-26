// The details card: what a one-line row has no room for. "Details" in the menu of a
// session opens it, nothing else does, and it stays until it is closed. Everything in
// it that needs attention is on the row as well.
//
// Loaded before sidebar.js; what belongs to a later file is looked up when a card
// is shown.
(function () {
  'use strict';

  const SessionState = typeof window !== 'undefined' ? window.SessionState : require('./session-state.js');
  const GAP_PX = 8;
  const AGAIN_MS = 60000;    // what main told is asked for anew, for the card may stay open for long

  /** As the list of the parts writes it (session-chains.js): 'Dec 12, 2026, 09:10 AM'. */
  const timeText = (at) => (at ? new Date(at).toLocaleString([], { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

  const SUMMARY_CHARS = 120;    // harnesses/claude.js keeps no more of the first message
  /** title: titleOf of session-chains.js. When that is the beginning of a first message, and no more was kept of it, it ends in "…". */
  const nameText = (title, session, clean) => {
    const isCut = title?.length === SUMMARY_CHARS && title !== session.name && title !== session.aiTitle;
    return isCut ? `${clean(title)}…` : clean(title);
  };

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

  const QUOTED = (text) => `\u201c${text}\u201d`;
  /** What the user asked last: '10:42 AM: \u201cPaint the gate\u201d', and a word like "yes" after it on a line of its own. last: session-asked-read.js. */
  const askedText = (last, timeOf) => [last?.asked, last?.then].filter(Boolean).map(({ text, ms }) => (ms ? `${timeOf(ms)}: ` : '') + QUOTED(text)).join('\n');

  const ENDS = { failed: 'ended with an error', ended: 'ended without an error', stopped: 'was stopped', open: 'no result yet' };
  /** The last tests it ran, to compare with what it says of them. tests: session-tests-read.js, and changed: the files changed after them. isAtWork: a result can still come. */
  function testsText(tests, timeOf, isAtWork = true) {
    if (!tests) return '';
    const after = tests.changed ? `${tests.changed} ${tests.changed === 1 ? 'file' : 'files'} changed after that` : '';
    const end = (tests.end === 'open' && !isAtWork ? 'no result' : ENDS[tests.end]) || (tests.said ? '' : 'not known whether they passed'); // else the numbers say it
    return [`${tests.ms ? `${timeOf(tests.ms)}: ` : ''}${[tests.command, end].filter(Boolean).join(' · ')}`, tests.said, after].filter(Boolean).join('\n');
  }

  /** What a turn that runs is at, and for how long: whether it is stuck. A call can take long; without one, a line comes every few minutes. */
  function nowText(last, nowMs) {
    const { doing, lastMs } = last || {};
    if (doing) return `${doing.text} · for ${lengthText(nowMs - doing.ms)}${doing.more ? `, and ${doing.more} more` : ''}`;
    return lastMs ? `Thinks or writes · last sign ${lengthText(nowMs - lastMs)} ago` : '';
  }

  /** 'review-changes 3/9', or 'review-changes · 3 done · 6 running' while nobody knows how many there will be. */
  const flowLine = (flow) => { const { all, parts } = SessionState.workflowProgress(flow); return [flow.name || flow.id, ...parts].join(all ? ' ' : ' · '); };

  /** A turn of its own runs. Then its state says for how long. */
  const turnRuns = (st) => ['running', 'long'].includes(st.state) && !st.behind;

  /**
   * [label, value] for each line that has something to say. The value is a text,
   * or for links a list of { text, title, run, row }; with row each has a line of its own.
   * agents, flows: the names of agents and workflows as such links.
   */
  function detailsLines(session, { st, name, tokens, contextUntil = '', tokensAtEnd, scheduleName, marks = [], links = [], tasks = '', tokensUsed = '', agents = null, flows = null, place = null, worksIn = '', memoryUsed = '', turn = null, shared = '', keepLines = [], last = null, sinceMs = null, timeOf = timeText, nowMs = Date.now() }) {
    const state = [
      SessionState.stateText(st),
      turnRuns(st) && sinceMs ? `for ${lengthText(nowMs - sinceMs)}` : st.longMinutes === null ? '' : `${st.longMinutes}m`,
      st.behind || st.waiting ? 'its own turn has ended' : '',
    ];
    return [
      ['Name', name],
      ['State', state.filter(Boolean).join(' · ')],
      ['Now', turnRuns(st) ? nowText(last, nowMs) : ''],
      ['You asked', askedText(last, timeOf)],
      ['It said', last?.said || ''],
      ['Last tests', testsText(last?.tests, timeOf, ['running', 'long', 'attention'].includes(st.state))],
      ['Folder', session.projectPath],
      ['Works in', worksIn],
      ['Labels', (session.labels || []).join(', ')],
      ['Branch', branchText(place)],
      ['Tasks', tasks],
      ['Agents', agents || workLines(st, 'agent', nowMs).join('\n')],
      ['Shells', workLines(st, 'shell', nowMs).join('\n')],
      ['Not listed', st.work?.more ? `${st.work.more} more running` : ''],
      ['Changed', changedText(turn)],
      ['Shared files', shared],
      ['Context', tokens ? `${tokens.toLocaleString('en-US')} tokens${contextUntil ? ` ${contextUntil}` : ''}` : tokensAtEnd ? `${tokensAtEnd.toLocaleString('en-US')} tokens at the end` : ''],
      ['Tokens', tokensUsed],
      ['Memory', memoryUsed],
      ['Last activity', timeText(session.modified)],
      ['Started', timeText(session.created)],
      ...keepLines,
      ['Messages', session.messageCount ? String(session.messageCount) : ''],
      ['Session ID', session.sessionId],
      ['Workflows', flows || (st.workflows?.list || []).map(flowLine).join(', ')],
      ['Scheduled task', scheduleName],
      ['Marks', marks.join(', ')],
      ...links,
    ].filter(([, value]) => value?.length);
  }

  const api = { timeText, nameText, detailsLines, lengthText, branchText, changedText, worksInText, memoryText, askedText, testsText, nowText };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window === 'undefined') return;

  // Not inside the sidebar, which is narrower than the card.
  const card = document.createElement('div');
  card.id = 'sidebar-details-card';
  card.hidden = true;
  card.setAttribute('role', 'dialog');
  const box = document.createElement('div');
  box.className = 'details-lines';
  const closeButton = document.createElement('button');
  closeButton.type = 'button';
  closeButton.className = 'details-close';
  closeButton.textContent = '×';
  closeButton.title = 'Close (Esc)';
  closeButton.setAttribute('aria-label', 'Close');
  closeButton.addEventListener('click', () => close());
  card.append(box, closeButton);
  document.body.append(card);

  let shownId = null;    // the session whose details are open
  let corner = null;     // where the card stands: { x, y }
  let back = null;       // the row or button that had the keyboard before the menu
  let keys = null;       // of dialog-keys.js, while it is open
  let timer = null;
  let drawn = new Map(); // label -> { says, els }: only a line that says something else is replaced
  let shownState = '';   // its state when main was asked last
  let asked = {};        // what main answered for this card: { place, folderNow, memory, turn, keep, used, contextEnd, last }
  const hasEnded = (id) => !isSessionRunning(id) && !elsewhereTitle(id);

  /**
   * at: { x, y }, where its menu was. Beside the sidebar, unless that was further to the right.
   * from: the row or button the menu was opened at with a key, if it was.
   */
  function open(sessionId, at, from = null) {
    close();
    if (!sessionMap.has(sessionId)) return;
    shownId = sessionId;
    drawn = new Map();
    back = from;
    // Not over the header of the terminal, which says more of the same session. It has no size in the grid.
    const head = document.getElementById('terminal-header')?.getBoundingClientRect();
    corner = {
      x: Math.max(at.x, document.getElementById('sidebar').getBoundingClientRect().right + GAP_PX),
      y: head?.height ? Math.max(at.y, head.bottom + GAP_PX) : at.y,
    };
    document.body.append(card);    // the last one on the page lies on top (dialog-keys.js)
    card.hidden = false;
    card.scrollTop = 0;
    show();
    const onScreen = activeSessionId;
    keys = holdDialogKeys(card, {
      box: card,
      start: toCard,
      // Another session has come on screen, and its terminal takes the keyboard.
      leave: (target) => {
        if (activeSessionId === onScreen || !target.closest('#terminals')) return false;
        close({ focus: false });
        return true;
      },
    });
    toCard();
    askMain();
    timer = setInterval(() => { if (!document.hidden) { show(); askMain(); } }, AGAIN_MS);
  }
  /** '10:42 AM', with the day when that is not today. */
  const clock = (ms) => (new Date(ms).toDateString() === new Date().toDateString() ? ScheduleRunText.clockTime(new Date(ms)) : ScheduleRunText.runTime(ms, Date.now()));
  const toCard = () => card.focus({ preventScroll: true });

  function close({ focus = true } = {}) {
    if (card.hidden) return;
    card.hidden = true;
    clearInterval(timer);
    shownId = null;
    asked = {};    // an answer that is still on its way is for a card that is gone
    keys.release({ focus: focus && !goBack() });
  }

  /** Where the menu was opened with a key, the keyboard goes on. False when it was not, or that is gone. */
  function goBack() {
    if (!back?.isConnected || topLayer()) return false;
    const row = back.closest('.session-item') || back;
    row.focus({ preventScroll: true });    // its buttons are there only while the keyboard is on it
    back.focus({ preventScroll: true });
    return row.contains(document.activeElement);
  }

  async function ask(what, question) {
    const mine = asked;
    let answer = null;
    try { answer = await question; } catch {}
    if (asked !== mine || !answer || answer.error) return;
    mine[what] = answer;
    show();
  }

  /** What it was asked and does now: again when a turn begins or ends. */
  function askLast() {
    shownState = stateForSession(sessionMap.get(shownId)).state;
    ask('last', window.api?.sessionAsked?.(shownId));
  }

  /** A git for the branch, the end of the transcript for the files, the folder and the context, and the list of processes. */
  function askMain() {
    const session = sessionMap.get(shownId);
    if (!session) return;
    ask('memory', window.api?.sessionMemoryOf?.(session.sessionId));
    if (session.type === 'terminal') return;
    askLast();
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
      link.addEventListener('click', () => { close(); run(); });
      return link;
    }));
    return cell;
  }

  function show() {
    if (card.matches?.(':active')) return; // a button in it is being pressed, or text selected
    const session = sessionMap.get(shownId);
    if (!session) { close(); return; }
    // Main has no new number for one that has ended, and the old one is not true any more.
    if (!isSessionRunning(session.sessionId)) delete asked.memory;
    const nowMs = Date.now(), st = stateForSession(session);
    const id = shownId;
    const name = nameText(window.SessionChains ? window.SessionChains.titleOf(session) : session.name || session.aiTitle || session.summary, session, cleanDisplayName);
    // A name leads to the agent.
    const agents = workOf(st, 'agent', nowMs).map((agent) => ({
      id: agent.id, text: agent.line, title: 'Show what this agent does', row: true, run: () => window.AgentsPage.open(id, { task: agent.id }),
    }));
    const flows = (st.workflows?.list || []).map((flow) => ({
      id: flow.id, text: flowLine(flow), title: 'Show how this workflow goes', row: true, run: () => window.AgentsPage.open(id, { run: flow.id }),
    }));
    const lines = detailsLines(session, {
      st, nowMs, agents, flows, name, timeOf: clock, sinceMs: SessionState.turnOf(sessionSignals.get(session.sessionId)).sinceMs,
      tokens: handoffContextTokens(session.sessionId),
      contextUntil: typeof handoffContextFill === 'function' ? handoffContextFill(session.sessionId)?.until : '',
      tokensAtEnd: hasEnded(session.sessionId) ? asked.contextEnd : 0,
      scheduleName: scheduleById(session.scheduleId)?.name,
      tasks: window.TaskList?.cardText(session.sessionId),
      ...asked,
      shared: window.SharedFiles?.cardLinks(session.sessionId),
      keepLines: window.SessionKeep?.keepLines(asked.keep, { timeText }),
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
    card.setAttribute('aria-label', `Details of ${name || 'the session'}`);
    draw(lines, session);
    corner = place();
  }

  /** A line that is as it was stays as it is: text selected in it, and the keyboard on its link. */
  function draw(lines, session) {
    const had = document.activeElement;
    const hadKeyboard = box.contains(had);
    const scrolled = drawn.get('')?.els[0].scrollTop;    // the list of the parts scrolls by itself
    let next = null;    // what stands now where the keyboard was
    const fresh = new Map();
    const put = (label, value, make) => {
      const was = drawn.get(label), says = JSON.stringify(value);
      if (was?.says === says) { fresh.set(label, was); return; }
      const els = make();
      const nth = was ? [...was.els.at(-1).children].indexOf(had) : -1;
      if (nth >= 0) next = els.at(-1).children[nth];
      fresh.set(label, { says, els });
    };
    for (const [label, value] of lines) put(label, value, () => [cellOf(label), cellOf(value)]);
    const parts = window.SessionChains?.partsOf(session) || [];
    if (parts.length > 1) put('', parts, () => [window.SessionChains.partsList(session)]);
    drawn = fresh;
    const wanted = [...fresh.values()].flatMap(({ els }) => els);
    for (const el of [...box.children]) if (!wanted.includes(el)) el.remove();
    wanted.forEach((el, i) => { if (box.children[i] !== el) box.insertBefore(el, box.children[i] || null); });
    if (scrolled) wanted.at(-1).scrollTop = scrolled;
    if (hadKeyboard && !box.contains(document.activeElement)) (next || card).focus({ preventScroll: true });
  }

  /** Wholly within the window. Answers where that is. */
  function place() {
    const inside = (from, size, room) => Math.max(GAP_PX, Math.min(from, room - size - GAP_PX));
    const x = inside(corner.x, card.offsetWidth, window.innerWidth), y = inside(corner.y, card.offsetHeight, window.innerHeight);
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
    return { x, y };
  }

  api.open = open;
  api.close = close;
  /** After a render: a card that is open says what is true now. */
  api.refresh = () => { if (!card.hidden) show(); };
  /** Main says something new about a session. */
  api.signalled = (sessionId) => {
    if (sessionId !== shownId) return;
    api.refresh();
    const session = sessionMap.get(shownId);
    if (session && session.type !== 'terminal' && stateForSession(session).state !== shownState) askLast();    // a turn has begun or ended: it is about something else
  };

  box.addEventListener('click', (e) => {
    const part = sessionMap.get(e.target.closest('.details-part')?.dataset.part);
    if (!part) return;
    close();
    showJsonlViewer(part);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !isTopLayer(card)) return;
    e.preventDefault();
    e.stopImmediatePropagation();    // nor for a question under the card, which is on top once it is closed
    close();
  }, true);
  /** Is it pressed on the scrollbar of what it hit? What is inline has no width of this kind. */
  const onScrollbar = ({ target: el, offsetX, offsetY }) => (el.scrollHeight > el.clientHeight && el.clientWidth > 0 && offsetX >= el.clientWidth)
    || (el.scrollWidth > el.clientWidth && el.clientHeight > 0 && offsetY >= el.clientHeight);
  // Not a press on a question that has opened over it.
  document.addEventListener('pointerdown', (e) => { if (isTopLayer(card) && !card.contains(e.target) && !onScrollbar(e)) close(); }, true);
  // What came while the button was down is shown now, but the click comes first.
  for (const type of ['pointerup', 'pointercancel']) document.addEventListener(type, () => setTimeout(api.refresh, 0), true);
  window.addEventListener('resize', () => { if (!card.hidden) place(); });

  window.SidebarDetails = api;
})();
