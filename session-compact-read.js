'use strict';
// session-compact-read.js: at how many tokens Claude Code compacts a conversation, as its transcript tells:
// the size it had when that happened by itself, or the window that /autocompact set later (compact-points.js).
//
// Runs in workers/session-files.js, never on the main thread. A transcript has hundreds of MB, so the first
// reading goes back from the end to what decides, and the next ones begin where the last one stopped.
//
// The window is one of the model: what was measured or set for another model says nothing.
//
// Claude Code also compacts a conversation that rests, whatever its size: 54 to 57 minutes after the last answer in
// some 400 of 576 compactions looked at. Such a one does not tell where the context is full and is passed over.

const fs = require('fs');
const { linesFromEnd } = require('./transcript-tail');
const { scanLineBytes } = require('./jsonl-scan');
const { isRecord, messageWords } = require('./values');

const ASSISTANT = '"type":"assistant"';
const SIDE = '"isSidechain":true';
const BOUNDARY = '"subtype":"compact_boundary"';
const SAID = 'Auto-compact window for ';
const MODEL = /"model":"([^"\\]+)"/;
/** "Auto-compact window for Opus 5.6 set to 400k tokens", "... unchanged: 1m tokens (from settings)" */
const WINDOW = /^<local-command-stdout>\s*Auto-compact window for (.+?) (?:set to|unchanged:) (?:([\d.]+)\s*([km]?) tokens)?/i;

/** "Opus 5.6", "Opus 4.6 (1M context)" → "claude-opus-5-6", "claude-opus-4-6": as the lines of the answers name it. */
const idOfName = (name) => `claude-${name.toLowerCase().replace(/\s*\(.*\)/, '').trim().replace(/[\s.]+/g, '-')}`;
/** Without the date and the size of the window that a name can end with. */
const plainModel = (model) => String(model || '').toLowerCase().replace(/\[.*\]$/, '').replace(/-20\d{6}$/, '');

const parsed = (line) => { try { const entry = JSON.parse(line); return isRecord(entry) && entry.isSidechain !== true ? entry : null; } catch { return null; } };

function modelIn(line) {
  const model = MODEL.exec(line)?.[1];
  return model && model !== '<synthetic>' ? plainModel(model) : '';
}

function boundaryIn(line) {
  const entry = parsed(line);
  if (entry?.type !== 'system' || entry.subtype !== 'compact_boundary' || entry.compactMetadata?.trigger !== 'auto') return null;
  const at = entry.compactMetadata.preTokens;
  return Number.isSafeInteger(at) && at > 0 ? { at, ms: Date.parse(entry.timestamp) || 0, isPrepared: entry.compactMetadata.precomputed === true } : null;
}

/** { model, window, ms }; window null: the user left it to the program, which does not say what it takes. */
function windowIn(line) {
  const entry = parsed(line);
  const found = entry && WINDOW.exec((entry.type === 'system' ? String(entry.content ?? '') : messageWords(entry.message?.content)).trimStart());
  if (!found) return null;
  const window = found[2] ? Math.round(Number(found[2]) * ({ k: 1e3, m: 1e6 }[(found[3] || '').toLowerCase()] || 1)) : null;
  return { model: idOfName(found[1]), window: window > 0 ? window : null, ms: Date.parse(entry.timestamp) || 0 };
}

/** Whether it was compacted because it rested. One whose summary was ready before had come near its limit. */
const RESTED_MS = 50 * 60_000;
const isRested = (auto, answeredMs) => !auto.isPrepared && answeredMs > 0 && auto.ms - answeredMs >= RESTED_MS;
const answeredAt = (line) => Date.parse(parsed(line)?.timestamp) || 0;

const has = (map, key) => Object.hasOwn(map, key);

async function fromEnd(file) {
  const state = { read: 0, model: '', answeredMs: 0, autos: {}, sets: {} };
  const seen = {};
  let isFirst = true;
  let loose = null; // the last compaction, until the answer before it says of which model
  for await (const { line, start } of linesFromEnd(file, undefined, seen)) {
    if (isFirst) state.read = parsed(line) ? seen.size : start; // a last line that is being written is read again
    isFirst = false;
    if (line.includes(ASSISTANT) && !line.includes(SIDE)) {
      const model = modelIn(line);
      if (!model) continue;
      if (!state.model) Object.assign(state, { model, answeredMs: answeredAt(line) });
      if (loose && !has(state.autos, model) && !isRested(loose, answeredAt(line))) state.autos[model] = loose;
      loose = null;
      if (has(state.autos, state.model) || has(state.sets, state.model)) break;
    } else if (line.includes(BOUNDARY)) loose ||= boundaryIn(line);
    else if (line.includes(SAID)) {
      const set = windowIn(line);
      if (set && !has(state.sets, set.model)) state.sets[set.model] = { window: set.window, ms: set.ms };
      // A compaction that came right after it is still to be told of which model it was.
      if (!loose && state.model && has(state.sets, state.model)) break;
    }
  }
  return state;
}

function goOn(file, state) {
  const { consumed } = scanLineBytes(file, state.read, (bytes) => {
    if (bytes.includes(ASSISTANT)) {
      const model = !bytes.includes(SIDE) && modelIn(bytes.toString('utf8', 0, 4000));
      if (model) Object.assign(state, { model, answeredMs: answeredAt(bytes.toString('utf8')) });
    } else if (bytes.includes(BOUNDARY)) {
      const auto = boundaryIn(bytes.toString('utf8'));
      if (auto && state.model && !isRested(auto, state.answeredMs)) state.autos[state.model] = auto;
    } else if (bytes.includes(SAID)) {
      const set = windowIn(bytes.toString('utf8'));
      if (set) state.sets[set.model] = { window: set.window, ms: set.ms };
    }
  });
  state.read = consumed;
  return state;
}

/** known: what the last call gave, or null. → { read, model, answeredMs, autos: { model: { at, ms } }, sets: { model: { window, ms } } } */
async function compactFacts(file, known) {
  // One that is shorter now was written anew.
  return known && (await fs.promises.stat(file)).size >= known.read ? goOn(file, known) : fromEnd(file);
}

module.exports = { compactFacts, plainModel };
