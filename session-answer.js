'use strict';
// "Needs you": the questions of the sessions that wait for an answer, for
// any window, and an answer typed into one of them.
//
// Main owns the terminals, but a screen is only drawn in the window that shows
// the session. So main asks that window to read it (public/answer-outside.js,
// question-screen.js) and does the rest itself.
//
// An answer must not reach another question than the one the user read. It is
// typed only when all of this holds, and in the same step as the last look:
//   - the session still waits for an answer, in the window that was asked
//   - its screen, read again now, shows the same box: every character of it
//   - no key has answered a question since the user got this one to read: the
//     next one can have the same words
//   - nothing was printed since that reading began, so the screen is not behind
//   - nobody has just typed into the session, for that answer may not show yet
//   - this question was not answered from here already
// Anything else types nothing, and says why.

const { ALONE } = require('./typing-turns');

const READ_MS = 3000;      // a window that is busy for longer gives no answer
const QUIET_MS = 500;      // after a key in the terminal
const KEY_MS = 2000;       // so long at most a program takes to draw what a key did
const TRIES = 6;
const BETWEEN_MS = 150;
const CHANGED_MS = 300;    // output comes in many pieces: one word to the windows for all of them
const PARTS = new Set(['hints', 'top', 'choices']); // unknownPart of question-screen.js

/**
 * findSession(id)   { id, session } under the id it has now; session is null when it has ended
 * signals           session-signals.js: which sessions wait for an answer, and since when
 * versionOf(session)   the version of Claude Code that runs in it, or null
 * write(session, data)   types into the terminal as the user would. False when it did not get there.
 * turns             typing-turns.js: no other part of the app types into the session at the same time
 */
function createSessionAnswer({
  ipcMain, registry, findSession, signals, write, log, versionOf = () => null, turns = ALONE,
  now = Date.now, setTimeout: later = setTimeout, clearTimeout: cancel = clearTimeout,
}) {
  let lastRequest = 0;
  const requests = new Map(); // number -> { windowId, done }
  // The windows whose list is open, by id, and answer-box.js, which gives a function. Each is told once that it is old, and asks again if it still wants to know.
  const listening = new Set();
  let changeTimer = null;

  const wait = (ms) => new Promise((resolve) => { later(resolve, ms); });

  /** What the window that shows the session reads on its screen now, or null. */
  function read(id, session) {
    const windowId = registry.ownerId(id);
    if (windowId == null || !session.rendererAttached || session.isPlainTerminal) return Promise.resolve(null);
    return new Promise((resolve) => {
      const request = ++lastRequest;
      const done = (question) => {
        cancel(timer);
        requests.delete(request); // what comes later is too old
        resolve(question);
      };
      const timer = later(() => done(null), READ_MS);
      requests.set(request, { windowId, done });
      registry.sendTo(windowId, 'read-question', request, id);
    });
  }

  function told(event, request, question) {
    const asked = requests.get(request);
    if (!asked || registry.windowIdOf(event) !== asked.windowId) return;
    asked.done(isQuestion(question) ? question : null);
  }

  const waitsSince = (session) => session.sig?.needsYouSinceMs ?? null;

  // The status can tell of the next question before anything of it is printed: then the box on the screen is the old one still.
  const isAnswered = (session, key) => session._answered?.key === key
    && (session._answered.since === waitsSince(session) || session._answered.mark === session.outputMark);

  /** Another one for every question, also when two have the same words. */
  const askedAs = (session) => `${waitsSince(session)}:${session.sig?.answers?.count || 0}`;

  /** A key has just answered, and nothing was printed since: the box on the screen is the one it answered. */
  const isBehind = ({ sig, outputMark }) => !!sig?.answers && sig.answers.mark === outputMark && now() - sig.answers.atMs < KEY_MS;

  /** [{ sessionId, asked, since, windowId, projectPath, text, more, choices, rest, key, answered }], the one that waits longest first. */
  async function list(listener) {
    if (listener != null) listening.add(listener); // first: what changes while the screens are read counts
    const rows = await Promise.all(signals.waitingIds().map(async (sessionId) => {
      const { session } = findSession(sessionId);
      if (!session) return null;
      const asked = isBehind(session) ? null : askedAs(session); // before the screen is read: a key in between makes it old
      const question = await read(sessionId, session);
      return {
        sessionId, asked, since: waitsSince(session) ?? 0, windowId: registry.ownerId(sessionId), projectPath: session.projectPath,
        text: '', more: 0, choices: null, rest: false, key: null, ...question,
        answered: !!question?.key && isAnswered(session, question.key),
      };
    }));
    const still = new Set(signals.waitingIds());
    return rows.filter((row) => row && still.has(row.sessionId)).sort((a, b) => a.since - b.since);
  }

  /** Types number n for the question `key`, the one that list() gave as `asked`. → { ok: true } or { ok: false, why } */
  async function answer({ sessionId, key, n, asked } = {}) {
    const no = (why) => ({ ok: false, why });
    if (typeof sessionId !== 'string' || typeof key !== 'string' || !key || !Number.isInteger(n) || n < 1 || n > 9) return no('This is no answer.');
    const { session } = findSession(sessionId);
    if (!session || session.exited) return no('The session has ended.');
    if (session._answering) return no('Another answer is on its way into it.');
    session._answering = true;
    const me = {}; // for typing-turns.js
    let isTyped = false;
    try {
      if (!await turns.takeByHand(session, me)) return no('Switchboard is typing something else into it. Try again in a moment.');
      for (let i = 0; i < TRIES; i += 1) {
        const typedAgo = now() - (session._typedAt ?? -Infinity);
        if (typedAgo < QUIET_MS) { await wait(QUIET_MS - typedAgo); continue; }
        const { id } = findSession(sessionId);
        const windowId = registry.ownerId(id);
        const mark = session.outputMark;
        const typedAt = session._typedAt;
        const question = await read(id, session);
        // From here to write() nothing is awaited.
        const found = findSession(sessionId);
        if (found.session !== session || session.exited) return no('The session has ended.');
        if (!signals.waitingIds().includes(found.id)) return no('The session no longer waits for an answer.');
        if (!question) return no('Its screen cannot be read. Open the session.');
        if (found.id !== id || registry.ownerId(id) !== windowId || !session.rendererAttached
          || session.outputMark !== mark || session._typedAt !== typedAt) { await wait(BETWEEN_MS); continue; }
        if (question.key !== key || !question.choices.some((choice) => choice.n === n)) return no('The question has changed.');
        if (isAnswered(session, key)) return no('This question has an answer already.');
        if (asked !== undefined && asked !== askedAs(session)) return no('The question has changed.');
        const since = waitsSince(session);
        if (!write(session, String(n))) return no('The session takes no input now.');
        isTyped = true;
        session._answered = { key, since, mark };
        session._typedAt = now();
        log.info(`[answer] session=${id} choice=${n}`);
        changed();
        return { ok: true };
      }
      return no('The screen of the session does not come to rest.');
    } finally {
      session._answering = false;
      turns.give(session, me, { sent: isTyped });
    }
  }

  /** What an open list shows may be old. */
  function changed() {
    if (changeTimer || !listening.size) return;
    changeTimer = later(() => {
      changeTimer = null;
      const windows = [...listening];
      listening.clear();
      for (const one of windows) if (typeof one === 'function') one(); else registry.sendTo(one, 'questions-changed');
    }, CHANGED_MS);
  }

  const unknownForms = new Set();

  /** A question that waits is drawn in a form the app does not know. One line for each version and part; never what the screen says. */
  function formUnknown(event, sessionId, part) {
    if (!PARTS.has(part) || registry.ownerId(sessionId) !== registry.windowIdOf(event)) return;
    const { session } = findSession(sessionId);
    if (!session) return;
    const line = `[answer] a question of Claude Code ${versionOf(session) || '(version not known)'} has a form that is not known here: ${part}`;
    if (unknownForms.has(line)) return;
    unknownForms.add(line);
    log.warn(line);
  }

  ipcMain.on('unknown-question', formUnknown);
  ipcMain.handle('waiting-questions', (event) => list(registry.windowIdOf(event)));
  ipcMain.handle('answer-question', (_event, wanted) => answer(wanted || undefined));
  ipcMain.on('question-read', told);

  return {
    changed, list, answer,
    /** A session printed something. */
    output(session) { if (listening.size && session.sig?.needsYou) changed(); },
  };
}

/** What a page sent has the form of an answer of readQuestion. */
function isQuestion(question) {
  if (!question || typeof question.text !== 'string') return false;
  if (question.choices === null) return question.key === null;
  return typeof question.key === 'string' && Array.isArray(question.choices)
    && question.choices.every((choice) => choice && Number.isInteger(choice.n) && typeof choice.label === 'string');
}

module.exports = { createSessionAnswer, READ_MS, QUIET_MS };
