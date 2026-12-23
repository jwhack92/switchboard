'use strict';
// answer-box.js: the small window that shows what waits for the user, one session
// at a time, over whatever program is in front (public/answer-box.html). A key of
// its own and the icon in the notification area open it (from-anywhere.js).
//
// It has no way of its own into a terminal: an answer goes through
// session-answer.js and a message through next-messages.js, with all their care.
//
// It is no window of the app: window-registry.js does not know it, so it is in no
// list, not saved and gets no broadcasts. It is made once and hidden between its
// uses, for them to be quick: some time after the start for who has a key for it,
// else at the first use (its line in the menu of the icon). main.js destroys it when the
// last window has closed and at the quit: a hidden window would keep the app alive.
//
// Nothing polls, and nothing is read or sent while it is hidden.

const path = require('path');
const { plainLine } = require('./session-notify');

const WIDTH = 560;
const FIRST_HEIGHT = 220;  // until the page has measured itself
const CHANGED_MS = 300;    // changes come in groups: one word to the page for all of them
const READY_MS = 30000;    // after the list is there: the sessions of the last run and the search have begun by then
const LATE_MS = 1500;      // a page that does not draw in this time is shown as it is

/**
 * Where it stands: in the middle, a little above it, the top always at the same
 * place so that it grows downwards. All of it in the work area of a small screen.
 * scale: the text size of the app, which makes the page larger.
 */
function placeOn(workArea, height, scale = 1) {
  const w = Math.min(Math.round(WIDTH * scale), workArea.width - 16);
  const h = Math.min(Math.ceil(height * scale), Math.round(workArea.height * 0.8));
  const top = workArea.y + Math.round(workArea.height * 0.18);
  return {
    x: workArea.x + Math.round((workArea.width - w) / 2),
    y: Math.min(top, workArea.y + workArea.height - h - 8),
    width: w, height: h,
  };
}

/** The same place with another height, after the user has moved it. */
function grownAt(bounds, workArea, height, scale = 1) {
  const { height: h } = placeOn(workArea, height, scale);
  return { ...bounds, y: Math.max(workArea.y, Math.min(bounds.y, workArea.y + workArea.height - h)), height: h };
}

/**
 * waitingIds()         the sessions that ask something (session-signals.js)
 * finished()           those that finished and were not looked at: [{ sessionId, at, since, projectPath }] (while-away.js)
 * questions(tell)      the open questions, and tell() once when they are old; answer(wanted) (both session-answer.js)
 * send(id, text)       a message, now or not at all: { sent, why, unsure, kept } (next-messages.js)
 * lastWords(id, since) what the session said last, as plain text
 * seen(id)             the user has read it
 * show(id)             the session, in its window in front
 * hasKey()             the user has set a key for it
 * textSize()           the text size of the app: 1 is 100 percent
 */
function createAnswerBox({
  electron: { BrowserWindow, screen }, log, waitingIds, finished, findSession, titleOf, questions, answer, send, lastWords, seen, show, hasKey,
  ground, textSize, ending, platform = process.platform, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  let win = null;
  let ready = false;    // its page listens
  let wanted = false;   // it is to be shown, or is
  let display = null;   // the one it was called on
  let placed = null;    // the bounds we gave it: others mean that the user moved it
  let scale = 1;        // what its page was told
  let late = null;
  let timer = null;
  let coming = null;    // the timer to make it ready
  let known = '';       // what the page was told last

  /** The page zooms by it, as the windows of the app do. */
  const scaleNow = () => { const size = Number(textSize?.()); return size >= 0.5 && size <= 3 ? size : 1; };
  const isThere = () => !!win && !win.isDestroyed();
  const isShown = () => isThere() && win.isVisible();
  const tell = (what, ...more) => { if (isThere() && ready) win.webContents.send('answer-box', what, ...more); };

  // --- What waits ---

  function describe(id, projectPath) {
    const { session } = findSession(id);
    const folder = path.basename(String(session?.projectPath || projectPath || '').replace(/\\/g, '/'));
    return { name: session?.isPlainTerminal ? 'Terminal' : plainLine(titleOf(id), 200) || 'New session', project: plainLine(folder, 60) };
  }

  const finishedRow = (id) => finished().find(({ sessionId }) => sessionId === id);

  /** The oldest first, without a look at any screen. */
  function heads() {
    const asking = waitingIds().map((id) => ({ sessionId: id, kind: 'asks', since: findSession(id).session?.sig?.needsYouSinceMs ?? 0, ...describe(id) }));
    const asks = new Set(asking.map(({ sessionId }) => sessionId));
    const done = finished().filter(({ sessionId }) => !asks.has(sessionId))
      .map(({ sessionId, at, projectPath }) => ({ sessionId, kind: 'done', since: at, ...describe(sessionId, projectPath) }));
    return [...asking, ...done].sort((a, b) => a.since - b.since);
  }

  const old = () => soon(true);

  /** The same with the questions as they stand on the screens. */
  async function rows() {
    const asked = new Map((await questions(old)).map((row) => [row.sessionId, row]));
    const all = heads();
    known = JSON.stringify(all);
    return all.map((head) => (head.kind === 'done' ? head : { ...head, question: asked.get(head.sessionId) || null }));
  }

  /** isNew: a question may be another one, which the heads do not say. */
  let isOld = false;
  function soon(isNew = false) {
    if (!isShown()) return;
    isOld ||= isNew;
    timer ??= setTimer(() => {
      timer = null;
      const force = isOld;
      isOld = false;
      if (isShown() && (force || JSON.stringify(heads()) !== known)) tell('changed');
    }, CHANGED_MS);
  }

  // --- The window ---

  function make() {
    ready = false;
    const made = win = new BrowserWindow({
      ...placeOn(display.workArea, FIRST_HEIGHT, scaleNow()),
      show: false, frame: false, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, skipTaskbar: true,
      title: 'Answer a session', backgroundColor: ground(),
      ...(platform === 'darwin' && { type: 'panel' }), // takes the keyboard without bringing the app to the front
      webPreferences: { preload: path.join(__dirname, 'answer-box-preload.js'), nodeIntegration: false, contextIsolation: true },
    });
    if (platform !== 'darwin') made.removeMenu(); // its keys would act on this window: reload, zoom
    const page = made.webContents;
    page.setWindowOpenHandler(() => ({ action: 'deny' }));
    page.on('will-navigate', (event) => event.preventDefault());
    page.on('render-process-gone', (_event, { reason }) => {
      log.warn(`[answer-box] its page is gone: ${reason}`);
      if (win === made) destroy(); // made anew the next time
    });
    made.on('closed', () => { if (win === made) forget(); });

    // Only this page can ask: these are no channels of the app's windows.
    page.ipc.on('answer-box-ready', () => { ready = true; if (wanted) fill(); });
    page.ipc.on('answer-box-height', (_event, height) => { if (wanted && Number.isFinite(height) && height > 0) fit(height); });
    page.ipc.on('answer-box-close', () => close());
    page.ipc.on('answer-box-flush', () => page.session.flushStorageData()); // public/typed-drafts.js
    page.ipc.on('answer-box-show', (_event, id) => {
      if (typeof id !== 'string') return;
      show(id); // first, or another program is in front for a moment
      close({ back: false });
    });
    // since: which end of a turn the page shows. What came after it was not read there.
    page.ipc.on('answer-box-seen', (_event, id, since) => { const row = finishedRow(id); if (row && row.at === since) seen(id); });
    page.ipc.handle('answer-box-rows', () => (isWanted() ? rows() : []));
    page.ipc.handle('answer-box-words', (_event, id) => {
      const row = finishedRow(id);
      return row ? lastWords(id, row.since) : '';
    });
    page.ipc.handle('answer-box-answer', (_event, given) => answer(given || undefined));
    page.ipc.handle('answer-box-send', (_event, id, text, since) => {
      const why = typeof id !== 'string' || typeof text !== 'string' ? 'This is no message.'
        : findSession(id).id !== id ? 'The session has begun another conversation. Open it.'
          : (finishedRow(id)?.at ?? since) !== since ? 'It has finished another turn: look, and press again.' : '';
      return why ? { sent: false, why } : send(id, text);
    });

    made.loadFile(path.join(__dirname, 'public', 'answer-box.html')).catch((err) => log.error('[answer-box] could not be loaded:', err));
  }

  const isWanted = () => wanted && !ending();

  function fill() {
    const all = heads();
    known = JSON.stringify(all);
    scale = scaleNow();
    tell('open', all, scale);
  }

  /** The page says how high it is, the first time when it has drawn: then it is shown. */
  function fit(height) {
    const now = win.getBounds();
    const isMoved = isShown() && !!placed && (Math.abs(now.x - placed.x) > 2 || Math.abs(now.y - placed.y) > 2);
    const { workArea } = isMoved ? screen.getDisplayMatching(now) : display;
    const next = isMoved ? grownAt(now, workArea, height, scale) : placeOn(workArea, height, scale);
    setBounds(next);
    if (!isMoved) placed = win.getBounds();
    if (!isShown()) reveal();
  }

  function setBounds(next) {
    const isSame = () => { const at = win.getBounds(); return ['x', 'y', 'width', 'height'].every((name) => at[name] === next[name]); };
    if (isSame()) return;
    win.setBounds(next);
    // Taken to a screen of another scaling, Windows gives it the size of the one it comes from.
    if (!isSame()) win.setBounds(next);
  }

  function reveal() {
    clearTimer(late);
    if (!isWanted() || !isThere()) return;
    win.show();
    win.focus();
    soon(); // what changed since the page was told
  }

  const displayHere = () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint());

  /** At the start, and when the key is set or taken away. Without a key there is no window that nobody asked for. */
  function keepReady() {
    clearTimer(coming);
    coming = null;
    if (!hasKey()) {
      if (!wanted) destroy();
      return;
    }
    if (isThere()) return;
    coming = setTimer(() => {
      coming = null;
      if (isThere() || ending() || !hasKey()) return;
      display = displayHere();
      make();
    }, READY_MS);
  }

  function open() {
    if (ending()) return;
    if (isShown()) { win.focus(); return; }
    if (wanted && isThere()) return; // on its way
    wanted = true;
    placed = null;
    display = displayHere();
    if (!isThere()) make();
    else {
      win.setBackgroundColor(ground());
      setBounds(placeOn(display.workArea, FIRST_HEIGHT, scaleNow())); // on that screen before the page measures
      if (ready) fill();
    }
    clearTimer(late);
    late = setTimer(reveal, LATE_MS);
  }

  /**
   * back: the keyboard goes to the program from before. On Windows blur() puts the
   * window below in front, which is that program; hide() alone leaves it open which one.
   */
  function close({ back = true } = {}) {
    wanted = false;
    clearTimer(late);
    if (!isShown()) return;
    if (back && platform !== 'darwin') win.blur();
    win.hide();
    tell('closed');
  }

  function forget() {
    win = null;
    ready = false;
    wanted = false;
    clearTimer(late);
    clearTimer(timer);
    timer = null;
  }

  function destroy() {
    const gone = win;
    clearTimer(coming);
    coming = null;
    forget();
    if (gone && !gone.isDestroyed()) gone.destroy();
  }

  return {
    open, destroy, keepReady,
    /** The key: opens it, brings it to the front again, and closes it when it is there. */
    toggle() { if (isShown() && win.isFocused()) close(); else open(); },
    /** The signals of a session may have changed. */
    changed: () => soon(),
  };
}

module.exports = { createAnswerBox, placeOn, grownAt, WIDTH, CHANGED_MS, READY_MS, LATE_MS };
