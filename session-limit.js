'use strict';
// session-limit.js: whether a session has stopped because a limit of the plan was
// met, and when it can go on. Claude Code then writes a message of its own into
// the transcript, marked as an error of the service:
//
//   You've hit your session limit · resets 3:45pm (Europe/Berlin)
//   You've hit your weekly limit · resets Dec 25, 3pm (Europe/Berlin)
//   Claude AI usage limit reached|1766412000
//
// The mark is needed: the same words in an answer of Claude are talk about it.
// Words that are not known here count when the line is also marked as a limit
// (error: "rate_limit") and says when it resets.
// "Rate limited" for a moment is another thing, and names no time.
//
// limitAtEnd() and lastDone() run in workers/session-files.js, never on the main thread.

const { linesFromEnd } = require('./transcript-tail');
const { plainParagraph } = require('./session-away-read');
const { messageWords } = require('./values');

const BYTES_MAX = 4 * 1024 * 1024;
const WORDS = /\bhit your\b[^.\n]{0,40}\blimit\b|\blimit reached\b[^\n]{0,20}\bresets?\b|\busage limit reached\b|\bout of (?:extra )?usage\b/i;
// One for a single model: the sessions on another one can go on.
const MODEL = '(?:opus|sonnet|haiku|fable)';
const OF_MODEL = new RegExp(`\\bhit your\\b[^.\\n]{0,30}\\b${MODEL}\\b[^.\\n]{0,20}\\blimit\\b|\\b${MODEL}\\b[^.\\n]{0,20}\\blimit reached\\b|\\blimit for (?:claude )?${MODEL}\\b`, 'i');
const EPOCH = /limit reached\|(\d{10})(?!\d)/;
const RESETS = /\bresets?\s+(?:at\s+|on\s+)?(?:([a-z]{3})[a-z]*\.?\s+(\d{1,2})(?:,?\s+(\d{4}))?(?:,|\s+at)?\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)?(?:\s*\(([^)\n]{1,60})\))?/i;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
// Lines the user's commands leave: they start no turn.
const NO_TURN = /^\s*<(?:local-command-|command-(?:name|message|args)|bash-)/;

/** The clock of a zone at an instant, as if it were UTC. */
function wallAt(ms, timeZone) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(ms)).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
}

/** The instants at which the clock of the zone shows this: two in the hour that comes twice, else one. */
function instantsOf(wall, timeZone) {
  const found = new Set();
  for (const near of [wall - 86400000, wall + 86400000]) {
    const ms = wall - (wallAt(near, timeZone) - near);
    if (wallAt(ms, timeZone) === wall) found.add(ms);
  }
  // An hour the clock leaves out: the moment it jumps over it.
  if (!found.size) found.add(wall - (wallAt(wall - 86400000, timeZone) - (wall - 86400000)));
  return [...found].sort((a, b) => a - b);
}

/** When the limit begins anew by the words of the message, or null. In doubt the later one: too early is of no use. */
function resetsAt(text, atMs) {
  const epoch = EPOCH.exec(text);
  if (epoch) return Number(epoch[1]) * 1000;
  const found = RESETS.exec(text);
  if (!found) return null;
  const [, month, day, year, hourText, minuteText, half, zone] = found;
  let hour = Number(hourText);
  if (half ? hour < 1 || hour > 12 : hour > 23 || !minuteText) return null;
  if (half) hour = (hour % 12) + (half.toLowerCase() === 'pm' ? 12 : 0);
  const minute = Number(minuteText || 0);
  const timeZone = zone?.trim() || undefined;
  try {
    const here = new Date(wallAt(atMs, timeZone));
    const at = (yearAt, monthAt, dayAt) => instantsOf(Date.UTC(yearAt, monthAt, dayAt, hour, minute), timeZone).filter((ms) => ms > atMs).at(-1);
    if (month) {
      const monthAt = MONTHS.indexOf(month.toLowerCase());
      if (monthAt < 0) return null;
      if (year) return at(Number(year), monthAt, Number(day)) ?? null;
      return at(here.getUTCFullYear(), monthAt, Number(day)) ?? at(here.getUTCFullYear() + 1, monthAt, Number(day)) ?? null;
    }
    // A day of the calendar further, not 24 hours: one can have 23 or 25.
    return at(here.getUTCFullYear(), here.getUTCMonth(), here.getUTCDate())
      ?? at(here.getUTCFullYear(), here.getUTCMonth(), here.getUTCDate() + 1) ?? null;
  } catch {
    return null; // a zone this computer does not know
  }
}

/** { which, atMs, untilMs, isOfModel? } when this line of a transcript says that a limit was met, else null. which: 'five', 'week' or 'other'. */
function limitOf(entry) {
  if (entry?.type !== 'assistant' || entry.isApiErrorMessage !== true) return null;
  const text = messageWords(entry.message?.content).slice(0, 1000);
  const atMs = Date.parse(entry.timestamp);
  if (!Number.isFinite(atMs)) return null;
  const untilMs = resetsAt(text, atMs);
  if (!WORDS.test(text) && !(entry.error === 'rate_limit' && untilMs !== null)) return null;
  const which = /\bweekly limit\b/i.test(text) ? 'week' : /\b(?:session|5-hour) limit\b/i.test(text) ? 'five' : 'other';
  return { which, atMs, untilMs, ...(OF_MODEL.test(text) && { isOfModel: true }) };
}

/** Whether more has to come after this line: a prompt, a tool in use, or its result. */
const isOpenTurn = ({ type, message }) => {
  const has = (kind) => Array.isArray(message?.content) && message.content.some((block) => block?.type === kind);
  return type === 'user' ? !/^\[Request interrupted/.test(messageWords(message?.content)) : has('tool_use');
};

/**
 * What a transcript ends with: { limit, atMs, isOpen?, failed? }. limit: null when its last turn did not end at a limit;
 * atMs: of the line that says so, 0 without one. isOpen: its turn has no end yet. failed: what Claude Code said
 * when the service ended the turn for another reason ("API Error: 529 Overloaded").
 */
async function limitAtEnd(file) {
  let left = BYTES_MAX;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) break;
    if (!line.includes('"assistant"') && !line.includes('"user"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; } // it is being written
    if ((entry?.type !== 'assistant' && entry?.type !== 'user') || entry.isSidechain === true || entry.isMeta === true) continue;
    if (entry.type === 'user' && NO_TURN.test(messageWords(entry.message?.content))) continue;
    const limit = limitOf(entry);
    const failed = !limit && entry.isApiErrorMessage === true && (plainParagraph(messageWords(entry.message?.content)) || 'The service gave no reason.');
    return { limit, atMs: Date.parse(entry.timestamp) || 0, ...(isOpenTurn(entry) && { isOpen: true }), ...(failed && { failed }) };
  }
  return { limit: null, atMs: 0 };
}

/**
 * What a session was at when the limit stopped it, as plain text: the last words of Claude in that turn, or
 * what the user had asked when there are none. '' when neither is found.
 */
async function lastDone(file) {
  let left = BYTES_MAX;
  for await (const { line } of linesFromEnd(file)) {
    left -= line.length;
    if (left < 0) break;
    if (!line.includes('"assistant"') && !line.includes('"user"')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if ((entry?.type !== 'assistant' && entry?.type !== 'user') || entry.isSidechain === true || entry.isMeta === true || entry.isApiErrorMessage === true) continue;
    const text = messageWords(entry.message?.content);
    if (entry.type === 'user' && NO_TURN.test(text)) continue;
    const plain = plainParagraph(text); // '' for the use of a tool and for its result
    if (plain) return plain;
  }
  return '';
}

module.exports = { limitOf, limitAtEnd, lastDone, resetsAt };
