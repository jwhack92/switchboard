'use strict';
// session-standing-read.js: what was said last in a session, for the text of where it stands (card-texts.js):
// the last messages the user typed and what Claude wrote, in their order. Read from the end of the transcript.
//
// Runs in workers/session-files.js, never on the main thread. What looks like a secret is hidden here, before
// anything is cut: half of one would not be known any more.

const { linesFromEnd } = require('./transcript-tail');
const { prose } = require('./session-now-read');
const { historyTyped, historyMarkdownOf } = require('./public/history-text');
const { asMessage, isFromOthers, OWN_ANSWER } = require('./session-asked-read');
const { hideSecrets } = require('./hide-secrets');
const { isRecord, messageWords } = require('./values');

const MOST_TYPED = 3;
const TYPED_CHARS = 300;
const MOST_SAID = 8;
const SAID_CHARS = 6000;              // of all pieces of Claude together
const PIECE_CHARS = 3000;             // of one: its beginning and its end
const BYTES_MAX = 32 * 1024 * 1024;   // a night of work since the last message; further back it is left out
const LOOKED_AT = 100_000;            // of one text

const RESULTS_KEPT = 20;                // the answer to a question comes right after it
const RESULT_CHARS = 200_000;          // an approval has the whole plan in it, twice

const RESULTS = /"tool_use_id":"([^"\\]+)"/g;
const NO_TASK = /^(?:!|\/clear\b)/;

const timeOf = (entry) => Date.parse(entry.timestamp) || 0;

/** Its lines stay: Claude reads them. Only what a terminal or a page would hide goes. */
function plain(words, most) {
  const text = hideSecrets(words, LOOKED_AT).replace(/[^\P{C}\n]+/gu, ' ').replace(/[ \t]+\n/g, '\n').replace(/\n{2,}/g, '\n').trim();
  if (text.length <= most) return text;
  const half = Math.floor(most / 2);
  return `${text.slice(0, half).toWellFormed()} \u2026 ${text.slice(-half).toWellFormed()}`;
}

const beginning = (text, most) => (text.length > most ? `${text.slice(0, most - 1).toWellFormed()}\u2026` : text);

/** The questions of a call that asks the user, or ''. */
const asksOf = ({ name, input }) => (name === 'ExitPlanMode' ? 'Has a plan for you to approve.'
  : name === 'AskUserQuestion' && Array.isArray(input?.questions) ? input.questions.map((one) => one?.question).filter((one) => typeof one === 'string').join(' ') : '');

/**
 * { pieces, wordsMs, typedMs }
 *   pieces    [{ who: 'user' | 'claude' | 'asks', text }], the oldest first. asks: a question that has no answer yet
 *   wordsMs   when the last word of either was written, 0 when there is none; typedMs: the last one of the user, or a command run with "!"
 */
async function standingOf(file) {
  const pieces = [];
  const answered = new Set();
  const results = new Map();   // id of a call → the line with its result, of the last ones looked at
  let wordsMs = 0, typedMs = 0, typed = 0, said = 0, left = SAID_CHARS;
  let isThisTurn = true;
  let isOwnCommand = false;    // the next typed line is the command that this answer belongs to
  const sayPiece = (who, text, ms) => {
    if (!text) return; // a call that asks nothing
    wordsMs ||= ms;
    if (said >= MOST_SAID || left < 2) return; // room for the dots and a letter
    const shown = text.length > left ? `\u2026${text.slice(1 - left).toWellFormed()}` : text;
    pieces.push({ who, text: shown });
    said += 1;
    left -= shown.length;
  };
  /** The user chose an answer. For the text on the card it is the same as if it had been typed. */
  const decided = ({ id, name }, line) => {
    let entry = null;
    try { entry = JSON.parse(line || ''); } catch { return; }
    const result = Array.isArray(entry?.message?.content) && entry.message.content.find((one) => one?.tool_use_id === id);
    if (!result) return;
    wordsMs ||= timeOf(entry);
    typedMs ||= timeOf(entry);
    const words = result.is_error === true ? '' : plain(messageWords(result.content), LOOKED_AT);
    if (words) pieces.push({ who: 'user', text: beginning(words, name === 'AskUserQuestion' ? PIECE_CHARS : TYPED_CHARS) }); // each question stands before its answer
  };
  for await (const { line } of linesFromEnd(file, undefined, {}, BYTES_MAX)) {
    const isUser = line.includes('"type":"user"');
    if (!isUser && !line.includes('"type":"queued_command"') && !line.includes('"type":"assistant"')) continue;
    if (isUser && line.includes('"tool_use_id":"')) {
      if (isThisTurn) for (const [, id] of line.matchAll(RESULTS)) {
        answered.add(id);
        if (line.length <= RESULT_CHARS) results.set(id, line);
        if (results.size > RESULTS_KEPT) results.delete(results.keys().next().value);
      }
      continue;
    }
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // it is being written
    if (!isRecord(entry) || entry.isSidechain === true) continue;
    entry = asMessage(entry);
    if (entry.type === 'assistant') {
      if (entry.isApiErrorMessage === true || entry.message?.model === '<synthetic>') continue;
      const body = Array.isArray(entry.message?.content) ? entry.message.content.filter(isRecord) : [];
      if (isThisTurn) {
        for (const block of body) {
          if (block.type !== 'tool_use') continue;
          if (!answered.has(block.id)) sayPiece('asks', plain(asksOf(block), PIECE_CHARS), timeOf(entry));
          else if (asksOf(block)) decided(block, results.get(block.id));
        }
      }
      const words = messageWords(body);
      if (words.trim()) sayPiece('claude', plain(prose(words), PIECE_CHARS), timeOf(entry));
    } else if (entry.type === 'user') {
      const words = historyMarkdownOf(entry);
      if (OWN_ANSWER.test(words)) { isOwnCommand = true; continue; }
      if (words.startsWith('[Request interrupted')) { isThisTurn = false; continue; }
      if (isFromOthers(entry, words)) continue;
      const text = historyTyped(entry);
      if (!text) continue;
      const isOwn = isOwnCommand && text.startsWith('/');
      isOwnCommand = false;
      if (text.startsWith('!')) typedMs ||= timeOf(entry); // no words for a text, but it can be what was to be done
      if (isOwn || NO_TASK.test(text)) continue;
      isThisTurn = false;
      wordsMs ||= timeOf(entry);
      typedMs ||= timeOf(entry);
      pieces.push({ who: 'user', text: beginning(plain(text, LOOKED_AT), TYPED_CHARS) });
      if (++typed >= MOST_TYPED) break;
    }
  }
  return { pieces: pieces.reverse(), wordsMs, typedMs };
}

module.exports = { standingOf, BYTES_MAX };
