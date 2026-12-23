'use strict';
// session-files-read.js: what a transcript says about files. One reader per
// transcript, which goes on where it stopped: a transcript only grows.
//
// A call of a file tool counts when its result is there and is no error: one
// that was refused, failed or still waits for permission has changed nothing.
// Most of a transcript is other text, so a line is only parsed when its bytes
// name a tool call, or the result of a call that is waited for.
//
// Runs in workers/session-files.js, never on the main thread.

const fs = require('fs');
const { scanLineBytes } = require('./jsonl-scan');
const { fullPath, fileKey } = require('./file-identity');

const KINDS = { Read: 'read', Write: 'write', Edit: 'edit', MultiEdit: 'edit', NotebookEdit: 'edit' };
const CALL = Buffer.from('"tool_use"');
const RESULT = Buffer.from('"tool_use_id":"');
const FAILED = Buffer.from('"is_error":true');
const TIME = Buffer.from('"timestamp":"');
const PATHS = ['"file_path":"', '"notebook_path":"'].map((name) => Buffer.from(name));
const QUOTE = 0x22;

const TAIL_BYTES = 64;                 // what lies before the place it goes on from must be what it was
const FIRST_STEP = 1024 * 1024;

const timeOf = (text) => { const ms = typeof text === 'string' ? Date.parse(text) : NaN; return Number.isFinite(ms) ? ms : 0; };

/** The text between `from` and the next quote. */
const upToQuote = (line, from) => line.toString('utf8', from, Math.max(from, line.indexOf(QUOTE, from)));

/** Whether a line may name a file that `isWanted` knows, told without reading all of it as JSON. One that cannot be told may. */
function mayName(line, isWanted) {
  for (const name of PATHS) {
    for (let at = line.indexOf(name); at !== -1; at = line.indexOf(name, at + 1)) {
      let full = null;
      try { full = fullPath(JSON.parse(`"${upToQuote(line, at + name.length)}"`)); } catch { /* a quote in the name */ }
      if (!full || isWanted(full)) return true;
    }
  }
  return false;
}

function idsOfResults(line) {
  const ids = [];
  for (let at = line.indexOf(RESULT); at !== -1; at = line.indexOf(RESULT, at + 1)) ids.push(upToQuote(line, at + RESULT.length));
  return ids;
}

/** The time a line carries: the last one in it, since what it quotes comes before. 0: none. */
function lineTime(line) {
  const at = line.lastIndexOf(TIME);
  return at === -1 ? 0 : timeOf(upToQuote(line, at + TIME.length));
}

const madeTheFile = (entry, result) => entry.toolUseResult?.type === 'create'
  || (typeof result.content === 'string' && result.content.startsWith('File created successfully'));

/**
 * agentKey: the agent (session-agents.js) whose transcript it is, or null for the session's own.
 * keyOf(full path) -> what tells one file from another.
 * only(full path): whether a file is wanted, when not all are.
 *
 * read({ since }) reads what is new. The first time, with `since`, it begins near the first line of
 * that time: `whole` is then false. With `at` it begins at that byte. Answers whether calls were added to `calls`:
 *   { id, kind, path, key, ms, agent, agentKey }
 */
function createFileCalls(file, { agentKey = null, keyOf = fileKey, only = null } = {}) {
  let offset = null;                   // null: not read yet
  let before = null;                   // the bytes in front of offset
  let identity = '';
  let waiting = new Map();             // id of a call without its result -> what it does
  let seen = new Set();                // a transcript can hold a line twice
  const reader = { file, agentKey, calls: [], whole: true, birthMs: 0, bytesRead: 0, read };

  function onCall(line) {
    let entry;
    try { entry = JSON.parse(line.toString('utf8')); } catch { return; }
    const blocks = entry?.message?.content;
    if (entry?.type !== 'assistant' || !Array.isArray(blocks)) return;
    for (const block of blocks) {
      if (block?.type !== 'tool_use' || typeof block.id !== 'string' || !Object.hasOwn(KINDS, block.name) || seen.has(block.id)) continue;
      const path = fullPath(block.input?.file_path ?? block.input?.notebook_path, entry.cwd);
      if (path) waiting.set(block.id, { kind: KINDS[block.name], path, agent: !!agentKey || entry.isSidechain === true });
    }
  }

  function add(id, ms, made) {
    const call = waiting.get(id);
    waiting.delete(id);
    seen.add(id);
    reader.calls.push({ id, kind: made && call.kind === 'write' ? 'create' : call.kind, path: call.path, key: keyOf(call.path), ms, agent: call.agent, agentKey });
  }

  function onResult(line) {
    const ids = idsOfResults(line).filter((id) => waiting.has(id));
    if (!ids.length) return;
    // What was read is in the line, twice, and says nothing here.
    if (ids.length === 1 && waiting.get(ids[0]).kind === 'read') {
      if (line.includes(FAILED)) waiting.delete(ids[0]); else add(ids[0], lineTime(line), false);
      return;
    }
    let entry;
    try { entry = JSON.parse(line.toString('utf8')); } catch { return; }
    for (const block of Array.isArray(entry?.message?.content) ? entry.message.content : []) {
      if (block?.type !== 'tool_result' || !waiting.has(block.tool_use_id)) continue;
      if (block.is_error === true) waiting.delete(block.tool_use_id);
      else add(block.tool_use_id, timeOf(entry.timestamp), madeTheFile(entry, block));
    }
  }

  function bytesAt(fd, from, to) {
    const buf = Buffer.alloc(to - from);
    return buf.subarray(0, fs.readSync(fd, buf, 0, buf.length, from));
  }

  /** The start of a line that is older than `since`, not much further back than it has to be. */
  function startFor(fd, size, since) {
    for (let step = FIRST_STEP; step < size; step *= 2) {
      let ms = 0;
      let first = true;
      let at = size - step;
      const done = scanLineBytes(fd, at, (line) => {
        if (first) { first = false; at += line.length + 1; return true; } // most likely cut in two
        ms = lineTime(line);
        return !ms;
      }, size);
      reader.bytesRead += done.read;
      if (ms && ms < since) return at;
    }
    return 0;
  }

  function read({ since = null, at = null } = {}) {
    const fd = fs.openSync(file, 'r');
    try {
      const stat = fs.fstatSync(fd);
      const same = offset !== null && identity === `${stat.dev}:${stat.ino}` && stat.size >= offset
        && (stat.size === offset || bytesAt(fd, offset - before.length, offset).equals(before));
      if (same && stat.size === offset) return false;
      if (!same) {
        waiting = new Map();
        seen = new Set();
        reader.calls = [];
        identity = `${stat.dev}:${stat.ino}`;
        reader.birthMs = stat.birthtimeMs || stat.mtimeMs;
        offset = at !== null ? Math.min(at, stat.size) : since === null ? 0 : stat.mtimeMs < since ? lastLineEnd(fd, stat.size) : startFor(fd, stat.size, since);
        reader.whole = offset === 0;
      }
      const had = reader.calls.length;
      const { consumed, read: bytes } = scanLineBytes(fd, offset, (line) => {
        if (line.includes(CALL) && (!only || mayName(line, only))) onCall(line);
        if (waiting.size && line.includes(RESULT)) onResult(line);
      }, stat.size);
      offset = consumed;
      before = bytesAt(fd, Math.max(0, offset - TAIL_BYTES), offset);
      reader.bytesRead += bytes;
      return !same || reader.calls.length > had;
    } finally {
      fs.closeSync(fd);
    }
  }

  /** For one that was last written long ago: nothing of it is wanted but what comes next. */
  function lastLineEnd(fd, size) {
    const from = Math.max(0, size - TAIL_BYTES);
    return bytesAt(fd, from, size).at(-1) === 0x0A ? size : startFor(fd, size, Infinity);
  }

  return reader;
}

module.exports = { createFileCalls };
