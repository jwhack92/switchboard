'use strict';
// session-last-answer.js: the last answer of a session, whole, to take it to another one
// (public/to-another.js), and whether it is one at all. Read from the end of its transcript,
// and never past the beginning of its last turn: what stands before it answers something else.
//
// session-away-read.js reads the last words too, but for the user, who sees an error of the service
// or a limit there and knows it for one. At a prompt it would pass for what Claude said.
//
// Runs in workers/session-files.js, never on the main thread.

const { linesFromEnd } = require('./transcript-tail');
const { lastTurn } = require('./session-turn-read');
const { messageWords } = require('./values');

const TEXT_MAX = 480000;   // letters. With what is written around it, it stays below PASTE_MAX of public/take-back.js
// What Claude Code tells the model when an answer was longer than one message can be. The next one goes on in the middle.
const GOES_ON = /^Output token limit hit\b/;

/**
 * { text, how, isTooLong }, or null without a turn. text: '' when it said nothing in that turn.
 *   how   'done'      the turn ended with these words
 *         'stopped'   the user stopped it. The words are from before that, and may break off
 *         'failed'    the service or a limit ended it, the same
 *         'open'      something came after the words, and no end: it goes on, its last lines are not
 *                     written yet, or its program ended
 */
async function lastAnswerOf(file) {
  const turn = lastTurn(file);
  if (!turn) return null;
  let how = '';
  let text = '', id = null;
  let goesOn = false;      // the message in front of this one is its first part
  for await (const { line, start } of linesFromEnd(file)) {
    if (start < turn.at) break;
    let entry;
    try { entry = JSON.parse(line); } catch { how ||= 'open'; continue; }   // it is being written
    if ((entry?.type !== 'assistant' && entry?.type !== 'user') || entry.isSidechain === true) continue;
    const body = entry.message?.content;
    const words = messageWords(body).trim();
    if (entry.type === 'user') {
      if (words.startsWith('[Request interrupted')) how ||= 'stopped';
      else if (Array.isArray(body) && body.some((block) => block?.type === 'tool_result')) how ||= 'open';
      else if (entry.isMeta === true && GOES_ON.test(words)) goesOn = !!text;
      continue;
    }
    if (entry.message?.model === '<synthetic>' || entry.isApiErrorMessage === true) {
      if (entry.isApiErrorMessage === true) how ||= 'failed';
      continue;    // no model said it
    }
    const isSame = !!id && entry.message?.id === id;    // each block of a message is a line of its own
    if (text && !isSame && !goesOn) break;
    how ||= Array.isArray(body) && body.at(-1)?.type !== 'text' ? 'open' : 'done';
    if (!words) continue;
    text = !text ? words : `${words}${isSame ? '\n\n' : '\n'}${text}`;
    id = entry.message?.id;
    goesOn = false;
  }
  how ||= 'open';
  return text.length > TEXT_MAX ? { text: '', how, isTooLong: true } : { text, how, isTooLong: false };
}

module.exports = { lastAnswerOf, TEXT_MAX };
