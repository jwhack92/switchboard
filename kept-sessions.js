'use strict';
// kept-sessions.js: the app's side of "Keep sessions running when Switchboard
// closes". With the setting on, the terminals of sessions and plain terminals are
// started by a process that outlives the app (terminal-holder.js); this file
// decides which way a terminal starts, and keeps a note of its session with it.
//
// With the setting off nothing here is made, started or looked for: main.js then
// starts its terminals as it always did.
//
// Not kept: tasks and the hidden Stats run. They are started elsewhere.

const fs = require('fs');
const path = require('path');
const { noteOf, isSame } = require('./kept-note');

/** A first start copies some 230 MB. A session that waits longer than this starts as one that ends with the app. */
const READY_MS = 20 * 1000;
/** And this long after it has not been had once: the process may hang, and every start would wait anew. */
const AGAIN_MS = 250;
/** The answers after which sessions of before may still run where this app does not reach them. */
const UNSURE = new Set(['no-answer', 'late', 'in-use', 'other-version']);
/** The note of a session that prints all the time is not written for every piece. */
const NOTE_MS = 250;

/**
 * createKeptSessions({ ... })
 *   dir          <userData>/terminals
 *   stopsDir     where late-start.js leaves its notes
 *   pty          starts a terminal that ends with the app
 *   onStarted    pty-spawn.js: how the start of one of those went
 *   isOn()       the setting
 *   isEnding()   the app is about to end
 *   sessions()   activeSessions
 *   idOf(session)
 *   onTrouble({ state, count, isOn } | null)   why sessions cannot go on now or those of before cannot be
 *                had: 'in-use', 'other-version', 'no-answer', 'failed' or 'late' (terminal-holder-client.js); null: nothing is wrong
 *   onHolder(pid)   the process that keeps them has answered
 *   makeClient   for the tests
 */
function createKeptSessions({
  dir, stopsDir, log, pty, onStarted: onStartedHere, isOn, isEnding, sessions, idOf, onTrouble = () => {}, onHolder,
  makeClient = defaultClient, readyMs = READY_MS, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  const kept = new WeakSet(); // the terminals that outlive the app
  const changed = new Set();  // sessions whose note may say something old
  let client = null;
  let late = null;
  let timer = null;
  let lastState = null;
  let trouble = null;
  let gone = null; // a promise from quit() on: everything has been handed over

  function theClient() {
    if (client) return client;
    client = makeClient({ dir, log, onHolder });
    late = require('./late-start').createLateStart({ pty: client, closePty: (_terminal, close) => close(), dir: stopsDir, log });
    return client;
  }

  const isKept = (session) => !!session && kept.has(session.pty);
  /** Whether it outlives a quit now. With the setting off again those from before end with the app. */
  const goesOn = (session) => isKept(session) && isOn();

  // --- Starting ---

  /** What starts the next terminal: { spawn }, as node-pty's. */
  async function starter() {
    if (!isOn() || isEnding()) return pty;
    const waited = !lastState || lastState === 'ready' || lastState === 'none';
    const asked = theClient().ready().then((got) => { noteState(got); return got; });
    const got = await within(asked, waited ? readyMs : AGAIN_MS);
    if (waited && got.state === 'late') noteState(got); // else what was wrong before still is
    return got.state === 'ready' && !isEnding() ? { spawn } : pty;
  }

  /** Whether sessions of before may still run, although this app has not got them. */
  const isUnsure = () => UNSURE.has(lastState) && !(lastState === 'other-version' && !trouble);

  function noteState({ state, count = 0, reason }) {
    if (state !== lastState) log.info(`[terminals] ${state}${count ? `, ${count} sessions` : ''}${reason ? `: ${reason}` : ''}`);
    lastState = state;
    // With the setting off only sessions of before matter.
    const isTrouble = state === 'other-version' ? count > 0 : (isOn() || state === 'no-answer') && !['ready', 'none'].includes(state);
    if (!isTrouble && !trouble) return;
    trouble = isTrouble ? { state, count, isOn: isOn() } : null;
    onTrouble(trouble);
  }

  /** Ends the sessions of an older version, which cannot be shown here. */
  async function endOlder() {
    if (trouble?.state !== 'other-version') return;
    await theClient().endAll();
    noteState({ state: 'none' });
  }

  /**
   * Has the copy of the program ready that the terminals run from, so that no session
   * waits for it, and takes old copies away; with the setting off all that nothing runs from, and what
   * is left on the disk of sessions that ended.
   */
  async function tidy() {
    if (isEnding()) return; // the app was closed soon after its start, and its database with it
    if (!isOn() && !fs.existsSync(dir)) return;
    const { place } = theClient();
    try {
      if (isOn()) await place.prepare(); else await theClient().clear();
      const removed = await place.clean({ all: !isOn() });
      if (removed.length) log.info(`[terminals] removed ${removed.join(', ')}`);
    } catch (error) { log.warn(`[terminals] ${error.message}`); }
  }

  function within(promise, ms) {
    let limit;
    const over = new Promise((resolve) => { limit = setTimer(() => resolve({ state: 'late' }), ms); });
    return Promise.race([promise, over]).finally(() => clearTimer(limit));
  }

  function spawn(file, args, options) {
    return take(late.spawn(file, args, options));
  }

  /** From here on this terminal is one that outlives the app. */
  function take(terminal) {
    const close = terminal.kill;
    // Every caller's kill: a login shell that is stopped early must not start its program after all.
    terminal.kill = () => late.closePty(terminal, () => close.call(terminal));
    kept.add(terminal);
    return terminal;
  }

  /** As pty-spawn.js: tell(true), or tell(false, reason). */
  function onStarted(terminal, tell) {
    if (kept.has(terminal)) client.onStarted(terminal, tell); else onStartedHere(terminal, tell);
  }

  // --- What an earlier run of the app has left ---

  /** Whether there may be something. Only two names are looked for, also with the setting off: the sessions of before could not be reached otherwise. */
  const mayHaveLeft = () => ['holder.json', 'ended'].some((name) => fs.existsSync(path.join(dir, name)));

  /** terminal-holder-client.js find(). Starts nothing. */
  async function find() {
    const got = await theClient().find();
    noteState(got);
    return got;
  }

  /** One of the terminals find() named: { terminal, screen, from, gap }, or null when it is gone. */
  async function takeOver(key) {
    const got = await theClient().attach(key);
    if (got) take(got.terminal);
    return got;
  }

  // --- The notes ---

  function saveNote(session) {
    changed.delete(session);
    if (!isKept(session) || session.exited) return;
    const id = idOf(session);
    if (!id) return;
    const note = noteOf(id, session, { at: session.pty.position });
    if (isSame(note, session.pty.note)) return;
    if (!session.pty.setNote(note)) log.warn(`[terminals] the note of session=${id} is too long`);
  }

  function saveNotes() {
    clearTimer(timer);
    timer = null;
    for (const session of [...changed]) saveNote(session);
  }

  /** Something of this session may have changed. Cheap: it is called for every piece of output. */
  function touch(session) {
    if (!isKept(session)) return;
    changed.add(session);
    timer ??= setTimer(saveNotes, NOTE_MS);
  }

  /** For what changes without a word to anybody. */
  function touchAll() {
    for (const session of sessions().values()) touch(session);
  }

  // --- The end of the app ---

  /**
   * For before-quit. ends: the user wants them ended. Returns whether a session
   * goes on: those that do not are the caller's to close.
   */
  function quit({ ends = false } = {}) {
    const held = [...sessions().values()].filter((session) => isKept(session) && !session.exited);
    const goOn = !ends && isOn();
    if (goOn) for (const session of held) saveNote(session);
    if (timer) clearTimer(timer);
    timer = null;
    if (client) {
      const all = !goOn && held.length ? client.endAll() : null;
      gone = Promise.all([all, client.leave()]).catch((err) => log.warn(`[terminals] at the quit: ${err.message}`));
      log.info(`[terminals] ${held.length} ${goOn ? 'go on' : 'are ended'}`);
    }
    return (session) => goOn && isKept(session);
  }

  return { isOn, isKept, goesOn, starter, onStarted, mayHaveLeft, find, takeOver, endOlder, tidy, trouble: () => trouble, isUnsure, saveNote, touch, touchAll, quit, leaving: () => gone };
}

function defaultClient({ dir, log, onHolder }) {
  const place = require('./terminal-holder-place').createHolderPlace({ dir, log });
  return Object.assign(require('./terminal-holder-client').createHolderClient({ dir, place, log, onHolder }), { place });
}

module.exports = { createKeptSessions, READY_MS, AGAIN_MS, NOTE_MS };
