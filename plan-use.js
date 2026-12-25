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
// Going on: at the time each session the user ticked gets one message, one of them
// first and the others when that one works (go-on-queue.js). The tick is
// taken off before it is tried, so there is never a second one. The window that
// shows the session types it (public/prompt-typing.js), by the rules of a saved
// prompt and only at an empty prompt. A tick is for the session as it was then: one
// that is in another window since loses it. It does not outlive the app either;
// which there were is saved, so that the next start can say so.
//
// With the setting goOnAfterLimit every session gets such a tick when a limit stops
// it while the app looks on. All others that were stopped are in a notice when the
// limit is over (public/after-limit.js): also those from before a start of the app.

const { readingOf, cleanReadings, addReading, paceOf, averageOf, KEEP_MS } = require('./plan-pace');
const { createGoOnQueue, NO_ANSWER_MS } = require('./go-on-queue');
const { ALONE } = require('./typing-turns');
const { createLimitWhy } = require('./limit-why');
const { mayBeInTurn } = require('./public/session-state');
const { createTurnsSeen } = require('./turn-end');

const EARLY_MS = 45 * 60 * 1000;       // a limit met only shortly before it begins anew is no news
const LOOK_AGAIN_MS = [400, 2000, 5000, 15000, 40000]; // the state of the program can come before its last line, on a busy computer long before
const ONE_LOOK_MS = [2000];            // at one that rests already
const BACK_LOOK_MS = [0, 2000];        // at one that went on without the app: before the first window counts what happened
const AFTER_MS = 60 * 1000;            // the service's clock and this one are not the same
const AWAKE_MS = 15 * 1000;            // the network needs a moment after sleep
const LATE_MS = 30 * 1000;             // a timer that comes so late: the computer slept
const ANSWER_MS = 5 * 60 * 1000;       // the timers of a hidden window run slowly
const TIMER_MAX_MS = 2 ** 31 - 1;
const SAME_TIME_MS = 61 * 60 * 1000;   // the words name the hour, the service the second
const EARLY_CLOCK_MS = 10 * 60 * 1000; // a limit met again so soon after its end: the clock here is ahead
const TRY_AGAIN_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const STOPPED_KEPT_MS = 8 * DAY_MS;    // longer than any limit
const WORDS_MAX = 500;
const ME = 'go on';                    // for typing-turns.js
const MOVED = 'It was moved to another window since it was ticked.';
const HINTS = ['context', 'cache', 'agents'];

const cleanWords = (text) => String(text ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim().slice(0, WORDS_MAX);

/**
 * findSession(id)   { id, session } under the id it has now; session is null when it has ended
 * noteLimit(session, id, limit)   keeps it with the session's signals and tells the windows (session-signals.js)
 * readLimit(id)     { limit, atMs, isOpen } of session-limit.js, or null
 * lastUsage()       the last reading of usage-source.js, without a request
 * recent(q), limit(q), noteLimits(parts, atMs)   token-usage.js: who used the tokens, how a limit rose, and a reading for its history
 * noticeOn()        the setting
 * riseNoticeOn()    the one for a limit that rises fast (limit-why.js)
 * halted()          why everything automatic is stopped now, or ''
 * inTurn(session)   whether a turn of it runs, or may run (session-signals.js): a workflow can go on after it
 * programId(session)   the id its Claude Code says it has, or null (cli-status.js): it knows of a /clear first
 * isAside(id)       the user set it aside (session-aside.js) or archived it
 * autoOn()          the setting goOnAfterLimit
 * lastDone(id)      what it was at before the limit, or '' (session-limit.js)
 * turns             typing-turns.js: no other part of the app types into the session at the same time
 */
function createPlanUse({
  activeSessions, registry, log, load, save, findSession, noteLimit, noteFailed = () => {}, readLimit, lastUsage, recent, limit = async () => ({ error: 'no store' }), noteLimits = () => {},
  titleOf, noticeOn, riseNoticeOn = () => false, halted, programId = () => null, inTurn = (session) => !!session.sig?.busy,
  isAside = () => false, autoOn = () => false, lastDone = async () => '', turns = ALONE,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let saved = {};
  try { saved = load() || {}; } catch (err) { log.error('[plan] not read:', err); }
  let readings = cleanReadings(saved.readings, now());
  let problem = null;            // why the last reading brought no numbers: a reason of usage-source.js
  let words = cleanWords(saved.words) || 'continue';
  let hintsOff = HINTS.filter((kind) => Array.isArray(saved.hintsOff) && saved.hintsOff.includes(kind));
  const told = { five: Number(saved.told?.five) || 0, week: Number(saved.told?.week) || 0, rise: Number(saved.told?.rise) || 0 }; // the end of the span the note was about; rise: when it was told
  const turnEnded = createTurnsSeen({ seen: new WeakMap(), now });
  const saysBusy = new WeakSet();   // the records whose program said "busy" the last time
  const backInTurn = new WeakSet(); // the records that came back while a turn ran, or nobody could say yet that none did
  const listed = new Set();      // the records that stopped at a limit, as the pages know them
  const limitIds = new WeakMap(); // record -> the id under which it stopped
  const goOn = new Map();        // the ones among them the user ticked -> the window that showed it then
  const toldOver = new WeakSet(); // the windows know that its limit is over
  const seen = new WeakSet();
  const said = new WeakMap();    // record -> { ok, why, atMs } of the last try
  const sentAt = new WeakMap();  // record -> when it got the message
  const asked = new Map();       // number -> resolve
  let asks = 0;
  const sending = new Set();     // the records whose message is on its way
  let timer = null;
  let awakeAtMs = 0;             // nothing is sent before
  let isClosed = false;
  const lastLimit = new WeakMap(); // record -> { which, atMs, untilMs } of the limit it met last
  let hasGuessed = false;          // the time of its limit was taken for one just before (textMsOf)
  const watched = new WeakSet();   // the limit ended a turn while the app looked on
  const autoFor = new WeakMap();   // record -> atMs of the limit it was ticked for by the setting: once for each
  const heldTicks = new WeakMap(); // record -> { atMs, windowId }: the tick it had when it began to work, for the limit of that moment
  const handled = new WeakMap();   // record -> atMs of the limit the notice says nothing about any more
  let again = null;                // { atMs, untilMs, count, goOn }: a limit was met again while they went on
  let shownNotice = 'null';
  // Those that had stopped when the app was closed: id -> { atMs }. They are looked at when they are opened again.
  const before = new Map((Array.isArray(saved.stopped) ? saved.stopped : [])
    .filter((one) => typeof one?.id === 'string' && one.atMs > now() - STOPPED_KEPT_MS).map(({ id, atMs }) => [id, { atMs }]));
  let lost = Array.isArray(saved.ticked) ? saved.ticked.filter((id) => typeof id === 'string') : []; // ticked when the app was closed

  const queue = createGoOnQueue({
    send: ({ session, windowId, byHand }) => send(session, windowId, byHand), onAgain: metAgain,
    holdMs: () => Math.min(awakeAtMs - now(), AWAKE_MS), log, now, setTimer, clearTimer,
  });

  const limitWhy = createLimitWhy({
    store: { recent, limit, noteLimits }, log, now, titleOf, noticeOn: riseNoticeOn,
    tell: (rise) => tellOne('plan-use-rise', rise), toldAtMs: told.rise, onTold: (atMs) => { told.rise = atMs; keep(); },
  });
  limitWhy.noted(readings, false);

  function keep() {
    if (isClosed) return; // the sessions end now, and that is no news about them
    const at = new Map(before);
    for (const [id, session] of stopped()) {
      const { atMs } = session.sig.limit;
      if (handled.get(session) !== atMs) at.set(id, { atMs }); // the next start says nothing about what was dismissed
    }
    const ticked = [...goOn.keys()].map(findId).filter(Boolean);
    try { save({ readings, words, hintsOff, told, ticked: [...lost, ...ticked], stopped: [...at].map(([id, { atMs }]) => ({ id, atMs })) }); } catch (err) { log.error('[plan] not saved:', err); }
  }
  function changed() {
    registry.broadcast('plan-use-changed');
    tellNotice();
  }

  // --- The limits ---

  function noteUsage(verdict) {
    tellLost(); // a window asked, so there is one that can say it
    const reading = readingOf(verdict);
    // An answer without a single limit that can be read is no answer either.
    const why = reading ? null : (verdict?.kind === 'unknown' && verdict.reason) || 'no_five_hour';
    const isOther = why !== problem;
    problem = why;
    const next = addReading(readings, reading);
    if (next === readings) {
      if (isOther) changed();
      return;
    }
    readings = next;
    limitWhy.noted(readings);
    for (const [id, session] of stopped()) {
      setLimit(session, id, session.sig.limit);
      tickByItself(session);
    }
    tellEarly();
    keep();
    arm();
    changed();
  }

  /** A line in the window the user is in, or in the first one. False: there is none. */
  function tellOne(channel, what) {
    const windows = registry.allWindows();
    const win = windows.find((one) => one.isFocused()) || windows[0];
    return !!win && !!registry.sendTo(win.id, channel, what);
  }

  /** Once for each span of a limit: at this pace it is met long before it begins anew. */
  function tellEarly() {
    if (!noticeOn()) return;
    for (const key of ['five', 'week']) {
      const pace = paceOf(readings, key, now());
      const resetsAtMs = readings.at(-1)[key]?.resetsAtMs;
      if (pace?.kind !== 'until' || resetsAtMs - pace.atMs <= EARLY_MS || Math.abs(resetsAtMs - told[key]) < 10 * 60 * 1000) continue;
      if (!tellOne('plan-use-early', { key, atMs: pace.atMs, resetsAtMs })) continue;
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

  /** The limits of the last reading, the two that everybody has first. */
  function limitsNow() {
    const at = now();
    const last = readings.at(-1);
    if (!last) return [];
    const paced = (key) => paceOf(readings, key, at) || averageOf(readings, key, at);
    const show = (key, name, { percent, resetsAtMs }) => ({ key, name, percent: resetsAtMs > at ? Math.floor(percent) : null, resetsAtMs, pace: paced(key) });
    return [
      ...(last.five ? [show('five', 'Five hours', last.five)] : last.fiveRests ? [{ key: 'five', name: 'Five hours', percent: 0, resetsAtMs: null, pace: null }] : []),
      ...(last.week ? [show('week', 'Week', last.week)] : []),
      ...(last.others || []).map((one) => show(one.key, one.name, one)),
    ];
  }

  /** For the status bar: the limit that ends the work first, at the pace of the last hour or because it is used up; null when they last. */
  function ahead() {
    const short = limitsNow().filter(({ pace }) => pace?.kind === 'reached' || (pace?.kind === 'until' && !pace.isWhole));
    // Of those that are used up the one that keeps the user waiting longest.
    const reached = short.filter(({ pace }) => pace.kind === 'reached').sort((a, b) => b.resetsAtMs - a.resetsAtMs)[0];
    const first = reached || short.sort((a, b) => a.pace.atMs - b.pace.atMs)[0];
    return first ? { name: first.name, kind: first.pace.kind, atMs: first.pace.atMs ?? null, resetsAtMs: first.resetsAtMs } : null;
  }

  /** Whether a limit that counts for this model is used up: one of the two for all, or its own. */
  function isUsedUp(model = '') {
    const family = /^claude-([a-z]+)/.exec(model)?.[1];
    const counts = ({ key, name }) => ['five', 'week'].includes(key) || (!!family && name.toLowerCase().includes(family));
    if (limitsNow().some((one) => counts(one) && one.pace?.kind === 'reached')) return true;
    // A session has met one. Not when the service says since then that there is room again: another plan, or a reset.
    const last = readings.at(-1);
    return stopped().some(([, { sig: { limit } }]) => limit.untilMs > now() && !limit.isOfModel
      && !(last?.atMs > limit.atMs && last[limit.which]?.percent < 100));
  }

  // --- The sessions that stopped ---

  const stopped = () => [...activeSessions].filter(([, session]) => !session.exited && !session.stopRequested && !session.isPlainTerminal && session.sig?.limit);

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
    lastLimit.set(session, { which: limit.which, atMs: limit.atMs, untilMs });
    noteLimit(session, id, { which: limit.which, atMs: limit.atMs, textMs: limit.textMs, untilMs, goOn: isWaiting(session), ...(limit.isOfModel ? { isOfModel: true } : {}) });
  }

  /** It got the message a moment ago, and has not begun: a second one would be sent with it. */
  const isJustSent = (session) => Math.abs(now() - (sentAt.get(session) ?? -Infinity)) < NO_ANSWER_MS;

  /** It has a tick, or its turn comes in a moment. */
  const isWaiting = (session) => goOn.has(session) || queue.has(session);

  /** The rows of all windows say whether it goes on by itself. */
  function tellRow(session) {
    const id = findId(session);
    const limit = session.sig?.limit;
    if (id !== null && limit && !!limit.goOn !== isWaiting(session)) noteLimit(session, id, { ...limit, goOn: isWaiting(session) });
  }

  /**
   * When it can go on by the words of a limit that was met. The service says "resets 3pm" also a moment
   * after 3pm by this clock, and that is not tomorrow: then in a few minutes. Once: said again, it is believed.
   */
  function textMsOf(session, { which, atMs, untilMs }) {
    const last = lastLimit.get(session);
    if (!last || hasGuessed || last.which !== which || last.untilMs === null || untilMs === null) return untilMs;
    const since = atMs - last.untilMs;
    const later = untilMs - last.untilMs;
    const isSameWords = Math.abs(later - DAY_MS) <= SAME_TIME_MS || later > STOPPED_KEPT_MS; // with a date it is next year
    if (since < 0 || since >= EARLY_CLOCK_MS || !isSameWords) return untilMs;
    hasGuessed = true; // for all of them: each would be tried in turn
    return atMs + TRY_AGAIN_MS;
  }

  /** /model and /effort look like work for a moment, and it still stands at the same limit after that: so does the tick. */
  function tickAgain(session, atMs) {
    const held = heldTicks.get(session);
    heldTicks.delete(session);
    if (held?.atMs !== atMs || isWaiting(session) || !(session.sig?.limit?.untilMs > now())) return;
    goOn.set(session, held.windowId);
    tellRow(session);
  }

  /** The setting: a tick for each limit that stopped the session while the app looked on, when its end is known. */
  function tickByItself(session) {
    const limit = session.sig?.limit;
    if (!limit || !autoOn() || !watched.has(session) || isWaiting(session) || autoFor.get(session) === limit.atMs) return;
    if (limit.untilMs === null || limit.untilMs <= Math.max(limit.atMs, now())) return; // over at once: it would be told again and again
    autoFor.set(session, limit.atMs);
    goOn.set(session, null); // in whichever window it is
    tellRow(session);
  }

  async function look(session, sinceMs, { tries = LOOK_AGAIN_MS, onlyOpen = false, isWatched = false, isBack = false } = {}) {
    const lookedAt = findId(session);
    const isRest = () => findId(session) === lookedAt && !session.exited && !inTurn(session);
    if (lookedAt === null) return;
    for (const [i, ms] of tries.entries()) {
      await new Promise((resolve) => { setTimer(resolve, ms); });
      if (!isRest()) return;
      let end = null;
      try { end = await readLimit(lookedAt); } catch (err) { log.warn('[plan] not read:', err.message); }
      if (!isRest()) return;
      if (end?.error && i < tries.length - 1) continue; // the file was held for a moment
      if (!end || end.error) return;
      if (end.isOpen && i < tries.length - 1) continue; // its last line is not written yet
      if (end.limit && end.limit.atMs < sinceMs && !i) continue; // or it is the one before this turn
      if (end.limit) {
        if (isBack) return; // signals() sees to those
        const { which, atMs, untilMs } = end.limit;
        if (onlyOpen && !(untilMs > now())) return;
        log.info(`[plan] session=${lookedAt} stopped at a limit (${which})`);
        said.delete(session);
        if (isWatched && atMs >= sinceMs) watched.add(session); // not one from before that was only opened again
        setLimit(session, lookedAt, { which, atMs, textMs: textMsOf(session, { which, atMs, untilMs }), isOfModel: end.limit.isOfModel });
        tickAgain(session, atMs);
        tickByItself(session);
        if (isWatched && session.sig?.limit && !end.limit.isOfModel) queue.limited(session.sig.limit);
        keep();
        arm();
        changed();
        return;
      }
      if (end.atMs >= sinceMs) { // the end of this turn is written, and is no limit
        if ((isWatched || isBack) && end.failed) noteFailed(session, lookedAt, end.failed);
        hasGuessed = false;
        heldTicks.delete(session);
        queue.worked(session);
        return;
      }
    }
  }

  /** They went on without the app (kept-return.js): a turn that failed then says so, and one that had before does again. */
  function cameBack(ids) {
    for (const id of ids) {
      const session = activeSessions.get(id);
      if (!session || session.exited || session.isPlainTerminal) continue;
      if (inTurn(session)) backInTurn.add(session); // its transcript is not read yet: the turn may be over, and only a workflow runs
      else lookBack(session);
    }
  }

  function lookBack(session) { look(session, 0, { tries: BACK_LOOK_MS, isBack: true }); }

  function findId(session) {
    for (const [id, one] of activeSessions) if (one === session) return id;
    return null;
  }

  function forget(session, isOther) {
    sentAt.delete(session); // it began, so the next limit is another matter
    listed.delete(session);
    if (goOn.has(session) && !isOther && !session.exited) heldTicks.set(session, { atMs: lastLimit.get(session)?.atMs, windowId: goOn.get(session) });
    else heldTicks.delete(session);
    goOn.delete(session);
    queue.remove(session);
    keep();
    arm();
    changed();
  }

  /** Takes the tick off, and says why nothing is sent. */
  function refuse(session, why) {
    if (goOn.delete(session)) keep();
    if (session.sig?.limit) handled.set(session, session.sig.limit.atMs); // it has been told
    tellRow(session);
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
      forget(one, isOther); // ended, it goes on, or another conversation is in its terminal
      if (isOther && one.sig?.limit) noteLimit(one, at, null);
    }
    dropMoved();
    tellNotice(); // it may be set aside
    const session = activeSessions.get(id);
    if (!session || session.isPlainTerminal || !entry?.live) return;
    const since = turnEnded(session, entry);
    const wentBusy = entry.busy && !saysBusy.has(session);
    if (entry.busy) saysBusy.add(session); else saysBusy.delete(session);
    if (mayBeInTurn(entry)) {
      // One that rested has begun when it says so. While a workflow runs it says so all along, and an Enter is no proof yet.
      if (wentBusy || !entry.turnUnsure) queue.busy(session);
      return;
    }
    if (backInTurn.delete(session)) lookBack(session);
    // One that is opened again, while a limit is used up: it may have stopped before.
    if (!seen.has(session)) {
      seen.add(session);
      const last = readings.at(-1);
      if (before.delete(id)) look(session, 0, { tries: ONE_LOOK_MS });
      else if ([last?.five, last?.week].some((part) => part?.percent >= 100 && part.resetsAtMs > now())) look(session, 0, { tries: ONE_LOOK_MS, onlyOpen: true });
    }
    if (since === null) return;
    queue.idle(session);
    look(session, since, { isWatched: true });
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
      ...(goOn.has(session) || dueOf(session) > at ? [dueOf(session)] : []), // the notice comes then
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
    for (const [id, session] of stopped()) {
      const { untilMs } = session.sig.limit;
      if (untilMs === null || untilMs > now() || toldOver.has(session)) continue;
      toldOver.add(session);
      noteLimit(session, id, session.sig.limit); // the rows say another thing now
    }
    const due = stopped().map(([, session]) => session).filter((session) => goOn.has(session) && dueOf(session) <= now());
    const next = due.map((session) => ({ session, windowId: goOn.get(session), byHand: false }));
    for (const session of due) goOn.delete(session); // before the try: never twice
    if (due.length) keep();
    startQueue(next);
    arm();
    changed();
  }

  function startQueue(list) {
    if (!list.length) return;
    again = null;
    queue.add(list);
    for (const { session } of list) tellRow(session);
  }

  /** A limit was met again while they went on: the others did not get theirs, and it holds for all. */
  function metAgain(limit, left) {
    const { which, untilMs } = limit;
    const isLater = untilMs > now();
    log.info(`[plan] a limit was met again: ${left.length} not sent`);
    for (const [id, session] of stopped()) {
      const own = session.sig.limit;
      if (own.untilMs === null || own.untilMs > now()) continue;
      if (own.atMs === limit.atMs) continue; // the one that met it
      const newMs = isLater ? untilMs : null; // nobody knows when, then
      toldOver.delete(session);
      handled.delete(session);
      lastLimit.set(session, { which, atMs: own.atMs, untilMs: newMs });
      noteLimit(session, id, { ...own, which, textMs: newMs, untilMs: newMs });
    }
    for (const { session, windowId, byHand } of left) {
      if (isLater && !byHand && session.sig?.limit) goOn.set(session, windowId);
      tellRow(session);
    }
    again = { atMs: limit.atMs, untilMs: isLater ? untilMs : null, count: left.length, goOn: left.filter(({ session }) => goOn.has(session)).length };
    keep();
    arm();
    changed();
  }

  // --- The notice when a limit is over ---

  /** Those it is about: the limit is over, and nothing is on its way or was said about them. */
  const overNow = () => stopped().filter(([id, session]) => dueOf(session) <= now() && !isWaiting(session) && !sending.has(session)
    && handled.get(session) !== session.sig.limit.atMs && !isAside(id)).map(([id]) => id);

  /** It holds for a session still, is not over, and none was stopped later whose limit is. */
  function isAgainNews(over) {
    if (again.untilMs !== null && again.untilMs + AFTER_MS <= now()) return false;
    if (over.some((id) => activeSessions.get(id).sig.limit.atMs > again.atMs)) return false;
    return stopped().some(([, { sig: { limit } }]) => limit.atMs === again.atMs || limit.untilMs === again.untilMs);
  }

  function noticeNow() {
    const over = overNow();
    if (again && isAgainNews(over)) {
      const { untilMs, count, goOn: going } = again;
      return { kind: 'again', untilMs, count, goOn: going };
    }
    return over.length ? { kind: 'over', count: over.length } : null;
  }

  /** The same in every window. */
  function tellNotice() {
    const notice = noticeNow();
    const text = JSON.stringify(notice);
    if (text === shownNotice || isClosed) return;
    shownNotice = text;
    registry.broadcast('after-limit', notice);
  }

  function dismissNotice() {
    const wasAgain = noticeNow()?.kind === 'again';
    again = null;
    if (!wasAgain) for (const id of overNow()) {
      const session = activeSessions.get(id);
      handled.set(session, session.sig.limit.atMs);
    }
    keep();
    tellNotice();
  }

  /** For the list behind "Choose…". What each was doing is read now. */
  function chooseList() {
    const at = now();
    return Promise.all(stopped().map(async ([id, session]) => ({
      sessionId: id, title: titleOf(id), projectPath: session.projectPath, untilMs: session.sig.limit.untilMs,
      isOver: dueOf(session) <= at, isAside: isAside(id), isWaiting: isWaiting(session) || sending.has(session) || isJustSent(session),
      doing: await Promise.resolve(lastDone(id)).catch(() => '') || '',
    })));
  }

  /** By hand, now. ids: null for all the notice is about. */
  function continueNow(ids) {
    const stop = halted();
    if (stop) return { ok: false, error: `Everything automatic is stopped: ${stop}` };
    const list = (ids === null ? overNow() : ids).map((id) => findSession(id).session)
      .filter((session) => session?.sig?.limit && !session.exited && !isAside(findId(session)) && !queue.has(session) && !sending.has(session) && !isJustSent(session));
    if (!list.length) return { ok: false, error: 'None of them waits any more.' };
    for (const session of list) { goOn.delete(session); said.delete(session); }
    startQueue(list.map((session) => ({ session, windowId: registry.ownerId(findId(session)), byHand: true })));
    keep();
    arm();
    changed();
    return { ok: true, count: list.length };
  }

  /** "Continue in new session": the work goes on there. Told to go on as well, two sessions would do the same. For this limit only. */
  function handedOn(id) {
    const { session } = findSession(id);
    const limit = session?.sig?.limit;
    if (!limit) return;
    goOn.delete(session);
    queue.remove(session);
    handled.set(session, limit.atMs);
    autoFor.set(session, limit.atMs);
    tellRow(session);
    keep();
    arm();
    changed();
  }

  /** The setting was changed. */
  function settingsSaved(patch) {
    if (!('goOnAfterLimit' in patch)) return;
    for (const [, session] of stopped()) {
      if (patch.goOnAfterLimit === true) tickByItself(session);
      else if (isWaiting(session) && !goOn.get(session) && autoFor.get(session) === session.sig.limit.atMs) {
        goOn.delete(session);
        queue.remove(session);
        autoFor.delete(session); // turned on again, it counts again
        tellRow(session);
      }
    }
    keep();
    arm();
    changed();
  }

  function typeInto(windowId, id, text) {
    return new Promise((resolve) => {
      const request = ++asks;
      const late = setTimer(() => { asked.delete(request); resolve({ ok: false, isUnsure: true, why: 'Its window did not answer. Look at the session before you send it again.' }); }, ANSWER_MS);
      asked.set(request, { windowId, done: (answer) => { clearTimer(late); asked.delete(request); resolve(answer); } });
      if (!registry.sendTo(windowId, 'plan-go-on', request, id, text, now() + ANSWER_MS)) asked.get(request).done({ ok: false, why: 'No window shows it.' });
    });
  }

  /** tickedIn: the window that showed it when the user ticked it. byHand: the user said now. True when it was sent. */
  async function send(session, tickedIn, byHand) {
    sending.add(session);
    try { return await trySend(session, tickedIn, byHand) === true; } finally {
      sending.delete(session);
      tellRow(session);
      tellNotice();
    }
  }

  /** Whether its transcript ends with something newer than the limit: it is held in another program too, and went on there. */
  async function wentOn(session) {
    const id = findId(session);
    const limit = session.sig?.limit;
    if (id === null || !limit) return false;
    let end = null;
    try { end = await readLimit(id); } catch (err) { log.warn('[plan] not read:', err.message); }
    return !!end && !end.error && end.atMs > limit.atMs && session.sig?.limit?.atMs === limit.atMs && findId(session) === id;
  }

  async function trySend(session, tickedIn, byHand) {
    // Both first: nothing is awaited between the looks below and the typing.
    let isElsewhere;
    do {
      // One of its next messages may be on its way, or a message to all: then it goes on with that, and gets no second one.
      while (turns.isTaken(session, ME)) await turns.whenFree(session, ME);
      isElsewhere = await wentOn(session);
    } while (turns.isTaken(session, ME));
    const id = findId(session);
    if (isElsewhere) {
      log.info(`[plan] session=${id} go on: not sent, it went on in another program`);
      noteLimit(session, id, null);
      return;
    }
    const stop = halted();
    const windowId = id ? registry.ownerId(id) : null;
    let answer;
    if (!id || session.exited) answer = { ok: false, why: 'It has ended.' };
    else if (!session.sig?.limit || inTurn(session) || id !== limitIds.get(session)) return; // it goes on already, or there is nothing to go on with. If not, the notice has it
    else if (session.stopRequested || isAside(id)) return; // it can wait: that is what the user said last
    else if (!byHand && dueOf(session) > now()) { // another limit is used up since, or the clock was set back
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
    else {
      turns.take(session, ME);
      handled.set(session, session.sig.limit.atMs);
      sentAt.set(session, now()); // before the answer: it can begin before that, and forget() takes this away then
      answer = await typeInto(windowId, id, words);
      if (!answer.ok) sentAt.delete(session);
      turns.give(session, ME, { sent: answer.ok || answer.isUnsure === true });
    }
    if (!answer.ok) { refuse(session, answer.why); return; }
    log.info(`[plan] session=${id} go on: sent`);
    said.set(session, { ...answer, atMs: now() });
    changed();
    return true;
  }

  /** The page that was to type is gone, by a reload too, and will not answer. Else the session would be held until ANSWER_MS is over. */
  function pageGone(windowId) {
    for (const one of [...asked.values()]) {
      if (one.windowId === windowId) one.done({ ok: false, isUnsure: true, why: 'Its window was closed or loaded again while it was typed. Look at the session before you send it again.' });
    }
  }

  // --- For the pages ---

  function state() {
    const at = now();
    const last = readings.at(-1);
    return {
      nowMs: at,
      asOfMs: last?.atMs ?? null,
      problem,
      limits: limitsNow(),
      readings: readings.filter((one) => one.atMs > at - KEEP_MS),
      stopped: stopped().map(([id, session]) => ({
        sessionId: id, title: titleOf(id), projectPath: session.projectPath, untilMs: session.sig.limit.untilMs, dueMs: session.sig.limit.untilMs === null ? null : dueOf(session),
        goOn: isWaiting(session), said: said.get(session) || null,
      })).sort((a, b) => (a.untilMs ?? Infinity) - (b.untilMs ?? Infinity) || (a.sessionId < b.sessionId ? -1 : 1)),
      words, hintsOff,
    };
  }

  function setGoOn(id, on) {
    const { session } = findSession(id);
    if (!session?.sig?.limit || session.exited) return { ok: false, error: 'It does not wait for a limit any more.' };
    if (on && session.sig.limit.untilMs === null) return { ok: false, error: 'Nobody has said yet when it can go on.' };
    if (sending.has(session)) return { ok: false, error: 'The message is on its way.' };
    if (on && isJustSent(session)) return { ok: false, error: 'It got the message a moment ago.' };
    if (on && queue.has(session)) return { ok: true };
    if (on) goOn.set(session, registry.ownerId(findId(session)));
    else { goOn.delete(session); queue.remove(session); }
    said.delete(session);
    tellRow(session);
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
    ipcMain.handle('plan-use-sessions', (_event, range, key) => limitWhy.used(range, typeof key === 'string' ? key : null));
    ipcMain.handle('plan-use-limit', (_event, range, key) => limitWhy.rose(range, key));
    ipcMain.handle('plan-use-go-on', (_event, id, on) => (typeof id === 'string' ? setGoOn(id, on === true) : { ok: false, error: 'This is no session.' }));
    ipcMain.handle('plan-use-words', (_event, text) => setWords(text));
    ipcMain.handle('plan-use-hide-hint', (_event, kind) => hideHint(kind));
    ipcMain.handle('after-limit', () => noticeNow());
    ipcMain.handle('after-limit-list', () => chooseList());
    ipcMain.handle('after-limit-continue', (_event, ids) => continueNow(Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : null));
    ipcMain.handle('after-limit-dismiss', () => dismissNotice());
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
    noteUsage: safely(noteUsage), signals: safely(signals), state, used: limitWhy.used,
    ahead: () => { try { return ahead(); } catch (err) { log.error('[plan]', err); return null; } }, isUsedUp, setGoOn, setWords, hideHint, registerIpc,
    wake: safely(wake), settingsSaved: safely(settingsSaved), handedOn: safely(handedOn), cameBack: safely(cameBack), pageGone: safely(pageGone),
    /** How many sessions wait to go on by themselves. */
    waiting: () => goOn.size,
    shutdown() { keep(); isClosed = true; clearTimer(timer); timer = null; goOn.clear(); queue.clear(); },
  };
}

module.exports = { createPlanUse, EARLY_MS, AFTER_MS };
