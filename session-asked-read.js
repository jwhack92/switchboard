'use strict';
// session-asked-read.js: what a session is about just now, for its details
// (public/sidebar-details.js): what the user asked last, what Claude said to that, and
// the tool call that has no result yet. Read from the end of its transcript.
//
// Runs in workers/session-files.js, never on the main thread. The text goes to the
// page as one plain line each, and is only ever set as text there.

const { linesFromEnd } = require('./transcript-tail');
const { doingOf } = require('./agents-read');
const { plainLine } = require('./session-notify');
const { plainParagraph } = require('./session-away-read');
const { historyTyped, historyMarkdownOf } = require('./public/history-text');
const { isRecord, messageWords } = require('./values');

const ASKED_MOST = 280;               // a few lines in the card
const SAID_MOST = 280;
const SHORT = 16;                     // "yes", "go on": says nothing about the work, so the one before is told too
const BYTES_MAX = 32 * 1024 * 1024;   // a night of work since the last message; further back it is left out

const RESULTS = /"tool_use_id":"([^"\\]+)"/g;
const OWN_ANSWER = /^<local-command-(?:stdout|stderr)>/;  // of a command of Claude Code itself, such as /cost

const timeOf = (entry) => Date.parse(entry.timestamp) || 0;

/**
 * { asked, then, said, doing, lastMs }
 *   asked   { text, ms } what the user typed last, or null. then: the last one, when that was only a word like "yes"
 *   said    Claude's last words since `asked`, or ''
 *   doing   { text, ms, more } the call that waits longest for its result, and how many others do, or null
 *   lastMs  when the last line was written
 */
async function lastAsked(file) {
  const found = { asked: null, then: null, said: '', doing: null, lastMs: 0 };
  const answered = new Set();
  const open = [];
  let isThisTurn = true;       // nothing the user typed was seen yet
  let isOwnCommand = false;    // the next typed line is the command that this answer belongs to
  let left = BYTES_MAX;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) break;
    const isUser = line.includes('"type":"user"');
    if (!isUser && !line.includes('"type":"assistant"')) continue;
    if (isUser && line.includes('"tool_use_id":"')) {
      for (const [, id] of line.matchAll(RESULTS)) answered.add(id);
      if (!found.lastMs) try { found.lastMs = timeOf(JSON.parse(line)); } catch { /* it is being written */ }
      continue;
    }
    if (!isUser && !isThisTurn && found.said) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // the same
    if (!isRecord(entry) || entry.isSidechain === true) continue;
    found.lastMs ||= timeOf(entry);
    if (entry.type === 'assistant') {
      const body = Array.isArray(entry.message?.content) ? entry.message.content.filter(isRecord) : [];
      if (isThisTurn) for (const block of body) if (block.type === 'tool_use' && !answered.has(block.id)) open.push({ text: plainLine(doingOf(block), ASKED_MOST), ms: timeOf(entry) });
      if (!found.said) found.said = plainLine(plainParagraph(messageWords(body)), SAID_MOST);
    } else if (entry.type === 'user') {
      if (OWN_ANSWER.test(historyMarkdownOf(entry))) { isOwnCommand = true; continue; }
      const typed = plainLine(historyTyped(entry), ASKED_MOST);
      if (!typed) continue;
      if (isOwnCommand) { isOwnCommand = false; continue; }
      isThisTurn = false;
      const one = { text: typed, ms: timeOf(entry) };
      if (typed.length >= SHORT) { found.asked = one; break; }
      found.then ||= one;
    }
  }
  if (!found.asked) [found.asked, found.then] = [found.then, null];
  if (open.length) {
    const first = open.reduce((a, b) => (b.ms < a.ms ? b : a));
    found.doing = { ...first, more: open.length - 1 };
  }
  return found;
}

module.exports = { lastAsked, SHORT, ASKED_MOST };
