'use strict';
// What became of each run of a scheduled task. A run begins when main asks a
// window to start its session, and ends with the turn of that session. The rows
// are in the database (schedule-runs-db.js, which names the states), so every
// window and the next start of the app know the same.
//
// Nothing polls. A session's signals say when it works, waits or rests; then the
// end of its transcript is read once, for the reply and for whether it was broken
// off. The only timers are for a question that stays open, and for a transcript
// that is not written yet.
//
// The run is on the session's record (_scheduleRun), which keeps it when the id of
// the session changes:
//   id       the run
//   state    its state in the database
//   seen     'working', 'waiting' or 'resting': what the signals said last
//   look     counts what was seen, so a transcript read for an earlier rest is dropped

const crypto = require('crypto');
const { nextDueAt, fireSlotKey, MAX_TICK_CATCHUP_MINUTES } = require('./public/schedule-time');

const MINUTE = 60 * 1000;
const REMIND_MS = 10 * MINUTE;
const READ_AGAIN_MS = [700, 3000];      // the title can say idle before the last line is written
const START_LIMIT_MS = 2 * MINUTE;      // a window that has not answered by then will not
const MISSED_BACK_MS = 30 * 24 * 60 * MINUTE;
const MISSED_MAX = 1000;

const REASONS = {
  closed: 'Switchboard was closed.',
  notRunning: 'Switchboard was not running.',
  asleep: 'The computer was asleep, or no window was open.',
  noAnswer: 'The window that was to start it did not answer.',
  stopped: 'You stopped it.',
  interrupted: 'You interrupted it.',
  ended: 'Claude was closed before it had finished.',
};
const isOver = (state) => state !== 'starting' && state !== 'working' && state !== 'waiting';

/** The times a schedule should have run after `from` and up to `to`: { times, first, last }, or null. */
function missedBetween(schedule, from, to) {
  const floor = to - MISSED_BACK_MS;
  const slots = new Set(); // a clock time that comes twice, when the clock is put back, is one run
  let first = null, last = null;
  const take = (at) => { slots.add(fireSlotKey(schedule, at)); first ??= at; last = at; };
  for (let at = nextDueAt(schedule, Math.max(from, floor)); at !== null && at <= to && slots.size < MISSED_MAX; at = nextDueAt(schedule, at)) take(at);
  if (first === null && from < floor) {
    const at = nextDueAt(schedule, from);
    if (at !== null && at <= to) take(at);
  }
  return first === null ? null : { times: slots.size, first, last };
}

/**
 * db               db.js
 * sessions         Map of session id -> record
 * idOf(session)    the id it has now
 * pausedReason(schedule)   why it does not run, or null
 * cliRests(session)        Claude's own status file says that the turn is over
 * readEnd(id, projectPath) schedule-run-end.js for the transcript of this session
 * remind(id)       tell the user again that this session waits
 * onChange()       a run is new or has changed
 */
function createScheduleRuns({
  db, sessions, idOf, pausedReason, cliRests, readEnd, remind, onChange, log,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let watchedUntil = null; // the times up to here were looked at
  let hasLooked = false;   // since the app started
  let over = false;        // the app ends
  const readAgain = new Set(); // runs without a reply that a page has asked about

  function change(id, patch) {
    const run = db.getScheduleRun(id);
    if (!run) return;
    db.putScheduleRun({ ...run, ...patch });
    onChange();
  }

  /** Before the first look, what was missed since the last start is not known yet. */
  function noteWatched() {
    if (hasLooked) db.setSchedulesWatchedUntil(watchedUntil);
  }

  // --- Starting ---

  function begin(scheduleId, { makesUp = null, catchUp = false } = {}) {
    const missed = catchUp ? db.listRunsOfSchedule(scheduleId).find((run) => run.state === 'missed' && !run.madeUpBy)
      : makesUp && db.getScheduleRun(makesUp);
    if (makesUp) {
      if (!missed || missed.scheduleId !== scheduleId || missed.state !== 'missed') return { error: 'That run is no longer in the list.' };
      if (missed.madeUpBy) return { error: 'This run has already been made up for.' };
    }
    const id = crypto.randomUUID();
    db.putScheduleRun({ id, scheduleId, at: now(), state: 'starting' });
    if (missed) db.putScheduleRun({ ...missed, madeUpBy: id });
    noteWatched();
    onChange();
    return { id };
  }

  function notStarted(id, reason) {
    const run = id && db.getScheduleRun(id);
    if (!run || run.state !== 'starting') return; // the first one to say why is the one that knows
    const others = db.listRunsOfSchedule(run.scheduleId).filter((one) => one.id !== id);
    for (const one of others) if (one.madeUpBy === id) db.putScheduleRun({ ...one, madeUpBy: null });
    const text = String(reason || '').trim() || 'The reason is not known.';
    const [before] = others;
    if (before?.state === 'failed' && before.reason === text) {
      // The same again, every 15 minutes perhaps: one row, or it would push out the runs that did something.
      db.removeScheduleRun(id);
      db.putScheduleRun({ ...before, at: run.at, firstAt: before.firstAt ?? before.at, times: before.times + 1 });
    } else db.putScheduleRun({ ...run, state: 'failed', reason: text, endedAt: now() });
    onChange();
  }

  /** The program of its session is there. */
  function started({ runId, scheduleId, sessionId, session }) {
    if (!db.getSchedule(scheduleId)) return;
    const asked = runId && db.getScheduleRun(runId);
    // One that was given up, and has started after all, is the same run. One that has had its session is not.
    const run = asked && asked.scheduleId === scheduleId && !asked.sessionId ? asked : { id: crypto.randomUUID(), scheduleId, at: now() };
    db.putScheduleRun({ ...run, state: 'working', sessionId, projectPath: session.projectPath || null, reason: null, endedAt: null });
    session._scheduleRun = { id: run.id, state: 'working', seen: 'resting', look: 0, timer: null };
    onChange();
  }

  /** It was due, but the run before it still works. */
  function skipped(scheduleId) {
    const run = db.listRunsOfSchedule(scheduleId).find((one) => one.state === 'working');
    if (run) change(run.id, { skipped: run.skipped + 1 });
    noteWatched();
  }

  // --- While its session runs ---

  function setState(track, state, more = {}) {
    if (track.state === state) return;
    track.state = state;
    change(track.id, { state, reason: null, reply: null, endedAt: isOver(state) ? now() : null, ...more });
  }

  function hush(track) {
    clearTimer(track.timer);
    track.timer = null;
  }

  function leave(session) {
    const track = session._scheduleRun;
    if (!track) return null;
    hush(track);
    track.look++;
    session._scheduleRun = null;
    return track;
  }

  function waits(session, track) {
    setState(track, 'waiting');
    track.timer = setTimer(() => {
      track.timer = null;
      if (session._scheduleRun === track && track.state === 'waiting') remind(idOf(session));
    }, REMIND_MS);
  }

  async function endOf(id, projectPath) {
    try { return await readEnd(id, projectPath); } catch (err) {
      log.warn(`[schedule] the end of ${id} could not be read: ${err.message}`);
      return { state: 'none', reply: '' };
    }
  }

  /** It rests: has it finished? */
  async function settle(session, track, tried = 0) {
    const { look } = track;
    const end = await endOf(idOf(session), session.projectPath);
    if (over || track.look !== look) return;
    if (end.state === 'done') setState(track, 'finished', { reply: end.reply });
    else if (end.state === 'interrupted') setState(track, 'stopped', { reason: REASONS.interrupted });
    else if (tried < READ_AGAIN_MS.length) {
      track.timer = setTimer(() => { track.timer = null; settle(session, track, tried + 1).catch(failed); }, READ_AGAIN_MS[tried]);
    } else if (end.state === 'open' && !cliRests(session)) waits(session, track); // a question that nothing has announced
    else setState(track, 'finished');
  }
  const failed = (err) => log.error('[schedule] the state of a run', err);

  /** The signals of a session changed (session-signals.js). */
  function changed(id, entry) {
    const session = sessions.get(id);
    const track = session?._scheduleRun;
    if (!track || !entry) return;
    const seen = entry.needsYou ? 'waiting' : entry.busy ? 'working' : 'resting';
    if (seen === track.seen) return;
    track.seen = seen;
    track.look++;
    hush(track);
    if (seen === 'waiting') waits(session, track);
    else if (seen === 'working') setState(track, 'working');
    else settle(session, track).catch(failed);
  }

  /** After its end the user goes on with the session on their own: that is no longer the run. */
  function typed(session, data) {
    if (session._scheduleRun && isOver(session._scheduleRun.state) && data.includes('\r')) leave(session);
  }

  /** The program of its session has ended. */
  async function ended(session, { exitCode, signal, stopRequested }) {
    const track = leave(session);
    if (!track || isOver(track.state)) return;
    if (stopRequested) { setState(track, 'stopped', { reason: REASONS.stopped }); return; }
    const end = await endOf(idOf(session), session.projectPath);
    if (over) return;
    if (end.state === 'done') setState(track, 'finished', { reply: end.reply });
    else if (end.state === 'interrupted') setState(track, 'stopped', { reason: REASONS.interrupted });
    else if (end.state === 'none' && exitCode) setState(track, 'failed', { reason: `Claude ended with code ${exitCode} before it began.` });
    else setState(track, 'stopped', { reason: exitCode ? `Claude ended with code ${exitCode}.` : signal ? 'Claude was ended from outside.' : REASONS.ended });
  }

  // --- The clock ---

  /**
   * The ticker has looked at the times up to now. What lies between its last look
   * and what this one reaches back to was missed. The catch-up after the start
   * looks at none itself, so for it the minute that has begun is missed too.
   */
  function looked(nowMs, { catchUp = false } = {}) {
    const minute = Math.floor(nowMs / MINUTE) * MINUTE;
    // The first look sees its own minute only, a later one also the ten before (schedule-time.js dueSince).
    const upTo = catchUp && !hasLooked ? nowMs : (hasLooked ? minute - MAX_TICK_CATCHUP_MINUTES * MINUTE : minute) - 1;
    const from = watchedUntil;
    const isFirst = !hasLooked;
    hasLooked = true;
    watchedUntil = nowMs;
    if (from !== null && upTo > from) {
      for (const schedule of db.listSchedules()) {
        if (pausedReason(schedule)) continue;
        const since = Math.max(from, ...['created', 'armedAt', 'lastRunAt'].map((key) => Date.parse(schedule[key] || '') || 0));
        const missed = since < upTo && missedBetween(schedule, since, upTo);
        if (!missed) continue;
        db.putScheduleRun({
          id: crypto.randomUUID(), scheduleId: schedule.id, state: 'missed', at: missed.last, times: missed.times,
          firstAt: missed.times > 1 ? missed.first : null, reason: isFirst ? REASONS.notRunning : REASONS.asleep,
        });
        onChange();
      }
    } else if (!isFirst) return;
    noteWatched();
  }

  /** What the last run of the app left open. Before the first window can start a session. */
  function startup() {
    db.removeOrphanScheduleRuns();
    watchedUntil = db.schedulesWatchedUntil();
    for (const run of db.unendedScheduleRuns()) {
      if (run.state === 'starting') { notStarted(run.id, REASONS.closed); continue; }
      db.putScheduleRun({ ...run, state: 'stopped', reason: REASONS.closed });
      // It may have finished, and the app ended before it saw that.
      endOf(run.sessionId, run.projectPath).then((end) => {
        if (!over && end.state === 'done') change(run.id, { state: 'finished', reason: null, reply: end.reply });
      }).catch(failed);
    }
  }

  /** The app ends, and its sessions with it. */
  function quitting() {
    for (const session of sessions.values()) {
      const track = leave(session);
      // One at rest may have finished just now: the next start reads its transcript.
      if (track && !isOver(track.state) && track.seen !== 'resting') setState(track, 'stopped', { reason: REASONS.closed });
    }
    over = true;
    noteWatched();
  }

  // --- For the pages ---

  /** { schedule id: its runs, newest first } */
  function list() {
    const lists = {};
    for (const run of db.listScheduleRuns()) {
      if (run.state === 'starting' && now() - run.at > START_LIMIT_MS) { notStarted(run.id, REASONS.noAnswer); return list(); }
      (lists[run.scheduleId] ||= []).push(run);
      // Its transcript was not where it was looked for, before the app had listed the session.
      if (run.state !== 'finished' || run.reply || !run.sessionId || readAgain.has(run.id)) continue;
      readAgain.add(run.id);
      endOf(run.sessionId, run.projectPath).then(({ reply }) => { if (reply && !over) change(run.id, { reply }); }).catch(failed);
    }
    return lists;
  }

  return { begin, notStarted, started, skipped, changed, typed, ended, looked, startup, quitting, list };
}

module.exports = { createScheduleRuns, missedBetween, REASONS, REMIND_MS };
