'use strict';
// session-away-read.js: what a session said last, as a few lines of plain text,
// for "Since you were away", and the whole of it when the user asks. Read from the end of its transcript.
//
// Runs in workers/session-files.js, never on the main thread.

const { linesFromEnd } = require('./transcript-tail');
const { plainLine } = require('./session-notify');
const { messageWords } = require('./values');

const TEXT_MAX = 420;                 // three lines in a wide panel
const SHORT_CHARS = 240;             // so much is read whole there, also in a window 800 wide
const ANSWER_MAX = 60000;             // the whole answer; more than that is read in the message history
const BYTES_MAX = 16 * 1024 * 1024;   // further back than this it is no news

/** Markdown as one paragraph: the marks go, the words stay. Never markup: the page sets it as text. */
function plainParagraph(text, max = TEXT_MAX) {
  const words = String(text).slice(0, 8000).replace(/\r\n?/g, '\n')
    .replace(/^\s*(?:```|~~~).*$/gm, '')
    .replace(/^\s*\|?[\s|:-]*-{3}[\s|:-]*$/gm, '')      // the line under the head of a table, or a rule
    .replace(/^\s*(?:#{1,6}\s+|>\s?)/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '\u2022 ')                    // so that the points do not run into each other
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s*\|\s*/g, ' ');
  return plainLine(words.replace(/\s+/g, ' '), max);
}

/**
 * The last thing Claude itself said since then, '' when there is nothing. An agent's words are not its own.
 * While a question is open its turn is not in the file yet: without `since` the answer before it would stand there.
 * { plain, raw }: a few lines of it, and as it was written.
 */
async function lastSaid(file, since = 0) {
  let left = BYTES_MAX;
  const parts = [];    // Claude Code writes each block of a message as a line of its own, with the id of the message
  let id = null;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) break;
    if (!line.includes('"assistant"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // it is being written
    if (entry?.type !== 'assistant' || entry.isSidechain === true) continue;
    if (Date.parse(entry.timestamp) < since) break;
    if (parts.length && entry.message?.id !== id) break;
    // "No response requested.", written when a session is resumed: no model said it. An error or a limit is told.
    if (entry.message?.model === '<synthetic>' && entry.isApiErrorMessage !== true) continue;
    const body = entry.message?.content;
    const words = Array.isArray(body) ? messageWords(body).trim() : '';
    if (!words) continue;
    parts.unshift(words);
    id = entry.message.id;
    if (!id) break;
  }
  const raw = parts.join('\n\n');
  return { plain: plainParagraph(raw), raw };
}

const lastWords = async (file, since) => (await lastSaid(file, since)).plain;

/** Whether the few lines leave something out: words, the lines of a list or a table, or all of it, as of a picture. */
const hasMore = ({ plain, raw }) => raw.length > SHORT_CHARS || raw.includes('\n') || (!!raw && !plain);

/** The whole answer, as Markdown: { text, isCut }. */
async function lastAnswer(file, since) {
  const { raw } = await lastSaid(file, since);
  return { text: raw.slice(0, ANSWER_MAX), isCut: raw.length > ANSWER_MAX };
}

module.exports = { lastWords, lastSaid, lastAnswer, hasMore, plainParagraph, TEXT_MAX, ANSWER_MAX };
