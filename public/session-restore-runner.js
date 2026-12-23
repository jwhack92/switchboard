'use strict';
// session-restore-runner.js: the renderer half of session restore. It asks
// whether to reopen the sessions of the last run, and opens this window's share
// of them one at a time. What is recorded, and which window gets what, is
// decided in main (session-restore.js).

(function (root) {
  const RESTORE_GAP_MS = 500;

  const sessionCount = (n) => `${n} session${n === 1 ? '' : 's'}`;

  /**
   * Opens the sessions in order, gapMs apart, then shows the one that was on
   * screen last time. One that fails does not stop the rest.
   *   openOne(entry, notStarted)   opens it, or throws. notStarted(error) is for
   *                    one that opened and whose program then did not start;
   *                    it goes on to onNotStarted
   *   showActive(id)
   *   wait(ms)
   *   stopped()        true: no further one is opened
   * openOne can answer false: nothing was launched, so there is no pause after it.
   * error: the first failure's message, or null.
   */
  async function runRestore({ sessions, activeSessionId }, { openOne, showActive, wait, gapMs = RESTORE_GAP_MS, onNotStarted = () => {}, stopped = () => false }) {
    const opened = new Set();
    let error = null;
    let launched = false;
    for (const entry of sessions) {
      if (launched && !stopped()) await wait(gapMs);
      if (stopped()) break;
      launched = true;
      try {
        launched = await openOne(entry, onNotStarted) !== false;
        opened.add(entry.sessionId);
      } catch (err) {
        console.warn('[restore] a session did not reopen', entry.sessionId, err);
        error ??= String((err && err.message) || err);
      }
    }
    if (opened.has(activeSessionId)) showActive(activeSessionId);
    return { opened: opened.size, failed: sessions.length - opened.size, error };
  }

  /**
   * A strip above everything else, first in the Tab order. It never takes the
   * focus: Enter would then answer for someone who was typing.
   * buttons: [[label, onClick]], the first one is the primary. Any of them
   * removes the bar, and only one can be pressed.
   */
  function renderBar(container, message, buttons) {
    const doc = container.ownerDocument;
    const bar = doc.createElement('div');
    bar.className = 'restore-bar';
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', 'Sessions from last time');
    const text = doc.createElement('span');
    text.className = 'restore-bar-text';
    text.textContent = message;
    bar.append(text);
    let pressed = false;
    for (const [i, [label, onClick]] of buttons.entries()) {
      const button = doc.createElement('button');
      button.type = 'button';
      button.className = i ? 'restore-bar-btn' : 'restore-bar-btn restore-bar-btn--primary';
      button.textContent = label;
      button.addEventListener('click', () => {
        if (pressed) return;
        pressed = true;
        bar.remove();
        onClick();
      });
      bar.append(button);
    }
    container.prepend(bar);
    return { setText: (value) => { text.textContent = value; }, remove: () => bar.remove() };
  }

  /** The question. counts: { sessions, windows }. */
  function renderRestoreBar(container, counts, { onAccept, onDismiss }) {
    const question = ({ sessions, windows }) =>
      `Reopen ${sessionCount(sessions)}${windows > 1 ? ` in ${windows} windows` : ''} from last time?`;
    const bar = renderBar(container, question(counts), [['Reopen', onAccept], ['Dismiss', onDismiss]]);
    return { update: (next) => bar.setText(question(next)), remove: bar.remove };
  }

  /**
   * Call once per window. ready: resolves when the window can open sessions.
   * say(text, { label, run }): a line that stays until it is clicked away.
   * The rest is what runRestore takes.
   * check() asks main again; call it when the windows or the open sessions
   * changed. The asking window may have closed, which makes this one ask, or a
   * listed session may have been opened by hand.
   */
  function startSessionRestore({ api, container, ready, say, ...run }) {
    let bar = null;
    let answered = false;
    let began = false;
    const orWarn = (promise) => promise.catch((err) => console.warn('[restore]', err));

    async function reopen() {
      await ready;
      const list = await api.restoreTake();
      // Reopen pressed before the window was ready: both calls get the list.
      if (!list || began) return;
      began = true;
      let failed = 0;
      let reason = null;
      let running = true;
      // Not in the bar: the sessions that did reopen are read by now, and it would push them down.
      const tell = () => say(`${failed} of ${sessionCount(list.sessions.length)} did not reopen (${reason}). `
        + `${failed === 1 ? 'It stays' : 'They stay'} on the list for the next start.`,
      { label: failed === 1 ? 'Forget it' : 'Forget them', run: () => orWarn(api.restoreForget()) });
      const result = await runRestore(list, {
        ...run,
        onNotStarted: (error) => {
          failed += 1;
          reason ??= error;
          if (!running) tell();
        },
      });
      running = false;
      failed += result.failed;
      reason ??= result.error;
      if (failed) tell();
    }

    async function check() {
      if (answered) return;
      const status = await api.restoreStatus();
      if (answered) return; // while main was answering
      if (!status) {
        if (bar) bar.remove();
        bar = null;
        // Answered in another window: this one was there before, for sessions that never stopped, and has its share.
        if (!began) orWarn(reopen());
      } else if (bar) {
        bar.update(status);
      } else {
        bar = renderRestoreBar(container, status, {
          onAccept: async () => {
            answered = true;
            await orWarn(api.restoreAccept());
            orWarn(reopen());
          },
          onDismiss: () => {
            answered = true;
            orWarn(api.restoreDismiss());
          },
        });
      }
    }

    orWarn(check());
    // settled: this window has opened what it had to open without a question.
    const settled = orWarn(reopen());
    return { check: () => orWarn(check()), settled };
  }

  const exported = { runRestore, renderRestoreBar, startSessionRestore };
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  if (root) Object.assign(root, exported);
})(typeof window !== 'undefined' ? window : null);
