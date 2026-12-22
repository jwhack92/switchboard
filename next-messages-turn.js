'use strict';
// How the last turn of a session ended, as its transcript says: for the list of
// next messages (next-messages.js), which goes on only after a good end.
//
// Read from the end, a few lines, when a message is about to go. Claude Code
// writes there what its status file and its title do not tell: a stop by the
// user is a message "[Request interrupted …", and an error or a usage limit is
// an answer marked isApiErrorMessage.

const fs = require('fs');
const path = require('path');
const { linesFromEnd } = require('./transcript-tail');

const LINES_MOST = 400; // of agents, snapshots and the like behind the last message
const REASON_MOST = 160;
const LIMIT = /\blimit (?:reached|exceeded)\b|\b(?:hit|reached) your\b.*\blimit\b|\busage limit\b/i;
/** Written for a command of the program itself: there is no turn, and nothing to wait for. */
const COMMAND = /^<(?:command-|local-command-|bash-)/;

const textOf = (content) => (typeof content === 'string' ? content
  : (Array.isArray(content) ? content : []).filter((block) => typeof block?.text === 'string').map((block) => block.text).join('\n'));

const oneLine = (text) => {
  const line = text.slice(0, 1000).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return line.length > REASON_MOST ? line.slice(0, REASON_MOST - 1) + '…' : line;
};

/** What one entry says of the end: { end, text }, or null when it is no message of the conversation. */
function endOf(entry) {
  if (!entry || entry.isSidechain === true) return null;
  const { content } = entry.message || {};
  if (entry.type === 'assistant') {
    if (entry.isApiErrorMessage !== true) {
      const waitsForTool = Array.isArray(content) && content.some((block) => block?.type === 'tool_use');
      return { end: waitsForTool ? 'open' : 'done', text: '' };
    }
    const text = oneLine(textOf(content));
    return { end: entry.error === 'rate_limit' || LIMIT.test(text) ? 'limit' : 'error', text };
  }
  if (entry.type !== 'user' || entry.isMeta === true) return null;
  const text = textOf(content).trimStart();
  if (text.startsWith('[Request interrupted')) return { end: 'stopped', text: '' };
  return { end: COMMAND.test(text) || entry.isCompactSummary === true ? 'done' : 'open', text: '' };
}

/**
 * { end, text, atMs } of the last turn, or null when the file does not tell.
 * end: 'done', 'stopped' (by the user), 'limit' or 'error' with its text, or
 * 'open': the last thing is a question to Claude, a tool that has no result yet,
 * or the result of one.
 */
async function lastTurnEnd(file) {
  let left = LINES_MOST;
  try {
    for await (const { line } of linesFromEnd(file)) {
      if (!left--) return null;
      if (!line.includes('"user"') && !line.includes('"assistant"')) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; } // the end of a line that is being written
      const found = endOf(entry);
      if (found) return { ...found, atMs: Date.parse(entry.timestamp) || 0 };
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err; // a new session has none before its first message
  }
  return null;
}

/**
 * The transcript of a session. Claude Code takes it along when the session
 * enters a worktree: then it is not in the folder the terminal was started in.
 */
async function transcriptOf(projectsDir, folder, id) {
  const fileIn = (name) => path.join(projectsDir, name, `${id}.jsonl`);
  const isThere = (name) => fs.promises.access(fileIn(name)).then(() => true, () => false);
  if (await isThere(folder)) return fileIn(folder);
  const folders = await fs.promises.readdir(projectsDir).catch(() => []);
  const found = await Promise.all(folders.map(isThere));
  return fileIn(folders[found.indexOf(true)] ?? folder);
}

module.exports = { lastTurnEnd, transcriptOf };
