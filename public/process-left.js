// process-left.js: the column "Still open" of Processes: may this session be stopped, and
// what is left in it? Whether it works or waits, its open tasks, and the files it changed
// that are not committed.
//
// State and tasks are in this window (signals-client.js). For the files main asks git, once
// when the view opens, when its window comes back, and when a session has ended its turn:
// never on a clock. Process-view.js fills the cells.
//
// Reads when called: stateForId, sessionSignals (signals-client.js).
(function () {
  'use strict';

  const ABOUT = 'Still open: whether it works or waits, its tasks, and the files it changed that are not committed. Files changed by a shell command are not seen.';

  /** What it does, in words, or '' for one that rests. */
  function doingOf(st) {
    if (st.state === 'attention') return 'waits for your answer';
    if (st.behind) return 'works in the background';
    if (st.state === 'running' || st.state === 'long') return 'works';
    if (st.state === 'aside') return 'set aside';
    if (st.state === 'error') return st.word;
    if (st.limitText) return 'stopped at a limit';
    if (st.waiting) return 'waits for its workflows';
    return st.state === 'ready' ? 'finished, not read yet' : '';
  }

  /**
   * { text, title, kind }. kind: 'busy', 'open', 'none' or 'unknown'.
   *   tasks   { done, total } of its own list, or nothing
   *   files   { count, names }, null when they cannot be known, undefined while main looks
   */
  function leftOf({ st, tasks, files, isTerminal }) {
    if (isTerminal) return { text: '\u2013', title: 'What a terminal has open is not known', kind: 'unknown' };
    const doing = doingOf(st);
    const openTasks = tasks ? tasks.total - tasks.done : 0;
    const count = files?.count || 0;
    const parts = [
      doing,
      count ? `${count} ${count === 1 ? 'file' : 'files'} not committed` : files === null ? 'files not known' : '',
      openTasks > 0 ? `${openTasks} of ${tasks.total} tasks open` : '',
    ].filter(Boolean);
    const isBusy = ['attention', 'running', 'long', 'error'].includes(st.state);
    if (!parts.length) return files ? { text: 'Nothing found', title: '', kind: 'none' } : { text: 'Looking\u2026', title: '', kind: 'unknown' };
    const text = parts.join(', ');
    const more = count - (files?.names.length || 0);
    const title = count ? `${text}\n${files.names.join('\n')}${more > 0 ? `\nand ${more} more` : ''}` : text;
    return { text: text[0].toUpperCase() + text.slice(1), title, kind: isBusy ? 'busy' : count || openTasks > 0 ? 'open' : files === null ? 'unknown' : 'open' };
  }

  /** For one view. changed(): main has answered. */
  function createLeft(changed) {
    let files = null;    // the answer of main
    let isKnown = false; // it has answered once
    let working = new Set();
    let closed = false, asking = false, again = false;

    async function ask() {
      if (asking) { again = true; return; }
      asking = true;
      const got = await window.api.sessionsLeft().catch(() => null);
      asking = false;
      if (closed) return;
      files = got;
      isKnown = true;
      changed();
      if (again) { again = false; ask(); }
    }

    return {
      ask,
      /** With each list of the sessions: one whose turn is over may have changed files, or committed them. */
      look(ids) {
        const now = new Set(ids.filter((id) => ['running', 'long'].includes(stateForId(id).state)));
        const isOver = [...working].some((id) => !now.has(id));
        working = now;
        if (isOver) ask();
      },
      of({ sessionId, isPlainTerminal }) {
        return leftOf({
          st: stateForId(sessionId), tasks: sessionSignals.get(sessionId)?.tasks, isTerminal: isPlainTerminal,
          // One that started since main looked has no answer yet.
          files: !isKnown ? undefined : files ? files[sessionId] : null,
        });
      },
      close() { closed = true; },
    };
  }

  const api = { ABOUT, leftOf, createLeft };
  if (typeof window !== 'undefined') window.ProcessLeft = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
