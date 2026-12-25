// The active sessions on top of the Sessions list, as cards that say what each is at;
// under them the pinned ones that do not run, and one line that everything else stands
// behind. "Active sessions on top" under View > Group and order takes it away.
//
// Active is what runs, asks, failed, is set aside, or ended and was not looked at yet. A
// card keeps its place whatever its state: only a session that comes or goes, a drag and
// Alt+Up or Alt+Down change the order.
//
// The list has two views, and two buttons over it. In Active the cards are as large as the
// height allows. In All they are a line each, and the folders stand below. Which one it is, is
// whether the line of all others is open: nothing else is kept. A search and the filters show
// All while they are on, whatever is kept, and what they find stands under the lines.
//
// Heights change only when a session or a workflow comes or goes, the pinned ones or the size
// of the list change, or the user does something: never by a longer text, a count, or an agent.
//
// The words of a card come from the end of the transcript (session-now-read.js), and
// those of a question from its screen: no model is asked. They are read after a draw of
// the list, for the cards that show them, and only when their session went on.
//
// The rules are in active-model.js. Looks up when it is called: clearSearch, leaveSearchBox, searchInput, activeTab, activeSessionId, activePtyIds, pendingSessions, searchMatchIds,
// sessionMap, showArchived, refreshSidebar, projectsLoadedOnce (app.js), buildSessionItem, isListedAbove, listedFolderName (sidebar.js),
// stateForSession, stateForId, sessionSignals (signals-client.js), SessionState, SidebarModel, SidebarMotion,
// ListViews, ListHand, ListPlace, ViewMenu, Attempts, handoffContextFill (ctx-handoff.js), branchText of SidebarDetails.
(function () {
  'use strict';

  const Model = window.ActiveModel;
  const ON_KEY = 'activeOnTop';
  const ORDER_KEY = 'activeOrder';    // one for all windows
  const OTHERS_KEY = 'othersOpen';    // each window its own, and the last choice for the next start
  const STARTS_MS = 15000;   // until then not every session that runs is known
  const AGAIN_MS = 4000;     // the words of one card are not read more often than that while it works

  const make = (tag, className, parent, text) => {
    const el = document.createElement(tag);
    el.className = className;
    if (text !== undefined) el.textContent = text;
    parent?.append(el);
    return el;
  };
  const say = (el, text) => { if (el.textContent !== text) el.textContent = text; };
  const readList = (key) => {
    try {
      const kept = JSON.parse(localStorage.getItem(key));
      return Array.isArray(kept) ? kept.filter((id) => typeof id === 'string') : [];
    } catch { return []; }
  };

  const isOn = () => localStorage.getItem(ON_KEY) !== '0';
  // Taken over once: read later, it would be what another window has chosen meanwhile.
  if (sessionStorage.getItem(OTHERS_KEY) === null) sessionStorage.setItem(OTHERS_KEY, localStorage.getItem(OTHERS_KEY) === '1' ? '1' : '0');
  const isOthersOpen = () => sessionStorage.getItem(OTHERS_KEY) === '1';

  function setOthers(open) {
    for (const store of [sessionStorage, localStorage]) store.setItem(OTHERS_KEY, open ? '1' : '0');
  }

  function toggle() {
    localStorage.setItem(ON_KEY, isOn() ? '0' : '1');
    SidebarMotion.letGo();    // the pointer is over the sidebar
    refreshSidebar({ resort: true });
  }

  // --- The two views ---

  let isFiltered = false;    // whether a search or a filter was on when the list was drawn

  const showsAll = () => isFiltered || isOthersOpen();

  /** The two buttons, at the end of the line that counts. */
  function addSwitch(line) {
    line.classList.add('has-switch');
    // Its words get an end in dots before the buttons do.
    const words = make('span', 'count-words');
    words.append(...line.childNodes);
    line.append(words);
    const group = make('div', 'list-switch', line);
    group.setAttribute('role', 'group');
    group.setAttribute('aria-label', 'What the list shows');
    group.title = '';    // not the numbers behind the line
    for (const [view, label, isPressed] of [['active', 'Active', !showsAll()], ['all', 'All', showsAll()]]) {
      const button = make('button', '', group, label);
      button.type = 'button';
      button.id = `list-switch-${view}`;    // the keyboard stays on it when the list is drawn
      button.dataset.view = view;
      button.setAttribute('aria-pressed', String(isPressed));
      if (view === 'all') button.setAttribute('aria-label', 'All sessions');
    }
  }

  /** open: All. The list is drawn right away, wherever the pointer is. */
  function show(open) {
    setOthers(open);
    if (!open) window.ViewMenu.clearFilters();
    if (!open && (searchMatchIds !== null || searchInput.value)) clearSearch();    // also one whose answer is on its way
    else refreshSidebar({ reason: 'sessions' });
  }

  function choose(isAll) {
    show(isAll);
    document.getElementById('sidebar-content').scrollTop = 0;
  }

  /** Back in Active nothing is looked for: what is typed next is for the session, and would be a search in the box. */
  function backToSession() {
    if (document.activeElement === searchInput || document.activeElement?.closest('.list-switch')) leaveSearchBox();
  }

  /**
   * The key for it leads to the search in All, from wherever the keyboard is, and from the search back to Active.
   * With All shown already nothing changes but the keyboard.
   */
  function switchView() {
    const sidebar = document.getElementById('sidebar');
    const isElsewhere = activeTab !== 'sessions' || sidebar.classList.contains('collapsed');
    if (activeTab !== 'sessions') document.querySelector('.sidebar-tab[data-tab="sessions"]').click();
    sidebar.classList.remove('collapsed');
    const isAll = !isElsewhere && isOn() && showsAll();
    const isBack = isAll && document.activeElement === searchInput;
    if (isOn() && (isBack || !isAll)) choose(!isBack);
    if (isBack) backToSession();
    else searchInput.focus();
  }

  document.getElementById('sidebar-content').addEventListener('click', (e) => {
    const button = e.target.closest('.list-switch button');
    if (!button) return;
    const isAll = button.dataset.view === 'all';
    choose(isAll);
    // With the mouse: the next thing is mostly to type what is looked for. A key leaves the keyboard on the button.
    if (e.detail === 0) return;
    if (isAll) searchInput.focus();
    else backToSession();
  });

  // --- Which sessions are on top ---

  let drawnIds = new Set();   // the cards as last drawn
  let isSettled = false;      // the places of those that did not come back after the start were given up
  let staysId = null;         // the card of one that is not active any more, but on screen

  function isActive(session) {
    // Its star is no reason: a pinned one that does not run has a line under the cards.
    if (isListedAbove(session.starred ? { ...session, starred: 0 } : session)) return true;
    // One that ends while it is read stays until another one is on screen.
    if (session.sessionId !== activeSessionId || !drawnIds.has(session.sessionId)) return false;
    staysId = session.sessionId;
    return true;
  }

  /**
   * What goes on top. projects: all of the list, without a search. filtered: a search or a filter is on;
   * the pinned ones are found below then, as the others.
   * { isEmpty, holds(session), build() }
   */
  function take(projects, { filtered, resort }) {
    staysId = null;
    isFiltered = filtered;
    const [active, pinned] = [new Map(), new Map()];    // session -> the path of its folder
    for (const { projectPath, sessions } of projects) {
      for (const session of sessions) {
        if ((session.archived && !showArchived) || window.Attempts?.holds(session)) continue;
        if (isActive(session)) active.set(session, projectPath);
        else if (session.starred && !filtered) pinned.set(session, projectPath);
      }
    }
    const held = new Set([...active.keys(), ...pinned.keys()].map((session) => session.sessionId));
    return { isEmpty: !held.size, holds: (session) => held.has(session.sessionId), build: () => build(active, pinned, resort) };
  }

  function build(active, pinned, resort) {
    const byId = new Map([...active.keys()].map((session) => [session.sessionId, session]));
    const before = readList(ORDER_KEY);
    // New ones that come together: in the order they were started in, not in that of their folders.
    const started = new Map([...activePtyIds, ...pendingSessions.keys()].map((id, i) => [id, i]));
    const ids = [...byId.keys()].sort((a, b) => (started.get(a) ?? -1) - (started.get(b) ?? -1));
    const settled = performance.now() > STARTS_MS;
    const { kept, order } = Model.orderOf({
      kept: before, active: ids, settled, priorOf: ListHand.priorIds, drawn: settled && !isSettled ? null : [...drawnIds], runs: (id) => activePtyIds.has(id),
    });
    isSettled = settled;
    if (kept.join() !== before.join()) localStorage.setItem(ORDER_KEY, JSON.stringify(kept));
    drawnIds = new Set(order);
    const paths = new Set([...active.values(), ...pinned.values()]);
    const short = window.ListViews.shortLabels(new Map([...paths].map((path) => [path, listedFolderName(path)])));
    const parts = [];
    const part = (id, className, rows) => {
      if (!rows.length) return;
      const box = make('div', '');
      box.id = id;
      make('div', className, box).append(...rows);
      parts.push(box);
    };
    // In All too, for Active can be a click away: so nothing but the size changes then.
    const hasWords = order.length <= Model.WORDS_MOST;
    part('active-top', 'active-cards', order.map((id) => buildCard(byId.get(id), active.get(byId.get(id)), short, hasWords)));
    const cards = parts[0]?.id === 'active-top' ? parts[0].firstElementChild : null;
    // fit() says how large they are, and may have to wait for the pointer.
    if (cards && shownCards()) cards.dataset.size = plan.size;
    part('pinned-top', 'pinned-lines', window.ListViews.sorted('pinned on top', [...pinned.keys()], { resort }).map((session) => window.ListViews.rowWithFolder(session, short.get(pinned.get(session)), pinned.get(session))));
    return parts;
  }

  const shownCards = () => document.querySelector('#active-top > .active-cards');

  // --- A card ---

  const facts = new Map();    // session id -> { now, question, branch, key, askedMs, state, agents }
  const factsOf = (id) => {
    if (!facts.has(id)) facts.set(id, { now: null, question: '', branch: '', key: '', askedMs: 0, state: '', agents: new Map() });
    return facts.get(id);
  };

  // What each card has room for (planOf), and the width of its words. fit() makes it, and all cards are drawn by it.
  let plan = { size: '', key: '', widthPx: 0, byId: new Map(), cards: [] };
  const NO_ROOM = { lines: 2, asks: false, flows: 0, agents: [], isMore: false };
  /** After a /clear the card is that of the session before until the next plan. */
  const roomOf = (id) => plan.byId.get(id) || plan.byId.get(ListHand.priorIds(id).findLast((old) => plan.byId.has(old))) || NO_ROOM;

  function buildCard(session, path, short, hasWords) {
    const item = window.ListViews.rowWithFolder(session, short.get(path), path);
    if (!hasWords) return item;
    item.classList.add('card');
    item.querySelector('.session-data').prepend(make('span', 'card-state'));
    const more = make('div', 'card-more', item);
    const place = make('div', 'card-place', more);
    place.title = path;
    make('span', 'card-folder', place, short.get(path));
    make('span', 'card-branch', place);
    make('div', 'card-says', more);
    make('div', 'card-asked', more);
    const foot = make('div', 'card-foot', more);
    const context = make('span', 'card-context', foot);
    make('span', 'card-tokens', context);
    make('span', 'card-fill', make('span', 'card-meter', context));
    const part = make('span', 'card-part', context);
    make('span', 'card-pct', part);
    make('span', 'card-word', part, ' of context');
    make('span', 'card-agents', foot);
    const flows = make('span', 'card-flows', foot);
    make('span', 'flows-word', flows);
    make('span', 'flows-done', flows);
    make('div', 'card-flow-list', more);
    fill(item, session);
    return item;
  }

  /** Writes what is known into a card, the one that is built and the one on the page alike. */
  function fill(item, session) {
    const id = session.sessionId;
    const { now, question, branch } = factsOf(id);
    const st = stateForSession(session);
    const room = roomOf(id);
    const find = (className) => item.querySelector('.' + className);
    paintState(item, st, session);
    say(find('card-branch'), branch);
    if (item.style.getPropertyValue('--lines') !== String(room.lines)) item.style.setProperty('--lines', String(room.lines));
    const says = Model.saysOf(st, { now, question, lines: room.lines, widthPx: plan.widthPx });
    say(find('card-says'), says);
    find('card-asked').hidden = !room.asks;
    say(find('card-asked'), room.asks ? Model.askedOf(now, says) : '');
    paintContext(item, id);
    paintFlows(item, st, room);
  }

  /** The box has the children it is to have, the same elements as before as far as they go. */
  function inBox(box, count, build) {
    while (box.children.length > count) box.lastElementChild.remove();
    while (box.children.length < count) build();
    return [...box.children];
  }

  /** The agents and the workflows. A workflow or an agent that is gone leaves its lines empty until there is a new plan. */
  function paintFlows(item, st, room) {
    const find = (className) => item.querySelector('.' + className);
    const nowMs = Date.now();
    say(find('card-agents'), Model.agentsText(st));
    const [, word, done] = /^(.* )?(.*)$/.exec(Model.flowsText(st.workflows));
    say(find('flows-word'), word || '');
    say(find('flows-done'), done);
    const flows = st.workflows?.list || [];
    const box = find('card-flow-list');
    const count = room.flows + (room.isMore ? 1 : 0);
    const all = inBox(box, count, () => {
      const el = make('div', 'card-flow', box);
      const head = make('div', 'flow-head', el);
      make('span', 'flow-name', head);
      make('span', 'flow-done', head);
      make('span', 'flow-time', head);
      const tokens = make('span', 'flow-tokens', head);
      make('span', 'flow-number', tokens);
      make('span', 'flow-word', tokens);
      make('span', 'flow-fill', make('div', 'flow-bar', el));
      make('div', 'flow-agents', el);
    });
    all.forEach((el, i) => {
      const isRest = i === room.flows;
      const className = 'card-flow' + (isRest ? ' is-more' : '');
      if (el.className !== className) el.className = className;
      paintFlow(el, isRest ? null : flows[i], isRest ? 0 : room.agents[i], nowMs);
      const left = flows.length - room.flows;
      if (isRest) say(el.querySelector('.flow-name'), left > 0 ? `and ${left} more` : '');
    });
  }

  function paintFlow(el, flow, lines, nowMs) {
    const find = (className) => el.querySelector('.' + className);
    const text = flow ? Model.flowText(flow, nowMs) : { done: '', time: '', tokens: '' };
    const name = flow ? flow.name || flow.id : '';
    say(find('flow-name'), name);
    say(find('flow-done'), text.done);
    say(find('flow-time'), text.time && ` \u00b7 ${text.time}`);
    const [, number, word] = /^(.*?)( tokens)?$/.exec(text.tokens);
    say(find('flow-number'), number && ` \u00b7 ${number}`);
    say(find('flow-word'), word || '');
    const bar = find('flow-bar');
    const set = (key, value) => { if (bar.getAttribute(key) !== value) bar.setAttribute(key, value); };
    bar.classList.toggle('is-empty', !flow);
    if (flow) {
      set('role', 'progressbar');
      set('aria-label', name);
      set('aria-valuemin', '0');
      set('aria-valuemax', String(Math.max(1, flow.started)));
      set('aria-valuenow', String(flow.finished));
      set('aria-valuetext', `${flow.finished} of ${flow.started} agents done`);
    } else for (const key of ['role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext']) bar.removeAttribute(key);
    const width = `${flow?.started ? Math.min(100, Math.floor(100 * flow.finished / flow.started)) : 0}%`;
    if (bar.firstElementChild.style.width !== width) bar.firstElementChild.style.width = width;
    const box = find('flow-agents');
    inBox(box, lines, () => {
      const line = make('div', 'flow-agent', box);
      make('span', 'flow-agent-name', line);
      make('span', 'flow-agent-time', line);
    }).forEach((line, i) => {
      const agent = flow?.running?.[i];
      say(line.firstElementChild, agent?.name || '');
      say(line.lastElementChild, agent ? Model.spanText(agent.sinceMs, nowMs) : '');
    });
  }

  function paintState(item, st, session) {
    const el = item.querySelector('.card-state');
    if (!el || !session) return;
    say(el, Model.stateWords(st, {
      pill: SessionState.pillFor(st), sinceMs: SessionState.turnOf(sessionSignals.get(session.sessionId)).sinceMs,
      usedMs: SidebarModel.usedMs(session), nowMs: Date.now(), ago: SidebarModel.ageText,
    }));
  }

  function paintContext(item, id) {
    const box = item.querySelector('.card-context');
    if (!box) return;
    const used = typeof handoffContextFill === 'function' ? handoffContextFill(id) : null;
    box.hidden = !used;
    if (!used) return;
    const className = 'card-context' + (used.level ? ` handoff-${used.level}` : '');
    if (box.className !== className) box.className = className;
    if (box.title !== used.title) box.title = used.title;
    say(box.firstElementChild, used.text);
    const meter = box.querySelector('.card-meter');
    const part = box.querySelector('.card-part');
    meter.hidden = part.hidden = used.pct === null;
    say(part.firstElementChild, used.pct === null ? '' : `${Math.round(used.pct)}%`);
    const width = `${Math.min(100, Math.round(used.pct || 0))}%`;
    if (meter.firstElementChild.style.width !== width) meter.firstElementChild.style.width = width;
  }

  const cardOf = (id) => {
    const item = document.getElementById('si-' + id);
    return item?.classList.contains('card') && item.closest('.active-cards') ? item : null;
  };

  /** Something is known now that was not when the card was drawn. */
  function paint(id) {
    const [item, session] = [cardOf(id), sessionMap.get(id)];
    if (item && session) fill(item, session);
  }

  // --- What the cards say is read ---

  let timer = null;

  /** Asks for the cards that show it, each when its session went on since. A state that changed does not wait. */
  function askAll() {
    clearTimeout(timer);
    timer = null;
    const cards = shownCards();
    if (!cards || !['large', 'two'].includes(cards.dataset.size) || !projectReload.isOnScreen()) return;
    const nowMs = Date.now();
    let nextMs = Infinity;
    let questions = null;    // read once for all of them
    for (const item of cards.children) {
      const id = item.dataset.sessionId;
      const session = sessionMap.get(id);
      if (!session || session.type === 'terminal') continue;
      const fact = factsOf(id);
      const { state } = stateForId(id);
      const key = `${state} ${session.modified}`;
      if (fact.key === key) continue;
      const waitMs = fact.state === state ? fact.askedMs + AGAIN_MS - nowMs : 0;
      if (waitMs > 0) { nextMs = Math.min(nextMs, waitMs); continue; }
      // A turn that is over may have changed the branch.
      const isNewTurn = !fact.askedMs || fact.state !== state;
      Object.assign(fact, { key, state, askedMs: nowMs });
      if (state === 'attention') questions ||= window.api.getWaitingQuestions().catch(() => []);
      void askOne(id, fact, { questions: state === 'attention' ? questions : null, isNewTurn });
    }
    if (nextMs < Infinity) timer = setTimeout(askAll, nextMs);
  }

  async function askOne(id, fact, { questions, isNewTurn }) {
    const quiet = (promise) => promise.catch(() => null);
    const [now, rows, place] = await Promise.all([
      quiet(window.api.sessionNow(id)), questions, isNewTurn ? quiet(window.api.sessionBranch(id)) : undefined,
    ]);
    if (now) fact.now = now;
    fact.question = rows?.find((row) => row.sessionId === id)?.text.replace(/\s+/g, ' ').trim() || '';
    if (place !== undefined) {
      const branch = place?.error ? '' : window.SidebarDetails.branchText(place);
      fact.branch = branch ? ` · ${branch}` : '';
    }
    paint(id);
  }

  // --- The line of all others ---

  let foundSaid = '';     // the line of the search

  /** Says it with how many of what was found stand on top: on the page, for one opened under the pointer stays below until that leaves. */
  function paintFound() {
    const label = document.querySelector('.others-head.is-found > .fold-label');
    if (!foundSaid || !label) return false;
    const onTop = [...document.querySelectorAll('#active-top .session-item, #pinned-top .session-item')].filter((el) => searchMatchIds?.has(el.dataset.sessionId));
    say(label, Model.foundText(foundSaid, onTop.length));
    return true;
  }

  /**
   * The line of a search stands over what it found, not above the cards, which it would push down.
   * text: '' when no search is on. Answers whether it is said here.
   */
  function sayFound(text) {
    foundSaid = isOn() ? text : '';
    return paintFound();
  }

  /** children: what stands under it, or null while it is closed. found: 'search' or 'filter' while one is on. tasks: the runs of tasks in these folders. */
  function buildOthers(children, { sessions, folders, found, isAll, tasks }) {
    const fold = make('div', '');
    fold.id = 'others-fold';
    const head = make('div', 'others-head' + (found ? ' is-found' : children ? '' : ' collapsed'), fold);
    head.id = 'others-head';
    if (!found) make('span', 'arrow', head, '▼');
    make('span', 'fold-label', head, found === 'search' && foundSaid ? foundSaid : Model.othersLabel({ sessions, folders, found, isAll }));
    // Its folder says it once this is open.
    const failed = tasks.some((run) => run?.state === 'failed');
    if (!children && (failed || tasks.some((run) => run?.running))) make('span', 'others-task' + (failed ? ' failed' : ''), head, failed ? 'a task failed' : 'a task runs');
    if (!children) return fold;
    const list = make('div', 'others-list', fold);
    list.id = 'others-list';
    list.append(...children);
    return fold;
  }

  // --- The size ---

  const EDGES_PX = { wide: 52, narrow: 34 };    // what the words of a card leave at both sides (active-top.css)
  const NARROW_PX = 240;
  const FOLDER_UNDER_PX = 300;    // a row has the name of its folder under its own there (list-views.css)

  /** The most agents that were seen at work at once, for each workflow of a session: [3, 1]. */
  function agentsSeen(id, flows, nowMs) {
    const seen = factsOf(id).agents;
    for (const flow of seen.keys()) if (!flows.some((one) => one.id === flow)) seen.delete(flow);
    return flows.map((flow) => {
      seen.set(flow.id, Math.max(seen.get(flow.id) || 0, flow.running ? flow.running.length : flow.started - flow.finished));
      return Model.agentsWanted(flow, seen.get(flow.id), nowMs);
    });
  }

  /** The plan for what is on top now. The one that is there, when nothing of what it goes by has changed. */
  function planNow(cards) {
    const list = document.getElementById('sidebar-content');
    const [availablePx, listPx] = [list.clientHeight, list.clientWidth];
    const pinned = document.getElementById('pinned-top')?.firstElementChild.children.length || 0;
    const nowMs = Date.now();
    const all = [...cards.children].map((item) => {
      const session = sessionMap.get(item.dataset.sessionId);
      const flows = (session && stateForSession(session).workflows?.list) || [];
      return { id: item.dataset.sessionId, isPlain: session?.type === 'terminal', ids: flows.map(({ id }) => id), flows: agentsSeen(item.dataset.sessionId, flows, nowMs) };
    });
    const isNarrow = listPx <= NARROW_PX;
    const linePx = listPx <= FOLDER_UNDER_PX ? 40 : 28;
    // Without how many agents are at work: they come and go all the time.
    const key = JSON.stringify([showsAll(), availablePx, isNarrow, linePx, pinned, all.map(({ id, ids }) => [id, ...ids])]);
    const widthPx = listPx - (isNarrow ? EDGES_PX.narrow : EDGES_PX.wide);
    if (key === plan.key) return Math.abs(widthPx - plan.widthPx) < 1 ? plan : { ...plan, widthPx };
    const { size, cards: rooms } = showsAll() ? { size: 'line', cards: [] } : Model.planOf({ availablePx, pinned, linePx, cards: all });
    return { size, key, widthPx, cards: rooms, byId: new Map(rooms.map((room) => [room.id, room])) };
  }

  /** Gives the cards their size, and answers what they take of the height of the list: 0 when they are rows as the others. */
  function fit({ hold = false } = {}) {
    const cards = shownCards();
    if (!cards) return 0;
    const next = planNow(cards);
    // The first cards of all have nothing to hold.
    if (hold && cards.dataset.size && next.key !== plan.key) SidebarMotion.owe();
    else {
      const isOther = next !== plan;
      plan = next;
      if (cards.dataset.size !== plan.size) {
        cards.dataset.size = plan.size;
        askAll();    // what one line did not show
      }
      if (isOther) for (const item of cards.children) paint(item.dataset.sessionId);
    }
    return Model.pxOf(plan);
  }

  // --- After a draw ---

  function drawn() {
    document.getElementById('sidebar-content').classList.toggle('is-active-view', !!shownCards() && !showsAll());
    const head = document.getElementById('others-head');
    if (head) {
      head.onclick = head.classList.contains('is-found') ? null : () => {
        show(!isOthersOpen());
        if (isOthersOpen()) ListPlace.showUnder(document.getElementById('others-head'));
      };
    }
    paintFound();
    for (const id of facts.keys()) if (!drawnIds.has(id)) facts.delete(id);
    askAll();
  }

  /** Another session is on screen: the card that only stayed for that may go. Not in the middle of the switch. */
  let owed = false;
  function screenChanged() {
    if (owed || !staysId || staysId === activeSessionId) return;
    owed = true;
    setTimeout(() => { owed = false; if (projectsLoadedOnce) refreshSidebar({ reason: 'sessions' }); });
  }

  /** The times go on. */
  function tick() {
    for (const item of shownCards()?.children || []) {
      const session = sessionMap.get(item.dataset.sessionId);
      if (session && item.classList.contains('card')) fill(item, session);
    }
  }

  /** Main told something of a session: its workflows go on without a draw of the list. */
  function signalled(id) {
    const [item, session] = [cardOf(id), sessionMap.get(id)];
    if (!item || !session || plan.size === 'line' || !projectReload.isOnScreen()) return;
    paintFlows(item, stateForSession(session), roomOf(id));
  }

  // --- The order by hand (list-hand.js has the drag and the keys) ---

  /** Puts a card right before or after another one. The answer takes it back, or is null when nothing moved. */
  function put(id, overId, after) {
    const before = readList(ORDER_KEY);
    const next = ListHand.moved(before, id, overId, after);
    if (next.join() === before.join()) return null;
    localStorage.setItem(ORDER_KEY, JSON.stringify(next));
    SidebarMotion.drawMoved();
    const isAsMoved = () => readList(ORDER_KEY).join() === next.join();
    return {
      isAsMoved,
      back() {
        localStorage.setItem(ORDER_KEY, JSON.stringify(before));
        SidebarMotion.drawMoved();
      },
    };
  }

  // Another window has moved a card, or taken the cards away.
  window.addEventListener('storage', ({ key }) => {
    if (![ORDER_KEY, ON_KEY].includes(key)) return;
    if (typeof projectsLoadedOnce !== 'undefined' && projectsLoadedOnce) SidebarMotion.drawSoon();
  });
  // A question was answered, or another one stands there.
  window.api?.onQuestionsChanged?.(() => {
    for (const fact of facts.values()) if (fact.state === 'attention') fact.key = '';
    askAll();
  });

  window.ActiveTop = {
    isOn, toggle, switchView, take, buildOthers, isOthersOpen, setOthers, addSwitch, fit, drawn, screenChanged, tick, signalled, put, sayFound,
    paintContext: (id) => { const item = cardOf(id); if (item) paintContext(item, id); },
    paintState: (item, st) => { if (item.classList.contains('card')) paintState(item, st, sessionMap.get(item.dataset.sessionId)); },
  };
})();
