// while-away.js: "Since you were away": for each session that did something since
// the user last looked at it, one block: how it stands, what it said last, the
// files it changed and how long it worked.
//
//   WhileAway.open()   Ctrl+Shift+S (Cmd on a Mac), the quick switcher, and the
//                      line in the status bar when the user comes back
//
// It is one more view of the panel over the window (git-graph-panel.js). Main
// knows what the sessions did (while-away.js in the root), and reads the end of a
// transcript only for a panel that is open. Nothing here runs on a clock.
//
// This page also tells main what the user has looked at: the sessions on screen
// while there is a key, a click or a move of the mouse in the window. After
// AWAY_MS without any the user was away, and what is on screen then is no longer
// taken as seen until they go on to something else or type into it.
//
// Names, questions, messages and paths come from outside: only ever set as text.
//
// Reads when called: openSessions, sessionMap, unreadByHand, clearNotifications
// (app.js), sessionAlerts (session-alerts.js), quickSwitchItems, goToSession,
// closeCoveringViews, showTerminalArea, ignoreHeldKey (quick-switcher.js), initialViewReady (app.js),
// closeOpenMenus (open-menus.js), openPanelOver, historyPanel (git-graph-panel.js),
// showStatusNote, clearStatusNote (status-note.js), reviewChanges (changed-by.js),
// openSessionFiles (session-files.js), showJsonlViewer (jsonl-viewer.js),
// showSession (terminal-manager.js), ScheduleRunText (schedule-run-text.js),
// AwayAnswer (away-answer.js), AwayGoOn (away-go-on.js), shortProjectPath (utils.js), viewHistory (view-history.js), isMac, myWindowId.

(function () {
  'use strict';

  const AWAY_MS = 10 * 60 * 1000;
  const STAYED_MS = 10 * 1000;  // so long after the last key or move the user counts as still there
  const LOOK_MS = 1000;         // what is on screen is not worked out for every key
  const TOUCHED_MS = 500;       // several sessions change at once: one new list for all of them
  const NOTE = 'while-away';
  const FILES_NAMED = 3;

  // --- Words ---

  const ORDER = ['waits', 'failed', 'done', 'works'];
  const groupOf = (state) => (state === 'ended' ? 'done' : state); // one that ended by itself, as it should, is done too

  /** Those that wait first, the one that waits longest on top; then failed, done, still working, the latest first. */
  function sortAway(rows) {
    const rank = (row) => ORDER.indexOf(groupOf(row.state));
    return [...rows].sort((a, b) => rank(a) - rank(b) || (a.state === 'waits' ? a.at - b.at : b.at - a.at));
  }

  const VERBS = { done: ['finished', 'finished'], waits: ['waits', 'wait'], failed: ['failed', 'failed'], works: ['still works', 'still work'] };

  /** "4 sessions finished, 1 waits" */
  function countAway(rows, order = ['done', 'waits', 'failed', 'works']) {
    return order.map((group) => [group, rows.filter((row) => groupOf(row.state) === group).length]).filter(([, n]) => n)
      .map(([group, n], i) => `${n} ${i ? '' : n === 1 ? 'session ' : 'sessions '}${VERBS[group][n === 1 ? 0 : 1]}`).join(', ');
  }

  function lasted(ms) {
    if (ms < 60000) return `${Math.max(1, Math.round(ms / 1000))} s`;
    const minutes = Math.round(ms / 60000);
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
  }

  /** How a session stands, { state, took }. timeOf(ms): a time as the app writes it. */
  function describeAway(row, nowMs, timeOf) {
    const at = timeOf(row.at);
    const took = row.workedMs >= 1000 ? `worked ${lasted(row.workedMs)}` : '';
    if (row.state === 'waits') return { state: `Waits for your answer since ${at}`, took };
    if (row.state === 'works') return { state: 'Still working', took: `for ${lasted(nowMs - row.at)}` };
    if (row.state === 'failed' && !row.exit) return { state: `Stopped by an error ${at}`, took }; // what Claude Code said of it stands below
    if (row.state === 'failed') return { state: `Failed ${at}, ${row.exit.signal ? `signal ${row.exit.signal}` : `exit code ${row.exit.code}`}`, took };
    return { state: `${row.state === 'ended' ? 'Ended' : 'Done'} ${at}`, took };
  }

  /** "3 files changed: a.js, b.js, c.js" */
  function filesAway(files) {
    const names = files.slice(0, FILES_NAMED).map((file) => file.path.split(/[\\/]/).pop());
    const more = files.length - names.length;
    return `${files.length} ${files.length === 1 ? 'file' : 'files'} changed: ${names.join(', ')}${more ? ` and ${more} more` : ''}`;
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { sortAway, countAway, describeAway, filesAway, createPresence, AWAY_MS, STAYED_MS, LOOK_MS };

  // --- What the user has looked at ---

  /**
   * onScreen()       the sessions the user sees in this window now
   * seen(ids, at)    they were in front of the user then
   * back()           the user is here again after AWAY_MS
   * paused()         the panel lies over the sessions: what was on screen before stays as it is
   * isReady()        the page has its sessions. A window gets the keyboard sooner: what came on screen after that was taken as looked at
   */
  function createPresence({ onScreen, seen, back, paused, hasFocus, isReady = () => true, now = () => Date.now(), later = (fn, ms) => setTimeout(fn, ms) }) {
    let front = [];
    let lastHere = -Infinity; // a start is a return: what finished without the app is not seen because its window comes up in front
    let lookedAt = -Infinity;
    let timer = null;     // a key or a click can bring another session on screen: looked at once more after it
    let heldSince = null; // the user came back then, and what was on screen is not seen yet

    const tell = (ids, at) => { if (ids.length) seen(ids, at); };
    const same = (ids) => ids.length === front.length && ids.every((id) => front.includes(id));
    const stayed = (at) => Math.min(at, lastHere + STAYED_MS);

    function look(at, release) {
      lookedAt = at;
      const ids = onScreen();
      if (!release && same(ids)) return;
      tell(front, stayed(at));
      tell(ids, at);
      front = ids;
      heldSince = null;
    }

    function lookAgain() {
      timer ??= later(() => {
        timer = null;
        if (hasFocus() && !paused()) look(now(), false);
      }, LOOK_MS);
    }

    return {
      /** A key, a click, a move, or the window got the keyboard. typed: into a session. */
      here({ typed = false, focus = false } = {}) {
        if (!hasFocus() || !isReady()) return;
        const at = now();
        const wasAway = at - lastHere > AWAY_MS;
        const release = typed && heldSince !== null;
        const isPaused = paused();
        if (wasAway && !isPaused) {
          if (heldSince === null) tell(front, stayed(at));
          front = onScreen();
          lookedAt = heldSince = at;
          back();
        } else if (!isPaused && (focus || release || Math.abs(at - lookedAt) >= LOOK_MS)) look(at, release);
        lastHere = at;
        if (!isPaused) lookAgain();
      },
      /** The keyboard went to another program or window. */
      left() {
        if (paused()) return;
        const at = now();
        // Windows can give the keyboard to a window for a moment only.
        if (heldSince === null || at - heldSince > STAYED_MS) tell(front, stayed(at));
        else lastHere = -Infinity; // and the next one that has it is where the user comes back to
        front = [];
        heldSince = null;
      },
      /** The panel opens. What the user came back to stays news. */
      opens() { if (heldSince === null) tell(front, now()); },
      settled() { heldSince = null; },
    };
  }

  if (typeof document === 'undefined') return;

  let panel = null; // of git-graph-panel.js
  let view = null;
  const isOpen = () => !!panel && historyPanel === panel;

  let isReady = false;
  const presence = createPresence({
    isReady: () => isReady,
    onScreen: () => [...openSessions.keys()].filter((id) => window.sessionAlerts.isSeen(id)),
    seen: (ids, at) => window.api.awaySeen(ids, at),
    back: offer, paused: isOpen, hasFocus: () => document.hasFocus(),
  });

  /** The user is back: one line, when something finished or waits that no window has told of. */
  async function offer() {
    const news = (await window.api.awayBack().catch(() => [])).filter((row) => !window.sessionAlerts.staysQuiet(row.sessionId));
    if (!news.length || isOpen()) return;
    showStatusNote({ key: NOTE, text: countAway(news), action: { label: 'Show', run: open } });
  }

  // Not before app.js, whose variables this needs.
  document.addEventListener('DOMContentLoaded', () => {
    const here = () => presence.here();
    for (const type of ['pointermove', 'pointerdown', 'wheel']) window.addEventListener(type, here, { capture: true, passive: true });
    window.addEventListener('keydown', (e) => presence.here({
      typed: !e.ctrlKey && !e.metaKey && !e.altKey && !!e.target.classList?.contains('xterm-helper-textarea'),
    }), true);
    window.addEventListener('focus', () => presence.here({ focus: true }));
    // The sessions that were here last time are there, or could not be had. Before, nobody knows either which ones are muted.
    const ready = () => { isReady = true; presence.here({ focus: true }); };
    initialViewReady.then(ready, ready);
    window.addEventListener('blur', () => { if (!document.hasFocus()) presence.left(); }); // not when a preview in the page takes it
  });
  window.api.onAwayNoteOver(() => clearStatusNote(NOTE));
  window.api.onAwayMarked((ids) => {
    for (const id of ids) if (!unreadByHand.has(id)) clearNotifications(id);
  });
  window.api.onSessionSignals(() => { if (isOpen()) view.touched(); });

  // --- The panel ---

  const el = makeEl; // utils.js

  function timeOf(ms) {
    const isToday = new Date(ms).toDateString() === new Date().toDateString();
    return isToday ? ScheduleRunText.clockTime(new Date(ms)) : ScheduleRunText.runTime(ms, Date.now());
  }

  function createView() {
    const root = el('div', 'wa-view');
    const bar = el('div', 'wa-bar');
    const count = el('span', 'wa-count', 'Looking\u2026');
    count.setAttribute('role', 'status');
    const markButton = el('button', 'gg-btn', 'Mark all as seen');
    markButton.hidden = true;
    const goOn = AwayGoOn.create({ items: () => [...items.values()], sent: () => { for (const item of items.values()) fillState(item); sayCount(); }, rest: () => root.closest('.gg-panel').focus() });
    bar.append(count, goOn.button, markButton);
    const list = el('ul', 'wa-list');
    root.append(bar, list);

    // The order is made when the panel opens. A session that goes on meanwhile changes its
    // block where it is, and a new one comes last: nothing moves away under the pointer.
    const items = new Map(); // session id -> { row, node, parts, key, name }
    let listedAt = 0;
    let gone = false, loading = false, again = false, stale = false, timer = 0;

    async function load() {
      if (document.hidden) { stale = true; return; }
      if (loading) { again = true; return; }
      loading = true;
      stale = again = false;
      const at = Date.now();
      try {
        const rows = await window.api.awayList();
        if (gone) return;
        listedAt = at;
        draw(rows);
      } catch (err) {
        console.warn('[while-away]', err);
        if (!gone) count.textContent = 'What the sessions did cannot be read now.';
      } finally {
        loading = false;
        if (again && !gone) load();
      }
    }

    function draw(rows) {
      const known = quickSwitchItems();
      const fresh = [];
      for (const row of sortAway(rows)) {
        // It can have got another id since (/clear, a plan accepted).
        const was = [row.sessionId, ...row.priorIds].find((id) => items.has(id));
        let item = items.get(was);
        if (!item) {
          item = makeItem();
          list.append(item.node);
        } else items.delete(was);
        items.set(row.sessionId, item);
        const key = `${row.state} ${row.at}`;
        item.row = row;
        fillHead(item, known.find(({ session }) => session.sessionId === row.sessionId));
        if (item.key !== key) { item.key = key; item.toldWith = ''; fresh.push(item); }
      }
      sayCount();
      read(fresh);
    }

    function sayCount(empty = 'No session did anything since you last looked at it.') {
      markButton.hidden = !items.size;
      const all = [...items.values()];
      count.textContent = [countAway(all.filter((item) => !item.toldWith).map((item) => item.row), ['waits', 'failed', 'done', 'works']), AwayGoOn.toldText(all)].filter(Boolean).join(' \u00b7 ') || empty;
      goOn.paint();
    }

    function makeItem() {
      const node = el('li', 'wa-item');
      const parts = {
        open: el('button', 'wa-open'), name: el('span', 'wa-name'), state: el('span', 'wa-state'), where: el('div', 'wa-where'), tasks: el('div', 'wa-where'),
        line: el('div', 'wa-line'), question: el('div', 'wa-question'), text: el('div', 'wa-text'), files: el('button', 'wa-files'),
      };
      const item = { node, parts, row: null, key: '', name: '', toldWith: '', files: [] };
      parts.open.append(parts.name, parts.state);
      parts.files.hidden = true;
      let row = null;    // as it was when its answer was read: it can go on meanwhile
      const answer = AwayAnswer.create({
        short: parts.text, opened: () => readHere(row),
        read: () => { row = item.row; return window.api.awayAnswer(row.sessionId, row.since); },
      });
      item.answer = answer;
      parts.line.append(parts.where, answer.button);
      parts.open.addEventListener('click', () => go(item));
      parts.files.addEventListener('click', () => showFiles(item));
      node.append(parts.open, parts.line, parts.tasks, parts.question, parts.text, answer.whole, parts.files);
      return item;
    }

    /** Told to go on, it says so until it does something new. */
    function fillState({ row, parts, toldWith }, state = describeAway(row, Date.now(), timeOf).state) {
      parts.state.textContent = toldWith ? `${state} \u00b7 \u201c${toldWith}\u201d goes to it` : state;
    }

    function fillHead(item, known) {
      const { row, parts, node } = item;
      const { state, took } = describeAway(row, Date.now(), timeOf);
      item.name = known?.name || 'New session';
      node.className = `wa-item is-${groupOf(row.state)}`;
      parts.name.textContent = item.name;
      fillState(item, state);
      const place = known ? [known.project, known.folder] : [row.projectPath && shortProjectPath(row.projectPath)];
      parts.where.textContent = [took, ...place, row.windowId != null && row.windowId !== myWindowId ? 'Other window' : ''].filter(Boolean).join(' \u00b7 ');
      parts.tasks.textContent = window.TaskList?.lineOf(row.sessionId) || '';
      if (row.state !== 'waits') parts.question.textContent = '';
    }

    /** The whole of what a session that is done said was in front of the user: that is read. Its block stays until the panel closes. */
    function readHere(row) {
      if (groupOf(row.state) === 'done') window.api.awayMark([row.sessionId], row.at);
    }

    /** What they asked and said, and their files. All at once, so that the blocks move once. */
    async function read(fresh) {
      if (!fresh.length) return;
      const keys = fresh.map((item) => item.key);
      const [questions, ...said] = await Promise.all([
        fresh.some((item) => item.row.state === 'waits') ? window.api.getWaitingQuestions().catch(() => []) : [],
        ...fresh.map((item) => window.api.awayRead(item.row.sessionId, item.row.since).catch(() => null)),
      ]);
      if (gone) return;
      fresh.forEach((item, i) => {
        if (item.key !== keys[i]) return; // it has gone on, and is read again
        const { parts, row } = item;
        if (row.state === 'waits') {
          const asked = questions.find((one) => one.sessionId === row.sessionId)?.text.replace(/\n\s*\n/g, '\n'); // the empty lines cost room
          parts.question.textContent = asked || 'Its question cannot be read from here: open the session.';
        }
        const { text = '', more = false, files = [], error } = said[i] || {};
        parts.text.textContent = error ? `What it said cannot be read: ${error}` : text;
        item.answer.offer(more && !error, item.name);
        item.files = files;
        parts.files.hidden = !files.length;
        if (!files.length) return;
        parts.files.textContent = filesAway(files);
        parts.files.title = files.slice(0, 10).map((file) => file.path).join('\n') + (files.length > 10 ? `\nand ${files.length - 10} more` : '');
        parts.files.setAttribute('aria-label', `${item.name}: ${filesAway(files)}. Show the changes.`);
      });
    }

    async function go({ row }) {
      const { sessionId: id } = row;
      const session = sessionMap.get(id) || { sessionId: id, projectPath: row.projectPath };
      window.api.awaySeen([id], Date.now());
      ignoreHeldKey(); // the Enter may still be down, and the session's terminal is next
      panel.close({ focus: false });
      if (!row.exit && row.state !== 'ended') { await goToSession({ session, running: true }); return; }
      // Nothing is started again from here: what is left of it on screen, or its messages.
      if (openSessions.get(id)?.closed) await viewHistory.during(() => { showTerminalArea(id); showSession(id); });
      else await showJsonlViewer(session);
    }

    async function showFiles({ row, files, parts }) {
      if (parts.files.disabled) return;
      ignoreHeldKey();
      parts.files.setAttribute('aria-busy', 'true');
      const place = await window.api.sessionReviewPlace(row.sessionId, files.map((file) => file.path)).catch(() => null);
      parts.files.removeAttribute('aria-busy');
      if (gone) return;
      // Outside a project there is no Changes view: then the list of its files.
      if (place && !place.error) reviewChanges({ ...place, sessionId: row.sessionId, paths: place.inside });
      else openSessionFiles(row.sessionId);
    }

    markButton.addEventListener('click', () => {
      window.api.awayMark([...items.keys()], listedAt);
      presence.settled();
      items.clear();
      list.replaceChildren();
      sayCount('All sessions are marked as seen.');
      root.closest('.gg-panel').focus();
    });

    function onKey(e) {
      if (AppKeys.actionOf(e) === 'away') {
        e.preventDefault();
        if (!e.repeat) panel.close();
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        const all = [...list.children];
        if (!all.length) return;
        e.preventDefault();
        const at = all.indexOf(document.activeElement.closest('.wa-item'));
        const to = at < 0 ? 0 : Math.max(0, Math.min(all.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)));
        all[to].querySelector('.wa-open').focus({ preventScroll: true });
        all[to].scrollIntoView({ block: 'nearest' });
        all[to].querySelector('.wa-open').scrollIntoView({ block: 'nearest' }); // a block with its whole answer can be higher than the list
      }
    }

    const visible = () => { if (!document.hidden && stale) load(); };

    return {
      mount(body) {
        body.append(root);
        body.closest('.gg-panel').addEventListener('keydown', onKey);
        document.addEventListener('visibilitychange', visible);
        load();
      },
      focus() { if (!root.contains(document.activeElement)) root.closest('.gg-panel').focus(); },
      destroy() {
        gone = true;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', visible);
      },
      touched() {
        if (timer) return;
        timer = setTimeout(() => { timer = 0; load(); }, TOUCHED_MS);
      },
    };
  }

  function open() {
    if (isOpen()) return;
    presence.opens();
    clearStatusNote(NOTE);
    closeOpenMenus();
    closeCoveringViews({ focus: false });
    openPanelOver({ sessionId: null, title: 'Since you were away', view: () => (view = createView()) });
    panel = historyPanel;
  }

  window.WhileAway = { open, isOpen };
})();
