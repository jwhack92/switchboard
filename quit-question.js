'use strict';
// quit-question.js: one question before a quit stops work.
//
// Every way out of the app comes here first: 'before-quit' (the menu, the keys,
// app.quit), the close of the last window, and the restart for an update. When
// something would be lost (quit-work.js) a window shows the question
// (public/quit-question.js), and the quit goes on only with its answer.
//
// The worst fault here is an app that cannot be closed. So the quit goes on
// without an answer whenever none can come: no window at all, any error in here.
// Where no page works or answers within ANSWER_MS, a box of the system asks. It is never
// held while the computer shuts down, and never twice.
//
// Sessions that can go on without the app (kept-sessions.js) go on in every quit
// that nobody has answered, and also when the question fails: only the click on
// "end them" ends them. Before such a quit the pages hand over their screens.
//
// The other handlers of 'before-quit' and 'close' run also when this one holds
// the quit: each looks at event.defaultPrevented first.

const { bringToFront } = require('./window-front');

/** A page that hangs has this long. */
const ANSWER_MS = 3000;
/** An agreed quit that has not begun by then did not happen: an update that could not be installed. */
const AGREED_MS = 60000;
const MOST_FILES = 200;
const LATE = Symbol('the page that has the question does not answer any more');

/**
 * look(unsaved)      quit-work.js: a promise of what would be lost
 * describe(work, what)  the question, or null
 * enabled()          the setting
 * ending()           a quit is under way already, or the computer shuts down
 * openSession(id)    shows a session in its window
 * keeps()            sessions run that can go on without the app
 * askNatively(question, signal)  the same question in a box of the system, for when no page answers: 'keep', 'stop' or null. signal: takes it away
 * prepare()          what has to be done for them first: a promise, a short one
 */
function createQuitQuestion({
  app, ipcMain, registry, log, look, describe, enabled, ending, openSession, askNatively = null, keeps = () => false, prepare = async () => {},
  platform = process.platform, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let round = null;  // the question that is being prepared or is open
  let agreed = false;
  let endsAll = false; // agreed to with "end them"
  let forget = null; // timer of AGREED_MS
  let count = 0;

  /** A window whose page can answer now, or will when it has loaded. window-down.html cannot. */
  function canAnswer(win) {
    try {
      const page = win.webContents;
      return !page.isDestroyed() && !page.isCrashed() && !/\/window-down\.html$/.test(page.getURL());
    } catch { return false; }
  }

  /**
   * Sends one step to a page. A promise of its reply; null when none came in
   * time or the page is gone. A page that is loading has no listener yet, so it
   * is told again once it has loaded.
   */
  function ask(now, win, step, data) {
    const { id, webContents: page } = win;
    return new Promise((resolve) => {
      const send = () => { try { if (round === now) page.send('quit-question', step, now.token, data); } catch { done(null); } };
      const gone = () => done(null);
      const timer = setTimer(gone, ANSWER_MS);
      function done(value) {
        clearTimer(timer);
        page.off('did-finish-load', send);
        for (const event of ['destroyed', 'render-process-gone']) page.off(event, gone);
        now.waiting.delete(waiter);
        resolve(value);
      }
      // One reply is for every question of its kind: a second click on the close button asks while the first still waits.
      const waiter = { id, step, done };
      now.waiting.add(waiter);
      page.on('did-finish-load', send);
      for (const event of ['destroyed', 'render-process-gone']) page.on(event, gone);
      send();
    });
  }

  ipcMain.on('quit-question', (event, step, token, value) => {
    if (!round || token !== round.token) return;
    const id = registry.windowIdOf(event);
    if (step === 'answer') { if (id !== null && id === round.shownIn) round.settle(value); return; }
    for (const waiter of [...round.waiting]) if (waiter.id === id && waiter.step === step) waiter.done(value ?? true);
  });

  const isOpen = (win) => { try { return !win.isDestroyed(); } catch { return false; } };
  const isUp = (win) => win.isVisible() && !win.isMinimized();

  /** The window the user closed, else the one in front, else one that can be seen. */
  function inOrder(windows, first) {
    const rank = (win) => (win === first ? 0 : win.isFocused() ? 1 : isUp(win) ? 2 : 3);
    return windows.filter(isOpen).sort((a, b) => rank(a) - rank(b));
  }

  /** Shows it in the first window that can. A promise of the answer. */
  async function show(now, windows, question) {
    for (const win of inOrder(windows, now.first)) {
      if (!isOpen(win)) continue;
      const { id, webContents: page } = win;
      let settle;
      const answer = new Promise((resolve) => { settle = now.settle = resolve; });
      now.shownIn = id;
      // The question went with its page, unanswered: the app stays, and the next quit asks again.
      const lost = () => settle(null);
      const ends = ['destroyed', 'render-process-gone', 'did-navigate'];
      now.again = () => {
        bringToFront(win);
        ask(now, win, 'ask', question).then((shown) => { if (shown === null) settle(LATE); });
      };
      bringToFront(win);
      const shown = await ask(now, win, 'ask', question);
      if (shown === null) { now.shownIn = null; now.again = null; continue; }
      if (!isOpen(win)) return null;
      for (const event of ends) page.on(event, lost);
      let said;
      try { said = await answer; } finally { for (const event of ends) page.off(event, lost); }
      return said === LATE ? withoutPage(question, now, windows) : said;
    }
    return withoutPage(question, now, windows);
  }

  /** On a computer that is busy the pages can be late, and what works must not end for that. */
  async function withoutPage(question, now, windows) {
    if (!askNatively || !question) {
      log.warn('[quit] no page answered, so the quit goes on without the question');
      return 'keep';
    }
    log.info('[quit] no page answered in time: asked in a box of the system');
    // A page that draws the question late: nobody waits for its answer any more, so its buttons would do nothing.
    now.shownIn = null;
    for (const win of windows.filter(isOpen)) try { win.webContents.send('quit-question', 'close', now.token); } catch {}
    for (;;) {
      // The box can lie behind the windows: another quit takes it away and shows it anew. A Mac cannot take it away.
      const away = new AbortController();
      now.again = platform === 'darwin' ? null : () => away.abort();
      const answer = await askNatively(question, away.signal);
      if (answer !== null || !away.signal.aborted) return answer;
    }
  }

  /** 'keep': the quit goes on, and with it what can go on without the app. 'stop': that ends too. Anything else: the app stays. */
  async function answerOf(now, windows) {
    if (!windows.length && !now.isNative) return 'keep';
    const replies = await Promise.all(windows.map(async (win) => ({ win, unsaved: await ask(now, win, 'look') })));
    const awake = replies.filter(({ unsaved }) => unsaved !== null);
    if (!awake.length) return withoutPage(askNatively && describe(await look([]), now.what), now, windows);
    const unsaved = awake.flatMap((reply) => (Array.isArray(reply.unsaved) ? reply.unsaved : []))
      .filter((name) => typeof name === 'string').slice(0, MOST_FILES);
    const question = describe(await look(unsaved), now.what);
    if (!question) return 'keep';
    if (awake.length < windows.length) question.lines.push('A window gave no answer: text in it may not be saved');
    const parts = [question.goesOn, question].filter(Boolean);
    now.ids = parts.flatMap((part) => part.sessions.map((session) => session.id));
    const count = parts.reduce((sum, part) => sum + part.sessions.length + part.more, 0);
    log.info(`[quit] asking first: ${count} sessions, ${question.lines.length} other lines`);
    return show(now, awake.map(({ win }) => win), question);
  }

  /** From here on no quit is held. */
  function agree(go, { ends = false } = {}) {
    agreed = true;
    endsAll = ends;
    clearTimer(forget);
    forget = setTimer(() => { agreed = endsAll = false; }, AGREED_MS);
    forget?.unref?.();
    go();
  }

  /**
   * True when the quit has to wait: then go() is called later, if at all.
   * first: the window the user is closing.
   */
  function hold({ what = 'quit', first = null, go = () => app.quit() } = {}) {
    if (agreed || ending()) return false;
    if (round) { round.again?.(); return true; }
    const open = enabled() ? registry.allWindows() : [];
    const windows = open.filter(canAnswer);
    const isNative = !windows.length && open.length > 0 && !!askNatively; // every page has crashed
    if (!windows.length && !isNative && !keeps()) return false;
    const now = round = { token: ++count, what, first, waiting: new Set(), ids: [], shownIn: null, settle: () => {}, again: null, isNative };
    answerOf(now, windows).catch((err) => {
      log.error('[quit] the question failed, so the quit goes on:', err);
      return 'keep';
    }).then(async (answer) => {
      if (answer === 'keep' && keeps()) await prepare().catch((err) => log.error('[quit] before the sessions go on:', err));
      round = null;
      if (answer === 'keep' || answer === 'stop') { agree(go, { ends: answer === 'stop' }); return; }
      log.info('[quit] the user stays');
      if (answer && now.ids.includes(answer.open)) openSession(answer.open);
    }).catch((err) => log.error('[quit] after the question:', err));
    return true;
  }

  /** hold() for an event. An error in it must not keep the app open. */
  function holdEvent(event, options) {
    try { if (hold(options)) event.preventDefault(); } catch (err) {
      log.error('[quit] the question failed, so the quit goes on:', err);
    }
  }

  app.on('before-quit', (event) => {
    holdEvent(event);
    if (agreed) clearTimer(forget);
  });
  // Before the handlers createWindow adds: this event comes from inside the constructor.
  app.on('browser-window-created', (_event, win) => {
    win.on('close', (event) => {
      // Elsewhere the last window takes the app with it (window-all-closed). With others open the sessions go on.
      if (platform === 'darwin' || !registry.isAppWindow(win) || !registry.isLastOpen(win.id)) return;
      holdEvent(event, { first: win });
    });
  });

  return {
    /** Runs go() at once, or after the question. For an update, whose installer must not start before the answer. */
    run(what, go) {
      let held = false;
      try { held = hold({ what, go }); } catch (err) { log.error('[quit] the question failed, so the quit goes on:', err); }
      if (!held) agree(go);
    },
    /** The system ends the app: nothing is asked any more. */
    letGo() { agreed = true; endsAll = true; },
    /** The quit that is under way ends the sessions that could go on. */
    endsAll: () => endsAll,
  };
}

module.exports = { createQuitQuestion, ANSWER_MS, AGREED_MS };
