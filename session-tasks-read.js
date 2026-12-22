'use strict';
// session-tasks-read.js: the list of tasks a session keeps for itself, out of the
// lines of its transcript, given one after the other in the order of the file.
//
// Two shapes (code.claude.com/docs/en/agent-sdk/typescript, "Tool Input Types"):
//   TodoWrite                the whole list with each call
//   TaskCreate, TaskUpdate   one task with each call. The id of a new one stands in
//                            the result only; TaskList gives them all with their state
// A call counts with its result: one that was refused has changed nothing. The names
// of the fields in a call are the model's, and Claude Code repairs them only for itself.
//
// Few lines are parsed: those with such a call, their results, and what the user
// typed, for a list that a whole turn has left alone is an old one.

const { historyTyped } = require('./public/history-text');

const TEXT_MOST = 120;
const LISTED_MOST = 100;      // the list goes to every window with each change
const LISTED_BEFORE = 20;     // of those, in front of the task it works on
const KEPT_MOST = 1000;
const TYPED_LINE_MOST = 2 * 1024 * 1024; // a longer line of the user's is a picture: that it is there is enough

const CALLS = ['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList'].map((name) => Buffer.from(`"name":"${name}"`));
const RESULT = Buffer.from('"tool_use_id":"');
const USER = Buffer.from('"type":"user"');
const ASSISTANT = Buffer.from('"type":"assistant"');
const NOT_TYPED = ['"isMeta":true', '"isSidechain":true'].map((text) => Buffer.from(text));
const NAMES = new Set(['TodoWrite', 'TaskCreate', 'TaskUpdate', 'TaskList']);
const STATES = new Set(['pending', 'in_progress', 'completed']);

const isRecord = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
const isText = (value) => typeof value === 'string' && value.trim() !== '';
const idOf = (value) => (typeof value === 'number' || isText(value) ? String(value) : null);
const stateOf = (value) => (STATES.has(value) ? value : 'pending');

/** From a transcript: one line, and not endless. */
function oneLine(value) {
  const line = isText(value) ? value.slice(0, 2000).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : '';
  const letters = [...line];
  return letters.length > TEXT_MOST ? letters.slice(0, TEXT_MOST - 1).join('') + '\u2026' : line;
}

function createTaskLines() {
  let tasks = new Map();     // id -> { text, doing, state }
  const calls = new Map();   // id of a call without its result -> { name, input }
  let isWhole = false;       // nothing further forward in the file belongs to the list
  let hasCalls = false;
  let isTouched = false;     // since when the list was left alone is known
  let turnsSince = 0;        // turns that were answered since the list was touched
  let isAsked = false;       // the user typed something, and there is no answer yet

  function put(id, { text, doing, state }) {
    if (!tasks.has(id) && tasks.size >= KEPT_MOST) return;
    tasks.set(id, { text: oneLine(text) || 'Task without a name', doing: oneLine(doing), state: stateOf(state) });
  }

  const isAllDone = () => tasks.size > 0 && [...tasks.values()].every((task) => task.state === 'completed');

  /** Answers whether it was about the list. */
  function apply({ name, input }, result) {
    if (name === 'TodoWrite') {
      const todos = [input.todos, result.newTodos].find(Array.isArray);
      if (!todos) return false;
      tasks = new Map();
      todos.filter(isRecord).forEach((todo, i) => put(String(i + 1), { text: todo.content, doing: todo.activeForm ?? todo.active_form, state: todo.status }));
      isWhole = true;
    } else if (name === 'TaskCreate') {
      const id = idOf(result.task?.id);
      if (id === null) return false;
      if (id === '1') isWhole = true;
      // Claude Code puts a list away once all of it is done. The next task begins a new one.
      if (id === '1' || isAllDone()) tasks = new Map();
      put(id, { text: isText(input.subject) ? input.subject : result.task.subject, doing: input.activeForm ?? input.active_form });
    } else if (name === 'TaskUpdate') {
      const id = idOf(input.taskId ?? input.id ?? input.task_id ?? result.taskId);
      const task = tasks.get(id);
      if (result.success === false || !task) return false;
      if (input.status === 'deleted') tasks.delete(id);
      else put(id, {
        text: isText(input.subject) ? input.subject : task.text, doing: input.activeForm ?? input.active_form ?? task.doing,
        state: STATES.has(input.status) ? input.status : task.state,
      });
    } else {
      // Only looked at. But what it says is what there is.
      if (!Array.isArray(result.tasks)) return false;
      const before = tasks;
      tasks = new Map();
      for (const one of result.tasks.filter(isRecord)) {
        const id = idOf(one.id);
        if (id !== null) put(id, { text: one.subject, doing: before.get(id)?.doing, state: one.status });
      }
      isWhole = true;
      return false;
    }
    return true;
  }

  function onBlock(entry, block) {
    if (!isRecord(block)) return;
    if (entry.type === 'assistant' && block.type === 'tool_use' && NAMES.has(block.name) && isText(block.id)) {
      hasCalls = true;
      calls.set(block.id, { name: block.name, input: isRecord(block.input) ? block.input : {} });
    } else if (entry.type === 'user' && block.type === 'tool_result' && calls.has(block.tool_use_id)) {
      const call = calls.get(block.tool_use_id);
      calls.delete(block.tool_use_id);
      if (block.is_error === true || !apply(call, isRecord(entry.toolUseResult) ? entry.toolUseResult : {})) return;
      turnsSince = 0;
      isAsked = false;
      isTouched = true;
    }
  }

  function onLine(line) {
    const isResult = line.includes(RESULT);
    if (CALLS.some((name) => line.includes(name)) || (isResult && calls.size && [...calls.keys()].some((id) => line.includes(id)))) {
      let entry;
      try { entry = JSON.parse(line.toString('utf8')); } catch { return; } // cut in two, or no line of ours
      // An agent has a list of its own.
      if (!isRecord(entry) || entry.isSidechain === true) return;
      if (isAsked && entry.type === 'assistant') { isAsked = false; turnsSince += 1; }
      if (Array.isArray(entry.message?.content)) for (const block of entry.message.content) onBlock(entry, block);
    } else if (!tasks.size) return; // there is nothing that could become old
    else if (isAsked) {
      if (line.includes(ASSISTANT) && !line.includes(NOT_TYPED[1])) { isAsked = false; turnsSince += 1; }
      // What a command of the program itself printed (/cost) is no answer.
      else if (line.includes('<local-command-stdout>')) isAsked = false;
    } else if (!isResult && line.includes(USER) && !NOT_TYPED.some((mark) => line.includes(mark))) isAsked = isTyped(line);
  }

  function isTyped(line) {
    if (line.length > TYPED_LINE_MOST) return true;
    try {
      const entry = JSON.parse(line.toString('utf8'));
      return isRecord(entry) && entry.type === 'user' && !!historyTyped(entry);
    } catch { return false; }
  }

  /**
   * { done, total, doing, turnsSince, before, list: [{ text, state }], more }, or null without a list.
   * doing: the task it works on, in its own words for that. list: those around it; before and more: how
   * many stand in front of them and after them.
   */
  function current() {
    if (!tasks.size) return null;
    const all = [...tasks.values()];
    const now = all.find((task) => task.state === 'in_progress');
    const next = now ? all.indexOf(now) : all.findIndex((task) => task.state !== 'completed');
    const before = Math.max(0, Math.min((next < 0 ? all.length : next) - LISTED_BEFORE, all.length - LISTED_MOST));
    const listed = all.slice(before, before + LISTED_MOST);
    return {
      done: all.filter((task) => task.state === 'completed').length, total: all.length,
      doing: now ? now.doing || now.text : '',
      // With a new question the last turn is over, and it left the list alone. Two are as old as twenty: nobody is told of the third.
      turnsSince: Math.min(turnsSince + (turnsSince && isAsked ? 1 : 0), 2),
      before, list: listed.map(({ text, state }) => ({ text, state })), more: all.length - before - listed.length,
    };
  }

  return { onLine, current, get isWhole() { return isWhole && (isTouched || !tasks.size); }, get hasCalls() { return hasCalls; } };
}

module.exports = { createTaskLines, TEXT_MOST, LISTED_MOST };
