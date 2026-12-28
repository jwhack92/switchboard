'use strict';
// card-texts.js: where each session stands, written by a small model for its card: { where, now, next, isYours }.
//
// A page says which sessions have a card on screen, and only for those a text is written, one at a time for the
// whole app. Nothing else asks for one. What is looked at is the state: the turn is over, or the user sent
// something a moment ago, or it has worked for a while, and there are words in the transcript that the last text
// did not have. So a text can never bring about the next one: neither its own words nor those of the program
// that wrote it stand in that transcript, and nothing here goes by what a window draws.
//
// Another text for the page can go the same way (askOther): it takes its turn among these, and counts in the same hour.
//
//   card-text-words.js        what is sent, and what is read out of the answer
//   claude-once.js            the process, one for each text
//   session-standing-read.js  what was said in the session, read by the thread of session-files.js

const crypto = require('crypto');
const { mayBeInTurn } = require('./public/session-state');
const { RULES, messageFor, readText } = require('./card-text-words');

const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-6'];
const SETTLE_MS = 1500;                // the last line of a turn can come after its end
const AFTER_SENT_MS = 20_000;          // by then Claude has mostly said what it makes of it
const WHILE_WORKING_MS = 10 * 60_000;
const APART_MS = 2 * 60_000;           // between two texts of one session, but the end of a turn of the user's has its own at once
const AT_ONCE_IN_AN_HOUR = 20;         // while fewer texts than this were written: the others need their part of the hour
const PEEK_MS = SETTLE_MS + 250;       // just after the reading for a text, which says the same
const PEEK_APART_MS = 60_000;          // between two at the beginning of a turn: some begin by themselves, one after the other
const PEEK_AGAIN_MS = 3_000;           // when it could not be read
const TYPED_BEFORE_MS = 5_000;         // a turn begins so soon after what was typed
const LOOK_APART_MS = 30_000;          // between two readings that brought nothing new
const MOST_IN_AN_HOUR = 60;
const HOUR_MS = 60 * 60_000;
const MOST_FAILURES = 3;
const PAUSE_MS = 30 * 60_000;
const LOOK_AGAIN_MS = 60_000;          // whether a limit is over, or starts are allowed again
const MOST_TRIES = 2;                  // for the same words
const OF_THE_WORDS = ['too much', 'empty']; // these errors come again with the same words; with any other Claude was not reached
const LONGEST_WAIT_MS = 2 * 60 * 60_000; // then it was, but refuses these words, or it is away for long
const MOST_UNREAD = 3;                 // readings in a row that failed; after them only when more is written
const MOST_KEPT = 200;
const MOST_CARDS = 200;
const MOST_STATES = 400;

const isText = (value) => typeof value === 'string';

/**
 * What was kept, as far as it can be read: [[id, { where, now, next, isYours, atMs, wordsMs }]], the oldest first. No turn of
 * before the start goes on. One of an older version does not know whose turn it is: its words count as new, for one more text.
 */
function keptTexts(stored) {
  return (Array.isArray(stored) ? stored : [])
    .filter((one) => one && isText(one.id) && isText(one.where) && isText(one.now) && isText(one.next) && Number.isFinite(one.atMs))
    .map(({ id, where, next, isYours, atMs, wordsMs }) => [id, { where, now: '', next, isYours: isYours === true, atMs, wordsMs: typeof isYours === 'boolean' && Number(wordsMs) || 0 }]).slice(-MOST_KEPT);
}

/**
 * once                  claude-once.js
 * entryOf(id)           the signals of a session (session-signals.js), or null
 * standing(id)          session-standing-read.js, or null
 * titleOf(id)
 * isLimited(model)      whether a limit of the plan that counts for the model is reached
 * haltedNow()           whether all starts are stopped
 * settings()            { isOn, model }
 * isSeen(windowId)      whether a window can be seen
 * load(), save(list)    the texts
 * loadStarts(), saveStarts(list)   when the runs of the last hour began: a start of the app is no new hour
 */
function createCardTexts({
  registry, log, once, entryOf, standing, titleOf, isLimited, haltedNow, settings, isSeen = () => true, load, save, loadStarts = () => null, saveStarts = () => {},
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let texts = new Map();
  try { texts = new Map(keptTexts(load())); } catch (err) { log.error('[card-texts] not read:', err.message); }
  const pages = new Map();   // window id → the sessions with a card on screen there
  const heard = new WeakSet();
  const states = new Map();  // id → see stateOf(), of the sessions with a card
  let writing = null;        // the id whose text is written now, or whose words are read
  let other = null;          // { rules, message, onStart, done }: a text that is for no card, and comes before the next one
  let starts = [];
  try { starts = [...(loadStarts() || [])].filter(Number.isFinite); } catch (err) { log.error('[card-texts] the runs of the last hour were not read:', err.message); }
  let failures = 0;
  let pausedUntilMs = 0;
  let timer = null;
  let peekTimer = null;
  let isClosed = false;

  const chosen = () => {
    const { isOn, model } = settings();
    return { isOn: isOn !== false, model: MODELS.includes(model) ? model : MODELS[0] };
  };

  function stateOf(id) {
    let state = states.get(id);
    if (state) return state;
    const entry = entryOf(id);
    const isWorking = mayBeInTurn(entry);
    states.set(id, state = {
      isWorking, sinceMs: isWorking ? entry.busySinceMs || now() : 0, promptMs: entry?.turn?.promptAtMs || 0,
      sentMs: isWorking ? entry.busySinceMs || now() : 0, // when the user may have sent something that no text has yet
      isNew: true,           // the transcript can have words that were not looked at
      lookedMs: 0, startedMs: Math.min(texts.get(id)?.atMs || 0, now()), workedMs: 0,
      beganMs: isWorking ? entry.busySinceMs || now() : 0, // the last turn
      heldMs: 0,             // the words that were read may have a text then, and not before
      seenMs: 0,             // when the user went to it last
      peekMs: now() + PEEK_MS, peekedMs: 0, // whether its step is done is looked at then, 0: known; and was at last
      unpeeked: 0,           // how often that failed in a row
      unread: 0,
      triedMs: 0, tries: 0,  // the words a text could not be written for, and how often it was tried
      hopeless: 0,           // how many of those tries failed for these words
      laterMs: 0,            // Claude was not reached for them: not before this
    });
    return state;
  }

  const wanted = () => new Set([...pages].flatMap(([windowId, ids]) => (isSeen(windowId) ? ids : [])));

  // --- When ---

  /** The next moment at which it is worth to look at the words of a session. */
  function dueAt(id) {
    const state = stateOf(id);
    if (!state.isNew) return Infinity;
    const at = !state.isWorking ? state.sinceMs + SETTLE_MS : Math.min(
      state.sentMs ? state.sentMs + AFTER_SENT_MS : Infinity,
      Math.max(texts.get(id)?.atMs || 0, state.sinceMs, state.workedMs) + WHILE_WORKING_MS,
    );
    return Math.max(at, state.heldMs, state.lookedMs && state.lookedMs + LOOK_APART_MS, state.laterMs);
  }

  /** Until when no text may be written at all, or 0. */
  function heldUntil() {
    if (pausedUntilMs > now()) return pausedUntilMs;
    if (haltedNow() || isLimited(chosen().model)) return now() + LOOK_AGAIN_MS;
    starts = starts.filter((ms) => ms > now() - HOUR_MS && ms <= now());
    return starts.length >= MOST_IN_AN_HOUR ? starts[0] + HOUR_MS : 0;
  }

  /**
   * What the user typed or chose since the text was the step: it does not wait then. The hook's time of a prompt is no
   * measure: notices count there. Without a next step the card does not go on asking for what is done.
   */
  function answered(id, typedMs) {
    const old = texts.get(id);
    if (!old?.isYours || typedMs <= old.wordsMs) return;
    texts.set(id, { ...old, next: '', isYours: false });
    saveAll();
    tell(id);
  }

  /** Whether a step is done is looked at also while a text is written for another session, and while none may be. */
  function planPeek() {
    clearTimer(peekTimer);
    peekTimer = null;
    if (isClosed || !chosen().isOn) return;
    const due = [...wanted()].filter((id) => texts.get(id)?.isYours && stateOf(id).peekMs).map((id) => ({ id, atMs: stateOf(id).peekMs }));
    const [first] = due.sort((a, b) => a.atMs - b.atMs);
    if (!first) return;
    peekTimer = setTimer(() => peek(first.id), first.atMs - now());
    peekTimer?.unref?.();
  }

  async function peek(id) {
    const state = stateOf(id);
    Object.assign(state, { peekMs: 0, peekedMs: now() });
    planPeek();
    const words = await standing(id).catch(() => ({ error: 'not read' }));
    if (isClosed || !words) return;
    if (!words.error) { answered(id, words.typedMs); return; }
    if (state.peekMs || ++state.unpeeked >= MOST_UNREAD) return;
    state.peekMs = now() + PEEK_AGAIN_MS;
    planPeek();
  }

  function plan() {
    planPeek();
    clearTimer(timer);
    timer = null;
    if (other && !writing) { writeOther(); return; }
    if (isClosed || writing || !chosen().isOn) return;
    const ids = wanted();
    // One without a card stays known: it is not to get a text sooner because its card was away for a moment.
    for (const id of [...states.keys()].slice(0, -MOST_STATES)) if (!ids.has(id)) states.delete(id);
    const held = heldUntil();
    const [first] = [...ids].map((id) => ({ id, atMs: Math.max(dueAt(id), held) })).filter(({ atMs }) => atMs < Infinity).sort((a, b) => a.atMs - b.atMs);
    if (!first) return;
    if (first.atMs <= now()) { look(first.id); return; }
    timer = setTimer(plan, first.atMs - now());
    timer?.unref?.();
  }

  /** Whether these words are worth a text, by the time and by what the last one had. */
  function isWorth(id, state, { pieces, wordsMs, typedMs }) {
    const had = Math.max(texts.get(id)?.wordsMs || 0, state.hopeless >= MOST_TRIES ? state.triedMs : 0);
    if (!pieces.length || wordsMs <= had) return false;
    if (!state.isWorking || (typedMs > had && now() - typedMs >= AFTER_SENT_MS)) return true;
    return now() - Math.max(texts.get(id)?.atMs || 0, state.sinceMs, state.workedMs) >= WHILE_WORKING_MS;
  }

  /** Until when these words wait for the one before them. The end of a turn that the user began is what the card is for. */
  function heldFor(id, state, { wordsMs, typedMs }) {
    const isAnswer = starts.length < AT_ONCE_IN_AN_HOUR && !state.isWorking && typedMs > 0 && wordsMs !== state.triedMs
      && (typedMs > (texts.get(id)?.wordsMs || 0) || (state.beganMs > 0 && typedMs >= state.beganMs - TYPED_BEFORE_MS));
    return isAnswer || !state.startedMs ? 0 : state.startedMs + APART_MS;
  }

  async function look(id) {
    writing = id;
    const state = stateOf(id);
    const { sentMs } = state;
    try {
      state.isNew = false; // what is written from here on is new again
      state.lookedMs = now();
      let words = null;
      try { words = await standing(id); } catch (err) { log.warn(`[card-texts] not read: ${err.message}`); words = { error: err.message }; }
      if (isClosed || !words) return; // without a transcript its first line will tell
      if (words.error) { state.isNew ||= ++state.unread < MOST_UNREAD; return; }
      state.unread = 0;
      state.peekMs = 0;
      answered(id, words.typedMs);
      if (!isWorth(id, state, words)) {
        if (!state.isWorking) return;
        if (state.sentMs && now() - state.sentMs >= AFTER_SENT_MS) state.sentMs = 0; // it began by itself
        else if (!state.sentMs) state.workedMs = now();
        state.isNew = true;
        return;
      }
      const heldMs = heldFor(id, state, words);
      if (heldMs > now()) { Object.assign(state, { isNew: true, heldMs }); return; }
      // While it was read the card can have gone, or everything been stopped.
      if (!chosen().isOn || !wanted().has(id) || heldUntil()) { state.isNew = true; return; }
      await write(id, state, words, sentMs);
    } finally {
      writing = null;
      plan();
    }
  }

  /** One question to the model. Each counts in the hour. */
  function run(rules, message) {
    starts.push(now());
    try { saveStarts(starts); } catch (err) { log.error('[card-texts] the runs of the last hour were not saved:', err.message); }
    return once.ask({ model: chosen().model, rules, message });
  }

  /**
   * A text that is not about one session (folder-texts.js), under the same switch, model, limits and pause.
   * → { text } or { error }. 'held': none may be written now, or another one waits already.
   * onStart(): called when it goes to Claude, which can be long after it was asked for.
   */
  function askOther({ rules, message, onStart = () => {} }) {
    if (isClosed || other || !chosen().isOn || heldUntil()) return Promise.resolve({ error: 'held' });
    return new Promise((done) => {
      other = { rules, message, onStart, done };
      plan();
    });
  }

  async function writeOther() {
    const { rules, message, onStart, done } = other;
    other = null;
    if (isClosed || !chosen().isOn || heldUntil()) { done({ error: 'held' }); plan(); return; } // since it was asked for
    writing = '(another text)';
    let answer = null;
    try { onStart(); answer = await run(rules, message) || { error: 'stopped' }; } catch (err) { answer = { error: err.message }; } finally { writing = null; }
    if (!answer.error) failures = 0;
    else if (answer.error !== 'stopped') unreached(answer);
    done(answer);
    plan();
  }

  /** sentMs: the message that this text is about. */
  async function write(id, state, { pieces, wordsMs }, sentMs) {
    const entry = entryOf(id);
    const wasOver = !mayBeInTurn(entry);
    const { sinceMs } = state;
    const before = texts.get(id) || null;
    const message = messageFor({ title: titleOf(id), before, pieces, flows: entry?.workflows?.list || [], isOver: wasOver, mark: crypto.randomBytes(6).toString('hex') });
    state.startedMs = now();
    const answer = await run(RULES, message);
    if (isClosed || !answer || answer.error === 'stopped') { state.isNew = true; return; }
    // The turn can have ended while it was written, and another one begun.
    const isOver = wasOver || !mayBeInTurn(entryOf(id)) || state.sinceMs !== sinceMs;
    const text = answer.error ? null : readText(answer.text, { isOver });
    if (!text) { failed(id, state, wordsMs, answer); return; }
    failures = 0;
    Object.assign(state, { tries: 0, triedMs: 0, hopeless: 0, laterMs: 0 });
    if (state.sentMs === sentMs) state.sentMs = 0; // else another message came meanwhile
    keep(id, { ...text, isYours: text.isYours && !(state.seenMs > wordsMs), atMs: now(), wordsMs });
    tell(id);
  }

  /**
   * The old text stays. The same words are tried once more, and after that only new ones. When Claude was not
   * reached that says nothing of the words: they are tried again after a while, which gets longer up to two hours.
   */
  function failed(id, state, wordsMs, { error, isLimit }) {
    if (state.triedMs !== wordsMs) Object.assign(state, { tries: 0, hopeless: 0 });
    state.tries += 1;
    if (!error || OF_THE_WORDS.includes(error)) state.hopeless += 1;
    state.laterMs = state.tries >= MOST_TRIES ? now() + Math.min(PAUSE_MS * 2 ** (state.tries - MOST_TRIES), LONGEST_WAIT_MS) : 0;
    state.triedMs = wordsMs;
    state.isNew = true;
    // It is from the middle of a turn that is over, and nothing else would come in its place: what Claude wrote last says more.
    if (state.tries >= MOST_TRIES && !state.isWorking && texts.get(id)?.atMs < state.sinceMs) {
      texts.delete(id);
      saveAll();
      registry.broadcast('card-text', { sessionId: id });
    }
    if (!error) {
      // It answered, only not as asked. That says something of this session and nothing of the others.
      Object.assign(state, { sentMs: 0, workedMs: now() });
      log.warn('[card-texts] no text (not as asked)');
      return;
    }
    unreached({ error, isLimit });
  }

  /** After some of them, or at a limit, there is none for a while. */
  function unreached({ error, isLimit }) {
    failures += 1;
    log.warn(`[card-texts] no text (${isLimit ? 'a usage limit' : error}), ${failures} in a row`);
    if (failures >= MOST_FAILURES || isLimit) pausedUntilMs = now() + PAUSE_MS;
  }

  // --- What is kept ---

  const shown = ({ where, now: at, next, isYours, atMs }) => ({ where, now: at, next, isYours, atMs });
  /** Turned off, no page is told of one. It is kept, and is there when it is turned on again. */
  const tell = (id) => { if (chosen().isOn) registry.broadcast('card-text', { sessionId: id, ...shown(texts.get(id)) }); };

  function keep(id, text) {
    texts.delete(id); // to the end: the newest stay
    texts.set(id, text);
    for (const old of [...texts.keys()].slice(0, -MOST_KEPT)) texts.delete(old);
    saveAll();
  }

  function saveAll() {
    try { save([...texts].map(([one, value]) => ({ id: one, ...value }))); } catch (err) { log.error('[card-texts] not saved:', err.message); }
  }

  /** The turn is over, so nothing goes on now. Often no new words come that would bring a new text. */
  function endNow(id) {
    const text = texts.get(id);
    if (!text?.now) return;
    texts.set(id, { ...text, now: '' });
    saveAll();
    tell(id);
  }

  // --- What it is told ---

  /** The signals of a session changed (session-signals.js). */
  function signals(id, entry) {
    const isWorking = mayBeInTurn(entry);
    if (!isWorking) endNow(id);
    const state = states.get(id);
    if (!state) return;
    const promptMs = entry?.turn?.promptAtMs || 0;
    if (state.isWorking === isWorking && promptMs <= state.promptMs) return; // a count, a name: nothing for a text
    if (isWorking && !state.isWorking) state.beganMs = now();
    if (state.isWorking !== isWorking) Object.assign(state, { isWorking, sinceMs: now(), sentMs: isWorking ? now() : 0, workedMs: 0, isNew: true });
    if (promptMs > state.promptMs) Object.assign(state, { promptMs, sentMs: isWorking ? now() : 0, isNew: true });
    Object.assign(state, { lookedMs: 0, laterMs: 0, heldMs: 0, unpeeked: 0, peekMs: Math.max(now() + PEEK_MS, isWorking ? state.peekedMs + PEEK_APART_MS : 0) }); // what was read before says nothing of this
    plan();
  }

  /** The user went to this session: they know what it waits for. Its step stays on the card, but does not call any more. */
  function seen(id) {
    if (!isText(id) || (!states.has(id) && !texts.has(id))) return;
    stateOf(id).seenMs = now();
    const text = texts.get(id);
    if (!text?.isYours) return;
    texts.set(id, { ...text, isYours: false });
    saveAll();
    tell(id);
  }

  /** relative: "folder/id.jsonl", as the watch on the projects folder reports it. One of an agent has no words of the session. */
  function noteTranscript(relative) {
    const [, name = '', ...below] = relative.split(/[\\/]/);
    const state = !below.length && name.endsWith('.jsonl') && states.get(name.slice(0, -6));
    if (!state || state.isNew) return;
    state.isNew = true;
    plan();
  }

  /** A page shows the cards of these sessions now. → what is kept of them. */
  function cards(event, asked) {
    const windowId = registry.windowIdOf(event);
    const ids = (Array.isArray(asked) ? asked : []).filter((id) => isText(id) && id).slice(0, MOST_CARDS);
    for (const id of ids) stateOf(id); // from here on it is known when the user goes to it
    if (windowId != null && !isClosed) {
      const page = event.sender;
      if (!heard.has(page)) {
        heard.add(page);
        // A page that closes, crashes or is loaded again shows nothing any more.
        for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) page.on(end, () => { pages.delete(windowId); plan(); });
      }
      if (ids.length) pages.set(windowId, ids); else pages.delete(windowId);
      setImmediate(plan); // after the answer to the page
    }
    return { ok: true, texts: Object.fromEntries(ids.filter((id) => texts.has(id)).map((id) => [id, shown(texts.get(id))])), isOn: chosen().isOn };
  }

  function settingsSaved(changed) {
    if (!('cardTexts' in changed) && !('cardTextModel' in changed)) return;
    if (!chosen().isOn) once.stop();
    plan();
  }

  return {
    cards, signals, noteTranscript, settingsSaved, askOther,
    /** What is kept of a session, whether it has a card or not: { where, now, next, isYours, atMs }, or null. */
    kept: (id) => (chosen().isOn && texts.has(id) ? shown(texts.get(id)) : null),
    isOn: () => chosen().isOn,
    /** A window can be seen again, or not any more. */
    seen: plan,
    registerIpc(ipcMain) {
      ipcMain.handle('card-texts', cards);
      ipcMain.on('card-text-seen', (_event, id) => seen(id));
    },
    shutdown() { isClosed = true; clearTimer(timer); clearTimer(peekTimer); once.stop(); other?.done({ error: 'stopped' }); other = null; },
  };
}

module.exports = {
  createCardTexts, keptTexts, MODELS,
  SETTLE_MS, AFTER_SENT_MS, WHILE_WORKING_MS, APART_MS, LOOK_APART_MS, MOST_IN_AN_HOUR, HOUR_MS, PAUSE_MS, LOOK_AGAIN_MS, MOST_KEPT,
};
