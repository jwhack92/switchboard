'use strict';
// session-context-end.js: how full the context of a session was at its end, in tokens: what its
// last answer was given to read. Read from the end of its transcript, up to that answer. While a
// session runs, the meter in the header knows it (public/ctx-handoff.js).
//
// Runs in workers/session-files.js, never on the main thread.

const { linesFromEnd } = require('./transcript-tail');

const PARTS = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];
const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : 0);

/** The tokens, or null: no answer yet, or compacted since then, without a number of what was left. */
async function contextAtEnd(file) {
  for await (const { line } of linesFromEnd(file)) {
    if (!line.includes('"usage"') && !line.includes('"compact_boundary"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // cut off when its program ended
    if (!entry || entry.isSidechain === true) continue;
    if (entry.type === 'system' && entry.subtype === 'compact_boundary') return count(entry.compactMetadata?.postTokens) || null;
    const usage = entry.type === 'assistant' && entry.message?.usage;
    if (!usage) continue;
    // Messages of Claude Code itself, about an error for one, have zeros.
    const tokens = PARTS.reduce((sum, part) => sum + count(usage[part]), 0);
    if (tokens) return tokens;
  }
  return null;
}

module.exports = { contextAtEnd };
