'use strict';
// Says which sessions the context-handoff hook has written about, so that
// neither main nor a window has to read the files of every session on a clock.
//
// The hook keeps <id>.json, <id>.state.json and <id>.off in one folder. The
// first is written again and again while a session works, the state only when a
// turn starts or ends, so a change of the state is told sooner.

const fsReal = require('fs');
const { createFolderWatch } = require('./folder-watch');

const FILE = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(\.state)?\.(json|off)$/i;
const LIMITS = 'limits.json';
// The hook replaces its files, and a reader must leave it 500 ms between two writes.
const SETTLE_MS = 500;
const STATE_EVERY_MS = 2000;
const METER_EVERY_MS = 15000;
// Before the hook has run for the first time there is no folder. The first
// reading waits for this look, and a look costs one failed call.
const RETRY_MS = 5000;

/**
 * onChange({ ids, states, limits })
 *   ids      sessions with a changed file
 *   states   those of them whose state file changed
 *   limits   the limits of the projects changed
 *   all      anything can be different: the watch has just begun, or there is
 *            none and it is time to look
 * now() must be a clock that is never set back.
 */
function createCtxWatch({ dir, onChange, log, fs = fsReal, now = () => performance.now(), setTimer = setTimeout, clearTimer = clearTimeout }) {
  const watchFolder = createFolderWatch({ watch: (...args) => fs.watch(...args) });
  let watcher = null;
  let retryTimer = null;
  let timer = null;
  let timerAt = Infinity;
  let closed = false;
  let missing = false; // there is no folder, so there is nothing to read
  let allAt = -Infinity;
  let limits = false;
  const waiting = new Map(); // id -> { at, state }
  const toldAt = new Map();  // id -> when it was told last

  const quiet = (t) => { t?.unref?.(); return t; };

  function tell(change) {
    try { onChange({ ids: [], states: [], limits: false, all: false, ...change }); } catch (err) { log.error('[ctx-watch]', err); }
  }

  function arm() {
    const next = Math.min(...[...waiting.values()].map((w) => w.at), limits ? now() + SETTLE_MS : Infinity);
    if (next >= timerAt || next === Infinity) return;
    clearTimer(timer);
    timerAt = next;
    timer = quiet(setTimer(flush, Math.max(0, next - now())));
  }

  function flush() {
    timer = null;
    timerAt = Infinity;
    const at = now();
    const due = [...waiting].filter(([, w]) => w.at <= at);
    for (const [id] of due) { waiting.delete(id); toldAt.set(id, at); }
    for (const [id, told] of toldAt) if (at - told > METER_EVERY_MS && !waiting.has(id)) toldAt.delete(id);
    const withLimits = limits;
    limits = false;
    if (due.length || withLimits) {
      tell({ ids: due.map(([id]) => id), states: due.filter(([, w]) => w.state).map(([id]) => id), limits: withLimits });
    }
    arm();
  }

  function onEvent(_event, name) {
    if (closed) return;
    if (!name) { tell({ all: true }); return; }
    if (name === LIMITS) { limits = true; arm(); return; }
    const [, id, isState, kind] = FILE.exec(name) || [];
    if (!id) return;
    const soon = !!isState || kind === 'off';
    const at = Math.max(now() + SETTLE_MS, (toldAt.get(id) ?? -Infinity) + (soon ? STATE_EVERY_MS : METER_EVERY_MS));
    const held = waiting.get(id);
    waiting.set(id, { at: Math.min(at, held ? held.at : Infinity), state: !!isState || !!held?.state });
    arm();
  }

  function again() {
    try { watcher?.close(); } catch {}
    watcher = null;
    clearTimer(retryTimer);
    if (!closed) retryTimer = quiet(setTimer(start, RETRY_MS));
  }

  function tellAll() {
    allAt = now();
    tell({ all: true });
  }

  function start() {
    if (closed || watcher) return;
    try {
      watcher = watchFolder(dir, onEvent);
      missing = false;
    } catch (err) {
      missing = err.code === 'ENOENT';
      if (!missing && now() - allAt >= METER_EVERY_MS) tellAll();
      again();
      return;
    }
    watcher.on('error', again); // also when the folder is gone
    tellAll();
  }

  function close() {
    closed = true;
    for (const t of [timer, retryTimer]) clearTimer(t);
    try { watcher?.close(); } catch {}
    watcher = null;
  }

  return {
    start, close,
    running: () => !!watcher,
    /** There can be files, and nobody says when they change: a reader has to look for itself. */
    blind: () => !watcher && !missing,
  };
}

module.exports = { createCtxWatch, SETTLE_MS, STATE_EVERY_MS, METER_EVERY_MS, RETRY_MS };
