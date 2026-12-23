'use strict';

// Very large conversations, invented, for huge.js: what a session that works for days leaves behind. Each is
// written in the shape Claude Code writes, a line for each block, the output of a tool twice in its line.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { seededRandom } = require('./data');

const MB = 1024 * 1024;
const WORDS = 'anchor basin buoy canal channel crate current deck dock ferry harbor hull jetty keel lantern mast mooring pier pilot quay rope sail tide wharf'.split(' ');
/** Stands once in the first and once in the last question of each conversation, and nowhere else. */
const RARE = 'zephyrine';

/** What each conversation is for, and its number, which makes its id. */
const KINDS = {
  small: { n: 1, title: 'A small one', bytes: MB },
  big: { n: 2, title: 'Two hundred megabytes', bytes: 200 * MB, outputBytes: 60 * 1024, bigEvery: 60 },
  line: { n: 3, title: 'A line of 20 MB', bytes: MB, longLine: 20 * MB },
  picture: { n: 4, title: 'A picture of 20 MB', bytes: MB, picture: 20 * MB },
  short: { n: 5, title: 'Forty thousand short messages', messages: 40000 },
  agents: { n: 6, title: 'Five hundred agents', bytes: MB, agents: 500 },
  growing: { n: 7, title: 'It grows by a megabyte a second', bytes: 50 * MB, outputBytes: 60 * 1024 },
  half: { n: 8, title: 'Half a line at its end', bytes: MB, half: 5 * MB },
  shorter: { n: 9, title: 'Replaced by a shorter one', bytes: 50 * MB, outputBytes: 60 * 1024 },
};

const hex = (n, length) => n.toString(16).padStart(length, '0');
const sessionId = (kind) => `${hex(0xbe9c0000 + KINDS[kind].n, 8)}-0000-4000-8000-000000000000`;
const uuidOf = (kind, n) => `${hex(0xbe9c0000 + KINDS[kind].n, 8)}-0000-4000-9000-${hex(n, 12)}`;

/** Makes the lines of one conversation. n counts them, so that more can be written later. */
function createWriter(kind, cwd, startMs, { agentId = null } = {}) {
  const { n: seed, outputBytes = 2000 } = KINDS[kind];
  const random = seededRandom(seed * 7919 + (agentId ? parseInt(agentId, 16) : 0));
  const text = (count) => Array.from({ length: count }, () => WORDS[Math.floor(random() * WORDS.length)]).join(' ');
  const id = sessionId(kind);
  let n = 0, turns = 0;
  const line = (type, message, more = {}) => {
    const uuid = agentId ? `${agentId}-${n}` : uuidOf(kind, n);
    const record = {
      parentUuid: n ? 'before' : null, isSidechain: !!agentId, ...(agentId && { agentId }), type, message, uuid,
      timestamp: new Date(startMs + n * 1000).toISOString(), sessionId: id, cwd, version: '2.1.300', gitBranch: 'main', ...more,
    };
    n++;
    return JSON.stringify(record) + '\n';
  };
  const said = (content) => ({
    id: `msg_${id.slice(0, 8)}_${agentId || ''}${turns}`, type: 'message', role: 'assistant', model: 'claude-invented-1', content,
    usage: { input_tokens: 4, output_tokens: 300 + (n % 700), cache_read_input_tokens: 20000 + (n % 100000), cache_creation_input_tokens: 900 },
  });
  const output = (bytes) => {
    const some = Array.from({ length: 50 }, () => `${text(12)}\n`).join('');
    return some.repeat(Math.ceil(bytes / some.length)).slice(0, bytes);
  };
  const typed = (words) => line('user', { role: 'user', content: words });
  const answer = (words) => line('assistant', said([{ type: 'text', text: words }]));

  function call(name, input, content, result) {
    const tool = `toolu_${id.slice(0, 8)}_${agentId || ''}${n}`;
    return line('assistant', said([{ type: 'tool_use', id: tool, name, input }]))
      + line('user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content }] }, { toolUseResult: result });
  }

  return {
    count: () => n,
    question: (words = '') => typed(`Question ${turns} about the ${text(3)} ${words}`.trim()),
    /** A question, two calls with their outputs, an answer. */
    turn({ words = '', large = 0 } = {}) {
      const bytes = large || Math.round(outputBytes * (0.5 + random()) / 2);
      const out = output(bytes), file = `${cwd}/${WORDS[turns % WORDS.length]}.md`;
      const made = this.question(words)
        + call('Bash', { command: `cat ${file}`, description: 'Look at it' }, out, { stdout: out, stderr: '', interrupted: false })
        + call('Edit', { file_path: file, old_string: text(8), new_string: text(9) }, 'The file has been updated.', { filePath: file })
        + answer(`Answer ${turns}. ${text(12)}.\n\n- ${text(8)}\n- \`${text(2)}\`\n\n${text(60)}.`);
      turns++;
      return made;
    },
    short() {
      const made = this.question() + answer(`Answer ${turns}: ${text(8)}.`);
      turns++;
      return made;
    },
    picture(bytes) {
      const data = Buffer.alloc(Math.floor(bytes * 3 / 4), 'invented picture').toString('base64');
      const content = [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data } }];
      return call('Read', { file_path: `${cwd}/quay.png` }, content, { type: 'image', file: { base64: data } });
    },
    agent(agentId) {
      return call('Agent', { description: `Look at ${text(2)}`, subagent_type: 'Explore', prompt: text(20) }, 'Done.', { agentId, status: 'completed' });
    },
    answer,
  };
}

/** Writes the conversation `kind`. Answers { kind, id, title, file, bytes, writer, first, last }: the uuids of the messages with RARE. */
function writeHuge(kind, { home, cwd }, nowMs) {
  const what = KINDS[kind];
  const folder = path.join(home, '.claude', 'projects', encodeProjectPath(cwd));
  const id = sessionId(kind), file = path.join(folder, `${id}.jsonl`);
  fs.mkdirSync(folder, { recursive: true });
  // It ends about now, whatever its length.
  const lines = what.messages || Math.ceil(what.bytes / ((what.outputBytes || 2000) / 3));
  const writer = createWriter(kind, cwd, nowMs - lines * 1000 - 60000);
  const fd = fs.openSync(file, 'w');
  let bytes = 0;
  const write = (text) => { bytes += fs.writeSync(fd, text); };
  let last;
  try {
    write(JSON.stringify({ type: 'ai-title', aiTitle: what.title, sessionId: id }) + '\n');
    write(writer.turn({ words: RARE }));
    if (what.messages) while (writer.count() < what.messages) write(writer.short());
    else for (let i = 1; bytes < what.bytes; i++) write(writer.turn({ large: what.bigEvery && i % what.bigEvery === 0 ? 5 * MB / 2 : 0 }));
    if (what.agents) {
      const dir = path.join(folder, id, 'subagents');
      fs.mkdirSync(dir, { recursive: true });
      for (let i = 0; i < what.agents; i++) {
        const agentId = hex(0xa0000000 + i, 8);
        const own = createWriter(kind, cwd, nowMs - 600000, { agentId });
        fs.writeFileSync(path.join(dir, `agent-${agentId}.jsonl`), Array.from({ length: 10 }, () => own.turn()).join(''));
        fs.writeFileSync(path.join(dir, `agent-${agentId}.meta.json`), JSON.stringify({ agentType: 'Explore', description: `Agent ${i}` }));
        write(writer.agent(agentId));
      }
    }
    if (what.longLine) write(writer.turn({ large: what.longLine / 2 }));
    if (what.picture) write(writer.picture(what.picture / 2));
    last = uuidOf(kind, writer.count());
    write(writer.turn({ words: RARE }));
    if (what.half) write(writer.answer('half '.repeat(what.half / 5)).slice(0, -200));
  } finally { fs.closeSync(fd); }
  return { kind, id, title: what.title, file, bytes, writer, first: uuidOf(kind, 0), last };
}

/** Lets it grow until the answer is called, in steps as Claude Code writes them. */
function grow({ file, writer }, bytesPerSecond, stepMs = 200) {
  let owed = 0;
  const timer = setInterval(() => {
    owed += bytesPerSecond * stepMs / 1000;
    let text = '';
    while (text.length < owed) text += writer.turn();
    owed -= text.length;
    if (text) fs.appendFileSync(file, text);
  }, stepMs);
  return () => clearInterval(timer);
}

module.exports = { MB, RARE, KINDS, writeHuge, grow, sessionId };
