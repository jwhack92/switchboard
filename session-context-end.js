'use strict';
// session-context-end.js: how full the context of a session was at its end, in tokens: what its
// last answer was given to read. Read from the end of its transcript, up to that answer. While a
// session runs, the meter in the header knows it (public/ctx-handoff.js).
//
// Runs in workers/session-files.js, never on the main thread.

const { linesFromEnd } = require('./transcript-tail');

const PARTS = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];
const count = (value) => (Number.isSafeInteger(value) && value > 0 ? value : 0);

/** What came last: { tokens } of an answer, { compacted } the line of a compaction, or null. */
async function lastOf(file) {
  for await (const { line } of linesFromEnd(file)) {
    if (!line.includes('"usage"') && !line.includes('"compact_boundary"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // cut off when its program ended
    if (!entry || entry.isSidechain === true) continue;
    if (entry.type === 'system' && entry.subtype === 'compact_boundary') return { compacted: entry };
    const usage = entry.type === 'assistant' && entry.message?.usage;
    if (!usage) continue;
    // Messages of Claude Code itself, about an error for one, have zeros.
    const tokens = PARTS.reduce((sum, part) => sum + count(usage[part]), 0);
    if (tokens) return { tokens };
  }
  return null;
}

/** The tokens, or null: no answer yet, or compacted since then, without a number of what was left. */
async function contextAtEnd(file) {
  const last = await lastOf(file);
  return last?.tokens || count(last?.compacted?.compactMetadata?.postTokens) || null;
}

/**
 * { atMs, was } when it was compacted after its last answer, else null. was: the tokens before that, 0 when
 * it does not say. Until the next answer Claude Code tells no size, and its own count of what was left is
 * short by all that is not of the conversation.
 */
async function compactedAtEnd(file) {
  const entry = (await lastOf(file))?.compacted;
  const atMs = Date.parse(entry?.timestamp);
  return atMs > 0 ? { atMs, was: count(entry.compactMetadata?.preTokens) } : null;
}

module.exports = { contextAtEnd, compactedAtEnd };
