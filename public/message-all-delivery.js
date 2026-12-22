// "Message all sessions", the window's half: it reads the screen of each session
// it shows that has a copy waiting, offers it to main (message-all.js), and once
// main has typed the text, looks for it in the input box before it asks for the
// Enter. Nothing here types.
//
// Loaded before message-all-view.js, which draws the list kept here.
//
// Reads when called: window._openSessions (app.js), catchUpTerminal
// (terminal-manager.js), handoffScreenRead (ctx-handoff.js), window.PromptScreen
// (prompt-screen.js), paintMessageAll (message-all-view.js).

/** When the box is looked at for the typed text, counted from the typing. The last look gives up. */
const MESSAGE_LOOK_MS = [250, 400, 600, 900, 1300, 2000, 3000, 5000, 8000, 12000];
/** When the box is looked at after the Enter. */
const MESSAGE_AFTER_MS = [300, 700, 1500, 3000, 6000];
/** How long a screen may take to come to rest before it counts as unreadable. */
const MESSAGE_SCREEN_MS = 2500;
/** How often what arrives while the screen is drawn is drawn as well. */
const MESSAGE_SCREEN_TRIES = 8;

let messageAllList = [];              // main's list, oldest message first
const messageDelivering = new Set();  // the terminals (_openSessions entries) a copy is on its way to

/**
 * The session's screen with no output left to draw, or null. A covered or
 * minimized window draws late, so what waits is drawn here first. The id is read
 * anew each time: the session can go on under another one (/clear, a fork).
 */
function settledMessageScreen(view) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), MESSAGE_SCREEN_MS);
    const finish = (read) => { clearTimeout(timer); resolve(read); };
    const look = (left) => {
      try {
        const id = view.session.sessionId;
        if (view.closed || left === 0 || window._openSessions.get(id) !== view) finish(null);
        // Nothing can arrive between the two: they are one step.
        else if (catchUpTerminal(id)) finish(handoffScreenRead(id));
        else view.terminal.write('', () => look(left - 1));
      } catch { finish(null); }
    };
    look(MESSAGE_SCREEN_TRIES);
  });
}

async function deliverMessageCopy(view) {
  const screen = await settledMessageScreen(view);
  const state = screen ? window.PromptScreen.promptScreen(screen).state : 'unknown';
  const offer = await window.api.messageAllOffer(view.session.sessionId, state);
  if (!offer || offer.typed !== true) return;

  const { copyId, text } = offer;
  const held = async () => {
    const read = await settledMessageScreen(view);
    return read ? window.PromptScreen.boxState(read, text) : 'unreadable';
  };
  let startMs = Date.now();
  // On main's clock: a hidden window's own timers can run up to a minute late.
  const at = (ms) => window.api.messageAllWait(Math.max(0, startMs + ms - Date.now()));

  let entered = false;
  for (const ms of MESSAGE_LOOK_MS) {
    await at(ms);
    if (await held() !== 'ours') continue;
    const answer = await window.api.messageAllEnter(copyId);
    if (answer === 'stop') return;
    if (answer === 'entered') { entered = true; break; }
  }
  if (!entered) { await window.api.messageAllDone(copyId, 'unsent'); return; }

  startMs = Date.now();
  let last = 'ours';
  for (const ms of MESSAGE_AFTER_MS) {
    await at(ms);
    last = await held();
    if (last === 'empty') break;
  }
  // The screen was never read: main says after a while that it is not known.
  if (last === 'unreadable') return;
  // 'none': a question or another screen took the box's place, so the text left it.
  // 'other': Enter can also have picked from a completion menu and sent nothing.
  await window.api.messageAllDone(copyId, last === 'empty' || last === 'none' ? 'sent' : 'stuck');
}

/** Offers every session of this window that has a copy waiting. */
function deliverMessages() {
  const open = window._openSessions;
  if (!open || !window.PromptScreen) return;
  const waiting = messageAllList.flatMap((message) => message.copies).filter((copy) => copy.state === 'waiting');
  for (const id of new Set(waiting.map((copy) => copy.sessionId))) {
    const view = open.get(id);
    if (!view || view.closed || messageDelivering.has(view)) continue;
    messageDelivering.add(view);
    deliverMessageCopy(view)
      .catch((err) => console.error('[message-all] delivery failed:', err))
      .then(() => messageDelivering.delete(view));
  }
}

/** Main's list, after a change; with look, the sessions of this window are read now. */
function applyMessageAll(list, look) {
  if (!Array.isArray(list)) return;
  messageAllList = list;
  if (typeof paintMessageAll === 'function') paintMessageAll();
  if (look === true) deliverMessages();
}

window.api.onMessageAllChanged(applyMessageAll);
// For a window that opens or reloads while copies wait. Main asks for the next look by itself.
window.addEventListener('load', () => {
  window.api.messageAllList().then((list) => applyMessageAll(list)).catch(() => {});
});
