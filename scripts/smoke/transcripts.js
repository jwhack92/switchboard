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
// Said once, half way through the long one: only a search of whole conversations finds it.
const DEEP = { turn: 700, word: 'foghorn', text: 'Who painted the foghorn sea green?' };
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
    add('user', turn === 1 ? title : minBytes && turn === DEEP.turn ? DEEP.text : `Question ${turn} about the harbor`);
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

// The second set (more.js).
const MORE_SESSIONS = {
  main: { id: '44444444-4444-4444-8444-444444444444', project: 'harbor', title: 'Watch the gate' },
  ends: { id: '55555555-5555-4555-8555-555555555555', project: 'harbor', title: 'Close the harbor' },
  words: { id: '66666666-6666-4666-8666-666666666666', project: 'lighthouse', title: 'Write the long lamp log' },
  special: { id: '77777777-7777-4777-8777-777777777777', project: 'special', title: 'Weigh the parts' },
  spaced: { id: '88888888-8888-4888-8888-888888888888', project: 'spaced', title: 'Count the spaces' },
  dashed: { id: '99999999-9999-4999-8999-999999999999', project: 'dashed', title: 'Count the dashes' },
  read: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', project: 'lighthouse', title: 'Mend the old lamp' },
  gone: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', project: 'gone', title: 'Look for the old pier' },
};
// What there is to copy, to fold and to jump over in the history of `read`.
const READ_BLOCKS = [
  ['assistant', [{ type: 'text', text: 'So:\n\n```sh\n$ mend lamp\n```' }]],
  ['assistant', [{ type: 'tool_use', id: 'toolu_smoke_02', name: 'Bash', input: { command: 'count lamps' } }]],
  ['user', [{ type: 'tool_result', tool_use_id: 'toolu_smoke_02', content: Array.from({ length: 40 }, (_, i) => `lamp ${i + 1}`).join('\n') }]],
  ['user', 'And **now**?'],
  ['assistant', [{ type: 'text', text: 'It is lit.' }]],
];
// Commands Claude suggests, in the history of `words`.
const WORDS_BLOCKS = [
  ['assistant', [{ type: 'text', text: 'Sign in:\n\n```bash\nlamp auth login --port 8080\n```\n\nThen both:\n\n```bash\nlamp on\nlamp off\n```\n\nAnd in the code:\n\n```js\nlight(lamp);\n```' }]],
];
const RARE_WORD = 'zephyrine'; // once, in the text of one session

function writeMoreTranscripts(home, projects, nowMs) {
  for (const session of Object.values(MORE_SESSIONS)) {
    const cwd = projects[session.project];
    const dir = path.join(home, '.claude', 'projects', encodeProjectPath(cwd));
    fs.mkdirSync(dir, { recursive: true });
    const text = makeTranscript({
      sessionId: session.id, cwd, title: session.title, startMs: nowMs - 6 * 3600 * 1000, minBytes: session === MORE_SESSIONS.words ? 1024 * 1024 : 0,
      blocks: { [MORE_SESSIONS.read.id]: READ_BLOCKS, [MORE_SESSIONS.words.id]: WORDS_BLOCKS }[session.id] || [],
    });
    fs.writeFileSync(path.join(dir, session.id + '.jsonl'), session === MORE_SESSIONS.words ? text.replace('Answer 1.', `Answer 1, ${RARE_WORD}.`) : text);
  }
}

/** Appends what Claude Code writes when a session has edited a file. */
function appendEdit(home, projects, session, file, id) {
  const cwd = projects[session.project];
  const line = (type, block) => JSON.stringify({
    type, isSidechain: false, sessionId: session.id, cwd, timestamp: new Date().toISOString(), message: { role: type, content: [block] },
  }) + '\n';
  fs.appendFileSync(path.join(home, '.claude', 'projects', encodeProjectPath(cwd), session.id + '.jsonl'),
    line('assistant', { type: 'tool_use', id, name: 'Edit', input: { file_path: file, old_string: 'red', new_string: 'blue' } })
    + line('user', { type: 'tool_result', tool_use_id: id, content: 'The file has been updated.' }));
}

/** Appends a whole turn in which a session has edited these files. how: 'done' or 'interrupted'. todos: its list of tasks (TodoWrite). */
function appendTurn(home, projects, session, files, id, how = 'done', words = 'It is painted.', todos = null) {
  const cwd = projects[session.project];
  const file = path.join(home, '.claude', 'projects', encodeProjectPath(cwd), session.id + '.jsonl');
  const say = (type, content) => fs.appendFileSync(file, JSON.stringify({
    type, isSidechain: false, sessionId: session.id, cwd, timestamp: new Date().toISOString(), message: { role: type, content },
  }) + '\n');
  say('user', 'Paint the gate');
  files.forEach((name, i) => appendEdit(home, projects, session, name, `${id}_${i}`));
  if (todos) {
    say('assistant', [{ type: 'tool_use', id: `${id}_todos`, name: 'TodoWrite', input: { todos } }]);
    say('user', [{ type: 'tool_result', tool_use_id: `${id}_todos`, content: 'Todos have been modified successfully.' }]);
  }
  if (how === 'interrupted') say('user', [{ type: 'text', text: '[Request interrupted by user]' }]);
  else say('assistant', [{ type: 'text', text: words }]);
}

module.exports = { appendTurn, appendEdit, MORE_SESSIONS, RARE_WORD, writeMoreTranscripts, SESSIONS, AGENT, DEEP, LONG_BYTES, makeTranscript, writeTranscripts };
