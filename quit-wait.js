'use strict';
// quit-wait.js: a quit goes on only when the programs of the terminals have ended.
//
// The app's exit takes the threads of node-pty with it, and each of those waits
// for one program. An exit that began while programs were still closing left
// electron.exe in the background without a window in about half the tries, for
// as long as anyone looked. Waiting first takes about 0.2 s for 14 terminals.
//
// It holds 'will-quit' and not 'before-quit': the windows are closed by then, so
// nobody looks at terminals that end one by one, and the databases, which the
// handler after this one closes, are still open for what an ending terminal
// writes.

const QUIT_WAIT_MS = 10000;
/**
 * What is left after this time is ended by its pid. It is long on purpose.
 * Windows itself ends a program that does not react, 5 s after its notice, but it
 * tells the next one in the same console only then, and closes no more than about
 * 16 consoles at a time. So claude has its notice late when programs it started
 * are deaf, after 15 s with three of them, and still has to write its transcript.
 * Nothing here can see which program has had its notice.
 */
const END_LEFT_MS = 20000;
/**
 * While Windows is still creating a program or closing a console the wait goes
 * on, up to this. An exit in the middle of the first crashed, or left the process
 * there for good, in every try. The exit waits for the second one too, and for
 * good when programs still print: nobody reads that any more. Both calls come
 * back by themselves (creating: 15 s and more after an update).
 */
const BUSY_WAIT_MS = 120000;
const STEP_MS = 1000;
/**
 * So long the work at the end may take. It is some seconds on a slow disk. On one that hardly answers
 * the app would stay in the background, and every new start would wait for it without a word.
 */
const LAST_WAIT_MS = 60000;

/**
 * holdQuitForTerminals({ app, launches, log, leaving, endLeftMs })
 *   app        Electron's; its 'will-quit' is listened to here, so this comes
 *              before any handler that asks holding()
 *   launches   pty-spawn.js: liveCount, creatingCount, closingCount, endStarting,
 *              endLeft, whenAllEnded. Off Windows those of pty-quit.js
 *   endLeftMs  after so long what is left is ended by its pid
 *   last()     what is done when nothing writes any more, asked once: a promise that is
 *              always kept, or null (data-folder.js)
 *   leaving()  a promise of the hand-over to the process that keeps sessions
 *              running (kept-sessions.js), or null
 *   holding()  the quit is held back now: a will-quit handler does nothing
 *   begun()    the wait has begun, and may be over: every step of before-quit
 *              has been done, so another app.quit() does none again
 *   isLeft()   the last work was not over in time. It is in a thread, and an exit waits
 *              for those: only the end of the whole process ends it (main.js)
 *   startAgain()  for a second launch, which finds this app still there. true: the
 *              quit is held, and the app starts anew after it; a window made now
 *              would be closed with it. false: nothing was done
 */
function holdQuitForTerminals({ app, launches, log, endLeftMs = END_LEFT_MS, leaving = () => null, last = () => null, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let state = 'none'; // 'none' | 'holding' | 'over'
  let again = false;
  let left = false;

  async function allEnded(started) {
    let until = started + QUIT_WAIT_MS;
    let endedLeft = false;
    for (;;) {
      if (await launches.whenAllEnded(STEP_MS)) return true;
      const at = now();
      // One that has just been created is ended at once, and that takes a moment too.
      if ((launches.creatingCount() || launches.closingCount()) && at - started < BUSY_WAIT_MS) until = Math.max(until, at + QUIT_WAIT_MS / 2);
      if (at - started >= endLeftMs && !endedLeft) {
        endedLeft = true;
        launches.endLeft();
      }
      if (at >= until) return false;
    }
  }

  /** What last() began, or its time is over. */
  function within(work) {
    if (!work) return null;
    let timer;
    const late = new Promise((resolve) => {
      timer = setTimer(() => {
        left = true;
        log.warn(`[quit] the last work was not over in ${LAST_WAIT_MS} ms`);
        resolve();
      }, LAST_WAIT_MS);
    });
    return Promise.race([work, late]).finally(() => clearTimer(timer));
  }

  app.on('will-quit', (event) => {
    if (state === 'over') return;
    if (state === 'holding') { event.preventDefault(); return; }
    if (launches.liveCount() === 0 && !leaving()) {
      const work = within(last());
      if (!work) return;
      event.preventDefault();
      state = 'holding';
      work.finally(goOn);
      return;
    }
    event.preventDefault();
    state = 'holding';
    const count = launches.liveCount();
    const started = now();
    launches.endStarting();
    Promise.all([allEnded(started), leaving()]).then(([all]) => {
      if (all) log.info(`[quit] ${count} terminals ended in ${now() - started} ms`);
      else log.warn(`[quit] ${launches.liveCount()} of ${count} terminals have not ended in ${now() - started} ms`);
    }).catch((error) => log.error('[quit] waiting for the terminals failed:', error)).then(() => within(last())).finally(goOn);
  });

  function goOn() {
    state = 'over';
    // Electron does nothing for a quit() in the tick of the will-quit that was held back: with all
    // programs gone at once the app would stay for good, without a window, and could not be opened again.
    setImmediate(() => app.quit());
  }

  function startAgain() {
    if (state === 'none') return false;
    // Each call of relaunch() starts one more app.
    if (!again) app.relaunch();
    again = true;
    return true;
  }

  return { holding: () => state === 'holding', begun: () => state !== 'none', isLeft: () => left, startAgain };
}

module.exports = { holdQuitForTerminals, QUIT_WAIT_MS, END_LEFT_MS, BUSY_WAIT_MS, LAST_WAIT_MS };
