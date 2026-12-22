'use strict';
const fs = require('fs');

/**
 * Transcripts read backwards from the end, in chunks and without blocking: the largest reach tens of
 * MB, the main process carries every terminal's output, and what is wanted is nearly always the end.
 * jsonl-scan.js has the forward readers.
 */

const FIRST_BYTES = 16 * 1024;   // mostly the last line is wanted, at the end of every turn of every session
const CHUNK_BYTES = 256 * 1024;
const PAGE_BYTES = 1024 * 1024;
const LAST_MESSAGE_MAX = 4000;

/**
 * The lines of a file, last one first, as { line, start }: start is the byte the line begins at.
 * before: read only what lies before this byte (default: the size at entry). Empty lines are skipped.
 */
async function* linesFromEnd(filePath, before) {
  const file = await fs.promises.open(filePath, 'r');
  try {
    const { size } = await file.stat();
    let pos = before === undefined ? size : Math.min(before, size);
    let step = FIRST_BYTES;
    let pieces = [];   // the end of a line whose beginning is further forward in the file
    const take = (first) => {
      const line = pieces.length ? Buffer.concat([first, ...pieces]).toString('utf8') : first.toString('utf8');
      pieces = [];
      return line;
    };
    while (pos > 0) {
      const length = Math.min(step, pos);
      step = Math.min(step * 4, CHUNK_BYTES);
      pos -= length;
      const chunk = Buffer.allocUnsafe(length);
      for (let got = 0; got < length;) {
        const { bytesRead } = await file.read(chunk, got, length - got, pos + got);
        if (bytesRead === 0) throw new Error('The transcript got shorter while it was read');
        got += bytesRead;
      }
      let end = length;
      for (let nl = chunk.lastIndexOf(0x0A); nl !== -1; nl = nl > 0 ? chunk.lastIndexOf(0x0A, nl - 1) : -1) {
        const line = take(chunk.subarray(nl + 1, end));
        end = nl;
        if (line.trim()) yield { line, start: pos + nl + 1 };
      }
      if (end > 0) pieces.unshift(chunk.subarray(0, end));
    }
    const line = take(Buffer.alloc(0));
    if (line.trim()) yield { line, start: 0 };
  } finally {
    await file.close();
  }
}

const isRecord = (value) => !!value && typeof value === 'object';

/** A line as the viewer can take it, or null: "null", a number, and such a block in a message are nothing to show. */
function readEntry(line) {
  const entry = JSON.parse(line);
  if (!isRecord(entry)) return null;
  for (const holder of [entry, entry.message]) {
    if (Array.isArray(holder?.content)) holder.content = holder.content.filter(isRecord);
  }
  return entry;
}

/**
 * One page of a transcript for the message viewer: { entries, start }, the entries in file order.
 * The last page without `before`; the page in front of it with before = its start. start 0: the
 * beginning of the file is in it. A line that is not JSON (one being written) is left out.
 */
async function readTranscriptPage(filePath, { before, maxBytes = PAGE_BYTES } = {}) {
  const entries = [];
  let start = 0;
  let bytes = 0;
  for await (const { line, start: lineStart } of linesFromEnd(filePath, before)) {
    try {
      const entry = readEntry(line);
      if (entry) entries.push(entry);
    } catch {}
    bytes += Buffer.byteLength(line);
    if (bytes >= maxBytes) { start = lineStart; break; }
  }
  return { entries: entries.reverse(), start };
}

/**
 * What the assistant said last, as { text, truncated }. Tool calls and thinking are not the reply, nor
 * are the copies of earlier messages that Claude Code keeps of its requests ('api-request-blob').
 */
async function lastAssistantMessage(filePath) {
  for await (const { line } of linesFromEnd(filePath)) {
    if (!line.includes('assistant')) continue;
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!entry || (entry.type !== 'assistant' && entry.message?.role !== 'assistant') || entry.type === 'api-request-blob') continue;
    const body = entry.message?.content;
    let text = '';
    if (typeof body === 'string') text = body;
    else if (Array.isArray(body)) {
      text = body.filter(b => b && b.type === 'text' && typeof b.text === 'string').map(b => b.text).join('\n\n');
    }
    text = text.replace(/\r\n?/g, '\n').trim();
    if (!text) continue;
    if (text.length <= LAST_MESSAGE_MAX) return { text, truncated: false };
    return { text: text.slice(0, LAST_MESSAGE_MAX).trimEnd(), truncated: true };
  }
  return { text: '', truncated: false };
}

module.exports = { linesFromEnd, readTranscriptPage, lastAssistantMessage };
