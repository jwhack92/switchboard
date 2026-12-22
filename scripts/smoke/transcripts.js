'use strict';

// Invented Claude Code transcripts for a smoke run: two projects, one long
// transcript, one session with an agent's conversation beside it.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { KINDS } = require('./diagrams');

const SESSIONS = {
  short: { id: '11111111-1111-4111-8111-111111111111', project: 'harbor', title: 'Count the red boats' },
  long: { id: '22222222-2222-4222-8222-222222222222', project: 'harbor', title: 'Read the long harbor log' },
  diagrams: { id: '44444444-4444-4444-8444-444444444444', project: 'lighthouse', title: 'Draw the way into the harbor' },
  agents: { id: '33333333-3333-4333-8333-333333333333', project: 'lighthouse', title: 'Ask a helper about the tide' },
};
const LONG_BYTES = 5 * 1024 * 1024;
const AGENT = { id: 'a1b2c3d4e5f60718', toolUseId: 'toolu_smoke_01', type: 'Explore', description: 'Look up the tide' };

const FILLER = 'The invented boat came in, unloaded its invented crates and left again. '.repeat(24);

/** The lines of a transcript as one text: `turns` questions and answers, more until it has minBytes. */
function makeTranscript({ sessionId, cwd, title, startMs, turns = 2, minBytes = 0, blocks = [] }) {
  const lines = [];
  let bytes = 0;
  let parentUuid = null;
  const add = (type, content) => {
    const n = lines.length;
    const uuid = `${String(n).padStart(8, '0')}-${sessionId.slice(9)}`;
    const line = JSON.stringify({
      parentUuid, isSidechain: false, type, uuid, sessionId, cwd, version: '2.1.0',
      timestamp: new Date(startMs + n * 1000).toISOString(),
      message: { role: type, content },
    });
    parentUuid = uuid;
    lines.push(line);
    bytes += Buffer.byteLength(line) + 1;
  };
  for (let turn = 1; turn <= turns || bytes < minBytes; turn++) {
    add('user', turn === 1 ? title : `Question ${turn} about the harbor`);
    add('assistant', [{ type: 'text', text: `Answer ${turn}. ${minBytes ? FILLER : ''}` }]);
  }
  for (const [type, content] of blocks) add(type, content);
  return lines.join('\n') + '\n';
}

/** Writes them under <home>/.claude/projects. projects: { harbor, lighthouse }, their folders. */
function writeTranscripts(home, projects, nowMs) {
  const startMs = nowMs - 6 * 3600 * 1000; // recent enough not to be folded away as older
  const folderOf = (session) => path.join(home, '.claude', 'projects', encodeProjectPath(projects[session.project]));
  const write = (session, options) => {
    fs.mkdirSync(folderOf(session), { recursive: true });
    fs.writeFileSync(path.join(folderOf(session), session.id + '.jsonl'),
      makeTranscript({ sessionId: session.id, cwd: projects[session.project], title: session.title, startMs, ...options }));
  };
  write(SESSIONS.short, {});
  write(SESSIONS.long, { minBytes: LONG_BYTES });
  // Diagrams at the end, and earlier ones that are far out of view.
  write(SESSIONS.diagrams, { blocks: Object.values(KINDS).flatMap((source, i) => [
    ['user', `Diagram ${i + 1}, please`],
    ['assistant', [{ type: 'text', text: `${FILLER}\n\n\`\`\`mermaid\n${source}\n%% in the history: not the text of the file, whose drawings are kept\n\`\`\`\n\nThat was diagram ${i + 1}. ${FILLER}` }]],
  ]) });
  write(SESSIONS.agents, { blocks: [
    ['assistant', [{ type: 'tool_use', id: AGENT.toolUseId, name: 'Agent', input: { description: AGENT.description, prompt: 'When is high tide?' } }]],
    ['user', [{ type: 'tool_result', tool_use_id: AGENT.toolUseId, content: 'High tide is at noon.' }]],
  ] });
  const dir = path.join(folderOf(SESSIONS.agents), SESSIONS.agents.id, 'subagents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `agent-${AGENT.id}.jsonl`),
    makeTranscript({ sessionId: SESSIONS.agents.id, cwd: projects.lighthouse, title: 'When is high tide?', startMs }));
  fs.writeFileSync(path.join(dir, `agent-${AGENT.id}.meta.json`),
    JSON.stringify({ agentType: AGENT.type, description: AGENT.description, toolUseId: AGENT.toolUseId }));
}

module.exports = { SESSIONS, AGENT, LONG_BYTES, makeTranscript, writeTranscripts };
