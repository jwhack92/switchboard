'use strict';
// session-now-read.js: the last words of Claude in a session, and the tool call that has
// no result yet, for its card on top of the list (public/active-top.js). Asked again and
// again while a session works, so it reads only the end of the transcript, never back to
// what the user asked, as session-asked-read.js does.
//
// Runs in workers/session-files.js, never on the main thread. The text goes to the
// page as plain lines, and is only ever set as text there.

const { linesFromEnd } = require('./transcript-tail');
const { doingOf } = require('./agents-read');
const { plainLine } = require('./session-notify');
const { plainParagraph } = require('./session-away-read');
const { historyTyped, historyMarkdownOf } = require('./public/history-text');
const { asMessage, isFromOthers, OWN_ANSWER } = require('./session-asked-read');
const { isRecord, messageWords } = require('./values');

const MOST = 240;                    // two lines of the widest card
const BYTES_MAX = 2 * 1024 * 1024;   // the results of tools between two sentences; further back it says nothing

const RESULTS = /"tool_use_id":"([^"\\]+)"/g;

/** The last paragraph of an answer: what it does next stands there, not at the beginning. */
function lastParagraph(words) {
  const parts = words.split(/\n\s*\n/).map((part) => plainParagraph(part)).filter(Boolean);
  const last = parts.at(-1) || '';
  // "Here is the list:" says less than what stands before it does.
  return last.endsWith(':') && parts.length > 1 ? parts.at(-2) : last;
}

/**
 * { said, last, doing }, each '' when there is none.
 *   said    the beginning of what Claude wrote last
 *   last    the end of it, when it wrote that in the turn that runs or ran last
 *   doing   the tool call of this turn that has no result yet: "Runs npm test"
 */
async function lastNow(file) {
  const found = { said: '', last: '', doing: '' };
  const answered = new Set();
  let isThisTurn = true;
  let left = BYTES_MAX;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) break;
    const isUser = line.includes('"type":"user"');
    if (!isUser && !line.includes('"type":"queued_command"') && !line.includes('"type":"assistant"')) continue;
    if (isUser && line.includes('"tool_use_id":"')) {
      for (const [, id] of line.matchAll(RESULTS)) answered.add(id);
      continue;
    }
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // it is being written
    if (!isRecord(entry) || entry.isSidechain === true) continue;
    entry = asMessage(entry);
    if (entry.type === 'assistant') {
      const body = Array.isArray(entry.message?.content) ? entry.message.content.filter(isRecord) : [];
      const open = isThisTurn && !found.doing && body.findLast((block) => block.type === 'tool_use' && !answered.has(block.id));
      if (open) found.doing = plainLine(doingOf(open), MOST);
      const words = messageWords(body);
      if (!words?.trim()) continue;
      found.said = plainLine(plainParagraph(words), MOST);
      if (isThisTurn) found.last = plainLine(lastParagraph(words), MOST);
      if (found.said) break;
    } else if (entry.type === 'user') {
      const words = historyMarkdownOf(entry);
      if (OWN_ANSWER.test(words)) continue;
      if (words.startsWith('[Request interrupted') || isFromOthers(entry, words) || historyTyped(entry)) isThisTurn = false;
    }
  }
  return found;
}

module.exports = { lastNow };
