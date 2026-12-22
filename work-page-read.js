'use strict';
// work-page-read.js: what a transcript says about the work of its session, for the
// page "Work of this session" (work-page.js): when it worked, the commits that git
// answered it with, the pull requests it opened, its tasks and its agents.
//
// One reader per transcript, which goes on where it stopped. Of most lines only the
// time is looked at; one is parsed when its bytes name something that is wanted.
//
// A fork begins with a copy of the conversation it comes from. Newer versions of
// Claude Code mark each copied line; the work in those is that of the other session.
// The list of tasks goes on in the fork, so that is taken over.
//
// Runs in workers/session-files.js, never on the main thread.

const fs = require('fs');
const { scanLineBytes } = require('./jsonl-scan');
const { noticesOf } = require('./session-work');

/** Nothing written for so long: it waited for an answer, or the computer slept. A command seldom takes longer. */
const PAUSE_MS = 30 * 60 * 1000;
const TASKS_MAX = 1000;
const COMMITS_MAX = 5000;
const PULLS_MAX = 50;
const TEXT_MAX = 200;

const bytes = (text) => Buffer.from(text);
const TIME = bytes('"timestamp":"');
const USER = bytes('"type":"user"');
const ASSISTANT = bytes('"type":"assistant"');
const RESULT = bytes('"tool_use_id":"');
const COPIED = bytes('"forkedFrom":{"');
const PULL = bytes('"type":"pr-link"');
const NOTICE = bytes('<task-notification>');
const CALLS = ['Agent', 'Task', 'TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList'].map((name) => bytes(`"name":"${name}"`));
const COMMIT = /\[[^[\]]{1,300} ([0-9a-f]{7,40})\] /g; // "[main 1a2b3c4] Subject"
const STATES = new Set(['pending', 'in_progress', 'completed']);
// As public/pull-requests.js reads them: GitHub, GitLab and Bitbucket, also on a host of one's own.
const ADDRESS = /^https:\/\/([a-z0-9.-]+(?::\d{1,5})?)\/((?:[\w.~-]+\/)+)(?:pull|merge_requests|pull-requests)\/(\d{1,9})\/?$/i;

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const oneLine = (value) => {
  const letters = [...(typeof value === 'string' ? value.slice(0, 2000) : '').replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim()];
  return letters.length > TEXT_MAX ? letters.slice(0, TEXT_MAX - 1).join('') + '\u2026' : letters.join('');
};

/** { number, repo, url } of the address of a pull request, or null for any other text. */
function pullOf(url) {
  const found = typeof url === 'string' && url.length <= 500 && ADDRESS.exec(url);
  return found ? { number: Number(found[3]), repo: found[2].replace(/(?:\/-)?\/$/, ''), url } : null;
}

function lineTime(line) {
  const at = line.lastIndexOf(TIME);
  if (at === -1) return 0;
  const from = at + TIME.length;
  return Date.parse(line.toString('latin1', from, Math.max(from, line.indexOf(0x22, from)))) || 0;
}

/** The list a session keeps for itself, by its calls and their results. */
function createTasks() {
  let tasks = new Map(); // id -> { text, state }
  const put = (id, text, state) => { if (tasks.has(id) || tasks.size < TASKS_MAX) tasks.set(id, { text: oneLine(text) || 'Task without a name', state: STATES.has(state) ? state : 'pending' }); };
  return {
    apply(name, input, result) {
      if (name === 'TodoWrite') {
        const todos = [input.todos, result.newTodos].find(Array.isArray);
        if (!todos) return;
        tasks = new Map();
        todos.filter(isRecord).forEach((todo, i) => put(String(i + 1), todo.content, todo.status));
      } else if (name === 'TaskCreate') {
        const id = result.task?.id;
        if (id === undefined || id === null) return;
        // Claude Code puts a list away once all of it is done.
        if (String(id) === '1' || [...tasks.values()].every((task) => task.state === 'completed')) tasks = new Map();
        put(String(id), input.subject ?? result.task.subject);
      } else if (name === 'TaskUpdate') {
        const id = String(input.taskId ?? input.id ?? result.taskId);
        const task = tasks.get(id);
        if (!task || result.success === false) return;
        if (input.status === 'deleted') tasks.delete(id); else put(id, input.subject ?? task.text, input.status ?? task.state);
      } else if (name === 'TaskList' && Array.isArray(result.tasks)) {
        tasks = new Map();
        for (const task of result.tasks.filter(isRecord)) put(String(task.id), task.subject, task.status);
      }
    },
    now: () => ({ total: tasks.size, open: [...tasks.values()].filter((task) => task.state !== 'completed') }),
  };
}

/** read() reads what is new. spans: [[from, to]] in ms, when it worked. */
function createWorkLines(file) {
  let place = null; // { identity, offset }
  let last = 0;     // the time of the line before
  let calls = new Map();
  let tasks = createTasks();
  const reader = { read };
  const begin = () => {
    Object.assign(reader, { spans: [], commits: new Set(), pulls: new Map(), agentCalls: new Set(), failed: new Set(), copiedFrom: null, copiedUntil: 0 });
    last = 0;
    calls = new Map();
    tasks = createTasks();
  };
  begin();
  reader.tasks = () => tasks.now();

  function worked(line, ms) {
    const typed = line.includes(USER) && !line.includes(RESULT);
    if (!typed && !line.includes(ASSISTANT) && !line.includes(USER)) return;
    if (ms < last && last - ms <= PAUSE_MS) return; // written a little late; more than that, and the clock was set back
    const { spans } = reader;
    // What came before a message of the user's was waiting for it.
    if (!typed && spans.length && ms >= last && ms - last <= PAUSE_MS) spans.at(-1)[1] = ms; else spans.push([ms, ms]);
    last = ms;
  }

  function onResult(block, entry, copied) {
    const call = block?.type === 'tool_result' && calls.get(block.tool_use_id);
    if (!call) return;
    calls.delete(block.tool_use_id);
    const said = isRecord(entry.toolUseResult) ? entry.toolUseResult : {};
    if (call.name !== 'Agent' && call.name !== 'Task') {
      if (block.is_error !== true) tasks.apply(call.name, call.input, said);
      return;
    }
    if (copied) return;
    const text = typeof block.content === 'string' ? block.content : block.content?.[0]?.text;
    if (block.is_error === true && /^The user doesn't want/.test(text)) return; // it never ran
    reader.agentCalls.add(block.tool_use_id);
    if (block.is_error === true) reader.failed.add(block.tool_use_id);
  }

  function onLine(line) {
    const copied = line.includes(COPIED);
    const ms = lineTime(line);
    if (copied) {
      reader.copiedUntil = Math.max(reader.copiedUntil, ms);
      reader.copiedFrom ||= /"forkedFrom":\{"sessionId":"([\w-]{1,64})"/.exec(line.toString('latin1'))?.[1] || null;
    } else if (ms) worked(line, ms);
    const isResult = line.includes(RESULT);
    if (isResult && !copied && reader.commits.size < COMMITS_MAX) {
      for (const [, hash] of line.toString('latin1').matchAll(COMMIT)) reader.commits.add(hash);
    }
    const isPull = line.includes(PULL);
    const isNotice = line.includes(NOTICE);
    if (!isPull && !isNotice && !CALLS.some((name) => line.includes(name))
      && !(isResult && calls.size && [...calls.keys()].some((id) => line.includes(id)))) return;
    let entry;
    try { entry = JSON.parse(line.toString('utf8')); } catch { return; }
    if (!isRecord(entry) || entry.isSidechain === true) return;
    if (entry.type === 'pr-link') {
      const pull = !copied && pullOf(entry.prUrl);
      if (pull && (reader.pulls.has(pull.url) || reader.pulls.size < PULLS_MAX)) reader.pulls.set(pull.url, pull);
      return;
    }
    if (isNotice && !copied) {
      for (const [task, status] of noticesOf(entry)) if (status === 'failed') reader.failed.add(task); else reader.failed.delete(task);
    }
    for (const block of Array.isArray(entry.message?.content) ? entry.message.content : []) {
      if (entry.type === 'user') onResult(block, entry, copied);
      else if (entry.type === 'assistant' && block?.type === 'tool_use' && typeof block.id === 'string' && CALLS.some((name) => name.includes(`"${block.name}"`))) {
        calls.set(block.id, { name: block.name, input: isRecord(block.input) ? block.input : {} });
      }
    }
  }

  function read() {
    const fd = fs.openSync(file, 'r');
    try {
      const stat = fs.fstatSync(fd);
      const identity = `${stat.dev}:${stat.ino}`;
      if (!place || place.identity !== identity || stat.size < place.offset) {
        begin();
        place = { identity, offset: 0 };
      }
      if (stat.size > place.offset) place.offset = scanLineBytes(fd, place.offset, onLine, stat.size).consumed;
    } finally {
      fs.closeSync(fd);
    }
  }
  return reader;
}

/** [[from, to]] of several, those that touch as one, the earliest first. */
function joined(spans) {
  const all = [];
  for (const [from, to] of [...spans].sort((a, b) => a[0] - b[0])) {
    const before = all.at(-1);
    if (before && from <= before[1]) before[1] = Math.max(before[1], to); else all.push([from, to]);
  }
  return all;
}

module.exports = { createWorkLines, joined, pullOf, PAUSE_MS };
