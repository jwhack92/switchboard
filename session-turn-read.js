'use strict';
// session-turn-read.js: where the last turn of a transcript begins, and how it
// ended. Read from the end: a long transcript is not read whole for it.
//
// A turn begins with what the user typed, or with the message of an agent that
// came back while nothing else went on. A command of the app itself (/cost)
// is no turn: its answer comes from no model.
//
// Runs in workers/session-files.js, never on the main thread.

const fs = require('fs');
const { scanLineBytes } = require('./jsonl-scan');
const { historyTyped, historyMarkdownOf } = require('./public/history-text');

const FIRST_STEP = 1024 * 1024;
const USER = Buffer.from('"type":"user"');
const ASSISTANT = Buffer.from('"type":"assistant"');
const RESULT = Buffer.from('"tool_use_id":"');
const FROM_PROGRAM = /^<(?:task-notification|teammate-message)/;

const timeOf = (entry) => { const ms = Date.parse(entry.timestamp); return Number.isFinite(ms) ? ms : 0; };

/** The lines from `from` on, one by one -> the last turn that begins in them, or null. */
function turnReader(from) {
  let at = from;
  let turn = null, before = null;
  const begin = (entry, start) => {
    if (turn && turn.answered) before = turn;
    turn = { at: start, startMs: timeOf(entry), endMs: timeOf(entry), state: 'open', answered: false };
  };
  return {
    onLine(line) {
      const start = at;
      at += line.length + 1;
      const isUser = line.includes(USER);
      if (!isUser && !line.includes(ASSISTANT)) return;
      let entry;
      try { entry = JSON.parse(line.toString('utf8')); } catch { return; } // cut in two, or no line of ours
      if (entry?.isSidechain === true || (entry?.type !== 'user' && entry?.type !== 'assistant')) return;
      if (entry.type === 'assistant') {
        if (!turn) return;
        const blocks = Array.isArray(entry.message?.content) ? entry.message.content : [];
        turn.answered = true;
        turn.endMs = timeOf(entry) || turn.endMs;
        turn.state = blocks.at(-1)?.type === 'text' ? 'done' : 'open';
        return;
      }
      if (line.includes(RESULT) && Array.isArray(entry.message?.content) && entry.message.content.some((block) => block?.type === 'tool_result')) {
        if (turn) { turn.state = 'open'; turn.endMs = timeOf(entry) || turn.endMs; }
        return;
      }
      const text = historyMarkdownOf(entry);
      if (text.startsWith('[Request interrupted')) {
        if (turn) { turn.state = 'interrupted'; turn.endMs = timeOf(entry) || turn.endMs; }
      } else if (/^<(?:local-command-(?:stdout|stderr)|bash-std)/.test(text)) {
        if (turn && !turn.answered) { turn = before; before = null; }
      } else if (historyTyped(entry) || (FROM_PROGRAM.test(text) && turn?.state !== 'open')) begin(entry, start);
    },
    get turn() { return turn; },
  };
}

/**
 * { at, startMs, endMs, state } of the last turn, or null. at: the byte it begins at.
 * state: 'done', 'interrupted' (by the user), or 'open': it goes on, waits for
 * an answer, or its program has ended in it.
 */
function lastTurn(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    for (let step = FIRST_STEP; ; step *= 4) {
      const from = Math.max(0, size - step);
      const reader = turnReader(from);
      scanLineBytes(fd, from, reader.onLine, size);
      if (!reader.turn && from) continue;
      if (!reader.turn) return null;
      const { at, startMs, endMs, state } = reader.turn;
      return { at, startMs, endMs, state };
    }
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { lastTurn, turnReader };
