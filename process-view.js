'use strict';
// process-view.js: main's half of the process view (public/process-view.js):
// which session uses how much.
//
// It keeps who is looking, asks the sampler for the process list while somebody
// is, and sends every open view the same list. One sampling serves them all.
//   visible   the view is open and its window can be seen: refresh it
//   hidden    open, but minimized or covered: ask nothing, keep the helper
//   closed    not open. With the last one the helper ends.
//
// It only reads. A session is ended through stop-session, by its id; no pid
// from here is ever used to end anything.

const os = require('os');
const { createProcessSampler } = require('./process-sampler');
const { measureSessions } = require('./process-table');

/** From one answer to the next question. */
const INTERVAL_MS = 3000;
/** After a failure: 2 s, 4 s, 8 s ... up to a minute, until this many answers came in a row. */
const RETRY_FIRST_MS = 2000;
const RETRY_MAX_MS = 60000;
const GOOD_AGAIN = 5;

/**
 * createProcessView({ registry, sessions, stopState, log })
 *   sessions    main's activeSessions
 *   stopState   (session) => 'none' | 'stopping' | 'stalled' | 'failed' (pty-guard.js)
 *   watch(event, mode)   what a page says about its view; returns what to show now
 *   shutdown()           the app quits
 */
function createProcessView({
  registry, sessions, stopState, log, cores = os.cpus().length || 1,
  setTimer = setTimeout, clearTimer = clearTimeout, createSampler = createProcessSampler,
}) {
  const views = new Map();         // window id → 'visible' | 'hidden'
  const listenedTo = new WeakSet(); // the pages whose end we hear of
  let timer = null;
  let asking = null;   // the question that is out; an answer to any other counts for nothing
  let before = null;   // the last sample, for CPU
  let shown = null;    // what was sent last
  let failures = 0;
  let good = 0;
  let closed = false;

  const sampler = createSampler({
    onHelperEnded: (err) => {
      if (!views.size) return;
      disarm();
      failed(err);
    },
  });

  const anyVisible = () => [...views.values()].includes('visible');

  function arm(ms) {
    disarm();
    if (anyVisible()) timer = setTimer(() => { timer = null; ask(); }, ms);
  }

  function disarm() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function payload(state, sample, more) {
    const live = [];
    for (const [sessionId, session] of sessions) {
      if (session.exited) continue;
      live.push({
        sessionId, pid: session.pty.pid, projectPath: session.projectPath,
        isPlainTerminal: !!session.isPlainTerminal, stop: stopState(session),
      });
    }
    return { state, cores, sessions: measureSessions(live, before, sample, cores), ...more };
  }

  function show(what) {
    shown = what;
    for (const [id, mode] of views) if (mode === 'visible') registry.sendTo(id, 'process-view', what);
  }

  function failed(err) {
    failures++;
    good = 0;
    before = null;
    const retryMs = Math.min(RETRY_MAX_MS, RETRY_FIRST_MS * 2 ** (failures - 1));
    if (failures === 1) log.warn(`[process-view] no process list: ${err.message}`);
    show(payload('error', null, { error: err.message, retryMs }));
    arm(retryMs);
  }

  async function ask() {
    const mine = asking = {};
    let sample = null;
    let error = null;
    try { sample = await sampler.sample(); } catch (err) { error = err; }
    if (asking !== mine) return;
    asking = null;
    if (error) { failed(error); return; }
    if (++good >= GOOD_AGAIN) failures = 0;
    if (!anyVisible()) return;
    show(payload('ok', sample));
    before = sample;
    arm(INTERVAL_MS);
  }

  /** After every change of who is looking. */
  function update() {
    if (!views.size) {
      disarm();
      asking = before = shown = null;
      failures = good = 0;
      sampler.stop();
    } else if (!anyVisible()) {
      disarm();
      before = null;
    } else if (timer === null && !asking) {
      ask();
    }
  }

  function setMode(windowId, mode) {
    if ((views.get(windowId) || 'closed') === mode) return;
    if (mode === 'closed') views.delete(windowId); else views.set(windowId, mode);
    update();
  }

  /** A page that closes, crashes or is loaded again says nothing any more. */
  function hearTheEnd(page, windowId) {
    if (listenedTo.has(page)) return;
    listenedTo.add(page);
    for (const event of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(event, () => setMode(windowId, 'closed'));
  }

  function watch(event, mode) {
    const windowId = registry.windowIdOf(event);
    if (closed || windowId == null || !['visible', 'hidden', 'closed'].includes(mode)) return null;
    hearTheEnd(event.sender, windowId);
    setMode(windowId, mode);
    return mode === 'closed' ? null : shown || payload('starting', null);
  }

  function shutdown() {
    closed = true;
    views.clear();
    update();
  }

  return { watch, shutdown };
}

module.exports = { createProcessView, INTERVAL_MS, RETRY_MAX_MS };
