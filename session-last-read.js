'use strict';
// session-last-read.js: the message the user sent a session last, whole, to take it to
// another one (public/take-back.js). Read from the end of its transcript.
//
// Runs in workers/session-files.js, never on the main thread. The text goes to a prompt
// where the user reads it: nothing is sent with it.

const { linesFromEnd } = require('./transcript-tail');
const { asMessage, isFromOthers, OWN_ANSWER } = require('./session-asked-read');
const { messageOf } = require('./session-first-read');
const { historyTyped, historyMarkdownOf, historyBlocks } = require('./public/history-text');
const { isRecord } = require('./values');

const TEXT_MAX = 500000;               // letters: a pasted log of some hundred KB goes along. PASTE_MAX in public/take-back.js
const CONTROLS = /[^\P{Cc}\n\t]/gu;     // only these are taken out: the user wrote the rest, flags and joined letters too
const BYTES_MAX = 32 * 1024 * 1024;   // as for the details; further back it is not the one that was sent just now

/**
 * { text, hasPicture, isTooLong, atMs, how } or null.
 *   how   'turn'     a turn began with it, and nothing says that it is over
 *         'over'     that turn has ended, or another one has begun since: a task in the background was done, for example
 *         'within'   it was typed while Claude worked, and taken into that turn
 *         'waiting'  the same, and Claude Code has not taken it yet
 * One that was given back to the prompt there, or a command of Claude Code itself, is not it.
 * { isPicture: true } for a picture without a word.
 */
async function lastTyped(file) {
  let left = BYTES_MAX;
  let isOwnCommand = false;   // the next typed line is the command that this answer belongs to
  let taken = 0;              // of those that waited, so many were taken or given back later
  let notTyped = 0;           // of these, so many were no message of the user
  let hasCommand = false;     // one of the later lines is a command, which can have waited too
  let isOver = false;         // of what comes before the lines read so far
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) break;
    const isQueue = line.includes('"type":"queue-operation"');
    const isEnd = line.includes('"subtype":"turn_duration"') || line.includes('"stop_reason":"end_turn"');
    if (!isQueue && !isEnd && !line.includes('"type":"user"') && !line.includes('"type":"queued_command"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }   // it is being written
    if (!isRecord(entry) || entry.isSidechain === true) continue;
    if (isEnd && entry.type !== 'user' && entry.type !== 'attachment') { isOver = true; continue; }
    let how = 'turn';
    if (entry.type === 'queue-operation') {
      if (entry.operation === 'popAll') taken = Infinity;
      else if (entry.operation !== 'enqueue') {
        if (notTyped) notTyped--;
        else taken++;
      }
      if (entry.operation === 'dequeue') isOver = true;   // a turn began with that one
      if (entry.operation !== 'enqueue') continue;
      how = 'waiting';
      if (taken > 0) {
        taken--;
        // Taken, and the line that says with what is not written yet: it is the last one all the same.
        if (taken === Infinity || hasCommand) continue;
        how = 'over';
      }
      entry = { type: 'user', timestamp: entry.timestamp, message: { content: entry.content } };
    } else {
      if (entry.type !== 'user') how = 'within';
      entry = asMessage(entry);
    }
    if (entry.type !== 'user') continue;
    const words = historyMarkdownOf(entry);
    if (OWN_ANSWER.test(words)) { isOwnCommand = hasCommand = isOver = true; continue; }
    if (words.startsWith('[Request interrupted')) { isOver = true; continue; }
    if (isFromOthers(entry, words)) {
      if (isQueue) continue;
      notTyped++;
      if (how === 'turn') isOver = true;
      continue;
    }
    const typed = historyTyped(entry);
    if (!typed) continue;
    if (isOwnCommand) { isOwnCommand = false; if (typed.startsWith('/')) continue; }
    if (typed.startsWith('! ')) { hasCommand = isOver = true; continue; }   // it ran in the folder there
    const message = messageOf(entry, typed, { most: TEXT_MAX, hidden: CONTROLS });
    if (!message) return historyBlocks(entry).some((block) => block.type === 'image') ? { isPicture: true } : null;
    return { ...message, atMs: Date.parse(entry.timestamp) || 0, how: how === 'turn' && isOver ? 'over' : how };
  }
  return null;
}

module.exports = { lastTyped, TEXT_MAX };
