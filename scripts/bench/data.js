'use strict';

// The invented data of a heavy user. planData says what there is, writeData
// writes it. The same options give the same data, so that two runs compare.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
const { CHANGED, RARE } = require('./options');

const MB = 1024 * 1024;
const HOUR_MS = 3600000;
const RARE_WORD = 'quokkaferry';

// Share of the transcripts, and from which size to which. Most sessions are short.
const SIZES = [[0.6, 5e3, 40e3], [0.3, 40e3, 250e3], [0.09, 250e3, 1e6], [0.01, 1e6, 4e6]];
const SUBAGENT_BYTES = [10e3, 60e3];

const WORDS = ('harbor boat crane tide rope buoy ledger crate gull pier anchor signal lantern cargo quay sail map chart '
  + 'mast hull ferry dock warden fog bell chain barrel net captain log manifest').split(' ');

/** A small generator (mulberry32): Math.random cannot be given a seed. */
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const idOf = (kind, n) => {
  const h = crypto.createHash('sha1').update(`${kind} ${n}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

/**
 * transcripts: { id, project, title, bytes, modifiedMs, role, rare }. role says what the run does with one:
 * 'session' is started, 'changed' gets more lines, 'big' is shown as a message history. These are the newest,
 * because the list folds away the older ones.
 */
function planData(options, nowMs) {
  const random = seededRandom(20260131);
  const between = (low, high) => Math.round(low + random() * (high - low));
  const words = (count) => Array.from({ length: count }, () => WORDS[Math.floor(random() * WORDS.length)]).join(' ');
  const roles = [
    ...Array(options.sessions).fill('session'), ...Array(CHANGED).fill('changed'), ...Array(options.big).fill('big'),
  ];
  const transcripts = Array.from({ length: options.transcripts }, (_, n) => {
    const role = roles[n] || null;
    let pick = random();
    const [, low, high] = SIZES.find(([share]) => (pick -= share) < 0) || SIZES[0];
    const size = between(low, high);
    return {
      id: idOf('session', n), project: !role && n < options.oneFolder ? 0 : n % options.projects, role, // oneFolder: that many of them lie in one folder
      title: `${role || 'task'} ${n} ${words(5)}`,
      bytes: role === 'big' ? options.bigMb * MB : role ? between(40e3, 250e3) : size,
      // Two months, more of them recent than old.
      modifiedMs: role ? nowMs - 60000 * (n + 5) : nowMs - Math.round(2 * HOUR_MS + random() ** 2 * 60 * 24 * HOUR_MS),
      rare: n >= roles.length && n < roles.length + RARE,
    };
  });
  // Several per session, as when a session sends out a few at once.
  const subagents = Array.from({ length: options.subagents }, (_, n) => {
    const parent = transcripts[Math.floor(n / 4) % transcripts.length];
    return {
      id: parent.id, agentId: idOf('agent', n).replaceAll('-', '').slice(0, 16), project: parent.project,
      title: `Look up the ${words(2)}`, bytes: between(...SUBAGENT_BYTES), modifiedMs: parent.modifiedMs,
    };
  });
  const memories = Array.from({ length: options.memories }, (_, n) => (
    { project: n % options.projects, name: `note-${n}.md`, text: `# Note ${n}\n\n${words(300)}\n` }));
  return { transcripts, subagents, memories };
}

/**
 * The text of a transcript in pieces: question, answer, tool call with its result, and the token counts that the
 * Tokens view adds up. From `bytes` on it ends with the turn it is in. Its last record is as old as the file.
 */
function* transcriptChunks({ id, agentId, title, bytes, modifiedMs, rare }, cwd) {
  const random = seededRandom(parseInt((agentId || id).slice(0, 8), 16));
  const text = (count) => Array.from({ length: count }, () => WORDS[Math.floor(random() * WORDS.length)]).join(' ');
  // Reused in every turn: making new words for 60 MB would take longer than the measurement.
  const result = `${text(20)}\n`.repeat(24);
  const answer = `${text(12)}.\n\n- ${text(8)}\n- \`${text(2)}\`\n\n${text(60)}.`;
  const line = (n, type, message, secondsBefore = 0) => JSON.stringify({
    parentUuid: n ? idOf(id, n - 1) : null, isSidechain: !!agentId, ...(agentId && { agentId }), type, uuid: idOf(id, n), sessionId: id,
    cwd, version: '2.1.0', gitBranch: 'main', timestamp: new Date(modifiedMs - secondsBefore * 1000).toISOString(), message,
  }) + '\n';
  const usage = (n) => ({
    input_tokens: 4 + (n % 9), output_tokens: 300 + (n % 700), cache_read_input_tokens: 20000 + n * 10, cache_creation_input_tokens: 900,
  });
  const said = (n, content) => ({ id: `msg_${agentId || id}_${n}`, type: 'message', role: 'assistant', model: 'claude-invented-1', content, usage: usage(n) });

  const turn = (n, seconds, last) => {
    const tool = `toolu_${agentId || id}_${n}`;
    const question = n === 0 ? `${title}${rare ? ` ${RARE_WORD}` : ''}` : `Question ${n} about the ${WORDS[n % WORDS.length]}`;
    return line(n, 'user', { role: 'user', content: question }, seconds + 3)
      + line(n + 1, 'assistant', said(n + 1, [{ type: 'tool_use', id: tool, name: 'Read', input: { file_path: `${cwd}/${WORDS[n % WORDS.length]}.md` } }]), seconds + 2)
      + line(n + 2, 'user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: result }] }, seconds + 1)
      + line(n + 3, 'assistant', said(n + 3, [{ type: 'text', text: `Answer ${n}. ${answer}${last ? ' The end.' : ''}` }]), seconds);
  };
  // Sizes are known before the first turn, so that the times can count down to the end.
  const turns = Math.max(1, Math.ceil(bytes / turn(0, 1e6, false).length));
  for (let i = 0; i < turns; i++) yield turn(i * 4, (turns - 1 - i) * 10, i === turns - 1);
}

function writeTranscript(file, transcript, cwd) {
  const fd = fs.openSync(file, 'w');
  try {
    let some = [], length = 0;
    for (const chunk of transcriptChunks(transcript, cwd)) {
      some.push(chunk);
      length += chunk.length;
      if (length > MB) { fs.writeSync(fd, some.join('')); some = []; length = 0; }
    }
    if (length) fs.writeSync(fd, some.join(''));
  } finally { fs.closeSync(fd); }
  const time = new Date(transcript.modifiedMs);
  fs.utimesSync(file, time, time);
}

/** Writes it all below home and work. Answers the plan, each transcript with its file, and the bytes written. */
function writeData(options, { home, work }, nowMs) {
  const plan = planData(options, nowMs);
  const cwds = Array.from({ length: options.projects }, (_, n) => path.join(work, `project-${String(n + 1).padStart(2, '0')}`));
  const folders = cwds.map((cwd) => path.join(home, '.claude', 'projects', encodeProjectPath(cwd)));
  cwds.forEach((cwd, n) => {
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(cwd, 'README.md'), `# Project ${n + 1}\n\nInvented.\n`);
    fs.mkdirSync(path.join(folders[n], 'memory'), { recursive: true });
  });
  let bytes = 0;
  const write = (file, transcript) => {
    writeTranscript(file, transcript, cwds[transcript.project]);
    bytes += fs.statSync(file).size;
  };
  for (const agent of plan.subagents) {
    const dir = path.join(folders[agent.project], agent.id, 'subagents');
    fs.mkdirSync(dir, { recursive: true });
    write(path.join(dir, `agent-${agent.agentId}.jsonl`), agent);
    fs.writeFileSync(path.join(dir, `agent-${agent.agentId}.meta.json`), JSON.stringify({ agentType: 'Explore', description: agent.title, toolUseId: 'toolu_none' }));
  }
  for (const t of plan.transcripts) {
    t.cwd = cwds[t.project];
    t.file = path.join(folders[t.project], t.id + '.jsonl');
    write(t.file, t);
  }
  for (const m of plan.memories) fs.writeFileSync(path.join(folders[m.project], 'memory', m.name), m.text);
  return { ...plan, bytes };
}

/** What a session that goes on writes: a question, an answer, and the new title that shows in its row. */
function moreLines(transcript, title, nowMs) {
  const line = (record) => JSON.stringify({ sessionId: transcript.id, cwd: transcript.cwd, timestamp: new Date(nowMs).toISOString(), ...record }) + '\n';
  return line({ type: 'user', message: { role: 'user', content: 'One more thing' } })
    + line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] } })
    + line({ type: 'ai-title', aiTitle: title });
}

module.exports = { RARE_WORD, seededRandom, planData, transcriptChunks, writeData, moreLines };
