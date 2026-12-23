'use strict';
// session-output.js: the output of the sessions a window does not have the keyboard in goes to its
// page in bundles.
//
// A program that prints a lot does so in hundreds of small pieces a second, and each was a message
// of its own. The page writes a terminal that is not the active one only every 100 ms, or rarer, so
// with 20 sessions printing it spent more time on taking the messages than on all that was in view.
//
// The active session is sent at once: what is typed there is answered there. So is a question to
// the terminal, which programs wait for. And before a window is sent anything else, all that is
// held goes out: whoever hears that a turn is over or a session has ended has read its text by then.
//
// A page that is about to give its terminals another size says so (hurry()), and for a moment nothing is
// held: what is printed for the old size has to be read before the new one (public/terminal-queue.js).

const HOLD_MS = 50;
const HOLD_MAX = 64 * 1024; // characters of one session
// Longer than a page waits before it says it again, and until the size has stood still (sizesSoon in public/terminal-manager.js).
const HURRY_MS = 400;

// As ASKS in public/terminal-manager.js. One that is spread over two pieces waits for the timer.
// eslint-disable-next-line no-control-regex
const ASKS = /\x1b(?:\[[?>=]?[0-9;]*(?:[cn]|\$p)|\[>[0-9]*q|P\$q|\](?:52;|1[0-9];\?|4;[0-9]+;\?))/;

/**
 * send(id, data, mark): to the window that shows it.
 * isActive(id): its window has the keyboard in it, or nobody knows.
 */
function createSessionOutput({ send, isActive, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now }) {
  const held = new Map(); // session → { id, pieces, size, mark }
  let timer = null;
  let hurryUntil = 0;

  function flush(session) {
    const bundle = held.get(session);
    if (!bundle) return;
    held.delete(session);
    // It went to another window meanwhile: that one gets it from session-handover.js.
    if (session.rendererAttached) send(bundle.id, bundle.pieces.join(''), bundle.mark);
  }

  function flushAll() {
    if (!held.size) return;
    clearTimer(timer);
    timer = null;
    for (const session of [...held.keys()]) flush(session);
  }

  /** id: the one the session has now; before it gets another one, all goes out (window-registry.js). mark: the number of this piece (session-handover.js). That of the last one stands for the bundle. */
  function printed(session, id, data, mark) {
    if (!session.rendererAttached) return;
    const bundle = held.get(session) || { id, pieces: [], size: 0, mark };
    bundle.id = id;
    bundle.pieces.push(data);
    bundle.size += data.length;
    bundle.mark = mark;
    held.set(session, bundle);
    if (now() < hurryUntil || isActive(id) || bundle.size >= HOLD_MAX || ASKS.test(data)) { flush(session); return; }
    timer ??= setTimer(() => { timer = null; flushAll(); }, HOLD_MS);
  }

  /** Terminals get another size soon: all goes out, and what comes next at once. */
  function hurry() {
    hurryUntil = now() + HURRY_MS;
    flushAll();
  }

  /** A window opens the session, and what it is sent then has all of it. */
  const drop = (session) => { held.delete(session); };

  return { printed, flush, flushAll, hurry, drop };
}

module.exports = { createSessionOutput, HOLD_MS, HOLD_MAX, HURRY_MS };
