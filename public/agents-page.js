// agents-page.js: "Agents" of a session: which of them run, which hang, which
// failed, what each did last and what it answered, and beside the list the
// conversation of the one that is chosen.
//
// The page is the message history (jsonl-viewer.js) with a list beside it, so
// find, copy, export and the links to files are the ones that are there. The
// conversation grows while its agent runs (history-grow.js).
//
// It can be narrowed to one workflow: then the list has its phases and agents, and while
// no agent is chosen its overview (agents-overview.js) stands in place of a conversation.
//
// Main reads the transcripts (agents-page.js in the root) and says what is new
// while the page is open and its window can be seen. The names and texts come
// from transcripts: they are only ever set as text.
//
// Depends on globals: AgentsModel (agents-model.js), AgentsOverview (agents-overview.js),
// ActiveModel (active-model.js), stateForId (signals-client.js), jsonlViewer,
// jsonlViewerBody, jsonlViewerTitle, jsonlViewerSessionId, sessionMap,
// openSessions, activeSessionId (app.js), enterHistory, historyScreen,
// historySessionId (jsonl-viewer.js), historyAgents (history-agents.js),
// historyFind (history-find.js),
// historyGrow (history-grow.js), historySay (history-read.js), viewHistory, closeMessages
// (view-history.js), showQuickSwitchNote (quick-switcher.js), makeEl,
// HistoryMarks (history-marks.js), SessionChains (session-chains.js), copyText (copy-text.js).
(function () {
  'use strict';

  if (typeof document === 'undefined') return;
  const Model = window.AgentsModel;
  const ROWS = 500;
  const TICK_MS = 10000;   // the times of the running ones go on
  const TYPING_MS = 120;
  const ASK_MS = 2000;     // a workflow is not asked for more often
  const FILTERS = [['all', 'All'], ['running', 'Running'], ['failed', 'Failed']];
  const MARKS = { running: '\u25cf', silent: '\u25d0', done: '\u2713', failed: '\u2715', stopped: '\u25a0' };

  // What the page shows, or null while it is closed: { id, agents: Map, runs, aliveSince, error,
  //   key       of the agent whose conversation is there, or null
  //   run       the workflow it is narrowed to, or null
  //   awaited   the workflow that was asked for and has no agent yet }
  let on = null;
  let flow = null; // what main said of the workflow on.run: { about, askedMs, timer, isAsked, isOld }, about is null until it answered
  let request = 0, opening = false;
  let filter = 'all', query = '', found = null, finding = 0, typing = 0;
  let most = ROWS;
  let tick = 0;
  let pointerInside = false, waits = false;
  let rows = new Map(); // id -> { el, button, parts, text }
  let order = '';

  // --- What it is made of ---

  const list = makeEl('section', 'ag-list');
  list.id = 'agents-list';
  list.setAttribute('aria-label', 'Agents');
  const head = makeEl('div', 'ag-head');
  const title = makeEl('span', 'ag-title', 'Agents');
  const session = makeEl('span', 'ag-session');
  const up = makeEl('button', 'ag-btn ag-up', '\u2190 All agents');
  up.addEventListener('click', showAll);
  head.append(up, title, session);
  // The heading of the workflow it is narrowed to. It does not scroll away with the list.
  const top = makeHeading();
  top.el = makeEl('div', 'ag-top');
  top.el.append(top.button);
  const tools = makeEl('div', 'ag-tools');
  const filters = new Map(FILTERS.map(([id, label]) => {
    const button = makeEl('button', 'ag-filter', label);
    button.addEventListener('click', () => { filter = id; most = ROWS; render(true); });
    return [id, button];
  }));
  const search = makeEl('input', 'ag-search');
  search.type = 'search';
  search.placeholder = 'Search names and answers';
  search.setAttribute('aria-label', 'Search in the names and answers of the agents');
  tools.append(search, ...filters.values()); // the filters come and go: the field stays where it is
  const note = makeEl('div', 'ag-note');
  note.setAttribute('role', 'status');
  const rowsEl = makeEl('ul', 'ag-rows');
  rowsEl.setAttribute('aria-label', 'Agents of the session');
  list.append(head, top.el, tools, note, rowsEl);
  jsonlViewer_().prepend(list);

  // The task and the last answer, over the conversation.
  const texts = makeEl('div', 'ag-texts');
  texts.id = 'agents-texts';
  const box = makeEl('div', 'ag-text');
  box.id = 'agents-text';
  box.tabIndex = 0;
  box.setAttribute('role', 'region');
  box.hidden = true;
  let boxOf = null; // 'task' or 'answer' while it is open
  const openers = new Map();
  for (const [what, label] of [['task', 'Task'], ['answer', 'Last answer']]) {
    const open = makeEl('button', 'ag-btn', label);
    open.setAttribute('aria-controls', box.id);
    open.setAttribute('aria-expanded', 'false');
    open.addEventListener('click', () => { boxOf = boxOf === what ? null : what; fillBox(); });
    const copy = makeEl('button', 'ag-btn ag-copy', 'Copy');
    copy.setAttribute('aria-label', `Copy the ${label.toLowerCase()}`);
    copy.title = `Copy the ${label.toLowerCase()}`;
    copy.addEventListener('click', () => copyOne(what));
    const pair = makeEl('span', 'ag-pair');
    pair.append(open, copy);
    texts.append(pair);
    openers.set(what, open);
  }
  const overview = window.AgentsOverview.create({ onPhase: goToPhase });
  document.getElementById('jsonl-viewer-header').after(texts, box, overview.el);

  /** app.js, which names it, loads later. */
  function jsonlViewer_() { return document.getElementById('jsonl-viewer'); }

  // --- The list ---

  const NOT_FOUND = { all: 'No agent has', running: 'None of those that run has', failed: 'None of those that failed has' };
  const NOTHING = { all: 'This session has not started any agents.', running: 'No agent runs now.', failed: 'No agent failed.' };

  /** The name of a workflow opens it, and is what leads back to its overview. */
  function makeHeading() {
    const button = makeEl('button', 'ag-heading');
    button.tabIndex = -1;
    const parts = { name: makeEl('span', 'ag-name'), share: makeEl('span', 'ag-share') };
    button.append(parts.name, parts.share);
    const one = { button, parts, text: '', run: '' };
    button.addEventListener('click', () => { if (on.run === one.run) showOverview(); else narrow(one.run); });
    return one;
  }

  /** Between two phases no agent runs, but its session still has it among those that go on. */
  function shareOf(row, run) {
    const card = cardOf(run);
    return Model.shareText({ ...row, runs: row.runs || !!card, planned: row.kind === 'run' ? card?.planned : 0 });
  }

  function fillHeading(one, row, name) {
    const share = shareOf(row, row.id), isTop = one === top;
    one.run = row.id;
    const text = [name, share, row.state].join('\n');
    if (one.text === text) return;
    one.text = text;
    one.parts.name.textContent = name;
    one.parts.share.textContent = share;
    one.el.dataset.state = row.state;
    one.button.setAttribute('aria-label', `${isTop ? 'Overview of the workflow' : 'Open the workflow'} ${name}, ${share}`);
  }

  function makeRow(row) {
    const el = makeEl('li', `ag-row ag-${row.kind}`);
    el.style.setProperty('--ag-depth', Math.min(row.depth, 5));
    if (row.kind === 'run') {
      const one = makeHeading();
      el.append(one.button);
      return Object.assign(one, { el, kind: 'run' });
    }
    if (row.kind !== 'agent') {
      const name = makeEl('span', 'ag-name'), share = makeEl('span', 'ag-share');
      el.append(name, share);
      return { el, parts: { name, share }, text: '' };
    }
    const button = makeEl('button', 'ag-open');
    button.dataset.key = row.id;
    button.tabIndex = -1;
    const parts = Object.fromEntries(['mark', 'name', 'state', 'did', 'facts'].map((part) => [part, makeEl('span', `ag-${part}`)]));
    parts.mark.setAttribute('aria-hidden', 'true');
    button.append(...Object.values(parts));
    button.addEventListener('click', () => choose(row.id));
    el.append(button);
    return { el, button, parts, text: '', kind: 'agent' };
  }

  function fillRow(shown, row) {
    if (row.kind === 'run') { fillHeading(shown, row, nameOfRun(row.id)); return; }
    if (row.kind !== 'agent') {
      const share = shareOf(row, row.id.split('/')[0]);
      if (shown.text === row.name + share) return;
      shown.text = row.name + share;
      shown.parts.name.textContent = row.name;
      shown.parts.share.textContent = share;
      return;
    }
    const { agent, state } = row;
    const said = {
      mark: MARKS[state.state], name: Model.nameOf(agent), state: Model.stateText(state), did: agent.did,
      facts: [agent.run ? '' : agent.type /* the same for all of a workflow */, Model.modelText(agent.model), Model.tokensText(agent.tokens)].filter(Boolean).join(' \u00b7 '),
    };
    // Seen by the indent and the headings above, which the arrow keys pass over.
    const parent = on.agents.get(agent.parent);
    const from = parent ? `started by ${Model.nameOf(parent)}` : agent.run ? ['workflow', on.runs[agent.run]?.name, agent.phase].filter(Boolean).join(' ') : '';
    const text = JSON.stringify([state.state, said, from]);
    if (shown.text === text) return;
    shown.text = text;
    shown.el.dataset.state = state.state;
    for (const [part, el] of Object.entries(shown.parts)) if (el.textContent !== said[part]) el.textContent = said[part];
    shown.button.setAttribute('aria-label', [said.name, said.state, said.did, said.facts, from].filter(Boolean).join(', '));
    shown.button.title = [said.name, said.did, said.facts].filter(Boolean).join('\n');
  }

  function stopTick() {
    clearTimeout(tick);
    tick = 0;
  }

  /** now: the user asked for it. Otherwise no row moves away from under the pointer. */
  function render(now = false) {
    if (!on) return;
    const { rows: all, counts, shown, states, heading } = Model.rowsOf([...on.agents.values()], { ...facts(), filter, found, run: on.run });
    for (const [id, label] of FILTERS) {
      const button = filters.get(id);
      button.textContent = `${label} ${counts[id]}`;
      button.setAttribute('aria-pressed', String(filter === id));
      // A choice only while there is one: the chosen filter stays until the user leaves it.
      const had = document.activeElement === button;
      button.hidden = id === 'all' ? filter === 'all' && !counts.running && !counts.failed : !counts[id] && filter !== id;
      if (had && button.hidden) search.focus();
    }
    up.hidden = top.el.hidden = !on.run;
    title.hidden = !!on.run;
    if (heading) fillHeading(top, heading, nameOfRun(on.run));
    title.textContent = counts.all ? `${counts.all} ${counts.all === 1 ? 'agent' : 'agents'}` : 'Agents';
    const seen = all.slice(0, most);
    const text = on.error ? `${on.agents.size ? 'This list is not kept up to date' : 'The agents cannot be listed'}: ${on.error}`
      : on.isReading ? 'Reading\u2026' : on.isPart && !on.run ? 'There are more. They are still being read.'
      : shown ? '' : found && counts.all ? `${NOT_FOUND[filter]} these words in its name or answer.` : NOTHING[filter];
    if (note.textContent !== text) note.textContent = text;

    const next = seen.map((row) => row.id).join('\n') + `\n${all.length - seen.length}`;
    waits = next !== order && pointerInside && !now && rows.size > 0;
    if (waits) {
      for (const row of seen) if (rows.has(row.id)) fillRow(rows.get(row.id), row);
      // One that no longer belongs in the list stays for now too, but says what became of it.
      for (const [id, one] of rows) if (one.kind === 'agent' && states.has(id)) fillRow(one, { kind: 'agent', agent: on.agents.get(id), state: states.get(id) });
    } else {
      const kept = new Map();
      for (const row of seen) {
        const one = rows.get(row.id) || makeRow(row);
        one.el.style.setProperty('--ag-depth', Math.min(row.depth, 5));
        fillRow(one, row);
        kept.set(row.id, one);
      }
      rows = kept;
      if (next !== order) place(all.length - seen.length);
      order = next;
    }
    mark();
    const flowRuns = paintOverview();
    // One that waits is not begun again: in a busy session something is told all the time.
    if (!(counts.running || flowRuns) || document.hidden) stopTick();
    else tick ||= setTimeout(() => { tick = 0; noteFlow(); render(); }, TICK_MS); // its end may not have been told
  }

  function place(left) {
    const at = rowsEl.contains(document.activeElement) ? document.activeElement : null;
    const top = rowsEl.scrollTop;
    rowsEl.replaceChildren(...[...rows.values()].map(({ el }) => el));
    if (left) {
      const more = makeEl('button', 'ag-btn', `Show more (${left})`);
      more.addEventListener('click', () => {
        const last = [...rows.values()].at(-1)?.button;
        most += ROWS;
        render(true);
        last?.focus();
      });
      const item = makeEl('li', 'ag-more');
      item.append(more);
      rowsEl.append(item);
    }
    rowsEl.scrollTop = top;
    if (at) (at.isConnected ? at : rowsEl.querySelector('.ag-open') || search).focus({ preventScroll: true });
  }

  /** The chosen one, and the one stop for the Tab key. */
  function mark() {
    jsonlViewer.classList.toggle('no-agent', !on.key);
    const buttons = [on.run && top, ...rows.values()].map((one) => one?.button).filter(Boolean);
    const chosen = on.key ? rows.get(on.key)?.button : on.run && top.button;
    const stop = buttons.find((button) => button === document.activeElement) || chosen || buttons[0];
    for (const button of buttons) {
      if (button === chosen) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
      button.tabIndex = button === stop ? 0 : -1;
    }
  }

  list.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    const buttons = [on?.run && top.button, ...[...rows.values()].map(({ button }) => button)].filter(Boolean), at = buttons.indexOf(e.target);
    if (at < 0) return;
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    buttons[to]?.focus();
  });
  list.addEventListener('focusin', () => { if (on) mark(); });
  rowsEl.addEventListener('pointerenter', () => { pointerInside = true; });
  rowsEl.addEventListener('pointerleave', () => { pointerInside = false; if (waits) render(); });

  search.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(() => { query = search.value.trim(); most = ROWS; find(); }, TYPING_MS);
  });
  search.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !search.value) return;
    e.preventDefault(); // else it leaves the page
    e.stopPropagation();
    search.value = query = '';
    clearTimeout(typing);
    find();
  });

  /** Main looks through the answers: the page has only their first line. */
  async function find(now = true) {
    const mine = ++finding;
    if (!query) { found = null; render(now); return; }
    const keys = await window.api.agentsPageFind(query).catch(() => []);
    if (mine !== finding || !on) return;
    found = new Set(Array.isArray(keys) ? keys : []);
    render(now);
  }

  // --- One workflow ---

  const facts = () => ({ runs: on.runs, aliveSince: on.aliveSince, now: Date.now() });
  const hasRun = (run) => [...on.agents.values()].some((agent) => agent.run === run);
  /** While it runs: the numbers that its card has in the list of sessions. */
  const cardOf = (run) => (typeof stateForId === 'function' && stateForId(on.id)?.workflows?.list?.find((one) => one.id === run)) || null;
  const nameOfRun = (run) => on.runs[run]?.name || (run === on.run && flow?.about?.name) || cardOf(run)?.name || run;
  const firstAgent = () => [...rows].find(([, one]) => one.kind === 'agent')?.[0];

  /** What was looked for is not looked for in another list. */
  function clearSearch() {
    filter = 'all';
    search.value = query = '';
    clearTimeout(typing);
    finding++;
    found = null;
    most = ROWS;
  }

  /** From now on the page is that of this workflow, or of the whole session with null. */
  function setRun(run) {
    clearTimeout(flow?.timer);
    on.run = run;
    on.awaited = null;
    flow = run ? { about: null, askedMs: 0, timer: 0, isAsked: false, isOld: true } : null;
    overview.reset();
    order = '';
  }

  /** focus: the user opened it. Else the keyboard stays where it is. */
  function narrow(run, { focus = true } = {}) {
    clearSearch();
    setRun(run);
    rowsEl.scrollTop = 0;
    showOverview();
    if (focus) top.button.focus({ preventScroll: true });
    viewHistory.changed();
  }

  function showAll() {
    const { run } = on;
    clearSearch();
    setRun(null);
    render(true);
    if (!on.key) choose(firstAgent());
    const shownNow = rows.get(on.key) || rows.get(run);
    shownNow?.el.scrollIntoView({ block: 'nearest' });
    (shownNow?.button || search).focus({ preventScroll: true });
    viewHistory.changed();
  }

  /** The overview in place of the conversation, of which nothing is kept or read on. */
  function showOverview() {
    if (on.key) {
      closeJsonlDrawer();    // a file that was opened from the conversation lies over all of the right side
      on.key = null;
      historyFind.reset();
      historyAgents.start(on.id, forHistory());
      jsonlViewerBody.replaceChildren();
      jsonlViewerTitle.textContent = jsonlViewerSessionId.textContent = '';
    }
    texts.hidden = true;
    fillBox();
    render(true);
    askFlow();
  }

  /** Main says what it is for and how it ended: when it is opened, and again after something of it changed. */
  async function askFlow() {
    const mine = flow;
    // Beside a conversation nobody sees it: it is asked for when the overview comes back.
    if (!mine?.isOld || mine.isAsked || mine.timer || on.key || document.hidden) return;
    const waitMs = mine.about ? mine.askedMs + ASK_MS - Date.now() : 0;
    if (waitMs > 0) { mine.timer = setTimeout(() => { mine.timer = 0; if (flow === mine) askFlow(); }, waitMs); return; }
    Object.assign(mine, { isOld: false, isAsked: true, askedMs: Date.now() });
    const got = await window.api.agentsPageWorkflow(on.run).catch((err) => ({ error: err.message }));
    mine.isAsked = false;
    if (flow !== mine) return;
    // What cannot be read is left out; what is known of its agents is there.
    if (got.phases || !mine.about) mine.about = got.phases ? got : {};
    render();
    askFlow();
  }

  /** The one that was asked for has no agent, or main still reads. Answers whether that can change without a word of main. */
  function paintAwaited() {
    const { awaited: run, end } = on;
    const note = on.error ? '' : on.isReading ? 'Reading\u2026' : end ? 'This workflow ended without starting an agent.' : 'This workflow has not started an agent yet.';
    overview.paint({ name: end?.name || (nameOfRun(run) === run ? '' : nameOfRun(run)), note, error: end?.error });
    if (on.isReading || end) return false;
    if (!cardOf(run) && Date.now() - on.askedMs >= ASK_MS) void askAwaited(on);
    return true;
  }

  async function askAwaited(mine) {
    mine.askedMs = Date.now();
    const got = await window.api.agentsPageWorkflow(mine.awaited).catch(() => null);
    if (on !== mine || !on.awaited || !got?.status) return;
    on.end = got;
    render();
  }

  /** Writes what is different. Answers whether the workflow can still change: it runs, or nothing says how it ended. */
  function paintOverview() {
    const isShown = !on.key && !!(on.run || on.awaited);
    overview.el.hidden = !isShown;
    if (!isShown) return false;
    if (!on.run) return paintAwaited();
    const name = nameOfRun(on.run), { about } = flow;
    if (!about) { overview.paint({ name }); return true; }
    const agents = [...on.agents.values()];
    const now = Model.flowOf(agents, { run: on.run, ...facts(), about, card: cardOf(on.run) });
    overview.paint({
      name, state: now.state, mark: MARKS[now.state], words: now.text, about: about.description,
      isOver: now.state !== 'running', numbers: [Model.countsText(now.counts), window.ActiveModel?.flowTokens(now.tokens)].filter(Boolean).join(' \u00b7 '),
      phases: Model.phasesOf(agents, { run: on.run, ...facts(), named: about.phases }),
      error: about.error, result: about.result, log: about.logs?.join('\n'),
    });
    return !now.isOver;
  }

  /** Its heading comes to the top of the list. With a key the keyboard goes on to its first agent. */
  function goToPhase(id, byKey) {
    if (filter !== 'all' || found) clearSearch();
    const { rows: all } = Model.rowsOf([...on.agents.values()], { ...facts(), run: on.run });
    const phase = id.slice(on.run.length + 1);
    const first = all.findIndex((row) => row.kind === 'agent' && row.agent.run === on.run && row.agent.phase === phase);
    if (first < 0) return;
    most = Math.max(most, first + ROWS);
    render(true);
    (rows.get(id) || rows.get(all[first].id))?.el.scrollIntoView({ block: 'start' });
    if (byKey) rows.get(all[first].id)?.button.focus({ preventScroll: true });
  }

  // --- The conversation ---

  /** As history-agents.js wants them. */
  const forHistory = () => [...on.agents.values()].map((agent) => ({ ...agent, description: agent.name }));

  function choose(key) {
    const agent = on?.agents.get(key);
    if (!agent) return;
    on.key = key;
    on.awaited = on.task = null; // the user looks at something else
    mark();
    paintOverview();
    historyAgents.setList(forHistory());
    historyAgents.open({ ...agent, description: agent.name }, { first: true });
  }

  /** The conversation of this one is on screen now, by whatever way. */
  function shown(key) {
    if (!on) return;
    on.key = key;
    if (key) on.task = null;
    texts.hidden = !key;
    mark();
    paintOverview();
    rows.get(key)?.button.scrollIntoView({ block: 'nearest' });
    fillBox();
    grow();
  }

  function grow() {
    const { id, key } = on;
    historyGrow.more({
      read: (from) => window.api.agentsPageMore(key, from),
      agents: () => (on ? forHistory() : []),
      startAgain: () => { if (on?.id === id && on.key === key) choose(key); },
    });
  }

  const NONE = { task: 'Its task is not in the transcript.', answer: 'It has given no answer.' };

  async function textOf(what) {
    const got = await window.api.agentsPageTexts(on.key).catch((err) => ({ error: err.message }));
    return got.error ? { error: `It cannot be read: ${got.error}` } : { text: got[what] };
  }

  async function fillBox() {
    for (const [what, button] of openers) button.setAttribute('aria-expanded', String(boxOf === what));
    box.hidden = !boxOf || !on?.key;
    if (box.hidden) return;
    const what = boxOf, key = on.key;
    box.setAttribute('aria-label', openers.get(what).textContent);
    const { text, error } = await textOf(what);
    if (boxOf !== what || on?.key !== key) return;
    const words = error || text || NONE[what];
    if (box.textContent !== words) box.textContent = words;
  }

  async function copyOne(what) {
    const { text, error } = await textOf(what);
    if (error || !text) { historySay(error || NONE[what]); return; }
    if (await copyText(text)) historySay(what === 'task' ? 'Task copied' : 'Last answer copied');
  }

  // --- Open and close ---

  const sessionOf = (id) => sessionMap.get(id) || openSessions.get(id)?.session || { sessionId: id };

  function take(got) {
    on.error = got.error || '';
    if (got.error) return;
    on.agents = new Map(got.agents.map((agent) => [agent.key, agent]));
    on.runs = got.runs;
    on.isPart = !!got.isPart;
    on.aliveSince = got.aliveSince;
  }

  /**
   * task: the id of an agent, or of the call that started it, as session-work.js has them.
   * run: the id of a workflow, which is shown alone, with its overview.
   */
  async function open(id, { task = null, run = null } = {}) {
    if (sessionOf(id).type === 'terminal') return;
    globalThis.takeViewTurn?.(); // a session that opens late stays behind this
    const mine = ++request, before = historyScreen();
    opening = true;
    const useMarks = await HistoryMarks.load(id);
    if (mine !== request) return;
    // Last: what is told after the answer needs the page.
    const asked = window.api.agentsPageOpen(id, run, task).catch((err) => ({ error: err.message }));
    // The page of a workflow is there at once, with its name: main may have hundreds of agents to read for it.
    const got = run ? null : await asked;
    if (mine !== request) return;
    opening = false;
    if (historyScreen() !== before) { close(); return; } // the user has moved on
    enterHistory({ ...sessionOf(id), sessionId: id }, [], useMarks);
    if (on?.id !== id || on.run !== run) clearSearch();
    on = { id, agents: new Map(), runs: {}, aliveSince: null, key: null, task, run: null, awaited: null, error: '', isReading: !!run, isPart: false, askedMs: 0, end: null };
    rows = new Map();
    order = '';
    most = ROWS;
    pointerInside = waits = false;
    if (got) take(got);
    setRun(null);
    on.awaited = run;
    jsonlViewer.classList.add('with-agents');
    session.textContent = SessionChains.nameOf(sessionOf(id)) || `Session ${id.slice(0, 8)}`;
    session.title = session.textContent;
    jsonlViewerTitle.textContent = jsonlViewerSessionId.textContent = '';
    texts.hidden = true;
    box.hidden = true;
    jsonlViewerBody.replaceChildren();
    if (run) {
      showOverview();
      search.focus({ preventScroll: true });
      fillFlow(on, asked); // not waited for: the page is there, and the user may go on
      return;
    } else {
      const wanted = wantedNow();
      // The one that was asked for has to be in the list.
      if (wanted && (filter !== 'all' || found)) clearSearch();
      render(true);
      const first = wanted?.key || (task && on.isPart ? null : firstAgent());
      if (first) choose(first);
      (rows.get(first)?.button || search).focus({ preventScroll: true });
    }
    sayHidden();
  }

  /** The agent that was asked for, once it is read. */
  const wantedNow = () => (on.task ? [...on.agents.values()].find((agent) => agent.agentId === on.task || agent.toolUseId === on.task) : null);

  /** It was hidden while main read. */
  function sayHidden() { if (document.hidden) window.api.agentsPageLeave('hidden').catch(() => {}); }

  /** Main has read the agents of the workflow that is waited for. */
  async function fillFlow(mine, asked) {
    const got = await asked;
    if (on !== mine) return;
    on.isReading = false;
    take(got);
    if (hasRun(on.awaited)) setRun(on.awaited);
    showOverview();
    if (query) find(false); // typed while main read
    // Unless something was typed or pressed meanwhile.
    if (document.activeElement === search && !search.value) (on.run ? top.button : rows.get(firstAgent())?.button || search).focus({ preventScroll: true });
    sayHidden();
  }

  /** The page is left; the view may stay, for the history of a session. */
  function close() {
    stopTick();
    clearTimeout(typing);
    clearTimeout(flow?.timer);
    finding++;
    on = flow = null;
    overview.el.hidden = true;
    overview.reset();
    jsonlViewer.classList.remove('with-agents');
    jsonlViewer.classList.remove('no-agent');
    rowsEl.replaceChildren();
    rows = new Map();
    window.api.agentsPageLeave('closed').catch(() => {});
  }

  function leave() {
    request++;
    if (on || opening) close(); // main reads from the question on
    opening = false;
  }

  const isOpen = () => !!on && jsonlViewer.style.display !== 'none';

  function toggle() {
    // To what was there before it, however often it was narrowed since.
    if (isOpen()) { closeMessages(new Set(['agents'])).catch((err) => console.error('[agents] the page could not be closed', err)); return; }
    const id = jsonlViewer.style.display !== 'none' ? historySessionId : activeSessionId;
    if (id && sessionOf(id).type !== 'terminal') open(id); else showQuickSwitchNote('Open a session first: Agents shows what its agents do');
  }

  function onNews(id, news) {
    if (on?.id !== id || document.hidden || on.isReading) return;    // what is told while main reads is in its answer too
    if (news.again) { again(); return; }
    if (news.error) on.error = news.error;
    if ('aliveSince' in news) on.aliveSince = news.aliveSince;
    if (news.runs) on.runs = news.runs;
    if ('isPart' in news) on.isPart = news.isPart;
    for (const agent of news.agents || []) on.agents.set(agent.key, agent);
    for (const key of news.gone || []) on.agents.delete(key);
    if (news.agents?.length || news.gone?.length) {
      historyAgents.setList(forHistory());
      if (query) find(false);
      if (news.agents?.some((agent) => agent.key === on.key)) { grow(); if (boxOf) fillBox(); }
    }
    if (news.runs || news.gone?.length || news.agents?.some((agent) => agent.run === on.run)) noteFlow();
    render();
    chooseFirst();
  }

  function noteFlow() {
    if (!flow) return;
    flow.isOld = true;
    askFlow();
  }

  /** Something is there now that was not: the workflow that was asked for, or an agent to show. */
  function chooseFirst() {
    if (on.key || on.run) return;
    const wanted = wantedNow();
    if (on.task && on.isPart && !wanted) return; // it is still to be read
    if (!on.awaited) choose(wanted?.key || firstAgent());
    else if (hasRun(on.awaited) && !search.value) narrow(on.awaited, { focus: false }); // not while something is looked for
  }

  async function again() {
    const mine = on;
    const got = await window.api.agentsPageOpen(mine.id, mine.run || mine.awaited).catch((err) => ({ error: err.message }));
    if (on !== mine || document.hidden) return;
    take(got);
    noteFlow();
    render();
    historyAgents.setList(forHistory());
    if (query) find(false);
    if (on.key) { grow(); if (boxOf) fillBox(); }
    chooseFirst();
  }

  document.addEventListener('visibilitychange', () => {
    if (!on) return;
    stopTick();
    if (document.hidden) window.api.agentsPageLeave('hidden').catch(() => {}); else again();
  });
  // Whatever view comes next.
  new MutationObserver(() => { if (on && jsonlViewer.style.display === 'none') close(); })
    .observe(jsonlViewer_(), { attributes: true, attributeFilter: ['style'] });
  window.api.onAgentsPageNews?.(onNews);

  window.AgentsPage = {
    open, toggle, leave, isOpen, shown,
    /** The workflow it is narrowed to, or that is waited for; null for all agents of the session (view-history.js). */
    runNow: () => on?.run || on?.awaited || null,
    /** For Ctrl+F: to the search of the list when no conversation is on screen. */
    findInList() { if (!isOpen() || on.key) return false; search.focus(); return true; },
    /** Where the conversation ends now, so that it can grow from there; nothing when the page is closed. */
    endOf: async (key) => (on ? (await window.api.agentsPageMore(key, null)).end : undefined),
  };
})();
