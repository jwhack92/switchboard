'use strict';
// session-pushed-read.js: whether a session pushed, or did something else to a pull
// request, since a moment. Read from the end of its transcript, no further back than
// that. An agent of the session has a transcript of its own, which is not looked at.
//
// Runs in workers/session-files.js, never on the main thread.

const { linesFromEnd } = require('./transcript-tail');

const BYTES_MAX = 8 * 1024 * 1024;
const COMMAND = /\bgit\b[^\n;|&]*\spush\b|\bgh\s+pr\s+(?!view\b|list\b|status\b|diff\b|checks\b|checkout\b)\w/;
const TOOL = /^mcp__.*(?:push|pull_request|merge)/i;

const isPush = (block) => block?.type === 'tool_use'
  && (TOOL.test(block.name) || (typeof block.input?.command === 'string' && COMMAND.test(block.input.command)));

async function pushedSince(file, sinceMs) {
  let left = BYTES_MAX;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) return true; // so much in one turn: rather one look too many
    if (!line.includes('"timestamp"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // it is being written
    if (Date.parse(entry?.timestamp) < sinceMs) return false;
    if (entry?.type === 'assistant' && Array.isArray(entry.message?.content) && entry.message.content.some(isPush)) return true;
  }
  return false;
}

module.exports = { pushedSince };
