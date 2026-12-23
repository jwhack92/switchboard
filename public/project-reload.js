(function () {
  'use strict';

  /**
   * When a window reads the project lists again.
   *   load()      now, or right after the load that is running. However many ask while one runs,
   *               one more follows, and all of them get its promise: what it reads is newer than
   *               their call
   *   changed()   after a change somewhere, once it has been quiet for quietMs, at the latest
   *               longestMs after the first change. While the lists are not on screen it is kept.
   *               With nothing listed yet (isEmpty) at once: it is what the user waits for
   *   resume()    the lists may be on screen again: catch up
   *   pending()   a change has not been loaded yet
   *   isOnScreen()  whether somebody can see the lists
   * reason 'sessions' says that only sessions moved; any other reason in a batch wins over it.
   * 'activity' says less: only when they were used (session-activity.js). 'sessions' wins over that.
   */
  const STUCK_MS = 15000; // a load that got no answer for this long holds nobody up any more

  function create({
    load, onScreen, isEmpty = () => false, quietMs = 300, longestMs = 2000, now = Date.now,
    setTimer = (fn, ms) => setTimeout(fn, ms), clearTimer = (id) => clearTimeout(id),
  }) {
    let running = null, startedAt = 0, stuck = 0;
    let next = null;    // { options, promise, resolve, reject }
    let waiting = null; // the reason of the changes not loaded yet
    let quiet = null, longest = null;

    const strongest = (a, b) => (a === 'activity' && b === 'activity' ? a : [a, b].every((one) => one === 'sessions' || one === 'activity') ? 'sessions' : 'project');
    const both = (a, b) => ({ resort: a.resort || b.resort, reason: strongest(a.reason, b.reason) });

    function start(options) {
      startedAt = now();
      const mine = running = (async () => load(options))();
      const ended = () => {
        stuck = 0; // main answers
        if (running !== mine) return;
        running = null;
        startNext();
      };
      mine.then(ended, ended);
      return mine;
    }

    function startNext() {
      if (!next) return;
      const { options, resolve, reject } = next;
      next = null;
      start(options).then(resolve, reject);
    }

    function request({ resort = false, reason = 'project' } = {}) {
      let options = { resort: !!resort, reason };
      if (waiting !== null) options = both(options, { resort: false, reason: waiting });
      stopWaiting();
      // One more beside it, not one for each change: on a slow computer they would only hold each other up.
      if (running && now() - startedAt >= STUCK_MS * 2 ** stuck) { running = null; stuck = Math.min(stuck + 1, 5); }
      if (!running && !next) return start(options);
      if (next) next.options = both(next.options, options);
      else {
        next = { options };
        next.promise = new Promise((resolve, reject) => { next.resolve = resolve; next.reject = reject; });
      }
      const { promise } = next;
      if (!running) startNext();
      return promise;
    }

    function stopWaiting() {
      clearTimer(quiet);
      clearTimer(longest);
      quiet = longest = waiting = null;
    }

    function resume() {
      if (waiting === null || !onScreen()) return;
      request({ reason: waiting }).catch((err) => console.error('[projects] reload failed', err));
    }

    function changed(reason) {
      waiting = waiting === null ? strongest(reason, reason) : strongest(waiting, reason);
      const fire = () => {
        clearTimer(quiet);
        clearTimer(longest);
        quiet = longest = null;
        resume();
      };
      if (isEmpty() && !running) { fire(); return; }
      clearTimer(quiet);
      quiet = setTimer(fire, quietMs);
      if (longest === null) longest = setTimer(fire, longestMs);
    }

    return { load: request, changed, resume, pending: () => waiting !== null, isOnScreen: onScreen };
  }

  const api = { create };
  if (typeof window !== 'undefined') window.ProjectReload = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
