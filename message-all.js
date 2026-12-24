'use strict';
// "Message all sessions": each message and, for every recipient, one copy that
// waits until it can be typed safely. Kept in main, so every window shows the
// same list and a copy follows its session record through a re-key.
//
// The window that shows a session reads its screen and offers it here. This file
// decides, types the text, and types the Enter only after the window has seen the
// text alone in the input box. Text typed into an open question could answer it:
// every doubt holds. So a reading counts only while it is the newest: with it
// comes the number of the last piece of output in it (session-handover.js), and
// a piece that main has and the window had not can be a question.
//
// A change of the model or the effort (public/model-choice.js) is such a message too:
// "/model <name>" or "/effort <level>". It alone waits until the turn has ended, and
// afterwards it is looked up what Claude Code answered. So does "/mcp reconnect ide" (link-again.js).
// A workflow that goes on after the turn holds none of them up, though the program says "busy" (turn-end.js).

const { bracketedPaste, TERMINAL_REPLY } = require('./public/prompt-text');
const { lineOf, readAnswer } = require('./public/model-words');
const { ALONE } = require('./typing-turns');

/** A question announces itself about 6 s after the title went idle. */
const NOTICE_MS = 8000;
/** For a screen and a title that disagree: later than the latest such notice seen (32.1 s). */
const ODD_IDLE_MS = 35000;
/** How often the windows are asked to look at sessions with a copy waiting. */
const LOOK_EVERY_MS = 3000;
/** Looks in a row that a window leaves unanswered before the list says so: its page hangs, or has crashed. */
const MISSED_LOOKS = 4;
/** A copy typed and not reported on for this long is given up. */
const SENDING_MS = 60000;
const MAX_TEXT = 2000;
const ME = 'message all'; // for typing-turns.js
/** Messages kept for the list; one with a copy still under way is never dropped. */
const KEPT = 20;

/** Why this text is not sent to a session, or ''. */
function checkText(text) {
  if (typeof text !== 'string' || !text.trim()) return 'Write a message first.';
  if (text.length > MAX_TEXT) return `The message is too long: at most ${MAX_TEXT} characters.`;
  // Those a paste leaves out (prompt-text.js), and \r: the box has to show the text as it is.
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return 'The message holds a character that cannot be typed.';
  if (/^\s*[/!#&]/.test(text)) return 'A message that starts with / ! # or & is a command to Claude Code. Start it with a word.';
  if (/^(?:exit|quit|:wq!?|:q!?)$/i.test(text.trim())) return `A message of only "${text.trim()}" would end the sessions. Write more than that word.`;
  if (!/\p{L}.*\p{L}/su.test(text)) return 'Write at least one word: a single letter or number could answer a question.';
  if (/\\\s*$/.test(text)) return 'A message cannot end with a backslash: Claude Code would start a new line instead of sending it.';
  return '';
}

/** What puts the text into the input box: one bracketed paste, as Ctrl+V sends it. Without the Enter. */
const keysFor = (text) => bracketedPaste(text);

/**
 * Why a waiting copy is not typed now, or ''.
 *   screen      promptScreen's state, read by the window that shows the session
 *   asked       main knows of an unanswered question
 *   stopState   pty-guard's: 'none' when nothing is stopping it
 *   titleBusy   the last telling title: true, false, or undefined before the first (activity, below)
 *   idleMs      how long the title has been idle
 *   keyMs       how long ago the user typed into the session (Infinity: never)
 *   behind      main has output that was not on the screen when it was read
 *   isCommand   it is for an idle session only
 *   isUnsure    a turn had ended, and what came after it may have begun another one
 */
function holdReason({ screen, asked, stopState, titleBusy, idleMs, keyMs, behind, isCommand = false, isUnsure = false }) {
  if (stopState !== 'none') return 'stopping';
  if (asked || screen === 'question') return 'question';
  if (!(keyMs >= NOTICE_MS)) return 'typing';
  if (screen === 'draft') return 'draft';
  if (screen !== 'empty' && screen !== 'working') return 'screen';
  if (typeof titleBusy !== 'boolean') return 'starting';
  if (isCommand && (titleBusy || screen === 'working')) return isUnsure && screen !== 'working' ? 'unsure' : 'turn';
  if (!titleBusy && !(idleMs >= (screen === 'working' ? ODD_IDLE_MS : NOTICE_MS))) return 'settling';
  return behind ? 'changing' : '';
}

/**
 * resolve(id)         the live session record behind an id, an earlier one too, or null
 * idOf(session)       the id the record lives under now, or null
 * ownerOf(id)         the id of the window that shows it, or null
 * stopStateOf(session), write(session, data) -> boolean   pty-guard's
 * onChange(list, look)   after every change, with snapshot(); look: the windows read
 *                     their sessions now (a new message, and every LOOK_EVERY_MS while one
 *                     waits). From here, because a hidden window's own timers run late.
 * onEnter(session, id)   an Enter of ours reached the session
 * turns               typing-turns.js: no other part of the app types into the session at the same time
 * answerTo(session, what, sentAtMs)   what its transcript says about a change of the model or effort, or '' (session-model.js)
 * onAnswer(session, what, said, sentAtMs)   what Claude Code said to such a change
 * turnEnd(session)    { overMs }, { isUnsure } or null (session-signals.js)
 */
function createMessageAll({
  resolve, idOf, ownerOf, stopStateOf, write, onChange, onEnter = () => {}, answerTo = async () => '', onAnswer = () => {}, turnEnd = () => null, turns = ALONE, log,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let messages = [];              // oldest first
  let nextId = 1;
  const lastKeyAt = new WeakMap();   // session record -> when the user last typed into it
  const missedLooks = new WeakMap(); // session record -> looks its window has not answered, in a row

  const live = (session) => !!session && !session.exited && !session.isPlainTerminal;
  const underWay = (copy) => copy.state === 'waiting' || copy.state === 'sending';
  /** "/mcp reconnect ide" (link-again.js) is for the program, whatever conversation is in it, and nobody misses it. */
  const isForLink = (copy) => copy.message.choice?.what === 'ide';
  /** It was for a failure that is over. */
  const hasGoneOn = ({ failedAtMs, session }) => failedAtMs !== undefined && (!session.sig?.failed || session.sig.failedAtMs !== failedAtMs);
  const copiesOf = (session) => messages.flatMap((m) => m.copies).filter((c) => c.session === session);
  // Two sources, and either one holds: the status file of Claude Code itself
  // (cli-status.js), and needs-you (session-signals.js) from its notices and its
  // screen. A file that says busy knows better than a needs-you left over from an
  // answered question. A session that is set aside asks all the same.
  const asked = (session) => {
    const file = session._cli?.status;
    return file === 'waiting' || (!!session.sig?.needsYou && file !== 'busy');
  };
  const isSilent = (session) => missedLooks.get(session) >= MISSED_LOOKS;
  const isBehind = (session, mark) => !Number.isInteger(mark) || mark !== session.outputMark;

  /**
   * Whether it works, and how long it has not: by its titles, or by its status file while there was no title.
   * For a command by the file whenever it speaks: its title can stay busy after a turn. And both can while a
   * workflow runs: then the end of the turn counts, as the transcript has it.
   */
  function activity(session, isCommand = false) {
    const file = session._cli;
    const byFile = (isCommand || typeof session._titleBusy !== 'boolean') && (file?.status === 'busy' || file?.status === 'idle');
    const since = byFile ? file.at : session._idleSince;
    const titleBusy = byFile ? file.status === 'busy' : session._titleBusy;
    const end = isCommand && titleBusy ? turnEnd(session) : null;
    if (end?.overMs) return { titleBusy: false, idleMs: now() - end.overMs };
    return { titleBusy, idleMs: Number.isFinite(since) ? now() - since : 0, isUnsure: !!end?.isUnsure };
  }

  const idNow = (copy) => (copy.session && idOf(copy.session)) || copy.sessionId;

  function snapshot() {
    return messages.map(({ id, text, atMs, choice, copies }) => ({
      id, text, atMs, ...(choice && { choice: { ...choice } }),
      copies: copies.map((copy) => {
        copy.sessionId = idNow(copy);
        let { reason } = copy;
        if (copy.state === 'waiting') {
          if (ownerOf(copy.sessionId) == null) reason = 'hidden';
          else if (isSilent(copy.session)) reason = 'silent';
        }
        return { copyId: copy.copyId, sessionId: copy.sessionId, state: copy.state, reason, ...(copy.result && { ...copy.result }) };
      }),
    }));
  }

  const changed = (look = false) => onChange(snapshot(), look);

  /** The look before this one is over: offer() has set every session back that was offered. */
  function countMissedLooks() {
    const copies = messages.flatMap((m) => m.copies);
    for (const session of new Set(copies.filter((c) => c.state === 'waiting').map((c) => c.session))) {
      // No window has it, or its window is busy with an earlier copy.
      const excused = ownerOf(idOf(session)) == null || copies.some((c) => c.session === session && c.state === 'sending');
      missedLooks.set(session, excused ? 0 : (missedLooks.get(session) || 0) + 1);
    }
  }

  let lookTimer = null;
  function keepLooking() {
    if (lookTimer || !messages.some((m) => m.copies.some((c) => c.state === 'waiting'))) return;
    lookTimer = setTimer(() => {
      lookTimer = null;
      countMissedLooks();
      changed(true);
      keepLooking();
    }, LOOK_EVERY_MS);
  }

  function finish(copy, state, reason = null) {
    if (copy.timer) clearTimer(copy.timer);
    copy.timer = null;
    if (copy.state === 'sending') turns.give(copy.session, ME, { sent: copy.entered });
    copy.state = state;
    copy.reason = reason;
    log.info(`[message-all] copy=${copy.copyId} session=${idNow(copy)} ${state}${reason ? ' ' + reason : ''}`);
  }

  function create(text, sessionIds) {
    const error = checkText(text);
    return error ? { ok: false, error } : add(text, sessionIds);
  }

  /** choice: { what: 'model' | 'effort' | 'ide', value }. The one that waits for the same thing in a session is taken back: the last word counts. */
  function choose(choice, sessionIds) {
    const line = lineOf(choice);
    if (!line) return { ok: false, error: 'This is not a name that can be typed: letters, digits, dots, dashes and brackets only.' };
    return add(line, sessionIds, { what: choice.what, value: choice.value });
  }

  /** Its last turn failed and no other one runs, and nothing speaks for it or to it: no question, no limit, no text at its prompt, no message that waits. */
  function canGoOn(session) {
    const { failed, failedAtMs, limit, unsent, needsYou, busy } = session.sig || {};
    return !!failed && !limit && !unsent && !needsYou && (!busy || !!turnEnd(session)?.overMs) && !asked(session)
      && !copiesOf(session).some((c) => underWay(c) || (c.failedAtMs === failedAtMs && c.state === 'sent')); // sent, and its turn has not begun yet
  }

  /** For those whose turn failed (public/away-go-on.js). A copy is good for that failure only: who went on by hand meanwhile gets none. → { ok, ids } */
  function goOn(text, sessionIds) {
    const error = checkText(text);
    if (error) return { ok: false, error };
    const ids = (Array.isArray(sessionIds) ? sessionIds : []).filter((id) => {
      const session = resolve(id);
      return live(session) && canGoOn(session);
    });
    return ids.length ? { ...add(text, ids, null, true), ids } : { ok: true, ids };
  }

  function add(text, sessionIds, choice = null, isGoOn = false) {
    const sessions = new Set((Array.isArray(sessionIds) ? sessionIds : []).map(resolve).filter(live));
    if (!sessions.size) return { ok: false, error: 'None of the chosen sessions is running.' };
    if (choice) {
      const older = messages.filter((m) => m.choice?.what === choice.what).flatMap((m) => m.copies);
      for (const copy of older) if (copy.state === 'waiting' && sessions.has(copy.session)) finish(copy, 'canceled');
    }
    const message = { id: nextId++, text, atMs: now(), choice };
    message.copies = [...sessions].map((session) => ({
      copyId: nextId++, message, session, sessionId: idOf(session), state: 'waiting', reason: null,
      typedAtMs: null, windowId: null, entered: false, timer: null, ...(isGoOn && { failedAtMs: session.sig.failedAtMs }),
    }));
    messages.push(message);
    while (messages.length > KEPT) {
      const old = messages.find((m) => !m.copies.some(underWay));
      if (!old) break;
      messages = messages.filter((m) => m !== old);
    }
    log.info(`[message-all] message=${message.id} chars=${text.length} copies=${message.copies.length}`);
    changed(true);
    keepLooking();
    return { ok: true, id: message.id, count: message.copies.length };
  }

  /** Cancels one waiting copy, or with no copyId every waiting copy of the message. */
  function cancel(messageId, copyId = null) {
    const message = messages.find((m) => m.id === messageId);
    const copies = (message ? message.copies : [])
      .filter((c) => c.state === 'waiting' && (copyId === null || c.copyId === copyId));
    for (const copy of copies) finish(copy, 'canceled');
    if (copies.length) changed();
    return { ok: copies.length > 0 };
  }

  /** The window that shows the session has just read its screen, up to piece `mark` of its output. Types the oldest waiting copy, or says why not. */
  function offer(windowId, sessionId, screen, mark) {
    const session = resolve(sessionId);
    if (!live(session) || windowId == null || ownerOf(idOf(session)) !== windowId) return { typed: false };
    const wasSilent = isSilent(session);
    missedLooks.delete(session);
    const copies = copiesOf(session);
    const over = copies.filter((c) => c.state === 'waiting' && hasGoneOn(c));
    for (const copy of over) finish(copy, 'canceled');
    if (over.length) changed();
    const waiting = copies.filter((c) => c.state === 'waiting');
    if (!waiting.length || copies.some((c) => c.state === 'sending')) return { typed: false };
    const keyAt = lastKeyAt.get(session);
    const copy = waiting.find((c) => !isForLink(c)) || waiting[0]; // what the user wrote may be typed in a turn, and does not wait for that line
    const isCommand = !!copy.message.choice;
    let reason = holdReason({
      screen, asked: asked(session), stopState: stopStateOf(session), ...activity(session, isCommand), isCommand,
      keyMs: keyAt === undefined ? Infinity : now() - keyAt, behind: isBehind(session, mark),
    });
    if (!reason && !turns.take(session, ME)) reason = 'other';
    if (!reason && !write(session, keysFor(copy.message.text))) {
      turns.give(session, ME);
      reason = 'stopping';
    }
    if (reason) {
      const stale = waiting.filter((c) => c.reason !== reason);
      for (const c of stale) c.reason = reason;
      if (stale.length || wasSilent) changed();
      return { typed: false, reason };
    }
    copy.state = 'sending';
    copy.reason = null;
    copy.typedAtMs = now();
    copy.windowId = windowId;
    copy.timer = setTimer(() => { finish(copy, 'dropped', 'lost'); changed(); }, SENDING_MS);
    log.info(`[message-all] copy=${copy.copyId} session=${idOf(session)} typed screen=${screen}`);
    changed();
    return { typed: true, copyId: copy.copyId, text: copy.message.text, ...(isCommand && { isCommand }) };
  }

  const sendingCopy = (windowId, copyId) => messages.flatMap((m) => m.copies)
    .find((c) => c.copyId === copyId && c.state === 'sending' && c.windowId === windowId);

  /** The window sees the text alone in the input box, on a screen up to piece `mark`: 'entered', 'later' (look again), or 'stop'. */
  function enter(windowId, copyId, mark) {
    const copy = sendingCopy(windowId, copyId);
    if (!copy || copy.entered) return 'stop';
    const { session } = copy;
    const id = idOf(session);
    const typedOver = lastKeyAt.get(session) >= copy.typedAtMs;
    if (!live(session) || id === null || ownerOf(id) !== windowId || stopStateOf(session) !== 'none' || typedOver
      || now() - copy.typedAtMs > SENDING_MS) { // the computer slept: the timer is only late
      finish(copy, 'dropped', 'unsent');
      changed();
      return 'stop';
    }
    // The turn ended after the text went in: a question may be about to open. Or one
    // is in the output the window had not drawn yet, and this Enter would answer it.
    const { titleBusy, idleMs } = activity(session, !!copy.message.choice);
    // A turn began by itself after the text went in: a command would wait in it, and come at its end.
    if (copy.message.choice && titleBusy) return 'later';
    if (asked(session) || (titleBusy === false && idleMs < NOTICE_MS) || isBehind(session, mark)) return 'later';
    if (!write(session, '\r')) return 'later';
    copy.entered = true;
    copy.enteredAtMs = now();
    onEnter(session, id);
    return 'entered';
  }

  /**
   * What became of a typed copy: 'sent', 'stuck' (Enter left it in the box), 'unclear' (after the Enter there was no box to see) or 'unsent' (no Enter was typed).
   * said: what the screen shows as the answer to a command, or ''.
   */
  function done(windowId, copyId, outcome, said = '') {
    const copy = sendingCopy(windowId, copyId);
    if (!copy) return;
    const { choice } = copy.message;
    if (outcome === 'sent' && copy.entered) finish(copy, 'sent');
    else finish(copy, 'dropped', !copy.entered ? 'unsent' : outcome !== 'unclear' ? 'stuck' : choice ? 'asks' : 'lost');
    if (choice && copy.state === 'sent') tellAnswer(copy, choice.what, typeof said === 'string' ? said : '');
    changed();
  }

  /** Whether the change took effect, by what Claude Code said: on the screen, else in the transcript. Until then the copy has no result. */
  function tellAnswer(copy, what, onScreen) {
    const { session, enteredAtMs } = copy;
    const take = (said) => {
      copy.result = { took: readAnswer(what, said).took, said: said.slice(0, 300) };
      if (said) onAnswer(session, what, said, enteredAtMs);
    };
    if (onScreen) { take(onScreen); return; }
    answerTo(session, what, enteredAtMs).catch(() => '').then((said) => { take(said); changed(); });
  }

  /** The page that was to look for the text is gone, by a reload too: nobody presses Enter, or says what became of it. */
  function pageGone(windowId) {
    const gone = messages.flatMap((m) => m.copies).filter((c) => c.state === 'sending' && c.windowId === windowId);
    for (const copy of gone) finish(copy, 'dropped', copy.entered ? 'lost' : 'unsent');
    if (gone.length) changed();
  }

  /** The user, or a button of the app, typed into the session. */
  function typed(session, data) {
    if (typeof data === 'string' && data && !TERMINAL_REPLY.test(data)) lastKeyAt.set(session, now());
  }

  /** A message is on its way to it: a stop drops it (stop-rest.js). */
  const goesTo = (id) => { const session = resolve(id); return live(session) && copiesOf(session).some((copy) => underWay(copy) && !isForLink(copy)); };

  function ended(session) {
    const all = copiesOf(session);
    const open = all.filter(underWay);
    for (const copy of open) finish(copy, 'dropped', copy.entered ? 'lost' : 'ended');
    // The list outlives the session, its record with all its output should not.
    for (const copy of all) {
      copy.sessionId = idNow(copy);
      copy.session = null;
    }
    if (open.length) changed();
  }

  /** Another conversation is in its terminal (/resume). What was for the one that was left is not for that. */
  function left(session, oldId) {
    const all = copiesOf(session).filter((copy) => copy.state !== 'sending' && !(copy.state === 'waiting' && isForLink(copy)));
    const waiting = all.filter((copy) => copy.state === 'waiting');
    for (const copy of all) Object.assign(copy, { sessionId: oldId, session: null });
    for (const copy of waiting) finish(copy, 'dropped', 'left');
    if (all.length) changed();
  }

  /** It goes on under another id: the lists of the windows name it by the one it has. */
  const rekeyed = (session) => { if (copiesOf(session).length) changed(); };

  return { create, goOn, choose, cancel, offer, enter, done, pageGone, typed, ended, left, rekeyed, goesTo, snapshot };
}

module.exports = { createMessageAll, holdReason, checkText, keysFor, NOTICE_MS, ODD_IDLE_MS, LOOK_EVERY_MS, MISSED_LOOKS, SENDING_MS, KEPT };
