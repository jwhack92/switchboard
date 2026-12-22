'use strict';
// How the turn of a scheduled run ended, read from the end of its transcript.
// Only the end is read, and without blocking (transcript-tail.js).

const { linesFromEnd } = require('./transcript-tail');
const { plainLine } = require('./session-notify');

const REPLY_MAX = 200;
const MAX_LINES = 400;

/** The first line with words in it, as plain text: no marks of a heading, a list or a quote before it. */
function firstLineOf(text) {
  const line = String(text).split(/\r?\n/).find((one) => /[\p{L}\p{N}]/u.test(one)) || '';
  return plainLine(line.replace(/^[\s>#]+/, '').replace(/^[-*+]\s+/, '').replace(/\*\*|`/g, ''), REPLY_MAX);
}

const textOf = (entry) => {
  const body = entry.message?.content;
  if (typeof body === 'string') return body;
  if (!Array.isArray(body)) return '';
  return body.filter((block) => block?.type === 'text' && typeof block.text === 'string').map((block) => block.text).join('\n');
};

/**
 * { state, reply }.
 *   'done'         the last word is Claude's; reply is its first line
 *   'interrupted'  the user broke it off
 *   'open'         a tool or an answer is still to come
 *   'none'         there is no transcript, or no turn in it
 */
async function readRunEnd(file) {
  let left = MAX_LINES;
  try {
    for await (const { line } of linesFromEnd(file)) {
      if (left-- === 0) break;
      if (!line.includes('"user"') && !line.includes('"assistant"')) continue;
      let entry;
      try { entry = JSON.parse(line); } catch { continue; } // it is being written
      if (!entry || entry.isSidechain === true || entry.isMeta === true) continue;
      if (entry.type === 'user') {
        const text = textOf(entry);
        if (/^<(?:local-command-|command-|bash-)/.test(text)) continue; // a command of the app itself, /cost for one
        return { state: text.startsWith('[Request interrupted') ? 'interrupted' : 'open', reply: '' };
      }
      if (entry.type !== 'assistant') continue;
      const blocks = Array.isArray(entry.message?.content) ? entry.message.content : [];
      if (blocks.some((block) => block?.type === 'tool_use')) return { state: 'open', reply: '' };
      const text = textOf(entry);
      if (text.trim()) return { state: 'done', reply: firstLineOf(text) };
      // Only thinking: its words are in a line of their own, before or still to come.
      return { state: 'open', reply: '' };
    }
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return { state: 'none', reply: '' };
}

module.exports = { readRunEnd, firstLineOf, REPLY_MAX };
