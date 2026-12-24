'use strict';
// Next messages: a list for one session, sent one after the other, each when the
// turn before it has ended well. The panel is public/next-messages.js.
//
// Main keeps the lists and decides when a message is due, from what it knows of
// every session (session-signals.js) and from the end of the transcript
// (next-messages-turn.js). The window that shows the session does the typing
// (public/next-messages-send.js), with the gate every other text goes through
// (public/prompt-typing.js), and says what came of it. So there is one sender,
// and all windows show the same list.
//
//   due      not paused, the session runs, asks nothing, is not set aside, has
//            no turn, agent or workflow going, and has been so for a second. "Send
//            now" waits for no agent and no workflow: the prompt takes it meanwhile
//   sent     the next one waits until a turn has begun and ended after it
//   paused   by the user; by a turn that was stopped or ended with an error; by
//            the end of the session; by a new id of it; and at every start of
//            the app. Only the user ends a pause.
//
// Nothing polls: a list is looked at when something of its session changes.

const crypto = require('crypto');
const { hideSecrets } = require('./hide-secrets');
const { turnOf, isSetAside } = require('./public/session-state');
const { storedPromptText, bracketedPaste } = require('./public/prompt-text');
const { ALONE } = require('./typing-turns');

const MAX_ITEMS = 50;
const MAX_TEXT = 20000;
const SENT_KEPT = 3;
const QUIET_MS = 1000;       // the end of a turn shows in several places, one after the other
const NO_TURN_MS = 5000;     // after this without a turn, none was begun
const LATE_TURN_MS = 120000; // a turn that begins so late is still that of the message
const OPEN_LOOKS = 5;        // the last lines of a turn can come seconds after it on a busy computer: 2, 4, 8, 16 s
const JOB_MS = 90000;        // the timers of a hidden window can be slow, not this slow
const RETRY_MS = [2000, 5000, 15000]; // what holds the window up can end without a sign
const KEEP_SENT_MS = 30 * 24 * 60 * 60 * 1000; // a list with nothing left to send

const ME = 'next messages';   // for typing-turns.js
const INDEX = 'nextMessages';
const keyOf = (id) => `nextMessages:${id}`;
const STOP_KEYS = { '\x1b': 'Esc', '\x03': 'Ctrl+C' };

/** An error whose text the user may read as it is. */
class Refusal extends Error {}

const WHY = {
  user: 'Press Go on to start it.',
  start: 'Switchboard was started again.',
  ended: 'The session has ended.',
  resting: 'The session is not running. Open it, then press Go on.',
  newId: 'The session went on under a new ID (after /clear, a branch or an accepted plan).',
  handoff: 'The list came along from the session before.',
  stopped: 'The last turn was stopped.',
  open: 'The last turn ended without an answer.',
  unknown: 'It is not known how the last turn ended. Look at the terminal.',
  reloaded: 'The window was closed or loaded again while the message was typed. Look at the terminal.',
  held: 'The message stands at the prompt, but Enter was not pressed: you stopped it.',
  refused: 'The session ended or moved while the message was typed. Look at the terminal.',
  byHand: 'You pressed Enter while the message stood at the prompt. It may have been sent: look at the terminal, and delete it here if so.',
  entered: 'Enter was pressed while the message was typed. It may have been sent: look at the terminal, and delete it here if so.',
  noTurn: 'No turn began after the last message. Look at the terminal.',
  late: 'The first message was sent, but late. Look at the terminal.',
  lost: 'Nobody knows whether the first message was sent: its window did not answer. Look at the terminal.',
};

const ASKS = 'The session asks you something. Answer it first.';
const cutText = (text) => `Switchboard ended while it sent “${text.replace(/\s+/g, ' ').trim().slice(0, 60)}”. It may have been sent: look at the session, and delete it here if so.`;

const thousands = (n) => String(n).replace(/\B(?=(\d{3})+$)/g, ',');

function validText(value) {
  const text = storedPromptText(value);
  if (!text.trim()) throw new Refusal('The message is empty.');
  if (text.length > MAX_TEXT) throw new Refusal(`A message can have ${thousands(MAX_TEXT)} characters. This one has ${thousands(text.length)}.`);
  return text;
}

/** A saved list without what is damaged, or null. */
function readSaved(saved) {
  if (!saved || !Array.isArray(saved.items)) return null;
  const isText = (one) => typeof one?.text === 'string' && one.text !== '';
  return {
    items: saved.items.filter((one) => isText(one) && typeof one.id === 'string'),
    sent: (Array.isArray(saved.sent) ? saved.sent : []).filter((one) => isText(one) && Number.isFinite(one.atMs)).slice(0, SENT_KEPT),
    sending: typeof saved.sending === 'string' ? saved.sending : null,
    paused: saved.paused === true,
    why: typeof saved.why === 'string' ? saved.why : '',
  };
}

/**
 * getSetting, setSetting, deleteSetting   the store: one row for each list, and one with their ids
 * findSession(id)   { id, session } under the id it has now; session is null when it does not run
 * signalsOf(id)     its entry of session-signals.js, or null
 * turnEnd(id, session)   → { end, text, atMs } or null (next-messages-turn.js)
 * turns             typing-turns.js: no other part of the app types into the session at the same time
 */
function createNextMessages({
  ipcMain, registry, log, getSetting, setSetting, deleteSetting, findSession: findLive, signalsOf, turnEnd,
  turns = ALONE,
  now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout, newId = () => crypto.randomUUID(),
}) {
  const lists = new Map(); // id → list
  let jobs = 0;
  let over = false; // the app ends, and its sessions with it

  /** One with a list is meant itself: its terminal can have left it for another conversation (/resume). */
  function findSession(id) {
    const found = findLive(id);
    return found.id !== id && lists.has(id) ? { id, session: null } : found;
  }

  const freshList = (kept) => ({
    items: [], sent: [], paused: false, why: '', ...kept,
    fromMs: 0,        // when the user last let it run: how an older turn ended is no news
    job: null,        // { no, itemId, text, owner, resolve, pasted, entered, held, asked }: a window types it now
                      // pasted, entered: what of it has reached the terminal; held: the user stopped it; asked: a question was first
    atPrompt: null,   // the message that was typed and stands there without its Enter
    lost: null,       // a job whose window has not answered in time; it still may
    turn: null,       // { atMs, began, command }: the turn of the message sent last
    stop: null,       // { key, atMs }: Esc, pressed while a turn ran
    waits: '',        // why the window could not type
    looks: 0,         // counts what makes an older look worthless
    retries: 0, openSeen: 0, timer: null, turnTimer: null, jobTimer: null,
  });

  // --- Kept over a restart ---

  const writeIndex = () => setSetting(INDEX, [...lists.keys()]);

  function write(id, list) {
    const { items, sent, paused, why, job } = list;
    // sending: the message whose Enter goes to the terminal now. Ended before anybody can say that it is sent, the next start knows.
    setSetting(keyOf(id), { items, sent, paused, why, ...(job?.entered && { sending: job.itemId }) });
  }

  /** For changes that a failed write must not undo: the message is sent, the session has ended. */
  function keep(id, list) {
    try { write(id, list); } catch (err) { log.error('[next-messages] not saved:', err); }
  }

  function load() {
    const ids = getSetting(INDEX);
    for (const id of Array.isArray(ids) ? ids : []) {
      const saved = readSaved(getSetting(keyOf(id)));
      if (!saved || (!saved.items.length && !(now() - saved.sent[0]?.atMs < KEEP_SENT_MS))) { deleteSetting(keyOf(id)); continue; }
      const { sending, ...kept } = saved;
      const list = freshList(kept);
      const cut = list.items.find((one) => one.id === sending);
      if (cut || (list.items.length && !list.paused)) Object.assign(list, { paused: true, why: cut ? cutText(cut.text) : WHY.start });
      if (!list.items.length) Object.assign(list, { paused: false, why: '' });
      lists.set(id, list);
    }
    if (Array.isArray(ids) && ids.length !== lists.size) writeIndex();
  }
  try { load(); } catch (err) { log.error('[next-messages] not read:', err); }

  // --- What the windows are told ---

  const summary = (list) => ({ count: list.items.length, paused: list.paused, why: list.why });
  const tell = (id, list, more) => registry.broadcast('next-messages-changed', { id, ...summary(list), ...more });

  function view(id) {
    const { id: liveId, session } = findSession(id);
    const list = lists.get(liveId) || freshList();
    const sending = list.job?.itemId || null;
    let state = '';
    if (!list.paused && list.items.length && !sending) state = blocked(liveId, list) || list.waits || 'The next one goes in a moment.';
    return { id: liveId, ...summary(list), items: list.items, sent: list.sent, running: isLive(session), sending, state };
  }

  // --- When a message is due ---

  const isLive = (session) => !!session && !session.exited;

  /** Why no message can go now, as a sentence, or ''. byHand: for Send now. */
  function blocked(id, list, { byHand = false } = {}) {
    const { session } = findSession(id);
    const signals = signalsOf(id);
    if (!isLive(session) || !signals) return 'The session is not running.';
    if (registry.ownerId(id) === null) return 'No window shows the session.';
    if (signals.needsYou) return ASKS;
    if (isSetAside(signals, now())) return 'The session is set aside.';
    if (turnOf(signals).running) return signals.turnUnsure ? 'It is not certain yet that no turn of it runs.' : 'Claude works. The next one goes when the turn has ended.';
    const agents = signals.work?.agents || 0;
    if (agents && !byHand) return agents === 1 ? 'An agent of the session still works.' : `${agents} agents of the session still work.`;
    if (signals.workflows?.count && !byHand) return 'A workflow of the session still runs.';
    if (list.turn && !list.turn.began) return 'The turn of the last message has not begun yet.';
    if (turns.isTaken(session, ME)) return 'Switchboard is typing something else into it.'; // free() leads here again
    return '';
  }

  function rest(list) {
    clearTimer(list.timer);
    list.timer = null;
    list.looks++;
  }

  function pause(id, list, why) {
    rest(list);
    clearTimer(list.turnTimer);
    const lateTurn = why === WHY.noTurn ? list.turn : null;
    Object.assign(list, { paused: true, why, turn: null, lateTurn, stop: null, waits: '', openSeen: 0 });
    keep(id, list);
    log.info(`[next-messages] session=${id} paused, ${list.items.length} left: ${why}`);
    tell(id, list);
  }

  function look(id, list = lists.get(id), wait = QUIET_MS) {
    if (!list || list.job) return;
    rest(list);
    if (list.paused || !list.items.length) return;
    if (blocked(id, list)) return; // what ends that is a change, and leads here again
    const { looks } = list;
    list.timer = setTimer(() => {
      list.timer = null;
      goOnAfter(id, list, looks).catch((err) => {
        log.error('[next-messages]', err);
        if (list.looks === looks) pause(idOf(list) || id, list, 'The end of the last turn could not be read.');
      });
    }, wait);
  }

  const idOf = (list) => [...lists].find(([, one]) => one === list)?.[0] || null;

  /** The session is quiet. Sends the first message if the turn before ended well. */
  async function goOnAfter(id, list, looks) {
    const turn = await turnEnd(id, findSession(id).session);
    if (list.looks !== looks || blocked(id, list)) return; // something happened meanwhile, and is looked at itself
    // Esc can also close a menu, and before the first word of an answer the transcript has no line of it.
    if (list.stop && !(turn?.end === 'done' && turn.atMs > list.stop.atMs)) { pause(id, list, `The last turn was stopped with ${list.stop.key}.`); return; }
    list.stop = null;
    // A turn ran, and the transcript has none since: after /resume the session writes another one.
    // Without any transcript (one in WSL, for example) nothing can be told, and the keys alone stop the list.
    const isUnknown = !!turn && !!list.turn?.began && !list.turn.command && turn.atMs < list.turn.atMs;
    if (isUnknown || (turn && turn.atMs > list.fromMs && turn.end !== 'done')) {
      // The program may be writing its answer still: one more look.
      if ((isUnknown || turn.end === 'open') && (list.openSeen || 0) < OPEN_LOOKS - 1) { list.openSeen = (list.openSeen || 0) + 1; look(id, list, 2 ** list.openSeen * QUIET_MS); return; }
      if (isUnknown) { pause(id, list, WHY.unknown); return; }
      const said = turn.text ? `: “${hideSecrets(turn.text)}”` : '.';
      pause(id, list, { limit: `The last turn ended at a usage limit${said}`, error: `The last turn ended with an error${said}` }[turn.end] || WHY[turn.end]);
      return;
    }
    list.openSeen = 0;
    hand(id, list, list.items[0]);
  }

  // --- The typing, in the window that shows the session ---

  /** resolve: for Send now, which wants to know what came of it. */
  function hand(id, list, item, resolve = null) {
    rest(list);
    const { session } = findSession(id);
    turns.take(session, ME); // blocked() has said that it is free, in the same step
    const job = { no: ++jobs, itemId: item.id, text: item.text, owner: registry.ownerId(id), session, before: list.turn, resolve };
    list.job = job;
    list.waits = '';
    list.lateTurn = null; // the next turn is that of this message
    list.turn = { atMs: now(), began: false, command: /^\s*\//.test(item.text) };
    if (!registry.sendTo(job.owner, 'next-message-send', { no: job.no, sessionId: id, text: item.text, untilMs: now() + JOB_MS - 5000 })) {
      done(job.no, job.owner, { outcome: 'not', why: 'No window shows the session.' });
      return;
    }
    list.jobTimer = setTimer(() => {
      if (list.job !== job) return;
      list.job = null;
      list.lost = job;
      turns.give(session, ME, { sent: true });
      pause(idOf(list), list, WHY.lost);
      resolve?.({ sent: false, why: WHY.lost });
    }, JOB_MS);
    tell(id, list);
  }

  /** What came of it, by what main saw of it itself: the window does not hear that a key was not taken. */
  function outcomeOf(id, job, { outcome, why = '' }) {
    if (job.asked) return { outcome: 'not', why: ASKS };
    if (job.held && !job.entered && outcome !== 'not') return job.pasted ? { outcome: 'typed', why: WHY.held } : { outcome: 'not', why: 'You paused the list.' };
    if (outcome === 'typed' && job.entered) return { outcome, why: WHY.entered };
    // The rule of terminal-input in main.js.
    const owner = registry.ownerId(id);
    // One whose text it saw go in has not been sent before it saw the Enter: that can come too late for the id it was typed under.
    if (outcome === 'sent' && !job.entered && (job.pasted || !isLive(findSession(id).session) || (owner !== null && owner !== job.owner))) return { outcome: 'typed', why: WHY.refused };
    return { outcome, why };
  }

  /** outcome: 'sent'; 'typed', it stands at the prompt; 'not', nothing was typed. */
  function done(no, windowId, said) {
    const [id, list] = [...lists].find(([, one]) => one.job?.no === no) || [];
    if (!list) { doneLate(no, windowId, said.outcome); return; }
    if (list.job.owner !== windowId) return;
    const { job } = list;
    const { outcome, why } = outcomeOf(id, job, said);
    list.job = null;
    clearTimer(list.jobTimer);
    turns.give(job.session, ME, { sent: outcome === 'sent' });
    if (outcome === 'sent') {
      noteSent(list, job);
      list.retries = 0;
      list.stop = null;
      if (list.turn && !list.turn.began) watchTurn(list);
      keep(id, list);
      log.info(`[next-messages] session=${id} sent one, ${list.items.length} left`);
      tell(id, list);
      look(id, list);
    } else if (outcome === 'typed') {
      if (job.pasted && !job.entered) list.atPrompt = { id: job.itemId, text: job.text };
      pause(id, list, why);
    }
    else {
      list.turn = job.before;
      if (!job.resolve) {
        list.waits = why;
        if (!list.paused && list.retries < RETRY_MS.length) { list.looks++; list.timer = setTimer(() => look(id, list, 0), RETRY_MS[list.retries++]); }
      } else look(id, list);
      if (job.entered) keep(id, list);
      tell(id, list);
    }
    job.resolve?.({ sent: outcome === 'sent', why });
  }

  /** The page that was to type is gone, and will not answer. What reached the terminal is known (typed below). */
  function pageGone(windowId) {
    for (const { job } of [...lists.values()]) {
      if (job?.owner !== windowId) continue;
      done(job.no, windowId, job.entered ? { outcome: 'sent' }
        : job.pasted ? { outcome: 'typed', why: WHY.reloaded } : { outcome: 'not', why: 'Its window was closed or loaded again.' });
    }
  }

  function noteSent(list, { itemId, text }) {
    list.items = list.items.filter((one) => one.id !== itemId);
    list.sent = [{ text, atMs: now() }, ...list.sent].slice(0, SENT_KEPT);
  }

  /** The computer slept, or the window stood still: it was given up, and is sent all the same. */
  function doneLate(no, windowId, outcome) {
    const [id, list] = [...lists].find(([, one]) => one.lost?.no === no) || [];
    if (!list || list.lost.owner !== windowId) return;
    const { lost } = list;
    list.lost = null;
    if (outcome !== 'sent') return;
    noteSent(list, lost);
    if (list.paused) { pause(id, list, list.why === WHY.lost ? WHY.late : list.why); return; }
    keep(id, list);
    tell(id, list);
  }

  /** A command like /model begins no turn. For anything else that is odd, unless the turn was too short to be seen. */
  function watchTurn(list) {
    const { turn } = list;
    clearTimer(list.turnTimer);
    list.turnTimer = setTimer(async () => {
      const at = idOf(list);
      const end = at && !turn.command ? await turnEnd(at, findSession(at).session).catch(() => null) : null;
      const id = idOf(list);
      if (!id || list.turn !== turn || turn.began) return;
      if (turn.command || end?.atMs >= turn.atMs) { list.turn = null; look(id, list); }
      else if (list.items.length && !list.paused) pause(id, list, WHY.noTurn);
      else list.turn = null;
    }, NO_TURN_MS);
  }

  // --- What the user does ---

  function listFor(id) {
    if (typeof id !== 'string' || !id) throw new Refusal('This is no session.');
    const { id: liveId, session } = findSession(id);
    if (session?.isPlainTerminal) throw new Refusal('This is a plain terminal, not a Claude session.');
    return { id: liveId, session, list: lists.get(liveId) || freshList() };
  }

  /** Writes first: what could not be saved is not shown as done. */
  function commit(id, list, change) {
    const before = { items: list.items, paused: list.paused, why: list.why };
    const isNew = !lists.has(id);
    Object.assign(list, change);
    try {
      write(id, list);
      if (isNew) { lists.set(id, list); writeIndex(); }
    } catch (err) {
      if (isNew) lists.delete(id);
      Object.assign(list, before);
      log.error('[next-messages] not saved:', err);
      throw new Refusal('It could not be saved.');
    }
    tell(id, list);
    look(id, list);
  }

  function placeOf(list, itemId) {
    const at = list.items.findIndex((one) => one.id === itemId);
    if (at < 0) throw new Refusal('This message was sent or deleted in the meantime.');
    if (list.job?.itemId === itemId) throw new Refusal('This message is being sent now.');
    return at;
  }

  const actions = {
    all: () => Object.fromEntries([...lists].map(([id, list]) => [id, summary(list)])),
    list: view,
    /** at: where it goes, for one that is brought back. Else at the end. */
    add(anyId, text, at) {
      const { id, session, list } = listFor(anyId);
      const item = { id: newId(), text: validText(text) };
      if (list.items.length >= MAX_ITEMS) throw new Refusal(`A session can have ${MAX_ITEMS} next messages.`);
      const items = [...list.items];
      items.splice(Number.isInteger(at) && at >= 0 ? at : items.length, 0, item);
      if (!list.items.length && !list.paused) Object.assign(list, { fromMs: now(), stop: null });
      commit(id, list, { items, ...(!isLive(session) && !list.paused && { paused: true, why: WHY.resting }) });
      return { itemId: item.id };
    },
    /** was: the text the edit began with. Another window can have changed it since. */
    edit(anyId, itemId, text, was) {
      const { id, list } = listFor(anyId);
      const at = placeOf(list, itemId);
      if (was !== undefined && list.items[at].text !== was) throw new Refusal('This message was changed in another window in the meantime. Copy your text, cancel, and edit it again.');
      commit(id, list, { items: list.items.with(at, { id: itemId, text: validText(text) }) });
    },
    /** One place up (-1) or down (1). */
    move(anyId, itemId, by) {
      const { id, list } = listFor(anyId);
      const at = placeOf(list, itemId);
      const to = at + (by < 0 ? -1 : 1);
      if (!list.items[to]) return;
      if (list.job?.itemId === list.items[to].id) throw new Refusal('The message before it is being sent now.');
      commit(id, list, { items: list.items.with(at, list.items[to]).with(to, list.items[at]) });
    },
    remove(anyId, itemId) {
      const { id, list } = listFor(anyId);
      const at = placeOf(list, itemId);
      commit(id, list, { items: list.items.toSpliced(at, 1) });
      return { at };
    },
    /** With nothing in it too: then a list can be written before it begins. */
    pause(anyId) {
      const { id, list } = listFor(anyId);
      if (list.job) list.job.held = true;
      // Known already: it holds also when it cannot be saved. At the next start of the app every list is paused.
      if (!lists.has(id)) { commit(id, list, { paused: true, why: WHY.user }); return; }
      rest(list);
      if (!list.paused) Object.assign(list, { paused: true, why: WHY.user }); // else it says already what the user has to know
      keep(id, list);
      tell(id, list);
    },
    /** shownWhy: why it is paused, as the window shows it. After an Enter, say, the message may be sent by now, and would go twice. */
    goOn(anyId, shownWhy) {
      const { id, session, list } = listFor(anyId);
      if (shownWhy !== undefined && list.paused && list.items.length && list.why !== shownWhy) throw new Refusal('It is paused for another reason now. Read it, then press Go on.');
      if (list.items.length && !isLive(session)) throw new Refusal('The session is not running. Open it first.');
      Object.assign(list, { fromMs: now(), stop: null, waits: '', retries: 0, openSeen: 0, turn: list.turn?.began ? null : list.turn });
      commit(id, list, { paused: false, why: '' });
    },
    /** One message at once, also out of a list that is paused, which it stays. shownWhy: as for goOn(). */
    sendNow(anyId, itemId, shownWhy) {
      const { id, list } = listFor(anyId);
      const at = placeOf(list, itemId);
      if (shownWhy !== undefined && list.paused && list.why !== shownWhy) return { sent: false, why: 'The list is paused for another reason now. Read it, then press Send now.' };
      const why = list.job ? 'Another message is being sent now.' : blocked(id, list, { byHand: true });
      if (why) return { sent: false, why };
      return new Promise((resolve) => { hand(id, list, list.items[at], resolve); });
    },
    /** "Continue in new session" (ctx-handoff.js): what is left is for the session that goes on. */
    follow(oldId, newSessionId) {
      if (typeof newSessionId === 'string' && newSessionId) rekey(findSession(oldId).id, newSessionId, WHY.handoff);
    },
  };

  /** A reason, without what it says of the list. */
  const besideList = (why) => why.replace(/ The next one goes when.*$|, then the list goes on(?=\.$)|, and delete it here if so(?=\.$)| It is still in the list\.$/, '');

  /**
   * One message now or not at all, for the small window (answer-box.js): it goes
   * before what is in the list, by the same way. Not typed, it is taken out again:
   * later it would go when nobody expects it. One of which that is not certain
   * stays in the list, which is paused then. → { sent, why }, and with it
   * kept: it is in the list; unsure: it may have been sent
   */
  async function sendAlone(anyId, text) {
    try {
      const { id, list: before } = listFor(anyId);
      const why = before.job ? 'Another message is being sent now.' : blocked(id, before, { byHand: true });
      if (why) return { sent: false, why: besideList(why) };
      const { itemId } = actions.add(id, text, 0);
      const list = lists.get(id); // made by add() when there was none
      const result = await actions.sendNow(id, itemId);
      const isKept = !result.sent && list.paused && list.why === result.why;
      if (!result.sent && !isKept) {
        const at = idOf(list);
        if (at && list.items.some((one) => one.id === itemId)) actions.remove(at, itemId);
      }
      return { ...result, why: besideList(result.why), ...(isKept && { kept: true }), ...([WHY.lost, WHY.entered].includes(result.why) && { unsure: true }) };
    } catch (err) {
      if (!(err instanceof Refusal)) log.error('[next-messages] sendAlone failed:', err);
      return { sent: false, why: err instanceof Refusal ? err.message : 'Something went wrong. Open the session.' };
    }
  }

  ipcMain.handle('next-messages', async (event, action, ...args) => {
    try {
      if (action === 'all') pageGone(registry.windowIdOf(event)); // a page asks for all once, when it loads
      if (!Object.hasOwn(actions, action)) throw new Error(`unknown action ${action}`);
      return (await actions[action](...args)) ?? {};
    } catch (err) {
      if (!(err instanceof Refusal)) log.error(`[next-messages] ${action} failed:`, err);
      return { error: err.message };
    }
  });
  ipcMain.on('next-message-done', (event, no, result) => { if (Number.isInteger(no)) done(no, registry.windowIdOf(event), result || {}); });
  // The window that could not type saw its terminal change.
  ipcMain.on('next-message-look', (event, id) => {
    if (registry.isOwner(id, registry.windowIdOf(event))) look(id);
  });

  // --- What happens to the session ---

  /** Its signals changed (session-signals.js). */
  function changed(id, entry) {
    const list = lists.get(id);
    if (!list || over) return;
    if (!entry?.live) {
      if (!isLive(findSession(id).session) && list.items.length && !list.paused) pause(id, list, WHY.ended);
      return;
    }
    // The turn that did not begin in time has begun: nobody has to look at the terminal for it.
    const { lateTurn } = list;
    if (list.paused && list.why === WHY.noTurn && lateTurn && now() - lateTurn.atMs < LATE_TURN_MS && turnOf(entry).running) {
      Object.assign(list, { paused: false, why: '', turn: lateTurn, lateTurn: null });
      keep(id, list);
      log.info(`[next-messages] session=${id}: the turn began late, the list goes on`);
    }
    if (list.turn && !list.turn.began && (turnOf(entry).running || entry.needsYou)) {
      list.turn.began = true;
      clearTimer(list.turnTimer);
    }
    list.retries = 0;
    list.waits = '';
    list.openSeen = 0;
    look(id, list);
    if (list.items.length) tell(id, list);
  }

  /** The session goes on under another id. Only that one has the list then. */
  function rekey(oldId, newSessionId, why = WHY.newId) {
    const list = lists.get(oldId);
    if (!list || oldId === newSessionId) return;
    const there = lists.get(newSessionId);
    if (there) { list.items = [...there.items, ...list.items]; rest(there); }
    lists.delete(oldId);
    lists.set(newSessionId, list);
    if (list.items.length) pause(newSessionId, list, list.paused ? list.why : why);
    else {
      rest(list);
      list.turn = null;
      keep(newSessionId, list);
    }
    try { writeIndex(); deleteSetting(keyOf(oldId)); } catch (err) { log.error('[next-messages] not saved:', err); }
    tell(newSessionId, list, { was: oldId });
  }

  // A session that moved to another window, or is shown by one again.
  registry.onOwnersChanged(() => {
    for (const { job } of [...lists.values()]) if (job && !registry.windowById(job.owner)) pageGone(job.owner);
    for (const [id, list] of lists) {
      const owner = registry.ownerId(id);
      if (list.job && owner !== null && owner !== list.job.owner) list.job.isElsewhere = true;
      look(id, list);
    }
  });

  return {
    changed, rekey, sendAlone,
    /**
     * The app ends. That its sessions end with it is no news about them: they can be there again at the next start,
     * which pauses every list and says why. What a window still says of a message it typed is kept.
     */
    quitting() { over = true; },
    /** Another part of the app has typed into it, and is done. */
    free(id) {
      const list = lists.get(id);
      if (!list) return;
      look(id, list);
      if (list.items.length) tell(id, list);
    },
    /** One is typed now, or goes by itself once the session rests. */
    goesOn: (id) => { const list = lists.get(id); return !!list && (!!list.job || (list.items.length > 0 && !list.paused)); },
    /**
     * What goes into a session, from the user and from the window that types a
     * message. A key that stops its turn stops the list. False: it must not reach
     * the terminal, for the user has stopped the message it belongs to, or has had the
     * session in another window since and can have written there. windowId: where it comes from.
     */
    typed(id, data, windowId = null) {
      const list = lists.get(id);
      const job = list?.job;
      // The user writes something, or takes an earlier message with the arrows: the next turn is theirs, and not a sign that the list may go on.
      if (list?.lateTurn && /^(?:[^\x00-\x1f\x7f]|\x1b\[200~|\x1b[[O][AB]$)/.test(data)) list.lateTurn = null;
      if (job && !job.entered) {
        if (job.pasted && STOP_KEYS[data]) job.held = true;
        const isPaste = data === bracketedPaste(job.text); // not one of the user
        const isEnter = data === '\r' && job.pasted;
        if (isEnter && job.isElsewhere && windowId === job.owner) return false;
        if (isPaste && signalsOf(id)?.needsYou) { job.asked = true; return false; } // announced while the text was on its way here
        if (job.held && !job.heldBack && (isPaste || isEnter)) { job.heldBack = true; return false; }
        if (isPaste) { job.pasted = true; list.atPrompt = null; } // the prompt was empty
        if (isEnter) { job.entered = true; keep(id, list); }
      }
      if (list?.atPrompt && !job?.pasted && data === '\r') {
        const { id: itemId, text } = list.atPrompt;
        const isListed = list.items.some((one) => one.id === itemId || one.text === text); // brought back by Undo it has another id
        list.atPrompt = null;
        if (isListed) pause(id, list, WHY.byHand);
      }
      if (list?.items.length && !list.paused && STOP_KEYS[data] && turnOf(signalsOf(id)).running) list.stop = { key: STOP_KEYS[data], atMs: now() };
      return true;
    },
  };
}

module.exports = { createNextMessages, MAX_ITEMS, MAX_TEXT, WHY };
