'use strict';
// session-attempt-read.js: what a session has said last, as it wrote it, and how long
// it worked, for the comparison of several attempts at one task (session-attempts.js).
//
// It worked from each message to the last thing done for it. The time between an
// answer and the next message is the user's, and does not count.
//
// Runs in workers/session-files.js, never on the main thread.

const fs = require('fs');
const { scanLineBytes } = require('./jsonl-scan');
const { turnReader } = require('./session-turn-read');

const TEXT_MAX = 6000;
const ASSISTANT = Buffer.from('"type":"assistant"');

/** The words of an answer, or '' for a line without any. */
function wordsIn(line) {
  if (!line.includes(ASSISTANT)) return '';
  let entry;
  try { entry = JSON.parse(line.toString('utf8')); } catch { return ''; } // it is being written
  if (entry?.type !== 'assistant' || entry.isSidechain === true || !Array.isArray(entry.message?.content)) return '';
  return entry.message.content.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n').trim();
}

/** { text, workedMs } of a transcript. */
function readAttempt(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const reader = turnReader(0);
    const turns = new Set();
    let text = '';
    scanLineBytes(fd, 0, (line) => {
      reader.onLine(line);
      if (reader.turn) turns.add(reader.turn);
      text = wordsIn(line) || text;
    }, fs.fstatSync(fd).size);
    let workedMs = 0;
    for (const { answered, startMs, endMs } of turns) if (answered && startMs) workedMs += Math.max(0, endMs - startMs);
    return { text: text.length > TEXT_MAX ? `${text.slice(0, TEXT_MAX).trimEnd()} …` : text, workedMs };
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { readAttempt, TEXT_MAX };
