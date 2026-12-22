// agents-page.js: "Agents" of a session: which of them run, which hang, which
// failed, what each did last and what it answered, and beside the list the
// conversation of the one that is chosen.
//
// The page is the message history (jsonl-viewer.js) with a list beside it, so
// find, copy, export and the links to files are the ones that are there. The
// conversation grows while its agent runs (history-grow.js).
//
// Main reads the transcripts (agents-page.js in the root) and says what is new
// while the page is open and its window can be seen. The names and texts come
// from transcripts: they are only ever set as text.
//
// Depends on globals: AgentsModel (agents-model.js), jsonlViewer,
// jsonlViewerBody, jsonlViewerTitle, jsonlViewerSessionId, sessionMap,
// openSessions, activeSessionId (app.js), enterHistory, historyScreen,
// historySessionId (jsonl-viewer.js), historyAgents (history-agents.js),
// historyGrow (history-grow.js), historySay (history-read.js), viewHistory
// (view-history.js), showQuickSwitchNote (quick-switcher.js), makeEl,
// HistoryMarks (history-marks.js), cleanDisplayName (utils.js), copyText (copy-text.js).
(function () {
  'use strict';

  if (typeof document === 'undefined') return;
  const Model = window.AgentsModel;
  const ROWS = 500;
  const TICK_MS = 10000;   // the times of the running ones go on
  const TYPING_MS = 120;
  const FILTERS = [['all', 'All'], ['running', 'Running'], ['failed', 'Failed']];
  const MARKS = { running: '\u25cf', silent: '\u25d0', done: '\u2713', failed: '\u2715', stopped: '\u25a0' };

  let on = null; // what the page shows: { id, agents: Map, runs, aliveSince, key, error }, or null while it is closed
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
  head.append(title, session);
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
  tools.append(...filters.values(), search);
  const note = makeEl('div', 'ag-note');
  note.setAttribute('role', 'status');
  const rowsEl = makeEl('ul', 'ag-rows');
  rowsEl.setAttribute('aria-label', 'Agents of the session');
  list.append(head, tools, note, rowsEl);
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
  document.getElementById('jsonl-viewer-header').after(texts, box);

  /** app.js, which names it, loads later. */
  function jsonlViewer_() { return document.getElementById('jsonl-viewer'); }

  // --- The list ---

  const NOT_FOUND = { all: 'No agent has', running: 'None of those that run has', failed: 'None of those that failed has' };
  const NOTHING = { all: 'This session has not started any agents.', running: 'No agent runs now.', failed: 'No agent failed.' };

  function makeRow(row) {
    const el = makeEl('li', `ag-row ag-${row.kind}`);
    el.style.setProperty('--ag-depth', Math.min(row.depth, 5));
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
    return { el, button, parts, text: '' };
  }

  function fillRow(shown, row) {
    if (row.kind !== 'agent') {
      const share = `${row.done} of ${row.count} done`;
      if (shown.text === row.name + share + row.state) return;
      shown.text = row.name + share + row.state;
      shown.parts.name.textContent = row.name;
      shown.parts.name.title = row.name;
      shown.parts.share.textContent = share;
      if (row.state) shown.el.dataset.state = row.state;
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

  /** now: the user asked for it. Otherwise no row moves away from under the pointer. */
  function render(now = false) {
    if (!on) return;
    const { rows: all, counts, shown, states } = Model.rowsOf([...on.agents.values()], { runs: on.runs, aliveSince: on.aliveSince, now: Date.now(), filter, found });
    for (const [id, label] of FILTERS) {
      const button = filters.get(id);
      button.textContent = `${label} ${counts[id]}`;
      button.setAttribute('aria-pressed', String(filter === id));
    }
    const seen = all.slice(0, most);
    const text = on.error ? `${on.agents.size ? 'This list is not kept up to date' : 'The agents cannot be listed'}: ${on.error}`
      : shown ? '' : found && counts.all ? `${NOT_FOUND[filter]} these words in its name or answer.` : NOTHING[filter];
    if (note.textContent !== text) note.textContent = text;

    const next = seen.map((row) => row.id).join('\n') + `\n${all.length - seen.length}`;
    waits = next !== order && pointerInside && !now && rows.size > 0;
    if (waits) {
      for (const row of seen) if (rows.has(row.id)) fillRow(rows.get(row.id), row);
      // One that no longer belongs in the list stays for now too, but says what became of it.
      for (const [id, one] of rows) if (one.button && states.has(id)) fillRow(one, { kind: 'agent', agent: on.agents.get(id), state: states.get(id) });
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
    clearTimeout(tick);
    if (counts.running && !document.hidden) tick = setTimeout(render, TICK_MS);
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
    if (at) (at.isConnected ? at : rowsEl.querySelector('.ag-open') || filters.get(filter)).focus({ preventScroll: true });
  }

  /** The chosen one, and the one stop for the Tab key. */
  function mark() {
    jsonlViewer.classList.toggle('no-agent', !on.key);
    const buttons = [...rows.values()].map(({ button }) => button).filter(Boolean);
    const chosen = rows.get(on.key)?.button;
    const stop = buttons.find((button) => button === document.activeElement) || chosen || buttons[0];
    for (const button of buttons) {
      if (button === chosen) button.setAttribute('aria-current', 'true'); else button.removeAttribute('aria-current');
      button.tabIndex = button === stop ? 0 : -1;
    }
  }

  rowsEl.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || !e.target.classList.contains('ag-open')) return;
    const buttons = [...rowsEl.querySelectorAll('.ag-open')], at = buttons.indexOf(e.target);
    const to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: buttons.length - 1 }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    buttons[to]?.focus();
  });
  rowsEl.addEventListener('focusin', () => { if (on) mark(); });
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

  // --- The conversation ---

  /** As history-agents.js wants them. */
  const forHistory = () => [...on.agents.values()].map((agent) => ({ ...agent, description: agent.name }));

  function choose(key) {
    const agent = on?.agents.get(key);
    if (!agent) return;
    on.key = key;
    mark();
    historyAgents.setList(forHistory());
    historyAgents.open({ ...agent, description: agent.name }, { first: true });
  }

  /** The conversation of this one is on screen now, by whatever way. */
  function shown(key) {
    if (!on) return;
    on.key = key;
    texts.hidden = !key;
    mark();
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
    on.aliveSince = got.aliveSince;
  }

  /** task: the id of an agent, or of the call that started it, as session-work.js has them. */
  async function open(id, { task = null } = {}) {
    if (sessionOf(id).type === 'terminal') return;
    const mine = ++request, before = historyScreen();
    opening = true;
    const [got, useMarks] = await Promise.all([
      window.api.agentsPageOpen(id).catch((err) => ({ error: err.message })),
      HistoryMarks.load(id),
    ]);
    if (mine !== request) return;
    opening = false;
    if (historyScreen() !== before) { close(); return; } // the user has moved on
    enterHistory({ ...sessionOf(id), sessionId: id }, [], useMarks);
    if (on?.id !== id) { filter = 'all'; search.value = query = ''; found = null; }
    on = { id, agents: new Map(), runs: {}, aliveSince: null, key: null, error: '' };
    rows = new Map();
    order = '';
    most = ROWS;
    pointerInside = waits = false;
    take(got);
    jsonlViewer.classList.add('with-agents');
    const { name, aiTitle, summary } = sessionOf(id);
    session.textContent = cleanDisplayName(name || aiTitle || summary) || `Session ${id.slice(0, 8)}`;
    session.title = session.textContent;
    jsonlViewerTitle.textContent = jsonlViewerSessionId.textContent = '';
    texts.hidden = true;
    box.hidden = true;
    jsonlViewerBody.replaceChildren();
    const asked = task && [...on.agents.values()].find((agent) => agent.agentId === task || agent.toolUseId === task);
    // The one that was asked for has to be in the list.
    if (asked && (filter !== 'all' || found)) { filter = 'all'; search.value = query = ''; found = null; }
    render(true);
    const first = asked?.key || [...rows].find(([, { button }]) => button)?.[0];
    if (first) choose(first);
    (rows.get(first)?.button || search).focus({ preventScroll: true });
    if (document.hidden) window.api.agentsPageLeave('hidden').catch(() => {}); // it was hidden meanwhile
  }

  /** The page is left; the view may stay, for the history of a session. */
  function close() {
    clearTimeout(tick);
    clearTimeout(typing);
    finding++;
    on = null;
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

  // Who goes on typing while it is read has gone on: it would take the keyboard in the middle of a word.
  document.addEventListener('keydown', (e) => {
    if (opening && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.target.matches?.('.xterm-helper-textarea')) leave();
  }, true);

  const isOpen = () => !!on && jsonlViewer.style.display !== 'none';

  function toggle() {
    if (isOpen()) { viewHistory.go(-1); return; }
    const id = jsonlViewer.style.display !== 'none' ? historySessionId : activeSessionId;
    if (id && sessionOf(id).type !== 'terminal') open(id); else showQuickSwitchNote('Open a session first: Agents shows what its agents do');
  }

  function onNews(id, news) {
    if (on?.id !== id || document.hidden) return;
    if (news.again) { again(); return; }
    if (news.error) on.error = news.error;
    if ('aliveSince' in news) on.aliveSince = news.aliveSince;
    if (news.runs) on.runs = news.runs;
    for (const agent of news.agents || []) on.agents.set(agent.key, agent);
    for (const key of news.gone || []) on.agents.delete(key);
    if (news.agents?.length || news.gone?.length) {
      historyAgents.setList(forHistory());
      if (query) find(false);
      if (news.agents?.some((agent) => agent.key === on.key)) { grow(); if (boxOf) fillBox(); }
    }
    render();
    chooseFirst();
  }

  function chooseFirst() {
    if (!on.key && on.agents.size) choose([...rows].find(([, { button }]) => button)?.[0]);
  }

  async function again() {
    const mine = on;
    const got = await window.api.agentsPageOpen(mine.id).catch((err) => ({ error: err.message }));
    if (on !== mine || document.hidden) return;
    take(got);
    render();
    historyAgents.setList(forHistory());
    if (query) find(false);
    if (on.key) { grow(); if (boxOf) fillBox(); }
    chooseFirst();
  }

  document.addEventListener('visibilitychange', () => {
    if (!on) return;
    clearTimeout(tick);
    if (document.hidden) window.api.agentsPageLeave('hidden').catch(() => {}); else again();
  });
  // Whatever view comes next.
  new MutationObserver(() => { if (on && jsonlViewer.style.display === 'none') close(); })
    .observe(jsonlViewer_(), { attributes: true, attributeFilter: ['style'] });
  window.api.onAgentsPageNews?.(onNews);

  // --- The terminal header ---

  const headerButton = makeEl('button', 'fp-toolbar-btn header-icon-btn');
  headerButton.id = 'agents-page-btn';
  headerButton.title = 'What the agents of this session do';
  headerButton.setAttribute('aria-label', 'Agents');
  headerButton.append(makeEl('span', 'header-btn-label', 'Agents'));
  headerButton.hidden = true;
  headerButton.addEventListener('click', () => { if (activeSessionId) open(activeSessionId); });
  document.getElementById('terminal-header-controls')?.append(headerButton);

  /** The header is about this session now. A terminal has no agents, and a task's log belongs to no session. */
  function showButton(id) { headerButton.hidden = !id || sessionOf(id).type === 'terminal'; }

  window.AgentsPage = {
    open, toggle, leave, isOpen, shown, showButton,
    /** Where the conversation ends now, so that it can grow from there; nothing when the page is closed. */
    endOf: async (key) => (on ? (await window.api.agentsPageMore(key, null)).end : undefined),
  };
})();
