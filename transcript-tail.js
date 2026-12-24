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
const NEAR_BYTES = 2 * PAGE_BYTES;   // so near the end, the pages up to a place are read as fast as the place itself
const AROUND_BYTES = 256 * 1024;     // of a place: enough for a view above it, and for the next one below
const SHORTER = 'The conversation was written anew and is shorter now. Open it again.';

/**
 * The lines of a file, last one first, as { line, start }: start is the byte the line begins at.
 * before: read only what lies before this byte (default: the size at entry). Empty lines are skipped.
 * seen: { size } it had when the lines after that byte were read, and gets the one it has now. A transcript only grows.
 * most: no more bytes than that are read, and a line that begins further forward is left out.
 */
async function* linesFromEnd(filePath, before, seen = {}, most = Infinity) {
  const file = await fs.promises.open(filePath, 'r');
  try {
    const { size } = await file.stat();
    if (before > size || (before !== undefined && seen.size > size)) throw new Error(SHORTER); // what is in front of it now is not what was
    seen.size = size;
    let pos = before === undefined ? size : before;
    const nearest = Math.max(0, pos - most);
    let step = FIRST_BYTES;
    let pieces = [];   // the end of a line whose beginning is further forward in the file
    const take = (first) => {
      const line = pieces.length ? Buffer.concat([first, ...pieces]).toString('utf8') : first.toString('utf8');
      pieces = [];
      return line;
    };
    while (pos > nearest) {
      const length = Math.min(step, pos - nearest);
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
    if (nearest > 0) return;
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
  // What a tool answered, a second time: a line of 20 MB has 10 of them here. The page asks it only for these two.
  if (entry.toolUseResult !== undefined) {
    const { agentId, runId } = entry.toolUseResult || {};
    if (typeof agentId === 'string' || typeof runId === 'string') entry.toolUseResult = { agentId, runId };
    else delete entry.toolUseResult;
  }
  for (const holder of [entry, entry.message]) {
    if (Array.isArray(holder?.content)) holder.content = holder.content.filter(isRecord);
  }
  return entry;
}

/**
 * One page of a transcript for the message viewer: { entries, start, size }, the entries in file order.
 * The last page without `before`; the page in front of it with before = its start, and its size. start 0: the
 * beginning of the file is in it. A line that is not JSON (one being written) is left out.
 */
async function readTranscriptPage(filePath, { before, size, maxBytes = PAGE_BYTES } = {}) {
  const entries = [], seen = { size };
  let start = 0;
  let bytes = 0;
  for await (const { line, start: lineStart } of linesFromEnd(filePath, before, seen)) {
    try {
      const entry = readEntry(line);
      if (entry) entries.push(entry);
    } catch {}
    bytes += Buffer.byteLength(line);
    if (bytes >= maxBytes) { start = lineStart; break; }
  }
  return { entries: entries.reverse(), start, size: seen.size };
}

/**
 * The page from byte `from` on, for a reader who comes from further up: { entries, end, more }. from has to be the
 * start of a line. upTo: the size at which the page stops, so that one that grows comes to an end.
 */
async function readTranscriptOn(filePath, from, { upTo, maxBytes = AROUND_BYTES } = {}) {
  const file = await fs.promises.open(filePath, 'r');
  try {
    const { size } = await file.stat();
    if (from > size || upTo > size) throw new Error(SHORTER);
    const last = upTo ?? size;
    const entries = [];
    let end = from, pieces = [];
    const take = (piece) => {
      const line = Buffer.concat([...pieces, piece]).toString('utf8');
      pieces = [];
      try {
        const entry = line.trim() && readEntry(line);
        if (entry) entries.push(entry);
      } catch {}
    };
    for (let pos = from; pos < last && end - from < maxBytes;) {
      const { buffer, bytesRead } = await file.read(Buffer.allocUnsafe(Math.min(CHUNK_BYTES, last - pos)), 0, Math.min(CHUNK_BYTES, last - pos), pos);
      if (!bytesRead) throw new Error(SHORTER);
      const chunk = buffer.subarray(0, bytesRead);
      let at = 0;
      for (let nl = chunk.indexOf(0x0A); nl !== -1 && end - from < maxBytes; nl = chunk.indexOf(0x0A, at)) {
        take(chunk.subarray(at, nl));
        at = nl + 1;
        end = pos + at;
      }
      if (at < bytesRead) pieces.push(chunk.subarray(at));
      pos += bytesRead;
      if (pos >= last && end - from < maxBytes) { take(Buffer.alloc(0)); end = last; } // it may be whole without its line end
    }
    return { entries, end, more: end < last };
  } finally {
    await file.close();
  }
}

/** The byte at which the line of a place begins, or null. Only its bytes are looked at: of 200 MB no text is made. */
async function findPlace(file, size, { uuid, call }) {
  const id = uuid ?? call;
  if (typeof id !== 'string' || !/^[\w-]{1,200}$/.test(id)) return null;
  const wanted = Buffer.from(`:"${id}"`);
  // A message that a fork took along goes by its earlier id too.
  const isIt = (entry) => (uuid ? entry.uuid === uuid || entry.forkedFrom?.messageUuid === uuid
    : entry.type === 'assistant' && Array.isArray(entry.message?.content) && entry.message.content.some((block) => block?.type === 'tool_use' && block.id === call));
  const buffer = Buffer.allocUnsafe(PAGE_BYTES);
  let lineStart = 0;  // of the line that the bytes looked at are in
  for (let pos = 0; pos < size;) {
    const { bytesRead } = await file.read(buffer, 0, Math.min(buffer.length, size - pos), pos);
    if (!bytesRead) return null;
    const chunk = buffer.subarray(0, bytesRead);
    for (let at = chunk.indexOf(wanted); at !== -1; at = chunk.indexOf(wanted, at + 1)) {
      const nl = at ? chunk.lastIndexOf(0x0A, at - 1) : -1;
      const start = nl === -1 ? lineStart : pos + nl + 1;
      // A line can quote another one.
      if (isIt(await entryAt(file, start, size) || {})) return start;
    }
    const nl = chunk.lastIndexOf(0x0A);
    if (nl !== -1) lineStart = pos + nl + 1;
    if (pos + bytesRead >= size) break;
    pos += Math.max(1, bytesRead - wanted.length + 1); // it can stand across the edge
  }
  return null;
}

async function entryAt(file, start, size) {
  const pieces = [];
  for (let pos = start; pos < size;) {
    const { buffer, bytesRead } = await file.read(Buffer.allocUnsafe(Math.min(CHUNK_BYTES, size - pos)), 0, Math.min(CHUNK_BYTES, size - pos), pos);
    if (!bytesRead) break;
    const nl = buffer.subarray(0, bytesRead).indexOf(0x0A);
    pieces.push(buffer.subarray(0, nl === -1 ? bytesRead : nl));
    if (nl !== -1) break;
    pos += bytesRead;
  }
  try { return JSON.parse(Buffer.concat(pieces).toString('utf8')); } catch { return null; }
}

/**
 * The page around a place that is far from the end, so that nothing in between is read: { entries, start, end, upTo }.
 * What is wanted is in its last entries; readTranscriptOn(end) goes on from there, up to upTo.
 * place: { uuid } of a message, { call } the id of a tool call, or { first: true }. The last page, without `end`,
 * when the place is near the end or, with `missing`, not there.
 */
async function readTranscriptPlace(filePath, place) {
  const file = await fs.promises.open(filePath, 'r');
  let size, at, missing = false;
  try {
    ({ size } = await file.stat());
    at = place?.first === true ? 0 : await findPlace(file, size, place || {});
    missing = at === null;
  } finally {
    await file.close();
  }
  if (missing || size - at <= NEAR_BYTES) return { ...await readTranscriptPage(filePath), missing };
  const above = at ? await readTranscriptPage(filePath, { before: at, size, maxBytes: AROUND_BYTES }) : { entries: [], start: 0 };
  const here = await readTranscriptOn(filePath, at, { upTo: size, maxBytes: place.first === true ? AROUND_BYTES / 4 : 1 });
  return { entries: [...above.entries, ...here.entries], start: above.start, end: here.end, upTo: size, size };
}

module.exports = { linesFromEnd, readTranscriptPage, readTranscriptOn, readTranscriptPlace, NEAR_BYTES };
