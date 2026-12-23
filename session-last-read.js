'use strict';
// session-last-read.js: the message the user sent a session last, whole, to take it to
// another one (public/take-back.js). Read from the end of its transcript.
//
// Runs in workers/session-files.js, never on the main thread. The text goes to a prompt
// where the user reads it: nothing is sent with it.

const { linesFromEnd } = require('./transcript-tail');
const { asMessage, isFromOthers, OWN_ANSWER } = require('./session-asked-read');
const { messageOf } = require('./session-first-read');
const { historyTyped, historyMarkdownOf } = require('./public/history-text');
const { isRecord } = require('./values');

const BYTES_MAX = 32 * 1024 * 1024;   // as for the details; further back it is not the one that was sent just now

/**
 * { text, hasPicture, isTooLong, atMs, how } or null.
 *   how   'turn'     a turn began with it
 *         'within'   it was typed while Claude worked, and taken into that turn
 *         'waiting'  the same, and Claude Code has not taken it yet
 * One that was given back to the prompt there, or a command of Claude Code itself, is not it.
 */
async function lastTyped(file) {
  let left = BYTES_MAX;
  let isOwnCommand = false;   // the next typed line is the command that this answer belongs to
  let taken = 0;              // of those that waited, so many were taken or given back later
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) break;
    const isQueue = line.includes('"type":"queue-operation"');
    if (!isQueue && !line.includes('"type":"user"') && !line.includes('"type":"queued_command"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }   // it is being written
    if (!isRecord(entry) || entry.isSidechain === true) continue;
    let how = 'turn';
    if (entry.type === 'queue-operation') {
      if (entry.operation === 'popAll') taken = Infinity;
      else if (entry.operation !== 'enqueue') taken++;
      if (entry.operation !== 'enqueue') continue;
      if (taken > 0) { taken--; continue; }
      how = 'waiting';
      entry = { type: 'user', timestamp: entry.timestamp, message: { content: entry.content } };
    } else {
      if (entry.type !== 'user') how = 'within';
      entry = asMessage(entry);
    }
    if (entry.type !== 'user') continue;
    const words = historyMarkdownOf(entry);
    if (OWN_ANSWER.test(words)) { isOwnCommand = true; continue; }
    if (words.startsWith('[Request interrupted') || isFromOthers(entry, words)) continue;
    const typed = historyTyped(entry);
    if (!typed) continue;
    if (isOwnCommand) { isOwnCommand = false; if (typed.startsWith('/')) continue; }
    if (typed.startsWith('! ')) continue;                    // it ran in the folder there
    const message = messageOf(entry, typed);
    return message && { ...message, atMs: Date.parse(entry.timestamp) || 0, how };
  }
  return null;
}

module.exports = { lastTyped };
