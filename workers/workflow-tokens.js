'use strict';
// Reads how many tokens the agents of a workflow used, each from the end of its
// own transcript. A thread of its own, started and ended by workflow-tokens.js in
// the root.
//
//   main -> worker  { dir, agents: [{ id, size }] }   dir: the folder of the workflow; size: of the file when it was read last, else 0
//   worker -> main  { dir, agents: [{ id, size, tokens, writtenMs }] }   without tokens where nothing is new; without the agent
//                                                     when its file could not be read just now
//
// Requiring this file outside a worker does nothing but give readTokens.

const fsp = require('fs/promises');
const path = require('path');
const { parentPort, isMainThread } = require('worker_threads');
const { linesFromEnd } = require('../transcript-tail');

const AT_ONCE = 4;                   // files open at a time: a workflow can have hundreds
const BYTES_MAX = 2 * 1024 * 1024;   // the last step can be followed by a long result; mostly the last 16 KB are enough
/**
 * Without what the last step wrote: Claude Code counts an agent when its last answer begins, and a card has to say the
 * number that Claude Code says. The next step takes the answer in, and then it counts.
 */
const PARTS = ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens'];

/** What the last step of the agent took in, or 0. Each step takes in all of the ones before, so this is what Claude Code calls its tokens. */
async function lastUsage(file, size) {
  for await (const { line } of linesFromEnd(file, size, {}, BYTES_MAX)) {
    if (!line.includes('"type":"assistant"') || !line.includes('"usage"')) continue;
    let usage;
    try { usage = JSON.parse(line).message?.usage; } catch { continue; } // it is being written
    const tokens = PARTS.reduce((sum, part) => sum + (usage?.[part] > 0 && Number.isFinite(usage[part]) ? usage[part] : 0), 0);
    if (tokens) return tokens;       // an error is written as an answer that used nothing
  }
  return 0;
}

async function readAgent(dir, { id, size }) {
  const file = path.join(dir, `agent-${id}.jsonl`);
  try {
    const stat = await fsp.lstat(file); // a link is not followed
    if (!stat.isFile()) return { id, size: 0, tokens: 0 };
    const read = { id, size: stat.size, writtenMs: stat.mtimeMs };
    if (stat.size === size) return read;
    const tokens = await lastUsage(file, stat.size);
    return { ...read, ...(tokens && { tokens }) };
  } catch (err) {
    return err.code === 'ENOENT' ? { id, size: 0, tokens: 0 } : null;
  }
}

async function readTokens({ dir, agents }) {
  const read = [];
  let next = 0;
  const work = async () => {
    while (next < agents.length) {
      const one = await readAgent(dir, agents[next++]);
      if (one) read.push(one);
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return { dir, agents: read };
}

if (!isMainThread && parentPort) {
  let before = Promise.resolve();    // one workflow after the other
  parentPort.on('message', (msg) => {
    before = before.then(async () => parentPort.postMessage(await readTokens(msg)));
  });
}

module.exports = { readTokens, BYTES_MAX };
