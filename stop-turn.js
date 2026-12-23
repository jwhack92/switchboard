'use strict';
// stop-turn.js: "Only this turn" (public/stop-turn.js): the one Esc that stops what
// Claude Code is doing.
//
// Esc means something else wherever no turn runs: it answers a question with no, and two
// of them empty the prompt or open the list to go back to a message. What a window knows
// of a session is a moment old. So main decides, and types it only when all of this holds,
// in the same step as the last look:
//   - it is a Claude session that runs, in the window that asks
//   - its status file, read again now, says that it works. Without such a file (an older
//     Claude Code) its last known state counts
//   - nothing else of the app is typing into it
//   - no Esc was sent for this turn a moment ago
//   - it is still the turn that was meant, when the window names one (public/take-back.js)
// Anything else types nothing, and says why.

const { turnOf } = require('./public/session-state');
const { ALONE } = require('./typing-turns');

const ESC = '\x1b';
const AGAIN_MS = 3000; // a turn can take a moment to end. After that the user may try once more

/**
 * findSession(id)      { id, session } under the id it has now; session is null when it has ended
 * signalsOf(id)        its entry of session-signals.js, or null
 * statusNow(session)   a promise of 'busy', 'waiting' or 'idle', read now, or of null (cli-status.js)
 * type(id, session, data)   as the keyboard does. False when it did not get there
 * turns                typing-turns.js
 */
function createStopTurn({ ipcMain, registry, findSession, signalsOf, statusNow, type, log, turns = ALONE, now = Date.now }) {
  /** Why no Esc may go into it, or ''. */
  function against(windowId, id, session, sinceMs) {
    if (!session || session.exited || session.stopRequested) return 'ended';
    if (session.isPlainTerminal) return 'terminal';
    if (windowId == null || registry.ownerId(id) !== windowId) return 'elsewhere';
    const signals = signalsOf(id);
    if (!signals || signals.needsYou) return signals ? 'asks' : 'ended';
    if (!turnOf(signals).running || (sinceMs !== null && signals.busySinceMs !== sinceMs)) return 'over';
    const { _turnStop: last } = session;
    return last && last.since === signals.busySinceMs && now() - last.atMs < AGAIN_MS ? 'again' : '';
  }

  /** { ok: true } or { ok: false, why }: 'ended', 'terminal', 'elsewhere', 'asks', 'over', 'again' or 'typing'. */
  async function stopTurn(windowId, sessionId, sinceMs) {
    const { id, session } = findSession(sessionId);
    const first = against(windowId, id, session, sinceMs);
    if (first) return { ok: false, why: first };
    const me = {}; // for typing-turns.js
    if (!await turns.takeByHand(session, me)) return { ok: false, why: 'typing' };
    let sent = false;
    try {
      const status = await statusNow(session);
      // From here to type() nothing is awaited.
      const found = findSession(sessionId);
      const why = found.session !== session ? 'ended'
        : against(windowId, found.id, session, sinceMs) || (status === 'waiting' ? 'asks' : status === 'idle' ? 'over' : '');
      if (why) return { ok: false, why };
      sent = type(found.id, session, ESC) !== false;
      if (!sent) return { ok: false, why: 'typing' };
      session._turnStop = { since: signalsOf(found.id).busySinceMs, atMs: now() };
      log.info(`[stop-turn] session=${found.id}`);
      return { ok: true };
    } finally { turns.give(session, me, { sent }); }
  }

  ipcMain.handle('stop-turn', (event, sessionId, sinceMs = null) => (typeof sessionId === 'string' ? stopTurn(registry.windowIdOf(event), sessionId, sinceMs) : { ok: false, why: 'ended' }));
}

module.exports = { createStopTurn, AGAIN_MS };
