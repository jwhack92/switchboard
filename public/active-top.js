// The active sessions on top of the Sessions list, as cards that say what each is at;
// under them the pinned ones that do not run, and one line that everything else stands
// behind. "Active sessions on top" under View > Group and order takes it away.
//
// Active is what runs, asks, failed, is set aside, or ended and was not looked at yet. A
// card keeps its place whatever its state: only a session that comes or goes, a drag and
// Alt+Up or Alt+Down change the order. A search and the filters leave the cards alone,
// and what they find stands under them.
//
// The words of a card come from the end of the transcript (session-now-read.js), and
// those of a question from its screen: no model is asked. They are read after a draw of
// the list, for the cards that show them, and only when their session went on.
//
// The rules are in active-model.js. Looks up when it is called: activeSessionId, activePtyIds, pendingSessions, searchMatchIds,
// sessionMap, showArchived, refreshSidebar, projectsLoadedOnce (app.js), buildSessionItem, isListedAbove, listedFolderName (sidebar.js),
// stateForSession, stateForId, sessionSignals (signals-client.js), SessionState, SidebarModel, SidebarMotion,
// ListViews, ListHand, Attempts, layoutSidebar (sidebar-layout.js), handoffContextFill (ctx-handoff.js), branchText of SidebarDetails.
(function () {
  'use strict';

  const Model = window.ActiveModel;
  const ON_KEY = 'activeOnTop';
  const ORDER_KEY = 'activeOrder';    // one for all windows
  const OTHERS_KEY = 'othersOpen';    // each window its own, and the last choice for the next start
  const FLOWS_KEY = 'openWorkflows';  // the sessions whose card has a line for each workflow
  const FLOWS_MOST = 100;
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
  const isOthersOpen = () => (sessionStorage.getItem(OTHERS_KEY) ?? localStorage.getItem(OTHERS_KEY)) === '1';

  function setOthers(open) {
    for (const store of [sessionStorage, localStorage]) store.setItem(OTHERS_KEY, open ? '1' : '0');
  }

  function toggle() {
    localStorage.setItem(ON_KEY, isOn() ? '0' : '1');
    SidebarMotion.letGo();    // the pointer is over the sidebar
    refreshSidebar({ resort: true });
  }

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
    const hasWords = order.length <= Model.TWO_MOST;
    part('active-top', 'active-cards', order.map((id) => buildCard(byId.get(id), active.get(byId.get(id)), short, hasWords)));
    const cards = parts[0]?.id === 'active-top' ? parts[0].firstChild : null;
    // fit() says how large they are, and may have to wait for the pointer.
    const size = shownCards()?.dataset.size;
    if (cards && size) cards.dataset.size = size;
    part('pinned-top', 'pinned-lines', window.ListViews.sorted('pinned on top', [...pinned.keys()], { resort }).map((session) => window.ListViews.rowWithFolder(session, short.get(pinned.get(session)), pinned.get(session))));
    return parts;
  }

  const shownCards = () => document.querySelector('#active-top > .active-cards');

  // --- A card ---

  const openFlows = new Set(readList(FLOWS_KEY));
  const facts = new Map();    // session id -> { now, question, branch, key, askedMs, state }
  const factsOf = (id) => {
    if (!facts.has(id)) facts.set(id, { now: null, question: '', branch: '', key: '', askedMs: 0, state: '' });
    return facts.get(id);
  };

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
    const foot = make('div', 'card-foot', more);
    const context = make('span', 'card-context', foot);
    make('span', 'card-tokens', context);
    make('span', 'card-fill', make('span', 'card-meter', context));
    make('span', 'card-agents', foot);
    const flows = make('button', 'card-flows', foot);
    flows.type = 'button';
    flows.tabIndex = -1;    // Right on the card opens them, as it opens a folder
    make('span', 'flows-short', flows);
    make('span', 'flows-long', flows);
    make('div', 'card-flow-lines', more);
    fill(item, session);
    return item;
  }

  /** Writes what is known into a card, the one that is built and the one on the page alike. */
  function fill(item, session) {
    const id = session.sessionId;
    const { now, question, branch } = factsOf(id);
    const st = stateForSession(session);
    const find = (className) => item.querySelector('.' + className);
    paintState(item, st, session);
    say(find('card-branch'), branch);
    say(find('card-says'), Model.saysOf(st, { now, question }));
    paintContext(item, id);
    say(find('card-agents'), Model.agentsText(st));

    const text = Model.flowsText(st.workflows);
    const button = find('card-flows');
    const lines = find('card-flow-lines');
    button.hidden = !text;
    say(find('flows-short'), text?.short || '');
    say(find('flows-long'), text ? ` · ${text.long}` : '');
    const open = !!text && openFlows.has(id);
    button.setAttribute('aria-expanded', String(open));
    button.title = !text ? '' : open ? 'Hide the workflows' : 'Show each workflow';
    lines.hidden = !open;
    const flows = open ? Model.flowLines(st.workflows) : [];
    while (lines.children.length > flows.length) lines.lastElementChild.remove();
    flows.forEach((flow, i) => {
      let line = lines.children[i];
      if (!line) {
        line = make('div', 'card-flow', lines);
        make('span', 'flow-name', line);
        make('span', 'flow-count', line);
      }
      line.title = flow.id;
      say(line.firstElementChild, flow.name);
      say(line.lastElementChild, flow.text);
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
    const meter = box.lastElementChild;
    meter.hidden = used.pct === null;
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

  /** Gives the cards their size, and answers what they take of the height of the list: 0 when they are rows as the others. */
  function fit({ hold = false } = {}) {
    const cards = shownCards();
    if (!cards) return 0;
    const count = cards.children.length;
    const size = Model.sizeOf({ count, availablePx: document.getElementById('sidebar-content').clientHeight, pinned: document.getElementById('pinned-top')?.firstElementChild.children.length });
    if (cards.dataset.size !== size) {
      if (hold && cards.dataset.size) SidebarMotion.owe();
      else {
        cards.dataset.size = size;
        askAll();    // what one line did not show
      }
    }
    return Model.pxOf(cards.dataset.size, count);
  }

  // --- After a draw ---

  function drawn() {
    const head = document.getElementById('others-head');
    if (head) {
      head.onclick = head.classList.contains('is-found') ? null : () => {
        setOthers(!isOthersOpen());
        refreshSidebar({ reason: 'sessions' });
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
      if (session) paintState(item, stateForSession(session), session);
    }
  }

  // --- The workflows of a card ---

  function toggleFlows(id) {
    if (!openFlows.delete(id)) openFlows.add(id);
    localStorage.setItem(FLOWS_KEY, JSON.stringify([...openFlows].slice(-FLOWS_MOST)));
    paint(id);
    layoutSidebar();
  }

  /** Right and Left on a card open and close its workflows. Whether it did. */
  function flowsKey(item, key) {
    const button = cardOf(item.dataset.sessionId)?.querySelector('.card-flows');
    if (!button || button.hidden || !button.getClientRects().length) return false;
    const open = button.getAttribute('aria-expanded') === 'true';
    if (open === (key === 'ArrowRight')) return false;
    toggleFlows(item.dataset.sessionId);
    return true;
  }

  // Before the row hears of it: a click on the row opens the session.
  document.getElementById('sidebar-content').addEventListener('click', (e) => {
    const button = e.target.closest('.card-flows');
    if (!button) return;
    e.stopPropagation();
    toggleFlows(button.closest('.session-item').dataset.sessionId);
  }, true);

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
    isOn, toggle, take, buildOthers, isOthersOpen, setOthers, fit, drawn, screenChanged, tick, flowsKey, put, sayFound,
    paintContext: (id) => { const item = cardOf(id); if (item) paintContext(item, id); },
    paintState: (item, st) => { if (item.classList.contains('card')) paintState(item, st, sessionMap.get(item.dataset.sessionId)); },
  };
})();
