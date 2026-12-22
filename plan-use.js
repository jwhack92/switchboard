'use strict';
// plan-use.js: main's half of "Plan usage" (public/plan-use.js): the limits of the
// plan and how long they last, the sessions that stopped at one, and those of them
// the user wants to go on by themselves when it is over.
//
// Nothing here asks the service: noteUsage() gets each reading the status bar
// asked for anyway. One timer, for the next moment at which something changes.
//
// That a session has stopped at a limit is read off the end of its transcript when
// a turn ends, on the thread of session-files.js. It is kept with the signals of
// the session (session-signals.js), and ends when the session works again or its
// terminal gets another id: after /clear there is nothing to go on with.
//
// Going on: at the time each session the user ticked gets one message. The tick is
// taken off before it is tried, so there is never a second one. The window that
// shows the session types it (public/prompt-typing.js), by the rules of a saved
// prompt and only at an empty prompt. A tick is for the session as it was then: one
// that is in another window since loses it. It does not outlive the app either;
// which there were is saved, so that the next start can say so.

const { readingOf, cleanReadings, addReading, paceOf, KEEP_MS } = require('./plan-pace');

const SETTING = 'planUse';
const EARLY_MS = 45 * 60 * 1000;       // a limit met only shortly before it begins anew is no news
const LOOK_AGAIN_MS = [400, 2000];     // the state of the program can come before its last line
const AFTER_MS = 60 * 1000;            // the service's clock and this one are not the same
const AWAKE_MS = 15 * 1000;            // the network needs a moment after sleep
const LATE_MS = 30 * 1000;             // a timer that comes so late: the computer slept
const BETWEEN_MS = 2000;               // not all sessions in one moment
const ANSWER_MS = 5 * 60 * 1000;       // the timers of a hidden window run slowly
const TIMER_MAX_MS = 2 ** 31 - 1;
const SAME_TIME_MS = 61 * 60 * 1000;   // the words name the hour, the service the second
const WORDS_MAX = 500;
const FIVE_MS = 5 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const MOVED = 'It was moved to another window since it was ticked.';
const HINTS = ['context', 'cache', 'agents'];

const cleanWords = (text) => String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim().slice(0, WORDS_MAX);

/**
 * findSession(id)   { id, session } under the id it has now; session is null when it has ended
 * noteLimit(session, id, limit)   keeps it with the session's signals and tells the windows (session-signals.js)
 * readLimit(id)     { limit, atMs } of session-limit.js, or null
 * lastUsage()       the last reading of usage-source.js, without a request
 * recent(q)         token-usage.js: who used the tokens
 * noticeOn()        the setting
 * halted()          why everything automatic is stopped now, or ''
 * programId(session)   the id its Claude Code says it has, or null (cli-status.js): it knows of a /clear first
 */
function createPlanUse({
  activeSessions, registry, log, load, save, findSession, noteLimit, readLimit, lastUsage, recent, titleOf, noticeOn, halted, programId = () => null,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let saved = {};
  try { saved = load() || {}; } catch (err) { log.error('[plan] not read:', err); }
  let readings = cleanReadings(saved.readings, now());
  let words = cleanWords(saved.words) || 'continue';
  let hintsOff = HINTS.filter((kind) => Array.isArray(saved.hintsOff) && saved.hintsOff.includes(kind));
  const told = { five: Number(saved.told?.five) || 0, week: Number(saved.told?.week) || 0 }; // the end of the span the note was about
  const wasBusy = new WeakMap(); // record -> since when
  const listed = new Set();      // the records that stopped at a limit, as the pages know them
  const limitIds = new WeakMap(); // record -> the id under which it stopped
  const goOn = new Map();        // the ones among them the user ticked -> the window that showed it then
  const toldOver = new WeakSet(); // the windows know that its limit is over
  const seen = new WeakSet();
  const said = new WeakMap();    // record -> { ok, why, atMs } of the last try
  const asked = new Map();       // number -> resolve
  let asks = 0;
  const sending = new Set();     // the records whose message is on its way
  let timer = null;
  let awakeAtMs = 0;             // nothing is sent before
  let lost = Array.isArray(saved.ticked) ? saved.ticked.filter((id) => typeof id === 'string') : []; // ticked when the app was closed

  function keep() {
    try { save({ readings, words, hintsOff, told, ticked: [...lost, ...[...goOn.keys()].map(findId).filter(Boolean)] }); } catch (err) { log.error('[plan] not saved:', err); }
  }
  const changed = () => registry.broadcast('plan-use-changed');

  // --- The limits ---

  function noteUsage(verdict) {
    tellLost(); // a window asked, so there is one that can say it
    const next = addReading(readings, readingOf(verdict));
    if (next === readings) return;
    readings = next;
    for (const [id, session] of stopped()) setLimit(session, id, session.sig.limit);
    tellEarly();
    keep();
    arm();
    changed();
  }

  /** Once for each span of a limit: at this pace it is met long before it begins anew. */
  function tellEarly() {
    if (!noticeOn()) return;
    for (const key of ['five', 'week']) {
      const pace = paceOf(readings, key, now());
      const resetsAtMs = readings.at(-1)[key]?.resetsAtMs;
      if (pace?.kind !== 'until' || resetsAtMs - pace.atMs <= EARLY_MS || Math.abs(resetsAtMs - told[key]) < 10 * 60 * 1000) continue;
      const windows = registry.allWindows();
      const win = windows.find((one) => one.isFocused()) || windows[0];
      if (!win || !registry.sendTo(win.id, 'plan-use-early', { key, atMs: pace.atMs, resetsAtMs })) continue;
      told[key] = resetsAtMs;
      return; // one at a time; the other one with the next reading, if it is still so
    }
  }

  /** Tells the user that a message to go on was not sent. more: how many others share the reason. */
  function tellNotSent(id, why, { windowId = null, more = 0 } = {}) {
    const win = registry.windowById(windowId) || registry.allWindows()[0];
    return !!win && registry.sendTo(win.id, 'plan-use-not-sent', (id && titleOf(id)) || 'A session', why, more);
  }

  function tellLost() {
    if (!lost.length || !tellNotSent(lost[0], 'Switchboard was closed before the limit was over.', { more: lost.length - 1 })) return;
    lost = [];
    keep();
  }

  // --- The sessions that stopped ---

  const stopped = () => [...activeSessions].filter(([, session]) => !session.exited && !session.isPlainTerminal && session.sig?.limit);

  /** The time in the words of the message, or the better one of the service. Later when another limit is used up too. */
  function untilOf({ which, atMs, textMs }, knownMs = null) {
    const usage = readingOf(lastUsage());
    const parts = ['five', 'week'].map((key) => ({ key, ...usage?.[key] })).filter((part) => part.resetsAtMs > atMs);
    const same = textMs !== null && parts.find((part) => (which === 'other' || which === part.key) && Math.abs(part.resetsAtMs - textMs) <= SAME_TIME_MS);
    const all = [same ? same.resetsAtMs : textMs ?? knownMs, ...parts.filter((part) => part.percent >= 100).map((part) => part.resetsAtMs)].filter((ms) => ms !== null);
    return all.length ? Math.max(...all) : null;
  }

  function setLimit(session, id, limit) {
    const known = session.sig?.limit;
    const isSame = !!known && known.atMs === limit.atMs;
    const untilMs = untilOf(limit, isSame ? known.untilMs : null);
    if (isSame && known.untilMs === untilMs) return;
    toldOver.delete(session);
    listed.add(session);
    limitIds.set(session, id);
    noteLimit(session, id, { which: limit.which, atMs: limit.atMs, textMs: limit.textMs, untilMs });
  }

  async function look(session, sinceMs, { tries = LOOK_AGAIN_MS, onlyOpen = false } = {}) {
    const lookedAt = findId(session);
    const isRest = () => findId(session) === lookedAt && !session.exited && !session.sig?.busy;
    if (lookedAt === null) return;
    for (const [i, ms] of tries.entries()) {
      await new Promise((resolve) => { setTimer(resolve, ms); });
      if (!isRest()) return;
      let end = null;
      try { end = await readLimit(lookedAt); } catch (err) { log.warn('[plan] not read:', err.message); }
      if (!end || end.error || !isRest()) return;
      if (end.limit && end.limit.atMs < sinceMs && i < tries.length - 1) continue; // the one before this turn
      if (end.limit) {
        const { which, atMs, untilMs } = end.limit;
        if (onlyOpen && !(untilMs > now())) return;
        log.info(`[plan] session=${lookedAt} stopped at a limit (${which})`);
        said.delete(session);
        setLimit(session, lookedAt, { which, atMs, textMs: untilMs });
        arm();
        changed();
        return;
      }
      if (end.atMs >= sinceMs) return; // the end of this turn is written, and is no limit
    }
  }

  function findId(session) {
    for (const [id, one] of activeSessions) if (one === session) return id;
    return null;
  }

  function forget(session) {
    listed.delete(session);
    if (goOn.delete(session)) keep();
    arm();
    changed();
  }

  /** Takes the tick off, and says why nothing is sent. */
  function refuse(session, why) {
    if (goOn.delete(session)) keep();
    const id = findId(session);
    log.info(`[plan] session=${id} go on: not sent, ${why}`);
    said.set(session, { ok: false, why, atMs: now() });
    tellNotSent(id, why, { windowId: id && registry.ownerId(id) });
    changed();
  }

  /** The ticks of sessions that are in another window now. One on its way has no window for a moment. */
  function dropMoved() {
    for (const [session, windowId] of goOn) {
      const owner = registry.ownerId(findId(session));
      if (owner != null && windowId != null && owner !== windowId) refuse(session, MOVED);
    }
  }

  /** A session's signals changed (session-signals.js). */
  function signals(id, entry) {
    for (const one of listed) {
      const at = findId(one);
      const isOther = at !== null && at !== limitIds.get(one);
      if (at !== null && !isOther && !one.exited && one.sig?.limit) continue;
      forget(one); // ended, it goes on, or another conversation is in its terminal
      if (isOther && one.sig?.limit) noteLimit(one, at, null);
    }
    dropMoved();
    const session = activeSessions.get(id);
    if (!session || session.isPlainTerminal || !entry?.live) return;
    if (entry.busy) {
      if (!wasBusy.has(session)) wasBusy.set(session, now());
      return;
    }
    // One that is opened again, while a limit is used up: it may have stopped before.
    if (!seen.has(session)) {
      seen.add(session);
      const last = readings.at(-1);
      if ([last?.five, last?.week].some((part) => part?.percent >= 100 && part.resetsAtMs > now())) look(session, 0, { tries: LOOK_AGAIN_MS.slice(-1), onlyOpen: true });
    }
    if (!wasBusy.has(session)) return;
    const since = wasBusy.get(session);
    wasBusy.delete(session);
    look(session, since);
  }

  // --- Going on ---

  const dueOf = (session) => (session.sig?.limit?.untilMs ?? Infinity) + AFTER_MS;

  /** The next moment something changes: a limit is over, or a message is due. */
  function arm() {
    clearTimer(timer);
    timer = null;
    const at = now();
    const times = stopped().flatMap(([, session]) => [
      ...(toldOver.has(session) ? [] : [session.sig.limit.untilMs ?? Infinity]),
      ...(goOn.has(session) ? [dueOf(session)] : []),
    ]).filter(Number.isFinite);
    if (!times.length) return;
    // The clock may have been set back since the computer woke up.
    const ms = Math.min(TIMER_MAX_MS, Math.max(Math.min(...times) - at + 250, Math.min(awakeAtMs - at, AWAKE_MS), 0));
    timer = setTimer(() => {
      timer = null;
      if (now() - (at + ms) > LATE_MS) wake();
      else atTime();
    }, ms);
  }

  /** The computer was asleep: timers do not count that everywhere. */
  function wake() {
    awakeAtMs = now() + AWAKE_MS;
    arm();
  }

  /** The time has come. */
  function atTime() {
    dropMoved();
    let isNews = false;
    for (const [id, session] of stopped()) {
      const { untilMs } = session.sig.limit;
      if (untilMs === null || untilMs > now() || toldOver.has(session)) continue;
      toldOver.add(session);
      noteLimit(session, id, session.sig.limit); // the rows say another thing now
      isNews = true;
    }
    const due = stopped().map(([, session]) => session).filter((session) => goOn.has(session) && dueOf(session) <= now());
    due.forEach((session, i) => {
      const windowId = goOn.get(session);
      goOn.delete(session); // before the try: never twice
      sending.add(session);
      if (i) setTimer(() => send(session, windowId), i * BETWEEN_MS);
      else send(session, windowId);
    });
    if (due.length) keep();
    arm();
    if (due.length || isNews) changed();
  }

  function typeInto(windowId, id, text) {
    return new Promise((resolve) => {
      const request = ++asks;
      const late = setTimer(() => { asked.delete(request); resolve({ ok: false, why: 'Its window did not answer. Look at the session before you send it again.' }); }, ANSWER_MS);
      asked.set(request, { windowId, done: (answer) => { clearTimer(late); asked.delete(request); resolve(answer); } });
      if (!registry.sendTo(windowId, 'plan-go-on', request, id, text, now() + ANSWER_MS)) asked.get(request).done({ ok: false, why: 'No window shows it.' });
    });
  }

  /** tickedIn: the window that showed it when the user ticked it. */
  async function send(session, tickedIn) {
    try { await trySend(session, tickedIn); } finally { sending.delete(session); }
  }

  async function trySend(session, tickedIn) {
    const id = findId(session);
    const stop = halted();
    const windowId = id ? registry.ownerId(id) : null;
    let answer;
    if (!id || session.exited) answer = { ok: false, why: 'It has ended.' };
    else if (!session.sig?.limit || session.sig.busy || id !== limitIds.get(session)) return; // it goes on already, or there is nothing to go on with
    else if (dueOf(session) > now()) { // another limit is used up since, or the clock was set back
      goOn.set(session, tickedIn);
      keep();
      arm();
      changed();
      return;
    }
    else if (stop) answer = { ok: false, why: `Everything automatic is stopped: ${stop}` };
    else if (windowId == null) answer = { ok: false, why: 'No window shows it.' };
    else if (windowId !== tickedIn && tickedIn != null) answer = { ok: false, why: MOVED };
    else if (![null, id, session.realSessionId].includes(programId(session))) answer = { ok: false, why: 'There is another conversation in its terminal now.' };
    else answer = await typeInto(windowId, id, words);
    if (!answer.ok) { refuse(session, answer.why); return; }
    log.info(`[plan] session=${id} go on: sent`);
    said.set(session, { ...answer, atMs: now() });
    changed();
  }

  // --- For the pages ---

  function state() {
    const at = now();
    const last = readings.at(-1);
    return {
      nowMs: at,
      asOfMs: last?.atMs ?? null,
      limits: ['five', 'week'].flatMap((key) => (last?.[key] ? [{
        key, percent: last[key].resetsAtMs > at ? Math.floor(last[key].percent) : null, resetsAtMs: last[key].resetsAtMs, pace: paceOf(readings, key, at),
      }] : [])),
      readings: readings.filter((one) => one.atMs > at - KEEP_MS),
      stopped: stopped().map(([id, session]) => ({
        sessionId: id, title: titleOf(id), projectPath: session.projectPath, untilMs: session.sig.limit.untilMs, dueMs: session.sig.limit.untilMs === null ? null : dueOf(session),
        goOn: goOn.has(session), said: said.get(session) || null,
      })).sort((a, b) => (a.untilMs ?? Infinity) - (b.untilMs ?? Infinity) || (a.sessionId < b.sessionId ? -1 : 1)),
      words, hintsOff,
    };
  }

  /** The span a limit counts now: it began five hours or seven days before its end. */
  function spanOf(range) {
    const at = now();
    const [key, length] = range === 'week' ? ['week', WEEK_MS] : ['five', FIVE_MS];
    const end = readings.at(-1)?.[key]?.resetsAtMs;
    return { fromMs: end > at && end - length <= at ? end - length : at - length, toMs: at, exact: end > at && end - length <= at };
  }

  async function used(range) {
    const { exact, ...span } = spanOf(range);
    return { exact, ...await recent(span) };
  }

  function setGoOn(id, on) {
    const { session } = findSession(id);
    if (!session?.sig?.limit || session.exited) return { ok: false, error: 'It does not wait for a limit any more.' };
    if (on && session.sig.limit.untilMs === null) return { ok: false, error: 'Nobody has said yet when it can go on.' };
    if (on && sending.has(session)) return { ok: false, error: 'The message is on its way.' };
    if (on) goOn.set(session, registry.ownerId(findId(session)));
    else goOn.delete(session);
    said.delete(session);
    keep();
    arm();
    changed();
    return { ok: true };
  }

  function setWords(text) {
    words = cleanWords(text) || 'continue';
    keep();
    changed();
    return words;
  }

  /** kind: this sort of hint is not shown any more; null: all are again. */
  function hideHint(kind) {
    if (kind === null) hintsOff = [];
    else if (HINTS.includes(kind) && !hintsOff.includes(kind)) hintsOff = [...hintsOff, kind];
    keep();
    changed();
  }

  function registerIpc(ipcMain) {
    ipcMain.handle('plan-use', () => state());
    ipcMain.handle('plan-use-sessions', (_event, range) => used(range));
    ipcMain.handle('plan-use-go-on', (_event, id, on) => (typeof id === 'string' ? setGoOn(id, on === true) : { ok: false, error: 'This is no session.' }));
    ipcMain.handle('plan-use-words', (_event, text) => setWords(text));
    ipcMain.handle('plan-use-hide-hint', (_event, kind) => hideHint(kind));
    ipcMain.on('plan-went-on', (event, request, answer) => {
      const one = asked.get(request);
      if (!one || registry.windowIdOf(event) !== one.windowId) return;
      one.done({ ok: answer?.ok === true, why: String(answer?.why || '').slice(0, 300) });
    });
  }

  /** For the callers that must go on whatever fails here: the usage in the status bar, the signals of a session. */
  const safely = (fn) => (...args) => {
    try { fn(...args); } catch (err) { log.error('[plan]', err); }
  };

  return {
    noteUsage: safely(noteUsage), signals: safely(signals), state, used, setGoOn, setWords, hideHint, registerIpc,
    wake: safely(wake),
    /** How many sessions wait to go on by themselves. */
    waiting: () => goOn.size,
    shutdown() { clearTimer(timer); timer = null; goOn.clear(); },
  };
}

module.exports = { createPlanUse, EARLY_MS, AFTER_MS };
