'use strict';
// session-away-read.js: what a session said last, as a few lines of plain text,
// for "Since you were away". Read from the end of its transcript.
//
// Runs in workers/session-files.js, never on the main thread.

const { linesFromEnd } = require('./transcript-tail');
const { plainLine } = require('./session-notify');

const TEXT_MAX = 420;                 // three lines in a wide panel
const BYTES_MAX = 16 * 1024 * 1024;   // further back than this it is no news

/** Markdown as one paragraph: the marks go, the words stay. Never markup: the page sets it as text. */
function plainParagraph(text) {
  const words = String(text).slice(0, 8000).replace(/\r\n?/g, '\n')
    .replace(/^\s*(?:```|~~~).*$/gm, '')
    .replace(/^\s*\|?[\s|:-]*-{3}[\s|:-]*$/gm, '')      // the line under the head of a table, or a rule
    .replace(/^\s*(?:#{1,6}\s+|>\s?)/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '\u2022 ')                    // so that the points do not run into each other
    .replace(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1')
    .replace(/\*\*|__|`/g, '')
    .replace(/\s*\|\s*/g, ' ');
  return plainLine(words.replace(/\s+/g, ' '), TEXT_MAX);
}

/**
 * The last thing Claude itself said since then, '' when there is nothing. An agent's words are not its own.
 * While a question is open its turn is not in the file yet: without `since` the answer before it would stand there.
 */
async function lastWords(file, since = 0) {
  let left = BYTES_MAX;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) break;
    if (!line.includes('"assistant"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // it is being written
    if (entry?.type !== 'assistant' || entry.isSidechain === true) continue;
    if (Date.parse(entry.timestamp) < since) break;
    const body = entry.message?.content;
    const text = Array.isArray(body)
      ? body.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n') : '';
    const plain = plainParagraph(text);
    if (plain) return plain;
  }
  return '';
}

module.exports = { lastWords, plainParagraph, TEXT_MAX };
