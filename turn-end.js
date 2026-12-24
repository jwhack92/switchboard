'use strict';
// turn-end.js: whether the turn of the main conversation is over although the program says
// that it works. While a workflow or an agent runs in the background, Claude Code says "busy"
// in its status file and in its title for hours, and its prompt takes a message or a command
// all the same. Its transcript tells the two apart (read on 2.1.358): a turn ends with a line
// "turn_duration", or with "[Request interrupted" when the user stopped it.
//
// A wrong yes types into a running turn. So every doubt is a no, and whoever types looks at the
// screen as well (public/prompt-screen.js). Turns also begin by themselves, when a workflow has
// ended or a check-in is due. With a second workflow the status file says nothing then: only
// the lines do, and the first of them is there at once: "dequeue", the program takes something out
// of its queue. That something came into the queue ("enqueue") begins nothing: the notices for the
// agents of a workflow go through it too, all the time, and are only removed again.
//
// The lines come from session-work.js, which follows the transcripts of the running sessions.

const SIDE = Buffer.from('"isSidechain":true');
const USER = Buffer.from('"type":"user"');
const ASSISTANT = Buffer.from('"type":"assistant"');
const RESULT = Buffer.from('"tool_use_id":"');
const TIME = Buffer.from('"timestamp":"');
const OTHERS = ['"subtype":"turn_duration"', '"subtype":"local_command"', '"subtype":"scheduled_task_fire"', '"type":"queue-operation"'].map((text) => Buffer.from(text));

const COMMAND = /^<command-(?:name|message)>/;
const ANSWER = /^<local-command-std(?:out|err)>/;
const CAVEAT = /^<local-command-caveat>/;
const INTERRUPTED = /^\[Request interrupted/;

/** The time a line carries, or 0. */
function lineTime(line) {
  const at = line.lastIndexOf(TIME);
  if (at === -1) return 0;
  const from = at + TIME.length;
  return Date.parse(line.toString('utf8', from, Math.max(from, line.indexOf(0x22, from)))) || 0;
}

const textOf = (content) => (typeof content === 'string' ? content
  : (Array.isArray(content) ? content.find((block) => typeof block?.text === 'string')?.text : '') || '').trimStart();

/**
 * The end of the last turn, line by line. openedAt: what is older belongs to a program that has ended.
 * By the times of the lines, not by their order: that of a new turn can stand before the end of the last one.
 */
function createTurnEnd(openedAt = 0) {
  let endMs = 0;
  let workMs = 0;      // the last line that belongs to a turn, or begins one
  let before = null;   // both, before the command that has no answer yet
  let answeredMs = 0;

  function works(ms) {
    workMs = Math.max(workMs, ms);
    before = null;
  }

  function ends(ms) {
    endMs = Math.max(endMs, ms);
    before = null;
  }

  /** "/model" begins no turn, and "/my-command" does: only its answer tells them apart. */
  function command(ms) {
    before ||= { endMs, workMs };
    workMs = Math.max(workMs, ms);
  }

  function answer(ms) {
    if (before && before.endMs > before.workMs) workMs = before.workMs;
    before = null;
    if (endMs <= workMs) return;
    endMs = Math.max(endMs, ms); // the Enter for the command was before this
    answeredMs = ms;
  }

  function byText(entry, ms) {
    const text = textOf(entry.type === 'system' ? entry.content : entry.message?.content);
    if (COMMAND.test(text)) command(ms);
    else if (ANSWER.test(text)) answer(ms);
    else if (entry.type === 'system' || CAVEAT.test(text) || entry.isCompactSummary === true) return;
    else if (INTERRUPTED.test(text) && Array.isArray(entry.message?.content)) ends(ms);
    else if (entry.isMeta !== true || ms !== answeredMs) works(ms); // /context tells Claude its answer, too
  }

  function onLine(line) {
    const isUser = line.includes(USER);
    const isTurn = line.includes(ASSISTANT) || (isUser && line.includes(RESULT));
    if (!isTurn && !isUser && !OTHERS.some((mark) => line.includes(mark))) return;
    // Most lines are of the first kind, and some are long: those are not parsed.
    if (isTurn && !line.includes(SIDE)) {
      const ms = lineTime(line);
      if (ms >= openedAt) works(ms);
      return;
    }
    let entry;
    try { entry = JSON.parse(line.toString('utf8')); } catch { return; }
    if (!entry || typeof entry !== 'object' || entry.isSidechain === true) return;
    const ms = Date.parse(entry.timestamp);
    if (!(ms >= openedAt)) return;
    if (isTurn) works(ms);
    else if (entry.type === 'user') byText(entry, ms);
    else if (entry.type === 'queue-operation') { if (entry.operation === 'dequeue') works(ms); }
    else if (entry.type !== 'system') return;
    else if (entry.subtype === 'turn_duration') ends(ms);
    else if (entry.subtype === 'local_command') byText(entry, ms);
    else if (entry.subtype === 'scheduled_task_fire') works(ms);
  }

  return { onLine, /** When the last turn ended, or null while one runs or nothing is known. */ endedMs: () => (endMs > workMs ? endMs : null) };
}

/**
 * What that end is worth now.
 *   endedMs      by the transcript, or null
 *   enterMs      the last Enter that went into the terminal
 *   promptMs     the last prompt that the hook saw (session-signals.js)
 *   busyMs       since when the program says that it works; null when it does not
 * → { overMs }; { isUnsure: true }, a turn had ended, and what came after it can have begun one
 * that the transcript does not show yet; or null, a turn runs, or nothing is known.
 */
function turnEndNow({ endedMs, enterMs = 0, promptMs = 0, busyMs = null }) {
  if (!endedMs) return null;
  const isLast = !(enterMs >= endedMs) && !(promptMs >= endedMs) && (busyMs === null || busyMs < endedMs);
  return isLast ? { overMs: endedMs } : { isUnsure: true };
}

module.exports = { createTurnEnd, turnEndNow, lineTime };
