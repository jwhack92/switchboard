// The active sessions on top of the Sessions list, as cards that say what each is at. Those of one
// project stand in one box under its header, which has "+" and the menu of the project. Under them
// the pinned ones that do not run, and one line that everything else stands behind.
// "Active sessions on top" under View > Group and order takes it away.
//
// Active is what runs, asks, failed, is set aside, or ended and was not looked at yet. A
// card keeps its place whatever its state: only a session that comes or goes, a drag and
// Alt+Up or Alt+Down change the order. A new one comes last in its project, a new project last of all.
//
// The list has two views, and two buttons over it. In Active the cards are as large as the
// height allows. In All they are a line each under a line for their project, and the folders stand
// below. Which one it is, is whether the line of all others is open: nothing else is kept. A search
// and the filters show All while they are on, whatever is kept, and what they find stands under the lines.
//
// The header of a project has a color, which is given to it with its first card, and kept for all windows;
// a ninth one takes that of the project whose card is longest ago. The same color has the small square
// before the project in All. A worktree is of the project it was made in, and its name stands at the foot
// of its card, or behind the name of a line, as does the branch where that tells two sessions of one project apart.
//
// A card is as high as what is in it. That is looked at only when a session or a workflow comes or
// goes, a session asks, fails, begins or ends its turn, a new text about it was written, the pinned
// ones or the size of the list change, or the user does something: never for a longer remark, a
// count, a time or an agent.
//
// Where a session stands is written by a model when main has that done (card-texts.js). Without
// that, the words come from the end of the transcript (session-now-read.js), and those of a
// question from its screen. They are read after a draw of the list, for the cards that show them,
// and only when their session went on.
//
// A workflow on a card leads to its page (AgentsPage of agents-page.js), and the number of agents to all of them.
//
// The rules are in active-model.js. Looks up when it is called: AgentsPage, clearSearch, leaveSearchBox, searchInput, activeTab, activeSessionId, activePtyIds, pendingSessions, searchMatchIds,
// sessionMap, showArchived, refreshSidebar, projectsLoadedOnce (app.js), buildSessionItem, isListedAbove, listedFolderName, folderId, addNewAndMore, bindHeaderButtons (sidebar.js), layoutSidebar (sidebar-layout.js),
// stateForSession, stateForId, sessionSignals (signals-client.js), SessionState, SidebarModel, SidebarMotion,
// ListViews, ListHand, ListPlace, ViewMenu, Attempts, handoffContextFill (ctx-handoff.js), CardTexts, repositoryOf, worktreeName, samePathKey, WORKTREE_PATH (worktree-groups.js).
(function () {
  'use strict';

  const Model = window.ActiveModel;
  const ON_KEY = 'activeOnTop';
  const ORDER_KEY = 'activeOrder';    // one for all windows
  const HUES_KEY = 'projectHues';     // one for all windows, too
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

  // --- The colors of the projects ---

  const readHues = () => {
    try {
      const kept = JSON.parse(localStorage.getItem(HUES_KEY));
      return kept && typeof kept === 'object' && !Array.isArray(kept) ? kept : {};
    } catch { return {}; }
  };
  let hues = readHues();
  /** A worktree is of the project it was made in. */
  const projectKey = (path) => samePathKey(repositoryOf(path || ''));
  /** 1 to 8, or 0 for one that never had a card: a color for each of fifty folders would tell none from another. */
  const hueOf = (path) => (isOn() && hues[projectKey(path)]) || 0;
  const chosen = (path) => window.PinColors?.ofFolder(path) || null;

  /** Gives a row, a box of cards or the header of a folder the color of its project: the one that was chosen for it, else its own. */
  function dye(el, path) {
    const own = isOn() && chosen(path);
    if (own) el.style.setProperty('--project-own', window.PinColors.cssOf(own));
    const hue = own ? 'own' : hueOf(path);
    if (hue) el.dataset.hue = String(hue);
  }

  let hued = new Set();    // the projects with a card in this window

  /** Each project with a card has a color from now on. */
  function giveHues(paths) {
    hues = readHues();
    const keys = [...new Set(paths.filter((path) => !chosen(path)).map(projectKey))];
    // When a card comes, all of this window count as new: else a project that is on screen only here would be the oldest one.
    const isNew = keys.some((key) => !hued.has(key));
    const next = Model.huesOf(hues, keys, isNew ? keys : []);
    hued = new Set(keys);
    if (JSON.stringify(next) !== JSON.stringify(hues)) localStorage.setItem(HUES_KEY, JSON.stringify(next));
    hues = next;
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

  /** The line that counts, when a text came or a card was drawn after it: how many wait for the user goes by both. */
  function paintCountLine() {
    const words = document.getElementById('sidebar-countline')?.querySelector('.count-words');
    if (!words || typeof buildCountLine !== 'function') return;
    const line = buildCountLine();
    if (line.textContent === words.textContent) return;
    const held = words.contains(document.activeElement) ? document.activeElement.dataset.part : null;
    words.replaceChildren(...line.childNodes);
    words.parentElement.title = line.title;
    if (held) words.querySelector(`button[data-part="${held}"]`)?.focus();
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

  // Beside its name a header is no button, and what is typed next is for the session as before. Not at the mouse button: the header can be dragged.
  document.getElementById('sidebar-content').addEventListener('click', (e) => { if (e.target.matches('.top-head, .top-count') && e.detail) leaveSearchBox(); });

  /**
   * To the Agents page, narrowed to the workflow that the button stands for now. Heard before the row, whose click
   * would bring the session on screen; what follows a drag is taken away earlier still (session-drag.js).
   */
  document.getElementById('sidebar-content').addEventListener('click', (e) => {
    const button = e.target.closest('.card-goes');
    if (!button) return;
    e.preventDefault();
    e.stopPropagation();
    void window.AgentsPage?.open(button.closest('.session-item').dataset.sessionId, { run: button.dataset.run || null });
  }, true);

  // --- Which sessions are on top ---

  let drawnIds = new Set();   // the cards as last drawn
  let isSettled = false;      // the places of those that did not come back after the start were given up
  let staysId = null;         // the card of one that is not active any more, but on screen
  let known = new Map();      // the projects of the list: key -> the one its folder has there

  /** The project of a header. Where the list has only worktrees of it, "Archive all" is for the sessions under the header, onTop. */
  const projectOf = (path, onTop = []) => known.get(projectKey(path)) || { projectPath: repositoryOf(path), sessions: onTop };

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
    known = new Map();
    for (const project of projects) {
      const key = projectKey(project.projectPath);
      if (key === samePathKey(project.projectPath)) known.set(key, project);
    }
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
    const keyOf = (id) => (byId.has(id) ? projectKey(active.get(byId.get(id))) : keyOfId(id));
    const { kept, order } = Model.orderOf({
      kept: before, active: ids, settled, priorOf: ListHand.priorIds, drawn: settled && !isSettled ? null : [...drawnIds], keyOf, runs: (id) => activePtyIds.has(id),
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
    pathOf = new Map(order.map((id) => [id, active.get(byId.get(id))]));
    const groups = Model.groupsOf(order, keyOf).map(({ ids }) => ({ ids, path: projectOf(pathOf.get(ids[0])).projectPath }));
    giveHues(groups.map(({ path }) => path));
    const names = window.ListViews.shortLabels(new Map(groups.map(({ path }) => [path, listedFolderName(path)])));
    // In All too, for Active can be a click away: so nothing but the size changes then.
    const buildOne = order.length <= Model.WORDS_MOST ? buildCard : buildLine;
    part('active-top', 'active-cards', groups.map(({ ids, path }) => buildGroup(path, names.get(path), ids.map((id) => buildOne(byId.get(id))))));
    const cards = parts[0]?.id === 'active-top' ? parts[0].firstElementChild : null;
    // fit() says how large they are, and may have to wait for the pointer.
    if (cards && shownCards()) cards.dataset.size = plan.size;
    part('pinned-top', 'pinned-lines', window.ListViews.sorted('pinned on top', [...pinned.keys()], { resort }).map((session) => window.ListViews.rowWithFolder(session, short.get(pinned.get(session)), pinned.get(session))));
    return parts;
  }

  const shownCards = () => document.querySelector('#active-top > .active-cards');
  /** Of all projects. */
  const cardsIn = (box) => [...box.querySelectorAll('.session-item')];

  /** A project: its header, and under that its sessions. */
  function buildGroup(path, name, items) {
    const group = make('div', 'card-group');
    group.id = 'ag-' + folderId(path);
    group.dataset.projectPath = path;
    dye(group, path);
    const head = make('div', 'top-head', group);
    head.id = 'ah-' + folderId(path);
    head.draggable = true;    // project-drag.js
    // Only the words lead to its page (folder-page.js). Enter on the header does it, so the Tab key does not stop at them.
    const goes = make('button', 'card-project', head, name);
    goes.type = 'button';
    goes.tabIndex = -1;
    goes.title = 'Open the page of this project';
    goes.dataset.project = path;
    make('span', 'top-count', head);
    addNewAndMore(head);
    make('div', 'group-cards', group).append(...items);
    paintCount(group);
    return group;
  }

  /** How many stand under it, one that only waits for the pointer to leave as well. */
  function paintCount(group) {
    const count = group.querySelector('.group-cards').children.length;
    say(group.querySelector('.top-count'), count > 1 ? String(count) : '');
  }

  // --- A card ---

  let pathOf = new Map();     // session id -> the path of its folder, for the cards as last drawn
  /** Of any session that this window knows, '' for others: also of one that has just gone, or that has a card only in another window. */
  const keyOfId = (id) => projectKey(pathOf.get(id) || sessionMap.get(id)?.projectPath);
  const facts = new Map();    // session id -> { now, question, branch, isWorktree, key, askedMs, state, hasContext, readIn, isAtWork, overMs }: readIn is the phase its words were read in
  const factsOf = (id) => {
    if (!facts.has(id)) facts.set(id, { now: null, question: '', branch: '', isWorktree: false, key: '', askedMs: 0, state: '', hasContext: false, readIn: '', isAtWork: false, overMs: 0 });
    return facts.get(id);
  };
  const textOf = (session) => Model.textInTime(window.CardTexts?.of(session.sessionId), SidebarModel.usedMs(session));

  // What each card has room for (planOf). fit() makes it, and all cards are drawn by it.
  let plan = { size: '', key: '', groups: 0, cards: [], byId: new Map() };
  const NO_ROOM = { title: 1, lines: 2, asks: false, now: false, next: false, nowLines: 1, nextLines: 1, context: true, flows: 0, isLine: false, isMore: false, isBare: false };
  /** After a /clear the card is that of the session before until the next plan. */
  const roomOf = (id) => plan.byId.get(id) || plan.byId.get(ListHand.priorIds(id).findLast((old) => plan.byId.has(old))) || NO_ROOM;

  /** A row under the line of its project. Its worktree or branch stands behind its name, as the folder does in other rows. */
  function buildLine(session) {
    const item = buildSessionItem(session);
    const where = make('span', 'session-folder line-branch');
    say(where, branchWords(session.sessionId));
    item.querySelector('.session-summary').after(where);
    return item;
  }

  function buildCard(session) {
    const item = buildLine(session);
    item.classList.add('card');
    // All that stands beside the name, in a box of one width: the name has the same lines with any of it.
    const row = item.querySelector('.session-row');
    const beside = [...row.children];
    make('div', 'card-side', row).append(...beside.slice(beside.findIndex((el) => el.matches('.session-summary')) + 1));
    item.querySelector('.session-data').prepend(make('span', 'card-state'));
    const more = make('div', 'card-more', item);
    make('div', 'card-place', more);
    const text = make('div', 'card-text', more);
    make('div', 'card-says', text);
    make('div', 'card-asked', text);
    for (const [part, label] of [['card-now', 'Now'], ['card-next', 'Next']]) {
      const row = make('div', `card-row ${part}`, more);
      make('span', 'card-label', row, label);
      make('span', 'card-words', row);
    }
    make('div', 'card-flow-list', more);
    const foot = make('div', 'card-foot', more);
    const context = make('span', 'card-context', foot);
    make('span', 'card-label', context, 'Context');
    make('span', 'card-fill', make('span', 'card-meter', context));
    make('span', 'card-tokens', context);
    make('span', 'card-until', context);
    makeGoes('card-agents', foot);
    const flows = makeGoes('card-flows', foot);
    make('span', 'flows-word', flows);
    make('span', 'flows-done', flows);
    make('span', 'card-branch', foot);
    fill(item, session);
    return item;
  }

  /** The worktree of a card, or the branch where that tells two cards of one project apart. */
  function branchWords(id) {
    const own = (one) => {
      const path = pathOf.get(one) || '';
      return WORKTREE_PATH.test(path) ? worktreeName(path) : factsOf(one).branch;
    };
    const path = pathOf.get(id) || '';
    const alike = [...pathOf.keys()].filter((one) => projectKey(pathOf.get(one)) === projectKey(path));
    const isApart = new Set(alike.map(own).filter(Boolean)).size > 1;
    return own(id) && (isApart || factsOf(id).isWorktree || WORKTREE_PATH.test(path)) ? own(id) : '';
  }

  /** What it does now, or ''. */
  function nowOf(id, st, text) {
    const fact = factsOf(id);
    const isAtWork = ['works', 'attention'].includes(Model.phaseOf(st));
    // The moment it was seen to stop. While the page starts, one that works is not known to do so yet.
    if (fact.isAtWork && !isAtWork) fact.overMs = Date.now();
    fact.isAtWork = isAtWork;
    return Model.nowOf(st, text, fact.overMs);
  }

  /** Whether it waits for the user with what its text says comes next. */
  const isYours = (id, st, text) => Model.isYours(st, text, sessionSignals.get(id)?.turn?.promptAtMs || 0);

  const setVar = (item, name, value) => { if (item.style.getPropertyValue(name) !== String(value)) item.style.setProperty(name, String(value)); };

  /** Writes what is known into a card, the one that is built and the one on the page alike. */
  function fill(item, session) {
    const id = session.sessionId;
    const { now, question } = factsOf(id);
    const st = stateForSession(session);
    const room = roomOf(id);
    const text = textOf(session);
    const find = (className) => item.querySelector('.' + className);
    paintState(item, st, session);
    // With two lines there is no foot, and it stands before what the card says. In one line it is behind the name.
    for (const part of ['card-branch', 'card-place', 'line-branch']) say(find(part), branchWords(id));
    setVar(item, '--title', room.title);
    setVar(item, '--lines', room.lines + (room.asks ? 1 : 0));
    setVar(item, '--says', Math.min(3, room.lines + (room.asks ? 1 : 0)));
    const says = Model.saysOf(st, { text, now, question });
    say(find('card-says'), says);
    say(find('card-asked'), room.asks && !text ? Model.askedOf(now, says) : '');
    for (const part of ['now', 'next']) {
      const row = find(`card-${part}`);
      row.hidden = !room[part];
      const words = part === 'now' ? nowOf(id, st, text) : text?.next || '';
      setVar(row, '--row-lines', room[`${part}Lines`]);
      if (part === 'next') {
        const mine = isYours(id, st, text);
        row.classList.toggle('is-yours', mine);
        say(row.firstElementChild, mine ? 'You' : 'Next');
      }
      row.classList.toggle('is-empty', !words);    // its line stays until the cards are looked at again
      say(row.lastElementChild, words);
    }
    find('card-foot').hidden = !room.context;
    item.classList.toggle('is-bare', room.isBare);
    paintContext(item, id);
    item.classList.toggle('has-context', room.context && !find('card-context').hidden);
    paintFlows(item, st, room);
  }

  /** The box has the children it is to have, the same elements as before as far as they go. */
  function inBox(box, count, build) {
    while (box.children.length > count) box.lastElementChild.remove();
    while (box.children.length < count) build();
    return [...box.children];
  }

  /** A button to the Agents page. The Tab key gets to it from the row that has the keyboard, as to its other buttons (sidebar-keys.js). */
  function makeGoes(className, parent) {
    const button = make('button', `${className} card-goes`, parent);
    button.type = 'button';
    button.tabIndex = parent.closest('.has-keyboard') ? 0 : -1;
    return button;
  }

  /** What it leads to: a workflow, or all agents without one. Without a name it leads nowhere. */
  function paintGoes(button, run, name) {
    if (button.disabled !== !name) button.disabled = !name;
    if ((button.dataset.run || '') !== run) button.dataset.run = run;
    if (!name) button.removeAttribute('aria-label');
    else if (button.getAttribute('aria-label') !== name) button.setAttribute('aria-label', name);
  }

  const openName = (flow) => `Open the workflow ${flow.name || flow.id}, ${SessionState.workflowProgress(flow).words}`;

  /** How many agents, and the workflows. One that is gone leaves its lines empty until there is a new plan. */
  function paintFlows(item, st, room) {
    const find = (className) => item.querySelector('.' + className);
    const nowMs = Date.now();
    const agents = Model.agentsText(st);
    say(find('card-agents'), agents);
    paintGoes(find('card-agents'), '', agents && `${agents}, open the Agents page`);
    const [word, done] = Model.flowsText(st.workflows);
    say(find('flows-word'), word ? `${word} \u00b7 ` : '');
    say(find('flows-done'), done || '');
    const flows = st.workflows?.list || [];
    const said = word && `${word}, ${SessionState.workflowProgress(st.workflows).words}`;
    paintGoes(find('card-flows'), flows.length === 1 ? flows[0].id : '', flows.length === 1 ? openName(flows[0]) : said && `${said}, open the Agents page`);
    const box = find('card-flow-list');
    const count = room.flows + (room.isMore ? 1 : 0);
    const all = inBox(box, count, () => {
      const el = make('div', 'card-flow', box);
      const head = make('div', 'flow-head', el);
      makeGoes('flow-name', head);
      const meter = make('div', 'flow-meter', head);
      make('span', 'flow-fill', make('span', 'flow-bar', meter));
      make('span', 'flow-done', meter);
      make('span', 'flow-running', meter);
      make('span', 'flow-time', meter);
      const tokens = make('span', 'flow-tokens', meter);
      make('span', 'flow-number', tokens);
      make('span', 'flow-word', tokens);
    });
    all.forEach((el, i) => {
      const isRest = i === room.flows;
      const className = 'card-flow' + (isRest ? ' is-more' : room.isLine ? ' is-line' : '');
      if (el.className !== className) el.className = className;
      const left = flows.length - room.flows;
      paintFlow(el, isRest ? null : flows[i], nowMs, isRest && left > 0 ? `and ${left} more` : '');
    });
  }

  /** rest: what the line for the others says, which is no workflow. */
  function paintFlow(el, flow, nowMs, rest) {
    const find = (className) => el.querySelector('.' + className);
    const text = flow ? Model.flowText(flow, nowMs) : { done: '', running: '', time: '', tokens: '' };
    const name = flow ? flow.name || flow.id : rest;
    say(find('flow-name'), name);
    paintGoes(find('flow-name'), flow?.id || '', flow ? openName(flow) : rest && `${rest}, open the Agents page`);
    say(find('flow-done'), text.done);
    say(find('flow-running'), text.running && ` \u00b7 ${text.running}`);
    say(find('flow-time'), text.time && ` \u00b7 ${text.time}`);
    const [, number, word] = /^(.*?)( tokens)?$/.exec(text.tokens);
    say(find('flow-number'), number && ` \u00b7 ${number}`);
    say(find('flow-word'), word || '');
    const bar = find('flow-bar');
    const set = (key, value) => { if (bar.getAttribute(key) !== value) bar.setAttribute(key, value); };
    // Only against how many there will be. Against those that have started it would always look nearly done.
    const { all, words } = flow ? SessionState.workflowProgress(flow) : { all: 0, words: '' };
    bar.hidden = !all;
    if (all) {
      set('role', 'progressbar');
      set('aria-label', name);
      set('aria-valuemin', '0');
      set('aria-valuemax', String(all));
      set('aria-valuenow', String(flow.finished));
      set('aria-valuetext', words);
    } else for (const key of ['role', 'aria-label', 'aria-valuemin', 'aria-valuemax', 'aria-valuenow', 'aria-valuetext']) bar.removeAttribute(key);
    const width = `${all ? Math.min(100, Math.floor(100 * flow.finished / all)) : 0}%`;
    if (bar.firstElementChild.style.width !== width) bar.firstElementChild.style.width = width;
  }

  function paintState(item, st, session) {
    const el = item.querySelector('.card-state');
    if (!el || !session) return;
    const words = Model.stateWords(st, {
      pill: SessionState.pillFor(st), sinceMs: SessionState.turnOf(sessionSignals.get(session.sessionId)).sinceMs,
      usedMs: SidebarModel.usedMs(session), nowMs: Date.now(), ago: SidebarModel.ageText,
    });
    if (el.textContent === words) return;
    el.replaceChildren();
    if (!words) return;
    const [word, time, rest] = Model.stateParts(words);
    const line = make('span', 'state-line', el);
    make('span', 'state-word', line, word);
    if (time) make('span', 'state-time', line, time);
    if (rest) make('span', 'state-rest', el, rest);
  }

  function paintContext(item, id) {
    const box = item.querySelector('.card-context');
    if (!box) return;
    const used = typeof handoffContextFill === 'function' ? handoffContextFill(id) : null;
    box.hidden = !used;
    if (!used) return;
    const className = 'card-context' + (used.tone ? ` is-${used.tone}` : '');
    if (box.className !== className) box.className = className;
    if (box.title !== used.title) box.title = used.title;
    say(box.querySelector('.card-tokens'), used.text);
    say(box.querySelector('.card-until'), used.until);
    const meter = box.querySelector('.card-meter');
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

  /** Something came that a card may grow by. The list decides when that may be. */
  const relayout = () => { if (typeof layoutSidebar === 'function') layoutSidebar(); };
  /** The same, but only when that is so. */
  function lookAgain() {
    const cards = shownCards();
    if (cards && planNow(cards) !== plan) relayout();
  }

  // --- What the cards say is read ---

  let timer = null;

  /** The cards that say something and can be seen now, or null. Also asked when the list is folded away or comes back. */
  function readable() {
    const cards = shownCards();
    const isSeen = cards && ['large', 'two'].includes(cards.dataset.size) && projectReload.isOnScreen() && document.getElementById('sidebar-content').clientHeight !== 0;
    // Main has a text written only for a session whose card somebody can see.
    window.CardTexts?.show(isSeen ? cardsIn(cards).map((item) => item.dataset.sessionId).filter((id) => sessionMap.has(id) && sessionMap.get(id).type !== 'terminal') : []);
    return isSeen ? cards : null;
  }

  /** Asks for the cards that show it, each when its session went on since. A state that changed does not wait. */
  function askAll() {
    clearTimeout(timer);
    timer = null;
    const cards = readable();
    if (!cards) return;
    const nowMs = Date.now();
    let nextMs = Infinity;
    let questions = null;    // read once for all of them
    for (const item of cardsIn(cards)) {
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
      void askOne(id, fact, { questions: state === 'attention' ? questions : null, isNewTurn, phase: Model.phaseOf(stateForId(id)) });
    }
    if (nextMs < Infinity) timer = setTimeout(askAll, nextMs);
  }

  async function askOne(id, fact, { questions, isNewTurn, phase }) {
    const quiet = (promise) => promise.catch(() => null);
    const [now, rows, place] = await Promise.all([
      quiet(window.api.sessionNow(id)), questions, isNewTurn ? quiet(window.api.sessionBranch(id)) : undefined,
    ]);
    if (now) fact.now = now;
    fact.readIn = phase;
    fact.question = rows?.find((row) => row.sessionId === id)?.text.replace(/\s+/g, ' ').trim() || '';
    if (place !== undefined) {
      const isKnown = !!place && !place.error;
      Object.assign(fact, { branch: isKnown ? place.branch || 'no branch' : '', isWorktree: isKnown && !!place.worktree });
      // Two cards of one project are told apart by it: the other one may have to say its own.
      for (const one of pathOf.keys()) if (one !== id) paint(one);
    }
    paint(id);
    lookAgain();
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

  // What the words of a card leave at both sides, and what the first line of its name leaves for what stands beside it, with the gap: by the width of the sidebar (active-top.css).
  const EDGES = [{ from: 361, px: 50, sidePx: 130 }, { from: 301, px: 50, sidePx: 126 }, { from: 241, px: 50, sidePx: 86 }, { from: 0, px: 30, sidePx: 52 }];
  const TAG_PX = 46;    // Now and Next have it before their words, with the gap
  const FOLDER_UNDER_PX = 300;    // a row has the name of its folder under its own there (list-views.css)

  let ruler = null;
  const measured = new Map();
  /** How many lines a text takes in a card. kind: 'title' or 'text'. sidePx: what stands beside its first line. */
  function linesOf(text, kind, widthPx, sidePx = 0) {
    if (!text) return 0;
    const key = `${kind} ${widthPx} ${sidePx} ${devicePixelRatio} ${text}`;
    if (measured.has(key)) return measured.get(key);
    ruler ||= make('div', '', document.body);
    ruler.className = `card-ruler is-${kind}`;
    ruler.style.width = `${widthPx}px`;
    ruler.style.setProperty('--side', `${sidePx}px`);
    say(ruler, text);
    const px = ruler.offsetHeight;
    const lines = px ? Math.round(px / (kind === 'title' ? 20 : 18)) : Model.linesGuessed(text, widthPx - sidePx / 2);
    say(ruler, '');
    if (measured.size > 300) measured.clear();
    measured.set(key, lines);
    return lines;
  }

  /** What a card would like to have room for, by what is in it now (planOf). */
  function wantOf(item, widthPx, sidePx) {
    const id = item.dataset.sessionId;
    const group = item.closest('.card-group')?.id;
    const hasBranch = !!branchWords(id);
    const session = sessionMap.get(id);
    const name = item.querySelector('.session-summary');
    const title = name ? Math.max(1, Math.min(2, linesOf(name.textContent, 'title', widthPx, sidePx))) : roomOf(id).title;    // none while it is typed
    if (!session || session.type === 'terminal') return { id, group, title, context: hasBranch, isBare: !hasBranch, key: [id, group, title, hasBranch] };
    const st = stateForSession(session);
    const fact = factsOf(id);
    fact.hasContext ||= !!(typeof handoffContextFill === 'function' && handoffContextFill(id));
    const list = st.workflows?.list || [];
    const text = textOf(session);
    const says = Model.saysOf(st, { text, now: fact.now, question: fact.question });
    const needed = linesOf(says, 'text', widthPx);
    const goesOn = nowOf(id, st, text);
    const hasNow = !!goesOn;
    const rowLines = (words) => linesOf(words, 'text', widthPx - TAG_PX);
    const hasAsked = !text && !!Model.askedOf(fact.now, says);
    const phase = Model.phaseOf(st);
    return {
      id, group, title, context: fact.hasContext || hasBranch, flows: list.length,
      // While nobody has looked for its words it is not known.
      isBare: !hasBranch && !says && !list.length && !!fact.readIn,
      ...(text ? { lines: Math.max(1, needed), held: 2, now: hasNow, next: !!text.next, nowLines: rowLines(goesOn), nextLines: rowLines(text.next) } : Model.linesFor(needed, hasAsked)),
      // Without how many agents are at work, and without what it says while it works: that changes all the time.
      key: [id, group, title, hasBranch, text?.atMs || 0, phase, hasNow, phase === 'attention' ? fact.question : '', st.errorText || '', text ? '' : [fact.readIn, !!says, hasAsked], fact.hasContext, ...list.map((flow) => flow.id)],
    };
  }

  /** The plan for what is on top now. The one that is there, when nothing of what it goes by has changed. */
  function planNow(cards) {
    const list = document.getElementById('sidebar-content');
    const [availablePx, listPx] = [list.clientHeight, list.clientWidth];
    const pinned = document.getElementById('pinned-top')?.firstElementChild.children.length || 0;
    const linePx = listPx <= FOLDER_UNDER_PX ? 40 : 28;
    const edges = EDGES.find(({ from }) => list.parentElement.clientWidth >= from) || EDGES[0];
    const items = cardsIn(cards);
    const wants = showsAll() ? [] : items.map((item) => wantOf(item, listPx - edges.px, edges.sidePx));
    const key = JSON.stringify([showsAll(), availablePx, listPx, pinned, items.length, wants.map((want) => want.key)]);
    if (key === plan.key) return plan;
    const { size, groups, cards: rooms } = showsAll() ? { size: 'line', groups: 0, cards: [] } : Model.planOf({ availablePx, pinned, linePx, cards: wants });
    return { size, key, groups, cards: rooms, byId: new Map(rooms.map((room) => [room.id, room])) };
  }

  /** Gives the cards their size, and answers what they take of the height of the list: 0 when they are rows as the others. */
  function fit({ hold = false } = {}) {
    const cards = shownCards();
    if (!cards) return 0;
    const next = planNow(cards);
    // The first cards of all have nothing to hold.
    if (hold && cards.dataset.size && next !== plan) SidebarMotion.owe();
    else {
      const isOther = next !== plan;
      plan = next;
      // The ground under the cards is darker: so each is seen as one.
      document.getElementById('sidebar-content').classList.toggle('has-cards', ['large', 'two'].includes(plan.size));
      if (cards.dataset.size !== plan.size) {
        cards.dataset.size = plan.size;
        askAll();    // what one line did not show
        paintCountLine();
      }
      if (isOther) for (const item of cardsIn(cards)) paint(item.dataset.sessionId);
    }
    return Model.pxOf(plan);
  }

  // --- After a draw ---

  function drawn() {
    const list = document.getElementById('sidebar-content');
    list.classList.toggle('is-active-view', !!shownCards() && !showsAll());
    if (!shownCards()) list.classList.remove('has-cards');
    const head = document.getElementById('others-head');
    if (head) {
      head.onclick = head.classList.contains('is-found') ? null : () => {
        show(!isOthersOpen());
        if (isOthersOpen()) ListPlace.showUnder(document.getElementById('others-head'));
      };
    }
    paintFound();
    paintCountLine();
    // Also one that is gone and waits for the pointer to leave.
    for (const group of shownCards()?.children || []) {
      const onTop = cardsIn(group).map((item) => sessionMap.get(item.dataset.sessionId)).filter(Boolean);
      bindHeaderButtons(group.querySelector('.top-head'), projectOf(group.dataset.projectPath, onTop), { onTop });
      paintCount(group);
    }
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
    readable();
    const cards = shownCards();
    for (const item of cards ? cardsIn(cards) : []) {
      const session = sessionMap.get(item.dataset.sessionId);
      if (session && item.classList.contains('card')) fill(item, session);
    }
    lookAgain();    // a text got too old
    paintCountLine();
  }

  /** Main told something of a session: its workflows go on without a draw of the list. */
  function signalled(id) {
    const [item, session] = [cardOf(id), sessionMap.get(id)];
    if (!item || !session || plan.size === 'line' || !projectReload.isOnScreen()) return;
    paintFlows(item, stateForSession(session), roomOf(id));
    lookAgain();
  }

  // --- The order by hand (list-hand.js has the drag and the keys) ---

  const onPage = () => ({ kept: readList(ORDER_KEY), keyOf: keyOfId });
  /** Puts a card right before or after another one of its project, or a project beside another one. The answer takes it back, or is null when nothing moved. */
  const put = (id, overId, after) => keepOrder(Model.moveSession(onPage(), id, overId, after));
  const putProject = (path, overPath, after) => keepOrder(Model.moveGroup(onPage(), projectKey(path), projectKey(overPath), after));

  function keepOrder(next) {
    const before = readList(ORDER_KEY);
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
    if (![ORDER_KEY, ON_KEY, HUES_KEY].includes(key)) return;
    if (typeof projectsLoadedOnce !== 'undefined' && projectsLoadedOnce) SidebarMotion.drawSoon();
  });
  // A question was answered, or another one stands there.
  window.api?.onQuestionsChanged?.(() => {
    for (const fact of facts.values()) if (fact.state === 'attention') fact.key = '';
    askAll();
  });

  // Main has written where a session stands: its card is looked at again.
  if (window.CardTexts) window.CardTexts.onChange = (id) => { if (cardOf(id)) { paint(id); relayout(); } paintCountLine(); };
  document.addEventListener('visibilitychange', () => askAll());

  window.ActiveTop = {
    isOn, toggle, switchView, take, buildOthers, isOthersOpen, setOthers, addSwitch, fit, drawn, screenChanged, tick, signalled, put, putProject, sayFound,
    dye, seen: readable,
    /**
     * For the line that counts: whether the card of this session says that it waits for the user. Not in All, nor with cards
     * of one line: main is not asked for their texts, and the number would be too small.
     */
    isYours: (id, st = stateForId(id)) => isOn() && !showsAll() && ['large', 'two'].includes(plan.size) && drawnIds.has(id) && sessionMap.has(id) && isYours(id, st, textOf(sessionMap.get(id))),
    paintContext: (id) => {
      const item = cardOf(id);
      if (!item) return;
      paintContext(item, id);
      if (!factsOf(id).hasContext && !item.querySelector('.card-context').hidden) relayout();    // it has no line for it yet
    },
    paintState: (item, st) => { if (item.classList.contains('card')) paintState(item, st, sessionMap.get(item.dataset.sessionId)); },
  };
})();
