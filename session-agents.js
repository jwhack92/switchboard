'use strict';
// session-agents.js: the conversations of a session's agents.
//
// Claude Code writes them beside the session's transcript:
//   <session>/subagents/agent-<id>.jsonl
//   <session>/subagents/workflows/<run>/agent-<id>.jsonl
// each with an agent-<id>.meta.json that says what the agent is and which tool
// call started it. The page asks by a key from the list. It is looked up in
// what is in the folder at that moment and never made into a path: a transcript
// is text from anywhere, and must not say which file is read.
//
// Pure Node: no Electron.

const fsp = require('fs/promises');
const path = require('path');
const { readTranscriptPage } = require('./transcript-tail');

const AGENT_FILE = /^agent-([\w-]+)\.jsonl$/;
const META_MAX_BYTES = 64 * 1024;

const AT_ONCE = 32; // files open at a time: a session can have thousands of agents

/** Entries of a folder, or none. A link is neither a file nor a folder here, and not followed, `dir` included. */
async function entriesOf(dir) {
  try {
    if (!(await fsp.lstat(dir)).isDirectory()) return [];
    return await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

const textOf = (value) => (typeof value === 'string' ? value : '');

async function readMeta(file) {
  try {
    if ((await fsp.stat(file)).size > META_MAX_BYTES) return {};
    const meta = JSON.parse(await fsp.readFile(file, 'utf8'));
    return meta && typeof meta === 'object' ? meta : {};
  } catch {
    return {};
  }
}

/** Where the conversations are: [{ key, agentId, run, file, metaFile }]. */
async function filesOf(sessionDir) {
  const found = [];
  const add = async (dir, run) => {
    for (const entry of await entriesOf(dir)) {
      const agentId = entry.isFile() && AGENT_FILE.exec(entry.name)?.[1];
      if (!agentId) continue;
      found.push({
        key: run ? `${run}/agent-${agentId}` : `agent-${agentId}`, agentId, run,
        file: path.join(dir, entry.name), metaFile: path.join(dir, `agent-${agentId}.meta.json`),
      });
    }
  };
  const dir = path.join(sessionDir, 'subagents'), runs = path.join(dir, 'workflows');
  if (!(await entriesOf(dir)).length) return found;
  await add(dir, null);
  for (const entry of await entriesOf(runs)) if (entry.isDirectory()) await add(path.join(runs, entry.name), entry.name);
  return found;
}

/** [{ key, agentId, run, type, description, phase, toolUseId, startedMs }], each group oldest first. */
async function listSessionAgents(sessionDir) {
  const files = await filesOf(sessionDir), agents = [];
  let next = 0;
  const work = async () => {
    while (next < files.length) {
      const { key, agentId, run, file, metaFile } = files[next++];
      const meta = await readMeta(metaFile);
      let startedMs = 0;
      try { startedMs = (await fsp.stat(file)).birthtimeMs; } catch {}
      agents.push({
        key, agentId, run,
        type: textOf(meta.agentType), description: textOf(meta.description),
        phase: textOf(meta.workflowPhase), toolUseId: textOf(meta.toolUseId),
        startedMs,
      });
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  const order = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  return agents.sort((a, b) => order(a.run || '', b.run || '') || a.startedMs - b.startedMs || order(a.key, b.key));
}

/** The transcript of the agent with this key, or null. */
async function sessionAgentFile(sessionDir, key) {
  return (await filesOf(sessionDir)).find((agent) => agent.key === key)?.file || null;
}

/** One page like read-session-jsonl, { entries, start }, or { error }. */
async function readSessionAgent(sessionDir, key, before) {
  const file = await sessionAgentFile(sessionDir, key);
  if (!file) return { error: 'This agent has no conversation in the folder of the session.' };
  try {
    return await readTranscriptPage(file, { before });
  } catch (err) {
    return { error: err.message };
  }
}

module.exports = { filesOf, listSessionAgents, readSessionAgent, sessionAgentFile };
