'use strict';
// "Message all sessions": each message and, for every recipient, one copy that
// waits until it can be typed safely. Kept in main, so every window shows the
// same list and a copy follows its session record through a re-key.
//
// The window that shows a session reads its screen and offers it here. This file
// decides, types the text, and types the Enter only after the window has seen the
// text alone in the input box. Text typed into an open question could answer it:
// every doubt holds.

const { bracketedPaste } = require('./public/prompt-text');

/** A question announces itself about 6 s after the title went idle. */
const NOTICE_MS = 8000;
/** For a screen and a title that disagree: later than the latest such notice seen (32.1 s). */
const ODD_IDLE_MS = 35000;
/** How often the windows are asked to look at sessions with a copy waiting. */
const LOOK_EVERY_MS = 3000;
/** A copy typed and not reported on for this long is given up. */
const SENDING_MS = 60000;
const MAX_TEXT = 2000;
/** Messages kept for the list; one with a copy still under way is never dropped. */
const KEPT = 20;

/**
 * What a terminal sends by itself (focus, mouse, replies to queries): nobody
 * typed it. A string reply has more than its two first bytes; Alt and ] or P
 * are only those two.
 */
const TERMINAL_REPLY = /^\x1b(?:[\]P_][\s\S]|\[(?:[<?>M]|[IO]$|\d+;\d+R$))/;

/** Why this text is not sent to a session, or ''. */
function checkText(text) {
  if (typeof text !== 'string' || !text.trim()) return 'Write a message first.';
  if (text.length > MAX_TEXT) return `The message is too long: at most ${MAX_TEXT} characters.`;
  // Those a paste leaves out (prompt-text.js), and \r: the box has to show the text as it is.
  if (/[\x00-\x08\x0b-\x1f\x7f-\x9f]/.test(text)) return 'The message holds a character that cannot be typed.';
  if (/^\s*[/!#&]/.test(text)) return 'A message that starts with / ! # or & is a command to Claude Code. Start it with a word.';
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
 *   titleBusy   the last telling title: true, false, or undefined before the first
 *   idleMs      how long the title has been idle
 *   keyMs       how long ago the user typed into the session (Infinity: never)
 */
function holdReason({ screen, asked, stopState, titleBusy, idleMs, keyMs }) {
  if (stopState !== 'none') return 'stopping';
  if (asked || screen === 'question') return 'question';
  if (!(keyMs >= NOTICE_MS)) return 'typing';
  if (screen === 'draft') return 'draft';
  if (screen !== 'empty' && screen !== 'working') return 'screen';
  if (typeof titleBusy !== 'boolean') return 'starting';
  if (titleBusy) return '';
  return idleMs >= (screen === 'working' ? ODD_IDLE_MS : NOTICE_MS) ? '' : 'settling';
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
 */
function createMessageAll({
  resolve, idOf, ownerOf, stopStateOf, write, onChange, onEnter = () => {}, log,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let messages = [];              // oldest first
  let nextId = 1;
  const lastKeyAt = new WeakMap();   // session record -> when the user last typed into it

  const live = (session) => !!session && !session.exited && !session.isPlainTerminal;
  const underWay = (copy) => copy.state === 'waiting' || copy.state === 'sending';
  const copiesOf = (session) => messages.flatMap((m) => m.copies).filter((c) => c.session === session);
  // Two sources, and either one holds: the status file of Claude Code itself
  // (cli-status.js), and needs-you (session-signals.js) from its notices and its
  // screen. A file that says busy knows better than a needs-you left over from an
  // answered question. A session that is set aside asks all the same.
  const asked = (session) => {
    const file = session._cli?.status;
    return file === 'waiting' || (!!session.sig?.needsYou && file !== 'busy');
  };
  const idleMs = (session) => (Number.isFinite(session._idleSince) ? now() - session._idleSince : 0);

  function snapshot() {
    return messages.map(({ id, text, atMs, copies }) => ({
      id, text, atMs,
      copies: copies.map((copy) => {
        copy.sessionId = idOf(copy.session) || copy.sessionId;
        const hidden = copy.state === 'waiting' && ownerOf(copy.sessionId) == null;
        return { copyId: copy.copyId, sessionId: copy.sessionId, state: copy.state, reason: hidden ? 'hidden' : copy.reason };
      }),
    }));
  }

  const changed = (look = false) => onChange(snapshot(), look);

  let lookTimer = null;
  function keepLooking() {
    if (lookTimer || !messages.some((m) => m.copies.some((c) => c.state === 'waiting'))) return;
    lookTimer = setTimer(() => {
      lookTimer = null;
      changed(true);
      keepLooking();
    }, LOOK_EVERY_MS);
  }

  function finish(copy, state, reason = null) {
    if (copy.timer) clearTimer(copy.timer);
    copy.timer = null;
    copy.state = state;
    copy.reason = reason;
    log.info(`[message-all] copy=${copy.copyId} session=${idOf(copy.session) || copy.sessionId} ${state}${reason ? ' ' + reason : ''}`);
  }

  function create(text, sessionIds) {
    const error = checkText(text);
    if (error) return { ok: false, error };
    const sessions = new Set((Array.isArray(sessionIds) ? sessionIds : []).map(resolve).filter(live));
    if (!sessions.size) return { ok: false, error: 'None of the chosen sessions is running.' };
    const message = { id: nextId++, text, atMs: now() };
    message.copies = [...sessions].map((session) => ({
      copyId: nextId++, message, session, sessionId: idOf(session), state: 'waiting', reason: null,
      typedAtMs: null, windowId: null, entered: false, timer: null,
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

  /** The window that shows the session has just read its screen. Types the oldest waiting copy, or says why not. */
  function offer(windowId, sessionId, screen) {
    const session = resolve(sessionId);
    if (!live(session) || windowId == null || ownerOf(idOf(session)) !== windowId) return { typed: false };
    const copies = copiesOf(session);
    const waiting = copies.filter((c) => c.state === 'waiting');
    if (!waiting.length || copies.some((c) => c.state === 'sending')) return { typed: false };
    const keyAt = lastKeyAt.get(session);
    let reason = holdReason({
      screen, asked: asked(session), stopState: stopStateOf(session), titleBusy: session._titleBusy,
      idleMs: idleMs(session), keyMs: keyAt === undefined ? Infinity : now() - keyAt,
    });
    const [copy] = waiting;
    if (!reason && !write(session, keysFor(copy.message.text))) reason = 'stopping';
    if (reason) {
      const stale = waiting.filter((c) => c.reason !== reason);
      for (const c of stale) c.reason = reason;
      if (stale.length) changed();
      return { typed: false, reason };
    }
    copy.state = 'sending';
    copy.reason = null;
    copy.typedAtMs = now();
    copy.windowId = windowId;
    copy.timer = setTimer(() => { finish(copy, 'dropped', 'lost'); changed(); }, SENDING_MS);
    log.info(`[message-all] copy=${copy.copyId} session=${idOf(session)} typed screen=${screen}`);
    changed();
    return { typed: true, copyId: copy.copyId, text: copy.message.text };
  }

  const sendingCopy = (windowId, copyId) => messages.flatMap((m) => m.copies)
    .find((c) => c.copyId === copyId && c.state === 'sending' && c.windowId === windowId);

  /** The window sees the text alone in the input box: 'entered', 'later' (look again), or 'stop'. */
  function enter(windowId, copyId) {
    const copy = sendingCopy(windowId, copyId);
    if (!copy || copy.entered) return 'stop';
    const { session } = copy;
    const id = idOf(session);
    const typedOver = lastKeyAt.get(session) >= copy.typedAtMs;
    if (!live(session) || id === null || ownerOf(id) !== windowId || stopStateOf(session) !== 'none' || typedOver) {
      finish(copy, 'dropped', 'unsent');
      changed();
      return 'stop';
    }
    // The turn ended after the text went in: a question may be about to open.
    if (asked(session) || (session._titleBusy === false && idleMs(session) < NOTICE_MS)) return 'later';
    if (!write(session, '\r')) return 'later';
    copy.entered = true;
    onEnter(session, id);
    return 'entered';
  }

  /** What became of a typed copy: 'sent', 'stuck' (Enter left it in the box) or 'unsent' (no Enter was typed). */
  function done(windowId, copyId, outcome) {
    const copy = sendingCopy(windowId, copyId);
    if (!copy) return;
    if (outcome === 'sent' && copy.entered) finish(copy, 'sent');
    else finish(copy, 'dropped', copy.entered ? 'stuck' : 'unsent');
    changed();
  }

  /** The user, or a button of the app, typed into the session. */
  function typed(session, data) {
    if (typeof data === 'string' && data && !TERMINAL_REPLY.test(data)) lastKeyAt.set(session, now());
  }

  function ended(session) {
    const copies = copiesOf(session).filter(underWay);
    for (const copy of copies) finish(copy, 'dropped', 'ended');
    if (copies.length) changed();
  }

  return { create, cancel, offer, enter, done, typed, ended, snapshot };
}

module.exports = { createMessageAll, holdReason, checkText, keysFor, NOTICE_MS, ODD_IDLE_MS, LOOK_EVERY_MS, SENDING_MS, KEPT };
