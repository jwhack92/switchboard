'use strict';
// session-first-read.js: the message a session began with, whole, to begin another one with it
// (public/start-again.js). Read from the start of its transcript, and no further than that.
//
// Runs in workers/session-files.js, never on the main thread. The text goes into a field that
// the user reads and sends: nothing is started with it here.

const fs = require('fs');
const { scanLines } = require('./jsonl-scan');
const { isFromOthers, OWN_ANSWER } = require('./session-asked-read');
const { historyTyped, historyMarkdownOf, historyBlocks } = require('./public/history-text');
const { isRecord } = require('./values');

const TEXT_MAX = 100000;                // letters; nobody reads through more before it is sent
const BYTES_MAX = 32 * 1024 * 1024;     // a first message is near the start; behind so many pictures it is not looked for

const TASK = /^<scheduled-task\b[^>]*>\s*|\s*<\/scheduled-task>\s*$/g;   // what Claude Code puts around the text of a scheduled one
const HIDDEN = /[^\P{C}\n\t\u200c\u200d]/gu;   // what cannot be seen in the field is not sent from it. The two join letters and emoji

/** The message of an entry as it goes into a field or to a prompt, { text, hasPicture, isTooLong }, or null for a picture alone. typed: of historyTyped(). hidden: what is taken out. */
function messageOf(entry, typed, { most = TEXT_MAX, hidden = HIDDEN } = {}) {
  const text = typed.replace(/\r\n?/g, '\n').replace(TASK, '').replace(hidden, '').trim();
  const hasPicture = historyBlocks(entry).some((block) => block.type === 'image');
  return text && !(hasPicture && text === '[Image]') ? { text: text.slice(0, most), hasPicture, isTooLong: text.length > most } : null;
}

/**
 * { text, hasPicture, isTooLong } or null. Not a command of the shell (!) and none of Claude Code
 * itself, such as the /clear that a transcript begins with: only /name of a skill or of a command of one's own.
 */
function firstAsked(file) {
  let found = null;
  scanLines(file, 0, (line) => {
    if (!line.includes('"type":"user"') && !line.includes('"type":"assistant"')) return true;
    let entry;
    try { entry = JSON.parse(line); } catch { return true; } // half written
    if (!isRecord(entry) || entry.isSidechain === true) return true;
    if (entry.type === 'assistant') return !found;
    if (entry.type !== 'user') return true;
    const words = historyMarkdownOf(entry);
    if (OWN_ANSWER.test(words)) { found = null; return true; }  // it was one of Claude Code
    const typed = isFromOthers(entry, words) ? '' : historyTyped(entry);
    if (!typed || typed.startsWith('! ')) return true;
    if (found) return false;
    found = messageOf(entry, typed);
    return true;
  }, Math.min(fs.statSync(file).size, BYTES_MAX));
  return found;
}

module.exports = { firstAsked, messageOf, TEXT_MAX };
