'use strict';
// compact-points.js: at how many tokens each session will be compacted, so that a page can show how full its
// context is of that and not only of the whole window.
//
// The transcript tells it best (session-compact-read.js, on the thread of session-files.js): the size the
// conversation had when Claude Code compacted it by itself, or the window /autocompact set after that. For one
// that was never compacted: what was measured last in another session with the same model and the same windows,
// else the window in the settings of Claude Code, which has one for each model besides the common one. A new setting
// or a new measure counts at once for those that rest, too: only their transcripts are not read again. Claude Code
// begins a little before the window is full: RESERVE, the middle of 77 compactions with a window of 400,000.

const { plainModel } = require('./session-compact-read');

const RESERVE = 32_000;
const SAME_MS = 7 * 24 * 60 * 60_000;
const READ_APART_MS = 20_000;          // of a session that works
const MOST_ASKED = 200;
const SMALLEST_WINDOW = 50_000;

/** The window of the settings for a model in tokens, or null: there is none, or the program chooses it. isOff: it never compacts by itself. */
function settingFor(settings, model) {
  if (settings?.autoCompactEnabled === false) return { isOff: true, window: null };
  const own = Object.entries(settings?.modelSettings || {}).find(([name]) => plainModel(name) === model)?.[1]?.autoCompactWindow;
  const window = own ?? settings?.autoCompactWindow;
  return { isOff: false, window: Number.isSafeInteger(window) && window >= SMALLEST_WINDOW ? window : null };
}

/**
 * Where a session compacts by its own transcript: { at, isMeasured, ms }, or null.
 * state: compactFacts() of session-compact-read.js; size: of the window of the model, 0 when not known.
 */
function ownPoint(state, size) {
  if (!state?.model) return null;
  const auto = Object.hasOwn(state.autos, state.model) ? state.autos[state.model] : null;
  const set = Object.hasOwn(state.sets, state.model) ? state.sets[state.model] : null;
  if (set && set.ms > (auto?.ms || 0)) return set.window ? { at: beforeFull(set.window, size), isMeasured: false, ms: set.ms } : null;
  return auto && { at: auto.at, isMeasured: true, ms: auto.ms };
}

/**
 * Whether it was compacted under the window that is set now, so that its size says something of other sessions. A
 * transcript does not tell the window of then, but one of another window lies far from where this one ends.
 */
function isOfSetting(at, set, window, size) {
  if (set && set.window !== window) return false; // its own /autocompact, and another setting since
  const full = Math.min(window || Infinity, size || Infinity);
  return at <= full && (!window || at > full - 2 * RESERVE);
}

const beforeFull = (window, size) => (size ? Math.min(window, size) : window) - RESERVE;

/**
 * readFacts(id, known)  compactFacts() of its transcript, null without one, or { error }
 * claudeSettings()      the settings.json of Claude Code; a promise
 * windowSize(id)        the size of the window of its model as Claude Code told the status line, or 0; a promise
 * startedAt(id)         when the program of the session that runs now was started, or 0
 * load(), save(map)     what was measured last: { model: { at, ms, window, size } }
 */
function createCompactPoints({ registry, log, readFacts, claudeSettings, windowSize, startedAt = () => 0, load, save, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const known = new Map();  // id → { facts, isNew, point, timer, reading }, the one asked for last at the end
  let measured = {};
  try { measured = { ...load() }; } catch (err) { log.error('[compact] not read:', err.message); }
  let isClosed = false;
  let basis = '';           // what the points were made from last, besides the transcripts

  function stateOf(id) {
    const state = known.get(id) || { facts: null, isNew: true, point: null, timer: null, reading: null };
    known.delete(id);
    known.set(id, state);
    for (const [old, one] of [...known].slice(0, -MOST_ASKED)) { clearTimer(one.timer); known.delete(old); }
    return state;
  }

  function pointOf(id, { model, ...facts }, setting, size) {
    if (setting.isOff) return null;
    const set = Object.hasOwn(facts.sets, model) && facts.sets[model];
    let own = ownPoint({ model, ...facts }, size);
    // One that runs keeps the window it was started with. One started after its own measure, or its own /autocompact, has that of now.
    const isOfNow = () => (own.isMeasured ? isOfSetting(own.at, set, setting.window, size) : set.window === setting.window);
    if (own && setting.window && own.ms < startedAt(id) && !isOfNow()) own = null;
    const other = Object.hasOwn(measured, model) ? measured[model] : null;
    if (own?.isMeasured && own.ms > (other?.ms || 0) && isOfSetting(own.at, set, setting.window, size)) {
      measured[model] = { at: own.at, ms: own.ms, window: setting.window, size };
      try { save(measured); } catch (err) { log.error('[compact] not saved:', err.message); }
    }
    if (own) return { at: own.at, isMeasured: own.isMeasured };
    // Only when nothing was set differently since then.
    if (other && other.window === setting.window && other.size === size && other.ms > now() - SAME_MS) return { at: other.at, isMeasured: false };
    return setting.window ? { at: beforeFull(setting.window, size), isMeasured: false } : null;
  }

  async function readOne(id, state) {
    state.isNew = false; // what is written from here on is new again
    const facts = await readFacts(id, state.facts);
    if (!facts || facts.error) { state.isNew = true; return state.point; }
    state.facts = facts;
    await figure(id, state, await claudeSettings());
    return state.point;
  }

  /** The point by what is known of its transcript. */
  async function figure(id, state, settings) {
    const size = await windowSize(id);
    state.point = state.facts.model ? pointOf(id, state.facts, settingFor(settings, state.facts.model), size) : null;
  }

  const told = (point) => JSON.stringify(point);
  /** at: 0 when nobody can say it any more. */
  function tell(id, { point }, before) {
    if (!isClosed && told(point) !== before) registry.broadcast('compact-point', { sessionId: id, ...(point || { at: 0, isMeasured: false }) });
  }

  /** The settings or what was measured last can be others than the last time: then the points of all are looked at. */
  async function lookAtAll(settings) {
    const { autoCompactEnabled, autoCompactWindow, modelSettings } = settings || {};
    const basisOf = () => JSON.stringify([measured, autoCompactEnabled, autoCompactWindow, modelSettings]);
    while (!isClosed && basis !== basisOf()) { // one of them can bring a newer measure
      basis = basisOf();
      await Promise.all([...known].filter(([, state]) => state.facts).map(async ([id, state]) => {
        const before = told(state.point);
        await figure(id, state, settings);
        tell(id, state, before);
      }));
    }
  }

  /** One reading of a session at a time. */
  function read(id) {
    const state = stateOf(id);
    state.reading ||= readOne(id, state)
      .catch((err) => { log.warn(`[compact] not read: ${err.message}`); state.isNew = true; return state.point; })
      .finally(() => { state.reading = null; });
    return state.reading;
  }

  /** { id: { at, isMeasured } }. A session is not in it when nobody can say it: then its window is all there is to show. */
  async function points(asked) {
    const ids = [...new Set(Array.isArray(asked) ? asked : [])].filter((id) => typeof id === 'string' && id).slice(0, MOST_ASKED);
    await Promise.all(ids.map((id) => (known.get(id)?.isNew === false && !known.get(id).reading ? stateOf(id) : read(id))));
    if (ids.length) await lookAtAll(await claudeSettings());
    return Object.fromEntries(ids.map((id) => [id, known.get(id)?.point]).filter(([, point]) => point));
  }

  /** The transcript of a session has more, as the watch on the projects folder reports it: "folder/id.jsonl". */
  function noteTranscript(relative) {
    const [, name = '', ...below] = relative.split(/[\\/]/);
    const id = !below.length && name.endsWith('.jsonl') ? name.slice(0, -6) : '';
    const state = known.get(id);
    if (!state) return;
    state.isNew = true;
    if (state.timer || isClosed) return;
    state.timer = setTimer(async () => {
      state.timer = null;
      if (isClosed || !state.isNew) return;
      const before = told(state.point);
      await read(id);
      tell(id, state, before);
      await lookAtAll(await claudeSettings());
    }, READ_APART_MS);
    state.timer?.unref?.();
  }

  return {
    points, noteTranscript,
    registerIpc: (ipcMain) => ipcMain.handle('compact-points', (_event, ids) => points(ids)),
    shutdown() { isClosed = true; for (const { timer } of known.values()) clearTimer(timer); },
  };
}

module.exports = { createCompactPoints, settingFor, ownPoint, RESERVE, READ_APART_MS };
