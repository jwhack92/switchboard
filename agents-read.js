'use strict';
// agents-read.js: what the agents of a session do, out of their transcripts.
//
// There can be hundreds, and large ones. For the list only the beginning of each
// is read (when it started, what it was told) and its end (the last thing it
// did, its answer). How one ended, and which run a workflow belongs to, stands
// in the transcript of whoever started it: that of the session is read whole,
// once, and then only what is new. That of another agent is read whole only
// when an agent is there that the session did not start itself.
//
// Runs in workers/agents-page.js, never on the main thread, and so without waiting for each piece: for 500
// agents that takes a fifth of the time. A transcript is text
// from anywhere: what is taken out of it is one line of text and not endless.

const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { filesOf } = require('./session-agents');
const { noticesOf } = require('./session-work');
const { metaOf, readScript, HEAD_BYTES: SCRIPT_BYTES } = require('./workflow-script');

const HEAD_BYTES = 8 * 1024;
const HEAD_MOST = 512 * 1024;          // a first message can bring whole files along
const TAIL_BYTES = 32 * 1024;
const TAIL_MOST = 2 * 1024 * 1024;     // and the last result can be one
const META_MOST = 64 * 1024;
const CHUNK_BYTES = 1024 * 1024;
const TEXT_MOST = 1024 * 1024;         // of a task or an answer that is shown whole
const FOUND_IN_MOST = 64 * 1024;       // of an answer, for the search
const PARENTS_MOST = 64 * 1024 * 1024; // read of other agents, to find who started one
const QUICK_MOST = 4 * 1024 * 1024;     // of it before the list is shown
const LINE_MOST = 160;
const RECORD_MOST = 32 * 1024 * 1024;  // of a workflow that ended
const LOGS_MOST = 200;
const PHASES_MOST = 100;
const PHASE_MOST = 60;                 // of the name of a phase

const isText = (value) => typeof value === 'string' && value.trim() !== '';
const isRecord = (value) => !!value && typeof value === 'object';
const textOf = (value) => (typeof value === 'string' ? value : '');

/** One line of at most `most` characters, without what could turn the text around. */
function oneLine(text, most = LINE_MOST) {
  const line = String(text).slice(0, 4 * most).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return line.length > most ? line.slice(0, most - 1) + '\u2026' : line;
}

// --- One agent ---

const blocksOf = (entry) => {
  const content = entry?.message?.content;
  if (typeof content === 'string') return [{ type: 'text', text: content }];
  return Array.isArray(content) ? content.filter(isRecord) : [];
};
const wordsOf = (entry) => blocksOf(entry).filter((b) => b.type === 'text' && isText(b.text)).map((b) => b.text.trim()).join('\n\n');

const fileName = (file) => textOf(file).split(/[\\/]/).pop();
// What a command is for, in Claude's words, says more than the command.
const commandOf = (i) => (isText(i.description) ? ['', i.description] : ['Runs', i.command]);
const DOINGS = {
  Read: (i) => ['Reads', fileName(i.file_path)],
  Edit: (i) => ['Edits', fileName(i.file_path)],
  MultiEdit: (i) => ['Edits', fileName(i.file_path)],
  Write: (i) => ['Writes', fileName(i.file_path)],
  NotebookEdit: (i) => ['Edits', fileName(i.notebook_path)],
  Bash: commandOf,
  PowerShell: commandOf,
  Grep: (i) => ['Searches for', i.pattern],
  Glob: (i) => ['Looks for', i.pattern],
  WebFetch: (i) => ['Fetches', i.url],
  WebSearch: (i) => ['Searches the web for', i.query],
  Agent: (i) => ['Starts the agent', i.description],
  Task: (i) => ['Starts the agent', i.description],
  Skill: (i) => ['Uses the skill', i.skill],
};

/** A tool call in one line: "Reads db.js", "Run the tests", or "Runs npm test" when nothing is said about it. */
function doingOf({ name, input }) {
  const said = Object.hasOwn(DOINGS, name) && isRecord(input) ? DOINGS[name](input) : null;
  if (said && isText(said[1])) return oneLine(said.join(' '));
  return oneLine(`Uses ${textOf(name).replace(/^mcp__/, '').replace(/__/g, ' ') || 'a tool'}`);
}

/** The tokens of one answer of the model, all of them: what Claude Code gives as the size of an agent. */
function tokensOf(usage) {
  if (!isRecord(usage)) return 0;
  return ['input_tokens', 'cache_creation_input_tokens', 'cache_read_input_tokens', 'output_tokens']
    .reduce((sum, name) => sum + (Number.isFinite(usage[name]) && usage[name] > 0 ? usage[name] : 0), 0);
}

const ANSWERED = new Set(['end_turn', 'stop_sequence', 'max_tokens', 'refusal']);

/**
 * The end of a conversation, from its last entries, the newest first. next() gives one, or null.
 * { lastMs, model, tokens, did, answer, end }, or null when there was no message of the model.
 *   end   'answered', 'said' (text, but not whether more comes), 'error', 'interrupted', 'works'
 */
function endOf(next) {
  const found = { lastMs: 0, model: '', tokens: 0, did: '', answer: '', end: '' };
  for (let entry = next(); entry; entry = next()) {
    found.lastMs ||= Date.parse(entry.timestamp) || 0;
    if (entry.type === 'user' && !found.end && !entry.isMeta) {
      found.end = /^\[Request interrupted/.test(wordsOf(entry)) ? 'interrupted' : 'works';
    }
    if (entry.type !== 'assistant') continue;
    const call = blocksOf(entry).findLast((block) => block.type === 'tool_use');
    const words = wordsOf(entry);
    if (!call && !words) continue; // it thinks
    // The agents of a workflow can hand their answer to a tool.
    const handed = call?.name === 'StructuredOutput' && isRecord(call.input) ? JSON.stringify(call.input, null, 2) : '';
    if (entry.isApiErrorMessage === true && !found.end) found.end = 'error';
    else if (!found.end || handed) found.end = call && !handed ? 'works' : handed || ANSWERED.has(entry.message.stop_reason) ? 'answered' : 'said';
    // Text in front of a call that is written already is no answer.
    if (!call && ['answered', 'said', 'error'].includes(found.end)) found.answer = words;
    if (handed) found.answer = handed;
    found.did = call && !handed ? doingOf(call) : oneLine(found.answer || words);
    if (entry.message.model !== '<synthetic>') found.model = oneLine(textOf(entry.message.model), 60);
    found.tokens = tokensOf(entry.message.usage);
    return found;
  }
  return found.lastMs ? found : null;
}

/** The whole lines in a piece of a file as entries, the newest first. cut: the piece begins inside a line. */
function* entriesBack(piece, cut) {
  for (let end = piece.length; end > 0;) {
    const nl = piece.lastIndexOf(0x0A, end - 1);
    if (nl === -1 && cut) return;
    if (end - nl > 1) {
      let entry = null;
      try { entry = JSON.parse(piece.toString('utf8', nl + 1, end)); } catch {} // it is being written
      if (isRecord(entry)) yield entry;
    }
    end = nl;
  }
}

/** A link could lead anywhere on the computer, and reading a pipe never ends. Otherwise as if it were not there. */
function mustBeFile(stat) {
  if (!stat.isFile()) throw Object.assign(new Error('Not a file'), { code: 'ENOENT' });
  return stat;
}

/** What use(file) answers; file is only open for that long. */
function withFile(name, use) {
  mustBeFile(fs.lstatSync(name));
  const file = fs.openSync(name, 'r');
  try { return use(file); } finally { fs.closeSync(file); }
}

const breathe = () => new Promise(setImmediate);

function pieceOf(file, from, length) {
  const buffer = Buffer.allocUnsafe(length);
  let got = 0;
  while (got < length) {
    const bytesRead = fs.readSync(file, buffer, got, length - got, from + got);
    if (!bytesRead) break;
    got += bytesRead;
  }
  return buffer.subarray(0, got);
}

/** The end as endOf() gives it, from no more of the file than it takes. */
function readEnd(file, size) {
  for (let length = TAIL_BYTES; ; length *= 8) {
    const from = Math.max(0, size - length);
    const entries = entriesBack(pieceOf(file, from, size - from), from > 0);
    const end = endOf(() => entries.next().value || null);
    if (end?.did || from === 0 || length >= TAIL_MOST) return end;
  }
}

// Claude Code puts the last words of the user before the task of a workflow's agent, with the time they were typed.
const USERS_WORDS = '[Workflow harness \u2014 user request]';

/** The first message to the agent, or null. */
function readFirst(file, size) {
  for (let length = HEAD_BYTES; ; length *= 8) {
    const piece = pieceOf(file, 0, Math.min(length, size));
    let from = 0;
    for (let nl = piece.indexOf(0x0A); nl !== -1; nl = piece.indexOf(0x0A, from)) {
      let entry = null;
      try { entry = JSON.parse(piece.toString('utf8', from, nl)); } catch {}
      const words = entry?.type === 'user' ? wordsOf(entry) : '';
      if (words && !words.startsWith(USERS_WORDS)) return entry;
      from = nl + 1;
    }
    if (length >= size || length >= HEAD_MOST) return null;
  }
}

function readMeta(name) {
  try {
    if (mustBeFile(fs.lstatSync(name)).size > META_MOST) return null;
    const meta = JSON.parse(fs.readFileSync(name, 'utf8'));
    return isRecord(meta) ? meta : null;
  } catch { return null; }
}

/** What stands in the files of one agent. before: what was read of it earlier. */
function readAgent({ key, agentId, run, file: name, metaFile }, before) {
  return withFile(name, (file) => {
    const stat = fs.fstatSync(file);
    // Another conversation under the same name: nothing of the old one counts.
    if (before && (stat.size < before.size || stat.ino !== before.ino)) before = undefined;
    if (before && before.size === stat.size && before.named) return before;
    const meta = before?.named ? null : readMeta(metaFile);
    const first = before?.startedMs ? null : readFirst(file, stat.size);
    const end = readEnd(file, stat.size);
    const task = first ? oneLine(wordsOf(first), 80) : '';
    return {
      ...(before || { key, agentId, run }),
      ...(first || !before ? { startedMs: Date.parse(first?.timestamp) || 0, task } : {}),
      ...(meta || !before ? {
        named: !!meta, name: oneLine(textOf(meta?.description), 100), type: oneLine(textOf(meta?.agentType), 60),
        phase: oneLine(textOf(meta?.workflowPhase), PHASE_MOST), toolUseId: textOf(meta?.toolUseId),
      } : {}),
      size: stat.size, ino: stat.ino, birthMs: stat.birthtimeMs || stat.mtimeMs,
      lastMs: end?.lastMs || stat.mtimeMs, model: end?.model || before?.model || '', tokens: end?.tokens || before?.tokens || 0,
      did: end?.did || '', answer: (end?.answer || '').slice(0, FOUND_IN_MOST), end: end?.end || '',
    };
  });
}

/** { task, answer } of one conversation, whole as far as TEXT_MOST goes. */
function readTexts(name) {
  return withFile(name, (file) => {
    const { size } = fs.fstatSync(file);
    const first = readFirst(file, size);
    const end = readEnd(file, size);
    return { task: first ? wordsOf(first).slice(0, TEXT_MOST) : '', answer: (end?.answer || '').slice(0, TEXT_MOST) };
  });
}

/**
 * What was written to a conversation from the byte `from` on: { entries, end, more }. from null: nothing
 * but `end`, the byte behind its last whole line. { again: true }: it is not the file it was.
 */
function readMore(name, from) {
  return withFile(name, (file) => {
    const { size } = fs.fstatSync(file);
    if (from === null) {
      for (let at = size; at > 0;) {
        const start = Math.max(0, at - CHUNK_BYTES);
        const nl = (pieceOf(file, start, at - start)).lastIndexOf(0x0A);
        if (nl !== -1) return { entries: [], end: start + nl + 1, more: false };
        at = start;
      }
      return { entries: [], end: 0, more: false };
    }
    if (size < from) return { again: true };
    for (let length = CHUNK_BYTES; ; length *= 4) {
      const piece = pieceOf(file, from, Math.min(length, size - from));
      const nl = piece.lastIndexOf(0x0A);
      if (nl === -1 && from + piece.length < size) continue; // one line that is longer
      const entries = [...entriesBack(piece.subarray(0, nl + 1), false)].reverse();
      for (const entry of entries) for (const holder of [entry, entry.message]) if (Array.isArray(holder?.content)) holder.content = holder.content.filter(isRecord);
      return { entries, end: from + nl + 1, more: from + piece.length < size };
    }
  });
}

// --- Who started them, and how they ended ---

const RESULT = Buffer.from('"tool_use_id":"');
const TELLS = ['"name":"Agent"', '"name":"Task"', '"name":"Workflow"', '"resumedAgentId":"', '"task_id":"', '<task-notification>']
  .map((text) => Buffer.from(text));
const STARTS = new Set(['Agent', 'Task', 'Workflow']);
const GOES_ON = new Set(['running', 'pending', 'async_launched']);
// Maps: a transcript can say 'constructor', and a function cannot be sent to main.
const ENDS = new Map([['completed', 'done'], ['failed', 'failed']]); // any other word: stopped
const JOURNAL = new Map([['started', 'running'], ['result', 'done'], ['failed', 'failed']]);
/** An answer of the user, not a fault of the agent. */
const REFUSED = /^(?:The user doesn't want to|\[Request interrupted)/;

/** The name in the script of a workflow, which begins with `export const meta = { name: '...'`. */
function workflowName(input) {
  if (isText(input.name)) return oneLine(input.name, 80);
  const named = /\bname\s*:\s*(['"`])([^'"`\n]{1,200})\1/.exec(textOf(input.script).slice(0, 4000));
  return named ? oneLine(named[2], 80) : '';
}

/**
 * Reads one transcript for what it says of agents, from where it stopped.
 *   calls    id of a call -> { ms, name, type }
 *   ends     id of an agent or of a call -> { status: 'done' | 'failed' | 'stopped' | 'running', ms, tokens }
 *   agents   id of an agent -> id of its call
 *   runs     id of a workflow -> its name
 *   scripts  id of a workflow -> { ms: when it was started, script: the start of it, scriptPath }, as far as they are there
 *   again    id of an agent -> when it was given more to do
 */
function createStartsReader(name) {
  const calls = new Map(), ends = new Map(), agents = new Map(), runs = new Map(), scripts = new Map(), again = new Map();
  const open = new Set(); // calls without a result
  let offset = 0, held = [];

  function onLine(line) {
    let wanted = TELLS.some((tell) => line.includes(tell));
    if (!wanted && open.size && line.includes(RESULT)) wanted = [...open].some((id) => line.includes(id));
    if (!wanted) return;
    let entry;
    try { entry = JSON.parse(line.toString('utf8')); } catch { return; }
    if (!isRecord(entry)) return;
    const ms = Date.parse(entry.timestamp) || 0;
    const end = (id, status, tokens) => {
      // A notice taken from the queue is written again, with the time of then.
      if (!isText(id) || (ms && ms < ends.get(id)?.ms)) return;
      ends.set(id, { status: GOES_ON.has(status) ? 'running' : ENDS.get(status) || 'stopped', ms, tokens: Number.isFinite(tokens) ? tokens : 0 });
    };
    for (const [task, status] of noticesOf(entry)) end(task, status);
    const said = isRecord(entry.toolUseResult) ? entry.toolUseResult : {};
    for (const block of blocksOf(entry)) {
      if (entry.type === 'assistant' && block.type === 'tool_use' && STARTS.has(block.name) && isText(block.id) && isRecord(block.input)) {
        const isRun = block.name === 'Workflow';
        calls.set(block.id, {
          ms, name: isRun ? workflowName(block.input) : oneLine(textOf(block.input.description), 100), type: oneLine(textOf(block.input.subagent_type), 60),
          ...(isRun && { script: textOf(block.input.script).slice(0, SCRIPT_BYTES), scriptPath: textOf(block.input.scriptPath) }),
        });
        open.add(block.id);
      } else if (entry.type === 'user' && block.type === 'tool_result' && isText(block.tool_use_id)) {
        const id = block.tool_use_id;
        if (isText(said.resumedAgentId)) { end(said.resumedAgentId, 'running'); again.set(said.resumedAgentId, ms); }
        else if (isText(said.task?.task_id)) end(said.task.task_id, said.task.status);
        else if (isText(said.task_id) && /^Successfully stopped/.test(said.message)) end(said.task_id, 'stopped');
        if (!open.delete(id)) continue;
        if (isText(said.agentId)) agents.set(said.agentId, id);
        if (isText(said.runId)) {
          const { name, script = '', scriptPath = '' } = calls.get(id);
          runs.set(said.runId, name || oneLine(textOf(said.workflowName), 80));
          scripts.set(said.runId, { ms: calls.get(id).ms, script, scriptPath: scriptPath || textOf(said.scriptPath) });
        }
        const words = typeof block.content === 'string' ? block.content : wordsOf({ message: block });
        const status = said.status || (block.is_error !== true ? 'completed' : REFUSED.test(words) ? 'stopped' : 'failed');
        end(id, status, said.totalTokens);
        end(said.agentId, status, said.totalTokens);
      }
    }
  }

  /** Reads on. until(): asked between two pieces; true when there is no time now. Answers whether it got to the end. */
  async function read(until = () => false) {
    let file;
    try { file = fs.openSync(name, 'r'); } catch (err) {
      if (err.code === 'ENOENT') return true;
      throw err;
    }
    try {
      const { size } = fs.fstatSync(file);
      const at = offset + held.reduce((sum, piece) => sum + piece.length, 0);
      if (size < at) { offset = 0; held = []; } // written anew: what was said stays said
      for (let from = size < at ? 0 : at; from < size;) {
        if (until()) return false;
        await breathe();
        const piece = pieceOf(file, from, Math.min(CHUNK_BYTES, size - from));
        if (!piece.length) break;
        from += piece.length;
        let start = 0;
        for (let nl = piece.indexOf(0x0A); nl !== -1; nl = piece.indexOf(0x0A, start)) {
          const last = piece.subarray(start, nl);
          onLine(held.length ? Buffer.concat([...held, last]) : last);
          held = [];
          start = nl + 1;
          offset = from - piece.length + start;
        }
        if (start < piece.length) held.push(piece.subarray(start));
      }
      return true;
    } finally {
      fs.closeSync(file);
    }
  }

  return { calls, ends, agents, runs, scripts, again, read };
}

/** agent id -> 'running' | 'done' | 'failed' in the journal of a workflow. The rest of a line that is being written is left out. */
function readJournal(text) {
  const byKey = new Map(), states = new Map();
  for (const line of text.split('\n')) {
    let entry;
    try { entry = JSON.parse(line); } catch { continue; }
    if (!isRecord(entry) || !isText(entry.key)) continue;
    if (entry.type === 'started' && isText(entry.agentId)) byKey.set(entry.key, entry.agentId);
    const id = isText(entry.agentId) ? entry.agentId : byKey.get(entry.key);
    const state = JOURNAL.get(entry.type);
    if (id && state) states.set(id, state);
  }
  return states;
}

// --- What a workflow is for, and how it ended ---

const inLine = (value, most) => oneLine(textOf(value), most);
/** One paragraph of a script or a record. phases: [{ title, detail }] of any shape. */
const aboutOf = ({ description, phases }) => ({
  description: inLine(description, 2000),
  phases: (Array.isArray(phases) ? phases : []).filter((phase) => isRecord(phase) && isText(phase.title)).slice(0, PHASES_MOST)
    .map((phase) => ({ title: inLine(phase.title, PHASE_MOST), detail: inLine(phase.detail, 500) })),
});

const shortened = (text) => (text.length > TEXT_MOST ? text.slice(0, TEXT_MOST) + '\n\u2026' : text);
function resultOf(value) {
  if (value === undefined || value === null) return '';
  return shortened(typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}

/** Without the places inside Claude Code: those in the script stay. */
function errorOf(value) {
  const text = isRecord(value) && isText(value.message) ? value.message : resultOf(value);
  return text.split('\n').filter((line) => !/^\s+at .*(?:~BUN|native|unknown)/.test(line)).join('\n').trim();
}

/** The record that Claude Code writes when a workflow ends, or null. */
function readRecord(name) {
  try {
    if (mustBeFile(fs.lstatSync(name)).size > RECORD_MOST) return null;
    const record = JSON.parse(fs.readFileSync(name, 'utf8'));
    return isRecord(record) ? record : null; // it can be in the middle of being written
  } catch { return null; }
}

/** What the page shows of a workflow that has ended. */
function endedOf(record) {
  const status = ENDS.get(record.status) || 'stopped';
  const number = (value) => (Number.isFinite(value) && value > 0 ? value : 0);
  const said = aboutOf({ description: record.summary, phases: record.phases });
  const meta = aboutOf(metaOf(record.script));
  const error = errorOf(record.error);
  return {
    name: inLine(record.workflowName, 80), description: said.description || meta.description, phases: said.phases.length ? said.phases : meta.phases,
    logs: (Array.isArray(record.logs) ? record.logs : []).slice(-LOGS_MOST).map((line) => inLine(line, 500)).filter(Boolean),
    result: resultOf(record.result),
    error: status === 'stopped' && error === 'Error: Workflow aborted' ? '' : error, // the state says it
    status, startedMs: number(record.startTime), tookMs: number(record.durationMs), tokens: number(record.totalTokens),
  };
}

// --- All of a session ---

/** How long the page waits for its list; for how long the rest is read before what is written meanwhile has its turn, and before a question has. */
const LIST_MS = 1500;
const PART_MS = 500;
const BUSY_MS = 20;

/**
 * dir: the session's transcript without .jsonl. send({ agents, gone, runs, isPart }): what is new or different, once it was opened;
 * gone: the keys of those whose file is no longer there. isPart: there are more, which were not read yet.
 * An agent goes out as facts: see factsOf(). runs: { id: { name, ended } }.
 */
function createAgentsOf({ dir, send, now = Date.now }) {
  const main = createStartsReader(dir + '.jsonl');
  const known = new Map();   // key -> { place, read }
  const rest = new Map();    // key -> the place of one that is not read yet: a session can have thousands
  const others = new Map();  // key of an agent -> what its transcript says of agents it started itself
  const journals = new Map(); // run -> { states, ended, recordMs }
  const sent = new Map();    // key -> the facts as text
  let sentRuns = '';
  let othersRead = 0;
  let busy = Promise.resolve();
  let opened = false, closed = false;

  /** Where the conversations are, each once: the same agent can lie among those of a workflow and beside them. The one written last counts. */
  async function placesNow() {
    const places = await filesOf(dir);
    const beside = new Map(places.filter(({ run }) => !run).map((place) => [place.agentId, place]));
    const twice = new Map(); // agent id -> its places
    for (const place of places) {
      const other = place.run && beside.get(place.agentId);
      if (other) twice.set(place.agentId, [...(twice.get(place.agentId) || [other]), place]);
    }
    const old = new Set();
    for (const same of twice.values()) {
      const written = await Promise.all(same.map(({ file }) => fsp.stat(file).then(({ mtimeMs }) => mtimeMs, () => 0)));
      const last = written.lastIndexOf(Math.max(...written)); // that of the workflow, if they are the same
      same.forEach((place, i) => { if (i !== last) old.add(place); });
    }
    for (const { key } of old) { known.delete(key); rest.delete(key); }
    return places.filter((place) => !old.has(place));
  }

  function readOne(place) {
    const { key } = place;
    try { known.set(key, { place, read: readAgent(place, known.get(key)?.read) }); } catch (err) {
      if (err.code === 'ENOENT') known.delete(key); // else: its next change tells
    }
  }

  async function readRuns(only) {
    const runs = new Set([...known.values()].map(({ place }) => place.run).filter((run) => run && (!only || only.has(run))));
    for (const run of runs) {
      const file = path.join(dir, 'subagents', 'workflows', run, 'journal.jsonl');
      let states = new Map(), writtenMs = 0;
      try {
        const { mtimeMs } = mustBeFile(await fsp.lstat(file));
        states = readJournal(await fsp.readFile(file, 'utf8'));
        writtenMs = mtimeMs;
      } catch {} // gone, or not to be read: the record can still say that it ended
      // Written when it completes, fails or is stopped. A resume writes to the journal again.
      const record = await fsp.stat(path.join(dir, 'workflows', `${run}.json`)).catch(() => null);
      journals.set(run, { states, ended: !!record && record.mtimeMs >= writtenMs, recordMs: record?.mtimeMs || 0 });
    }
  }

  /** isLate: when it is time to stop. What was read is no longer in `rest`. */
  async function readSome(places, isLate = () => false) {
    let since = performance.now();
    for (const place of places) {
      if (closed || isLate()) return;
      readOne(place);
      rest.delete(place.key);
      if (performance.now() - since < BUSY_MS) continue;
      await breathe(); // a question may wait
      since = performance.now();
    }
  }

  /** Those of the workflow that was written to last come first. */
  async function newestFirst(places) {
    const folders = new Map(places.map(({ file }) => [path.dirname(file), 0]));
    await Promise.all([...folders.keys()].map(async (folder) => folders.set(folder, await fsp.stat(folder).then(({ mtimeMs }) => mtimeMs, () => 0))));
    return places.sort((a, b) => folders.get(path.dirname(b.file)) - folders.get(path.dirname(a.file)));
  }

  /** Who started it: null for the session, the key of an agent, or undefined while nobody knows. */
  function parentOf({ key, agentId, toolUseId, run }) {
    if (run || main.calls.has(toolUseId) || main.agents.has(agentId)) return null;
    for (const [other, reader] of others) if (other !== key && (reader.calls.has(toolUseId) || reader.agents.has(agentId))) return other;
    return undefined;
  }

  /** The transcripts of the agents that ran when one began whose start the session does not name. quick: the small ones only. */
  async function readOthers(quick = false) {
    const lost = [...known.values()].map(({ read }) => read).filter((read) => read.toolUseId && parentOf(read) === undefined);
    const wanted = [...known.values()].filter(({ place, read }) => !others.has(place.key)
      && lost.some((one) => one.key !== place.key && read.startedMs <= one.startedMs && read.lastMs + 5000 >= one.startedMs));
    for (const { place, read } of wanted.sort((a, b) => a.read.size - b.read.size)) {
      if (closed || othersRead + read.size > (quick ? QUICK_MOST : PARENTS_MOST)) return;
      if (!lost.some((one) => parentOf(one) === undefined)) return;
      othersRead += read.size;
      const reader = createStartsReader(place.file);
      try { await reader.read(); } catch { continue; }
      others.set(place.key, reader);
    }
  }

  function factsOf(read) {
    const parent = parentOf(read);
    const reader = parent ? others.get(parent) : main;
    const call = reader.calls.get(read.toolUseId) || reader.calls.get(reader.agents.get(read.agentId));
    const journal = read.run && journals.get(read.run)?.states.get(read.agentId);
    const ended = journal ? { status: journal, ms: null, tokens: 0 } : reader.ends.get(read.agentId) || reader.ends.get(read.toolUseId) || null;
    const { key, agentId, run, phase, toolUseId, model, did, lastMs } = read;
    return {
      key, agentId, run, phase, toolUseId, model, did, lastMs,
      // Given more to do after its answer, and not begun with it.
      end: ended?.status === 'running' && ended.ms >= lastMs ? 'works' : read.end,
      name: read.name || call?.name || read.task, type: read.type || call?.type || '',
      // How long it takes counts from when it was given more to do, not with the pause before.
      startedMs: Math.max(read.startedMs || read.birthMs, reader.again.get(read.agentId) || 0), tokens: ended?.tokens || read.tokens,
      ended: ended && ended.status !== 'running' ? { status: ended.status, ms: ended.ms } : null,
      parent: parent || null,
    };
  }

  function runsNow() {
    const runs = {};
    for (const run of new Set([...known.values()].map(({ place }) => place.run).filter(Boolean))) {
      runs[run] = { name: main.runs.get(run) || '', ended: !!journals.get(run)?.ended };
    }
    return runs;
  }

  /** What is different from what was sent last. */
  function news() {
    const agents = [];
    for (const [key, { read }] of known) {
      const facts = factsOf(read), text = JSON.stringify(facts);
      if (sent.get(key) === text) continue;
      sent.set(key, text);
      agents.push(facts);
    }
    const gone = [...sent.keys()].filter((key) => !known.has(key));
    for (const key of gone) sent.delete(key);
    // With when each record was written: one can be read while Claude Code still writes it.
    const runs = runsNow(), text = JSON.stringify([runs, [...journals].map(([run, { recordMs }]) => [run, recordMs])]);
    const newRuns = text === sentRuns ? null : runs;
    sentRuns = text;
    return { agents, gone, runs: newRuns };
  }

  let saidPart = false;
  function tell() {
    const { agents, gone, runs } = news(), isPart = rest.size > 0;
    if (closed || !(agents.length || gone.length || runs || isPart !== saidPart)) return;
    send({ agents, gone, runs, ...(isPart !== saidPart && { isPart }) });
    saidPart = isPart;
  }

  /** One after the other. What fails does not stop what comes after it. */
  function inTurn(work) {
    const done = busy.then(() => (closed ? undefined : work()));
    busy = done.catch(() => {});
    return done;
  }

  /** A part of the rest. What was written meanwhile is read before the next one. */
  const readRest = () => inTurn(async () => {
    const until = now() + PART_MS, had = new Set(journals.keys());
    let read = 0; // one at least, or it would never end
    await breathe();
    await readSome([...rest.values()], () => read++ > 0 && now() >= until);
    await readRuns(new Set([...known.values()].map(({ place }) => place.run).filter((run) => run && !had.has(run))));
    if (!rest.size) await readOthers();
    tell();
  }).then(() => (rest.size && !closed ? readRest() : undefined));

  let reading = Promise.resolve();
  /**
   * What can be read in a moment; the rest is sent. Again: from the start of the list.
   *   forMs   how long the transcript of the session is read, listMs its agents
   *   run     only the agents of this workflow are waited for, and all of them
   *   task    the id of an agent that is read first
   */
  const open = (forMs = 100, { run = null, task = null, listMs = LIST_MS } = {}) => inTurn(async () => {
    const began = now();
    const places = await newestFirst(await placesNow());
    const asked = task ? places.findIndex((place) => place.agentId === task) : -1;
    if (asked > 0) places.unshift(...places.splice(asked, 1));
    const there = new Set(places.map((place) => place.key));
    for (const key of known.keys()) if (!there.has(key)) known.delete(key);
    const wasReading = rest.size > 0;
    rest.clear();
    for (const place of places) rest.set(place.key, place);
    const mine = run ? places.filter((place) => place.run === run) : [];
    const agents = mine.length ? readSome(mine) : readSome(places, () => now() >= began + listMs);
    const [whole] = await Promise.all([main.read(() => now() >= began + forMs), agents.then(() => readRuns())]);
    if (whole && !rest.size) await readOthers(true);
    if (opened) tell(); else news(); // another window may show the page already
    opened = true;
    saidPart = rest.size > 0;
    const answer = { agents: [...known.values()].map(({ read }) => factsOf(read)), runs: runsNow(), isPart: saidPart };
    inTurn(async () => {
      if (!whole) { await main.read(() => closed); tell(); }
      if (rest.size) return;
      await readOthers();
      tell();
    }).catch(() => {});
    if (rest.size && !wasReading) reading = readRest().catch(() => {});
    return answer;
  });

  /** names: files below dir that were written, or '' for the session's own transcript. */
  const changed = (names) => inTurn(async () => {
    const runs = new Set(), keys = new Set();
    let own = false, unknown = false;
    for (const name of names) {
      const parts = name.split(/[\\/]/).filter(Boolean);
      const last = parts.pop();
      if (!last) { own = true; continue; }
      if (parts[1] === 'workflows' && parts[2]) runs.add(parts[2]);
      if (parts.length === 1 && parts[0] === 'workflows') runs.add(path.basename(last, '.json')); // its record: it has ended
      const id = /^agent-([\w-]+)\.jsonl$/.exec(last)?.[1];
      if (!id) continue;
      const key = parts[2] ? `${parts[2]}/agent-${id}` : `agent-${id}`;
      keys.add(key);
      if (!known.has(key)) unknown = true;
    }
    if (own) {
      await main.read();
      // A workflow that is stopped writes nothing more itself.
      for (const [run, { ended }] of journals) if (!ended) runs.add(run);
    }
    const places = unknown ? await placesNow() : [...known.values()].map(({ place }) => place);
    await readSome(places.filter(({ key }) => keys.has(key) || (!known.has(key) && !rest.has(key))));
    for (const key of keys) {
      const reader = others.get(key);
      if (reader) await reader.read().catch(() => {});
    }
    if (unknown && !rest.size) await readOthers();
    if (runs.size) await readRuns(runs);
    tell();
  });

  /** The keys of the agents whose name, type or answer has all the words. */
  function find(text) {
    const words = String(text).toLowerCase().split(/\s+/).filter(Boolean);
    return [...known.values()].map(({ read }) => read).filter((read) => {
      const { name, type } = factsOf(read);
      const all = `${name}\n${type}\n${read.phase}\n${read.answer}`.toLowerCase();
      return words.every((word) => all.includes(word));
    }).map((read) => read.key);
  }

  const fileOf = (key) => known.get(key)?.place.file || null;

  /** The start of the script: as it was given, as Claude Code kept it, or where the call says it is. */
  async function scriptOf(run) {
    const { script = '', scriptPath = '' } = main.scripts.get(run) || {};
    if (script) return script;
    const kept = path.join(dir, 'workflows', 'scripts');
    const name = (await fsp.readdir(kept).catch(() => [])).find((one) => one.endsWith(`-${run}.js`));
    return (name && readScript(path.join(kept, name))) || readScript(scriptPath);
  }

  /**
   * What one workflow is for, and how it ended:
   *   { name, description, phases: [{ title, detail }], logs, result, error, status: '' | 'done' | 'failed' | 'stopped', startedMs, tookMs, tokens }
   * status '': it has not ended, and what only the end tells is empty. null for one that is not among those of the session:
   * a page cannot say which file is read.
   */
  async function workflowOf(run) {
    // One without an agent is known by its call.
    if (![...known.values()].some(({ place }) => place.run === run) && !(main.runs.has(run) && /^[\w-]+$/.test(run))) return null;
    const file = path.join(dir, 'workflows', `${run}.json`);
    const writtenMs = (name) => fsp.lstat(name).then((stat) => stat.mtimeMs, () => 0);
    const [recordMs, journalMs] = await Promise.all([writtenMs(file), writtenMs(path.join(dir, 'subagents', 'workflows', run, 'journal.jsonl'))]);
    // Taken up again, it writes to its journal: what the record says is over.
    const record = recordMs >= journalMs ? readRecord(file) : null;
    if (record) return endedOf(record);
    return {
      name: main.runs.get(run) || '', ...aboutOf(metaOf(await scriptOf(run))),
      logs: [], result: '', error: '', status: '', startedMs: main.scripts.get(run)?.ms || 0, tookMs: 0, tokens: 0,
    };
  }

  return { open, changed, find, fileOf, workflowOf, close() { closed = true; }, settled: () => reading.then(() => busy) };
}

module.exports = { createAgentsOf, readAgent, readTexts, readMore, readJournal, createStartsReader, doingOf, oneLine };
