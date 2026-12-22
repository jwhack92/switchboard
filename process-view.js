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
// The status bar shows one number of the same list: the memory of all sessions
// together (public/session-memory.js). For that alone the list is asked for once
// in 30 s, while a window can be seen and a session runs; while a process view
// is open, the number comes from its samples.
//
// It only reads. A session is ended through stop-session, by its id; no pid
// from here is ever used to end anything.

const os = require('os');
const { createProcessSampler } = require('./process-sampler');
const { measureSessions } = require('./process-table');
const { totalMemory, mostMemory, createMemoryLow } = require('./session-memory');

/** From one answer to the next question. */
const INTERVAL_MS = 3000;
/** The same while only the number in the status bar is on screen. */
const TOTAL_INTERVAL_MS = 30000;
/** After a failure: 2 s, 4 s, 8 s ... up to a minute, until this many answers came in a row. */
const RETRY_FIRST_MS = 2000;
const RETRY_MAX_MS = 60000;
const GOOD_AGAIN = 5;

/**
 * createProcessView({ registry, sessions, stopState, log })
 *   sessions    main's activeSessions
 *   stopState   (session) => 'none' | 'stopping' | 'stalled' | 'failed' (pty-guard.js)
 *   watch(event, mode)   what a page says about its view; returns what to show now
 *   watchTotal(event, mode)   the same for the number in the status bar: 'visible' or 'hidden'
 *   memoryOf(sessionId)  asked for once, by the card beside a row: { bytes, processes }, or null
 *   shutdown()           the app quits
 *   diskLow(changed)     disk-space.js: a disk with little space left, or null
 */
function createProcessView({
  registry, sessions, stopState, log, cores = os.cpus().length || 1,
  setTimer = setTimeout, clearTimer = clearTimeout, createSampler = createProcessSampler,
  now = () => performance.now(), memoryLow = createMemoryLow(), diskLow = () => null,
}) {
  const views = new Map();         // window id → 'visible' | 'hidden'
  const bars = new Set();          // the windows whose status bar can be seen
  const listenedTo = new WeakSet(); // the pages whose end we hear of
  let timer = null;
  let timerIsFor = null; // 'view' or 'total'
  let askedAt = -Infinity;
  let total = null;    // the number the status bars show
  let totalAt = -Infinity;
  let asking = null;   // the question that is out; an answer to any other counts for nothing
  let answer = null;   // the promise of a sample that is on its way: the sampler takes one question at a time
  let before = null;   // the last sample, for CPU
  let shown = null;    // what was sent last
  let failures = 0;
  let good = 0;
  let closed = false;

  const sampler = createSampler({
    onHelperEnded: (err) => { if (views.size || bars.size) failed(err); },
  });

  function sampleNow() {
    if (!answer) {
      const mine = answer = sampler.sample().finally(() => { if (answer === mine) answer = null; });
    }
    return answer;
  }

  const anyVisible = () => [...views.values()].includes('visible');

  /** The next question in ms for a view, and for the status bars alone 30 s after the last one. */
  function arm(ms) {
    disarm();
    if (anyVisible()) timerIsFor = 'view';
    else if (bars.size) timerIsFor = 'total';
    else return;
    const wait = timerIsFor === 'view' ? ms : Math.max(0, askedAt + TOTAL_INTERVAL_MS - now());
    timer = setTimer(() => { timer = null; next(); }, wait);
  }

  function next() {
    if (anyVisible() || anyRunning()) { ask(); return; }
    // Nothing runs, so there is nothing to ask for. In 30 s that may be otherwise.
    askedAt = now();
    showTotal(null);
    arm();
  }

  const anyRunning = () => [...sessions.values()].some((session) => !session.exited);

  /** sample: null when no session runs. */
  function showTotal(sample) {
    totalAt = now();
    const measured = sample ? payload('ok', sample).sessions : [];
    const low = memoryLow();
    total = { ...totalMemory(measured), low: low && { ...low, most: mostMemory(measured, total?.low?.most) }, disk: diskLow(diskChanged) };
    for (const id of bars) registry.sendTo(id, 'session-memory', total);
  }

  function diskChanged() {
    if (!total || !bars.size) return; // with the next number, then
    total = { ...total, disk: diskLow(() => {}) };
    for (const id of bars) registry.sendTo(id, 'session-memory', total);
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
    // An old number would pass for the one of now.
    if (bars.size) { total = null; for (const id of bars) registry.sendTo(id, 'session-memory', null); }
    if (failures === 1) log.warn(`[process-view] no process list: ${err.message}`);
    show(payload('error', null, { error: err.message, retryMs }));
    arm(retryMs);
  }

  async function ask() {
    const mine = asking = {};
    askedAt = now();
    const forTotal = !anyVisible();
    let sample = null;
    let error = null;
    try { sample = await sampleNow(); } catch (err) { error = err; }
    if (asking !== mine) return;
    asking = null;
    if (error) { failed(error); return; }
    if (++good >= GOOD_AGAIN) failures = 0;
    if (bars.size && (forTotal || !total || total.bytes === null || now() - totalAt >= TOTAL_INTERVAL_MS)) showTotal(sample);
    if (anyVisible()) {
      show(payload('ok', sample));
      before = sample;
    }
    arm(INTERVAL_MS);
  }

  /** After every change of who is looking. */
  function update() {
    if (!views.size) before = shown = null;
    if (!views.size && !bars.size) {
      disarm();
      asking = null;
      failures = good = 0;
      answer = null;
      sampler.stop();
      return;
    }
    if (!anyVisible()) before = null;
    if (asking) return; // its answer goes on from here
    if (!anyVisible()) arm();
    else if (timer === null || timerIsFor === 'total') { disarm(); ask(); }
  }

  function setMode(windowId, mode) {
    if ((views.get(windowId) || 'closed') === mode) return;
    if (mode === 'closed') views.delete(windowId); else views.set(windowId, mode);
    update();
  }

  function setBar(windowId, visible) {
    if (bars.has(windowId) === visible) return;
    if (visible) bars.add(windowId); else bars.delete(windowId);
    update();
  }

  /** A page that closes, crashes or is loaded again says nothing any more. */
  function hearTheEnd(page, windowId) {
    if (listenedTo.has(page)) return;
    listenedTo.add(page);
    for (const event of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(event, () => { setMode(windowId, 'closed'); setBar(windowId, false); });
  }

  function watchTotal(event, mode) {
    const windowId = registry.windowIdOf(event);
    if (closed || windowId == null || !['visible', 'hidden'].includes(mode)) return null;
    hearTheEnd(event.sender, windowId);
    setBar(windowId, mode === 'visible');
    // One that was hidden for long gets the new number in a moment, and not the old one first.
    return now() - totalAt < 2 * TOTAL_INTERVAL_MS ? total : null;
  }

  function watch(event, mode) {
    const windowId = registry.windowIdOf(event);
    if (closed || windowId == null || !['visible', 'hidden', 'closed'].includes(mode)) return null;
    hearTheEnd(event.sender, windowId);
    setMode(windowId, mode);
    return mode === 'closed' ? null : shown || payload('starting', null);
  }

  async function memoryOf(sessionId) {
    if (closed || !sessions.has(sessionId) || sessions.get(sessionId).exited) return null;
    let sample = null;
    try { sample = await sampleNow(); } catch { /* the card has no such line then */ }
    // Nobody else needs the helper of Windows, so it does not stay for this one question.
    if (!views.size && !bars.size && !answer) sampler.stop();
    const session = sessions.get(sessionId);
    if (!sample || !session || session.exited) return null;
    const [{ memoryBytes: bytes, processCount: processes }] = measureSessions([{ pid: session.pty.pid }], null, sample, cores);
    return bytes === null ? null : { bytes, processes };
  }

  function shutdown() {
    closed = true;
    views.clear();
    bars.clear();
    update();
  }

  return { watch, watchTotal, memoryOf, shutdown };
}

module.exports = { createProcessView, INTERVAL_MS, TOTAL_INTERVAL_MS, RETRY_MAX_MS };
