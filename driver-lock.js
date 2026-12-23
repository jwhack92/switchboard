'use strict';
// driver-lock.js: waits for the lock that says which Switchboard starts the
// schedules (driver-store.js acquireLock).
//
// Windows ends the app without a quit event when it shuts down, so the lock
// stays, and after the restart its pid is soon some other program's. A pid that
// is in use is therefore looked up once in the process list. When the lock
// really is another Switchboard's, it is asked for again every minute, so the
// schedules go on here after that one has closed.
//
// One that has no schedule turned on does not ask for the lock: a copy that was
// started for a look would hold it, and the schedules of the everyday app would rest.

const RETRY_MS = 60 * 1000;
/** A left lock whose file is held for a moment is tried again this soon, this often, before anybody is told. */
const STALE_RETRY_MS = 1000;
const STALE_TRIES = 10;
/** Start times and the lock's own time may be this far apart. */
const SLACK_MS = 60 * 1000;

/**
 * Can this process have written the lock? The installed app and one run from source have
 * different names. The program that keeps sessions running (terminal-holder-place.js)
 * never does; Linux cuts its name after 15 letters.
 */
function couldHoldLock(lock, sample) {
  const row = sample.rows.find((r) => r.pid === lock.pid);
  if (!row || !/^(electron|switchboard(?!-ter))/i.test(row.name)) return false;
  return row.startMs === null || typeof lock.startedAtMs !== 'number' || row.startMs <= lock.startedAtMs + SLACK_MS;
}

/**
 * onLocked()          once, when the lock is ours
 * onRefused(lock)     once, when another Switchboard has it
 * createSampler()     process-sampler.js createProcessSampler
 * wanted()            whether there is a schedule to start
 * Returns { stop, look }. look(): a schedule was made or changed, so wanted() is asked now.
 */
function waitForDriverLock({ wanted = () => true, store, isPidAlive, createSampler, onLocked, onRefused, log, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let timer = null;
  let stopped = false;
  let refused = false;
  let staleTries = 0;
  let resting = false; // nothing is wanted of it
  let checked = null; // the pid that was looked up and is a Switchboard

  async function isStale(lock) {
    if (typeof lock.pid !== 'number' || lock.pid === checked) return false;
    const sampler = createSampler();
    try {
      const could = couldHoldLock(lock, await sampler.sample());
      if (could) checked = lock.pid;
      return !could;
    } catch (err) {
      log.warn(`[custody] could not look up who holds the driver lock: ${err.message}`);
      return false;
    } finally { sampler.stop(); }
  }

  async function attempt() {
    timer = null;
    resting = !wanted();
    if (resting) { timer = setTimer(attempt, RETRY_MS); return; }
    let lock = store.acquireLock(isPidAlive);
    if (!lock.ok && await isStale(lock)) {
      if (stopped) return;
      log.info(`[custody] the driver lock was left behind; pid ${lock.pid} is another program now`);
      const { pid } = lock;
      lock = store.acquireLock((other) => other !== pid && isPidAlive(other));
    }
    if (stopped) return;
    if (lock.ok) { onLocked(); return; }
    if (lock.stale && staleTries++ < STALE_TRIES) { timer = setTimer(attempt, STALE_RETRY_MS); return; }
    if (!refused) { refused = true; onRefused(lock); }
    timer = setTimer(attempt, RETRY_MS);
  }

  attempt();
  return {
    stop() { stopped = true; clearTimer(timer); },
    look() {
      if (stopped || !resting || !wanted()) return;
      clearTimer(timer);
      attempt();
    },
  };
}

module.exports = { waitForDriverLock, RETRY_MS };
