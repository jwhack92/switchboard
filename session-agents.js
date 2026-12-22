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

const AGENT_FILE = /^agent-([\w-]+)\.jsonl$/;
const META_MAX_BYTES = 64 * 1024;

/** Entries of a folder, or none. Links are neither files nor folders here, so they are left out. */
async function entriesOf(dir) {
  try { return await fsp.readdir(dir, { withFileTypes: true }); } catch { return []; }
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

async function agentsIn(dir, run) {
  const files = (await entriesOf(dir)).filter((e) => e.isFile() && AGENT_FILE.test(e.name));
  return Promise.all(files.map(async ({ name }) => {
    const agentId = AGENT_FILE.exec(name)[1];
    const file = path.join(dir, name);
    const meta = await readMeta(path.join(dir, `agent-${agentId}.meta.json`));
    let startedMs = 0;
    try { startedMs = (await fsp.stat(file)).birthtimeMs; } catch {}
    return {
      file,
      agent: {
        key: run ? `${run}/agent-${agentId}` : `agent-${agentId}`,
        agentId, run,
        type: textOf(meta.agentType), description: textOf(meta.description),
        phase: textOf(meta.workflowPhase), toolUseId: textOf(meta.toolUseId),
        startedMs,
      },
    };
  }));
}

async function find(sessionDir) {
  const dir = path.join(sessionDir, 'subagents');
  const runs = (await entriesOf(path.join(dir, 'workflows'))).filter((e) => e.isDirectory());
  const all = await Promise.all([agentsIn(dir, null), ...runs.map((e) => agentsIn(path.join(dir, 'workflows', e.name), e.name))]);
  return all.map((some) => some.sort((a, b) => a.agent.startedMs - b.agent.startedMs || (a.agent.key < b.agent.key ? -1 : 1))).flat();
}

/** [{ key, agentId, run, type, description, phase, toolUseId, startedMs }], each group oldest first. */
async function listSessionAgents(sessionDir) {
  return (await find(sessionDir)).map(({ agent }) => agent);
}

/** { entries } like read-session-jsonl, or { error }. */
async function readSessionAgent(sessionDir, key) {
  const found = (await find(sessionDir)).find(({ agent }) => agent.key === key);
  if (!found) return { error: 'This agent has no conversation in the folder of the session.' };
  try {
    const entries = [];
    for (const line of (await fsp.readFile(found.file, 'utf8')).split('\n')) {
      if (!line.trim()) continue;
      // The last line of an agent that is still working may be half written.
      try { entries.push(JSON.parse(line)); } catch {}
    }
    return { entries };
  } catch (err) {
    return { error: err.message };
  }
}

module.exports = { listSessionAgents, readSessionAgent };
