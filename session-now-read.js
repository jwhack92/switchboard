'use strict';
// session-now-read.js: the last words of Claude in a session, what it noted since, and what
// it does now, for its card on top of the list (public/active-top.js). Asked again and
// again while a session works, so it reads only the end of the transcript. What the user
// asked is told when it stands there too; session-asked-read.js reads back to it.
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
const FULL_MOST = 1500;              // a card with much room
const BYTES_MAX = 2 * 1024 * 1024;   // the results of tools between two sentences; further back it says nothing. One line can be longer than that
const NOT_ASKED = /^(?:!|\/[\w:-]+(?:\s|$))/;   // a command, or one of the shell. "/srv/gate is locked" is none

const RESULTS = /"tool_use_id":"([^"\\]+)"/g;

const LEADS = /[:：]$/;
const ASKS = /[?？؟][)"”»*]*$/;
const ITEM = /^(?:\u2022|\d+[.)])\s/;
const QUESTION_SHOWN = 100;          // a longer paragraph begins with its question, or that is cut off

/** An answer without what says nothing in two lines: code, tables, headings and rules. All of it when nothing else is there. */
function prose(words) {
  const lines = [];
  let fence = '';
  let heading = '';
  for (const line of words.split(/\r?\n/)) {
    const mark = /^\s*(```|~~~)/.exec(line)?.[1];
    if (mark && (!fence || fence === mark)) { fence = fence ? '' : mark; lines.push(''); continue; }
    if (fence || /^\s*\|.*\|\s*$/.test(line) || /[─━═]{3}/.test(line)) continue;
    const title = /^\s*#{1,6}\s+(.+)$/.exec(line)?.[1];
    if (title) { heading = title; lines.push(''); continue; }
    if (!line.trim()) { lines.push(''); continue; }
    // "What is left" over a list is the beginning of its sentence.
    if (heading && /^\s*(?:[-*+]|\d+[.)])\s/.test(line)) lines.push(LEADS.test(heading) ? heading : `${heading}:`);
    heading = '';
    lines.push(line);
  }
  const left = lines.join('\n').trim();
  return !left || (LEADS.test(left) && !/\n\s*\n/.test(left)) ? words : left;
}

/** The last paragraph of an answer: what it does next stands there, not at the beginning. A list comes with the line that leads to it. */
function lastParagraph(words) {
  const parts = words.split(/\n\s*\n/).map((part) => plainParagraph(part)).filter(Boolean);
  let from = parts.length - 1;
  while (from > 0 && ITEM.test(parts[from])) from--;
  if (from < parts.length - 1) {
    return parts.slice(LEADS.test(parts[from]) || ASKS.test(parts[from]) || ITEM.test(parts[from]) ? from : from + 1).join(' ');
  }
  const last = parts.at(-1) || '';
  // "Here is the list:" says less than what stands before it does.
  return LEADS.test(last) && parts.length > 1 ? parts.at(-2) : last;
}

/** The question an answer ends with, or ''. The choices may stand under it. */
function questionOf(last) {
  const at = last.search(/\s(?:\u2022|1[.)])\s/);
  const [asked, choices] = at === -1 ? [last, ''] : [last.slice(0, at), last.slice(at)];
  if (!ASKS.test(asked)) return '';
  if (asked.length <= QUESTION_SHOWN) return last;
  return asked.split(/(?<=[.!?？؟]["”)]*)\s+(?=[^a-z])|(?<=[。！])/).at(-1) + choices;
}

// Calls that say in words what they are for. A command or the name of a file says nothing to somebody who only looks up.
const IN_WORDS = ['Agent', 'Task', 'Skill', 'WebSearch'];

/** What a call is for, or ''. Those that ask the user say what. */
function callText({ name, input }) {
  if (name === 'ExitPlanMode') return 'Has a plan to approve';
  const asked = name === 'AskUserQuestion' && Array.isArray(input?.questions) && input.questions[0]?.question;
  if (name === 'AskUserQuestion') return typeof asked === 'string' && asked ? asked : 'Has a question for you';
  const isSaid = ['Bash', 'PowerShell'].includes(name) && typeof input?.description === 'string' && input.description.trim() !== '';
  return isSaid || IN_WORDS.includes(name) ? doingOf({ name, input }) : '';
}

/** What Claude noted for itself between two steps, when it is there to read: "The tests pass, so I join it now." */
const noteOf = (body) => body.findLast((block) => block.type === 'thinking' && typeof block.thinking === 'string' && block.thinking.trim())?.thinking || '';

/** Its last whole sentences. */
const endOf = (text) => plainParagraph(text.slice(-FULL_MOST), FULL_MOST).replace(/^.*?(?:[.!?:]\s+|$)/, '');

/**
 * { said, full, end, last, asks, notes, doing, did, typed, asked }, each '' when there is none.
 *   said    the beginning of what Claude wrote last
 *   full    the same with more of it, mostly all
 *   end     the last sentences of one that is longer than full has room for
 *   last    the end of it, when it wrote that in the turn that runs or ran last
 *   asks    the question it ends with
 *   notes   what it noted since then, in this turn
 *   doing   what the call of this turn is for that has no result yet: "Run the tests"
 *   did     the same of the last call of this turn that says it
 *   typed   what the user asked, when Claude has written nothing since
 *   asked   what the user asked last, also when Claude has written since. '' too when it stands too far back
 */
async function lastNow(file) {
  const found = { said: '', full: '', end: '', last: '', asks: '', notes: '', doing: '', did: '', typed: '', asked: '' };
  const answered = new Set();
  let isThisTurn = true;
  let isOwnCommand = false;    // the next typed line is the command that this answer belongs to
  for await (const { line } of linesFromEnd(file, undefined, {}, BYTES_MAX)) {
    const isUser = line.includes('"type":"user"');
    if (!isUser && !line.includes('"type":"queued_command"') && !line.includes('"type":"assistant"')) continue;
    if (found.said && line.includes('"type":"assistant"') && !isUser) continue;    // only what was asked is still looked for
    if (isUser && line.includes('"tool_use_id":"')) {
      for (const [, id] of line.matchAll(RESULTS)) answered.add(id);
      continue;
    }
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // it is being written
    if (!isRecord(entry) || entry.isSidechain === true) continue;
    entry = asMessage(entry);
    if (entry.type === 'assistant') {
      // A limit is said by the pill, and "No response requested." by no model.
      if (entry.isApiErrorMessage === true ? entry.error === 'rate_limit' : entry.message?.model === '<synthetic>') continue;
      const body = Array.isArray(entry.message?.content) ? entry.message.content.filter(isRecord) : [];
      const calls = isThisTurn ? body.filter((block) => block.type === 'tool_use') : [];
      const open = calls.findLast((block) => !answered.has(block.id));
      if (open) found.doing ||= plainLine(callText(open), MOST);
      if (calls.length) found.did ||= plainLine(callText(calls.at(-1)), MOST);
      const words = messageWords(body);
      if (!words?.trim()) {
        if (isThisTurn) found.notes ||= plainLine(plainParagraph(prose(noteOf(body))), MOST);
        continue;
      }
      const text = prose(words);
      found.said = plainLine(plainParagraph(text), MOST);
      found.full = plainParagraph(text, FULL_MOST);
      found.end = found.full.endsWith('\u2026') ? endOf(text) : '';
      const last = lastParagraph(text);
      if (isThisTurn) found.last = plainLine(last, MOST);
      found.asks = plainLine(questionOf(last), MOST);
      if (found.said && found.asked) break;
    } else if (entry.type === 'user') {
      const words = historyMarkdownOf(entry);
      if (OWN_ANSWER.test(words)) { isOwnCommand = true; continue; }
      if (words.startsWith('[Request interrupted')) { isThisTurn = false; continue; }
      if (isFromOthers(entry, words)) continue;    // an agent is back: Claude goes on with what it said
      const typed = historyTyped(entry);
      if (!typed) continue;
      const isOwn = isOwnCommand && typed.startsWith('/');
      isOwnCommand = false;
      if (isOwn) continue;
      isThisTurn = false;
      // A command of the shell, and /clear, are nothing it was asked.
      if (!found.said && !/^(?:!|\/clear\b)/.test(typed)) found.typed ||= plainLine(typed, MOST);
      if (!NOT_ASKED.test(typed)) found.asked ||= plainLine(typed, MOST);
      if (found.said && found.asked) break;
    }
  }
  return found;
}

module.exports = { lastNow, prose };
