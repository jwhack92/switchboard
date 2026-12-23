// attempts-compare.js: the page that compares the attempts at one task: a column for
// each with what it does now, how long it worked, what it used and changed and what it
// said last; below them the files, and for one file the diffs beside each other.
//
//   AttemptsCompare.open(taskId)   from the group in the list, the note after a start, and
//                                  the quick switcher
//
// It is one more view of the panel over the window (git-graph-panel.js). Main reads the
// worktrees and the transcripts (../session-attempts.js) when the page opens, when a
// session of it has stopped working, and with "Read again". Nothing polls, and with the
// window hidden nothing is read.
//
// Names, answers, paths and diffs come from outside: only ever set as text.
//
// Depends on globals when it is called: makeEl, pathBasename, Attempts (attempts.js),
// openPanelOver, historyPanel (git-graph-panel.js), gitGraphDiffLines (git-graph-render.js),
// formatTokens (token-stats-view.js), stateForSession, SessionState (signals-client.js),
// goToSession, closeCoveringViews, ignoreHeldKey (quick-switcher.js), launchInView
// (switcher-actions.js), launchTerminalSession, resolveDefaultSessionOptions (dialogs.js),
// launchNewSession (app.js), isSessionRunning (sidebar.js), closeOpenMenus (open-menus.js), TaskList (task-list.js).
(function () {
  'use strict';

  const FILES_SHOWN = 300;
  const SETTLE_MS = 800; // the last files are written as a turn ends, and signals come in groups

  const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

  /** '12 min', '1 h 5 min'. Null: not known. */
  function workedText(ms) {
    if (ms === null || ms === undefined) return 'not known';
    if (!ms) return 'none yet';
    if (ms < 1000) return 'less than 1 s';
    if (ms < 60000) return `${Math.round(ms / 1000)} s`;
    const minutes = Math.round(ms / 60000);
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ''}`;
  }

  /** What one attempt did to a file, in a few letters and for the ear: { text, plus, minus, spoken }. */
  function changeOf(file) {
    if (!file) return { text: '–', spoken: 'not changed' };
    const word = { untracked: 'new', added: 'new', deleted: 'deleted', renamed: 'renamed', conflicted: 'conflict' }[file.status] || '';
    const plus = file.insertions ? `+${file.insertions}` : '';
    const minus = file.deletions ? `−${file.deletions}` : '';
    const spoken = [word || 'changed', file.binary && 'binary', file.insertions && `${file.insertions} added`, file.deletions && `${file.deletions} removed`].filter(Boolean).join(', ');
    return { text: file.binary ? `${word ? `${word}, ` : ''}binary` : word || (plus || minus ? '' : 'changed'), plus, minus, spoken };
  }

  /**
   * Every file that one of them changed: [{ path, by: [the file of each attempt, or null] }]. Those that
   * more of them changed come first: they are what there is to compare. lists: the files of each, in order.
   */
  function filesTogether(lists) {
    const rows = new Map();
    lists.forEach((files, i) => {
      for (const file of files || []) {
        if (!rows.has(file.path)) rows.set(file.path, { path: file.path, by: lists.map(() => null) });
        rows.get(file.path).by[i] = file;
      }
    });
    const n = (row) => row.by.filter(Boolean).length;
    return [...rows.values()].sort((a, b) => n(b) - n(a) || (a.path < b.path ? -1 : 1));
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { workedText, changeOf, filesTogether };
  if (typeof window === 'undefined') return;

  const el = makeEl;
  let panel = null; // of git-graph-panel.js
  let view = null;
  const isOpen = () => !!panel && historyPanel === panel;

  function button(className, text, name, onClick) {
    const btn = el('button', className, text);
    btn.type = 'button';
    btn.setAttribute('aria-label', name);
    btn.onclick = onClick;
    return btn;
  }

  function createView(id) {
    const root = el('div', 'at-view');
    const bar = el('div', 'at-bar');
    const about = el('span', 'at-about');
    about.setAttribute('role', 'status');
    const again = button('gg-btn', 'Read again', 'Read the attempts again', () => { for (const column of columns) read(column); });
    bar.append(about, again);
    const heads = el('div', 'at-columns');
    const filesTitle = el('h4', 'at-title', 'Files');
    const files = el('div', 'at-files');
    files.setAttribute('role', 'group');
    files.setAttribute('aria-label', 'Files that an attempt changed');
    const diffTitle = el('h4', 'at-title');
    const diffs = el('div', 'at-columns at-diffs');
    root.append(bar, heads, filesTitle, files, diffTitle, diffs);
    diffTitle.hidden = true;

    let columns = []; // { attempt, node, parts, facts, state, request, stale, reading }
    let chosen = null; // the path whose diffs are shown
    let diffRequest = 0;
    let gone = false;
    let timer = 0;

    // --- The columns ---

    function makeColumn(attempt) {
      const node = el('section', 'at-column');
      const name = Attempts.labelOf(attempt);
      node.setAttribute('aria-label', name);
      const parts = Object.fromEntries(['state', 'worked', 'tokens', 'commits', 'files'].map((key) => [key, el('dd')]));
      const list = el('dl', 'at-facts');
      for (const [key, label] of [['state', 'Now'], ['worked', 'Worked'], ['tokens', 'Tokens'], ['commits', 'Commits'], ['files', 'Files']]) {
        const line = el('div');
        line.append(el('dt', '', label), parts[key]);
        list.append(line);
      }
      parts.worked.title = 'From each message to the last thing done for it';
      parts.tokens.title = 'Weighted by what they cost';
      parts.said = el('div', 'at-said');
      parts.said.tabIndex = 0; // it scrolls
      parts.said.setAttribute('role', 'region');
      parts.said.setAttribute('aria-label', `Last answer of attempt ${attempt.n}`);
      parts.open = button('at-btn', 'Open session', `Open the session of attempt ${attempt.n}`, () => openSessionOf(attempt));
      parts.keep = button('at-btn at-keep', 'Keep this one…', `Keep attempt ${attempt.n}`, () => keep(attempt));
      const actions = el('div', 'at-actions');
      actions.append(parts.open,
        button('at-btn', 'Terminal', `Open a terminal in the folder of attempt ${attempt.n}`, () => leave(() => launchTerminalSession({ projectPath: attempt.folder }))),
        parts.keep);
      const head = el('div', 'at-head');
      head.append(el('h4', 'at-name', `Attempt ${attempt.n}`), el('span', 'at-how', Attempts.howText(attempt) || 'as the settings say'));
      const branch = el('div', 'at-branch mono', attempt.branch);
      branch.title = attempt.tree;
      node.append(head, branch, list, parts.said, actions);
      return { attempt, node, parts, facts: null, state: '', request: 0, stale: true };
    }

    const stateOf = (session) => (session ? stateForSession(session).state : 'none');

    function paintState(column) {
      const session = Attempts.sessionOf(column.attempt);
      const state = stateOf(session);
      const { parts } = column;
      parts.state.textContent = Attempts.nowText(session);
      parts.state.dataset.state = state;
      const tasks = session && window.TaskList?.lineOf(session.sessionId);
      if (tasks) parts.state.append(el('div', 'at-tasks', tasks));
      parts.open.textContent = session ? 'Open session' : 'Start a session';
      parts.open.setAttribute('aria-label', session ? `Open the session of attempt ${column.attempt.n}` : `Start a session in the folder of attempt ${column.attempt.n}`);
      return state;
    }

    function paintFacts({ facts, parts }) {
      if (!facts) return;
      const { files: list, fileCount, filesCut, newUnknown, insertions, deletions, commits, open, error } = facts;
      const known = (value, text) => (value === null || value === undefined ? 'not known' : text(value));
      parts.worked.textContent = workedText(facts.workedMs === 0 && facts.text ? 1 : facts.workedMs);
      parts.tokens.textContent = known(facts.tokens, (n) => (n ? formatTokens(n) : facts.text ? 'not counted yet' : '0'));
      parts.commits.textContent = known(commits, String);
      parts.files.replaceChildren(list ? `${fileCount}${newUnknown ? ', new files not known' : filesCut ? ' or more' : ''}` : 'not known');
      if (insertions) parts.files.append(' ', el('span', 'gg-plus', `+${insertions}`));
      if (deletions) parts.files.append(' ', el('span', 'gg-minus', `−${deletions}`));
      parts.files.append(el('div', open ? 'at-open' : 'at-tasks', open ? `${open} not committed` : open === 0 && fileCount ? 'all committed' : '\u00a0')); // always a line, so that the answers begin side by side
      parts.said.classList.toggle('is-none', !facts.text);
      parts.said.textContent = facts.text || (error ? `Git could not read its folder: ${error}` : 'It has not said anything yet.');
    }

    async function read(column) {
      if (document.hidden) { column.stale = true; return; }
      column.stale = false;
      column.reading = true;
      const request = ++column.request;
      column.node.setAttribute('aria-busy', 'true');
      const facts = await Attempts.ask('look', id, column.attempt.n);
      if (gone || request !== column.request) return;
      column.reading = false;
      column.node.removeAttribute('aria-busy');
      column.facts = facts.ok ? facts : { text: '', workedMs: null, tokens: null, commits: null, open: null, error: facts.error };
      paintFacts(column);
      if (columns.some((one) => !one.facts || one.reading)) return; // the list of files comes once for all of them, and with it the diffs
      paintFiles();
    }

    // --- The files ---

    function paintFiles() {
      const rows = filesTogether(columns.map(({ facts }) => facts.files));
      const at = document.activeElement?.closest?.('.at-file')?.dataset.path;
      filesTitle.textContent = rows.length ? `Files (${rows.length})` : 'Files';
      const shown = rows.slice(0, FILES_SHOWN);
      const head = el('div', 'at-file at-file-head');
      head.setAttribute('aria-hidden', 'true'); // each line says it itself
      head.append(el('span'), ...columns.map(({ attempt }) => el('span', '', `Attempt ${attempt.n}`)));
      files.replaceChildren(...rows.length ? [head] : [], ...shown.map((row) => {
        const line = el('button', 'at-file');
        line.type = 'button';
        line.dataset.path = row.path;
        const name = el('span', 'at-path mono', row.path);
        name.title = row.path;
        line.append(name);
        const spoken = row.by.map((file, i) => {
          const { text, plus, minus, spoken: words } = changeOf(file);
          const cell = el('span', file ? 'at-cell' : 'at-cell is-none', text);
          if (plus) cell.append(text ? ' ' : '', el('span', 'gg-plus', plus));
          if (minus) cell.append(' ', el('span', 'gg-minus', minus));
          line.append(cell);
          return `attempt ${columns[i].attempt.n} ${words}`;
        });
        line.setAttribute('aria-label', `${row.path}: ${spoken.join('; ')}`);
        line.onclick = () => choose(row);
        return line;
      }));
      if (!rows.length) files.append(el('div', 'at-none', columns.some(({ facts }) => facts.error || facts.newUnknown) ? 'No changed file is known.' : 'None of them has changed a file yet.'));
      if (rows.length > shown.length) files.append(el('div', 'at-none', `${rows.length - shown.length} more files are not listed here.`));
      if (at) [...files.children].find((line) => line.dataset.path === at)?.focus({ preventScroll: true });
      const row = rows.find((one) => one.path === chosen) || rows[0];
      if (row) choose(row, { quiet: row.path === chosen });
      else { chosen = null; diffRequest += 1; diffTitle.hidden = true; diffs.replaceChildren(); }
    }

    /** quiet: the diffs on screen are older ones of this file, and stay until the new ones are there. */
    async function choose(row, { quiet = false } = {}) {
      chosen = row.path;
      for (const line of files.children) {
        if (!line.dataset.path) continue;
        line.classList.toggle('is-chosen', line.dataset.path === chosen);
        line.setAttribute('aria-pressed', String(line.dataset.path === chosen));
      }
      diffTitle.hidden = false;
      diffTitle.textContent = row.path;
      const request = ++diffRequest;
      if (!quiet) diffs.replaceChildren(...columns.map(({ attempt }, i) => diffColumn(attempt, row.by[i] ? 'Reading…' : 'Not changed in this attempt.')));
      const answers = await Promise.all(columns.map(({ attempt }, i) => row.by[i] && Attempts.ask('diff', id, attempt.n, { path: row.path, oldPath: row.by[i].oldPath })));
      if (gone || request !== diffRequest) return;
      // The user can be in the middle of one, with the keyboard in it.
      const places = quiet ? [...diffs.children].map((node) => ({ name: node.dataset.name, top: node.scrollTop, left: node.scrollLeft, focused: node === document.activeElement })) : [];
      diffs.replaceChildren(...columns.map(({ attempt }, i) => {
        const answer = answers[i];
        if (!answer) return diffColumn(attempt, 'Not changed in this attempt.');
        if (!answer.ok) return diffColumn(attempt, `This diff could not be read: ${answer.error}`);
        if (!answer.diff || /^Binary files /m.test(answer.diff.slice(0, 2000))) return diffColumn(attempt, 'There is no text to compare.');
        return diffColumn(attempt, '', answer);
      }));
      for (const { name, top, left, focused } of places) {
        const node = [...diffs.children].find((one) => one.dataset.name === name);
        if (!node) continue;
        if (focused) node.focus({ preventScroll: true });
        node.scrollTop = top;
        node.scrollLeft = left;
      }
    }

    function diffColumn(attempt, text, answer) {
      const node = el('div', 'at-diff');
      node.dataset.name = String(attempt.n);
      node.tabIndex = 0; // it scrolls
      node.setAttribute('role', 'region');
      node.setAttribute('aria-label', `Changes of attempt ${attempt.n}`);
      node.append(el('div', 'at-diff-name', `Attempt ${attempt.n}`));
      if (text) { node.append(el('div', 'at-none', text)); return node; }
      const lines = el('div', 'gg-lines');
      // The head names the file twice and two hashes; what is new or renamed stands in the list.
      for (const { kind, text: line } of gitGraphDiffLines(answer.diff)) if (kind !== 'header') lines.append(el('div', `gg-line${kind ? ` gg-line-${kind}` : ''}`, line || ' '));
      node.append(lines.childElementCount ? lines : el('div', 'at-none', 'Only its name or its mode is another.'));
      if (answer.truncated) node.append(el('div', 'gg-hint', 'This diff is too large to show in full.'));
      return node;
    }

    // --- What can be done ---

    /** On to a session or a terminal: the panel closes, and the keyboard goes there. */
    function leave(go) {
      ignoreHeldKey(); // the Enter may still be down
      panel.close({ focus: false });
      return launchInView(go);
    }

    function openSessionOf(attempt) {
      const session = Attempts.sessionOf(attempt);
      if (session) {
        ignoreHeldKey();
        panel.close({ focus: false });
        return goToSession({ session, running: false });
      }
      return leave(async () => {
        const target = { projectPath: attempt.folder };
        const options = await resolveDefaultSessionOptions(target);
        delete options.worktree; // it is in one
        delete options.worktreeName;
        if (attempt.model) options.model = attempt.model;
        if (attempt.effort) options.effort = attempt.effort;
        await launchNewSession(target, options, { name: Attempts.sessionName(Attempts.byId(id)?.name || 'Task', attempt.n) });
      });
    }

    async function keep(attempt) {
      if (!await Attempts.keep(id, attempt.n) || gone) return;
      // On to the one that was chosen, unless its program has ended: nothing is started for that.
      const session = Attempts.sessionOf(attempt);
      if (session && isSessionRunning(session.sessionId)) openSessionOf(attempt); else panel.close();
    }

    // --- Changes ---

    /** main's list changed: a worktree can be gone, or all of it. */
    function changed() {
      const task = Attempts.byId(id);
      if (!task) {
        about.textContent = 'These attempts do not stand together any more.';
        for (const btn of [again, ...columns.map(({ parts }) => parts.keep)]) btn.hidden = true; // main has nothing to say of them
        return;
      }
      if (task.attempts.map(({ n }) => n).join() === columns.map(({ attempt }) => attempt.n).join()) return;
      columns = task.attempts.map((attempt) => columns.find((one) => one.attempt.n === attempt.n) || makeColumn(attempt));
      root.style.setProperty('--attempts', String(columns.length));
      heads.replaceChildren(...columns.map(({ node }) => node));
      about.textContent = `${plural(columns.length, 'attempt')}, each on a branch of its own`;
      for (const column of columns) column.state = paintState(column);
      if (columns.every(({ facts }) => facts)) paintFiles();
      for (const column of columns) if (!column.facts) read(column);
    }

    /** Takes note of what it does now. Answers whether it has come to rest: then there is something new to read. */
    function cameToRest(column, state) {
      const was = column.state;
      column.state = state;
      return was !== state && !['running', 'long'].includes(state);
    }

    function touched() {
      if (document.hidden) {
        // Only noted, and read when the window is seen again.
        for (const column of columns) if (cameToRest(column, stateOf(Attempts.sessionOf(column.attempt)))) column.stale = true;
        return;
      }
      if (timer) return;
      timer = setTimeout(() => {
        timer = 0;
        for (const column of columns) if (cameToRest(column, paintState(column))) read(column);
      }, SETTLE_MS);
    }

    function visible() {
      if (document.hidden) return;
      for (const column of columns) if (column.stale) read(column);
      touched();
    }

    function onKey(e) {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      const line = document.activeElement.closest('.at-file');
      if (!line || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      e.preventDefault();
      const next = e.key === 'ArrowDown' ? line.nextElementSibling : line.previousElementSibling;
      if (next?.dataset.path) next.focus();
    }
    files.addEventListener('keydown', onKey);

    return {
      mount(body) {
        body.append(root);
        document.addEventListener('visibilitychange', visible);
        changed();
      },
      focus() { if (!root.contains(document.activeElement)) root.closest('.gg-panel').focus(); },
      destroy() {
        gone = true;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', visible);
      },
      touched, changed,
    };
  }

  function open(id) {
    const task = Attempts.byId(id);
    if (!task) return;
    closeOpenMenus();
    closeCoveringViews({ focus: false });
    openPanelOver({ sessionId: null, title: `Compare: ${task.name}`, view: () => (view = createView(id)) });
    panel = historyPanel;
  }

  window.api.onSessionSignals(() => { if (isOpen()) view.touched(); });

  window.AttemptsCompare = { open, isOpen, changed: () => { if (isOpen()) view.changed(); } };
})();
