'use strict';
// session-work.js: the agents and background shells of each running session,
// out of its transcript: which run, since when, and how the last ones ended.
//
// Claude Code writes there when one is started (the result of the call that did
// it), when one ends (a <task-notification>, or the result of the call that
// stopped it), and when an agent is given more to do. Nothing says that one died
// with its program, so only what began after this terminal was opened counts;
// and an agent whose own transcript is silent for hours has died, as a workflow
// has (workflow-scanner.js).
//
// Read when the watch on the projects folder reports a change, from where the
// last reading stopped, without blocking. Few lines name a task: only those are
// parsed. No timer but one, for the next agent that can have fallen silent.
//
// The same lines tell when the turn of the main conversation ended (turn-end.js).

const fsp = require('fs/promises');
const path = require('path');
const { BACKSTOP_MS: SILENT_MS } = require('./workflow-scanner');
const { createTurnEnd, lineTime } = require('./turn-end');

const QUIET_MS = 300;             // the lines of one step come together
const CHUNK_BYTES = 256 * 1024;
const FIRST_STEP = 64 * 1024;
const NAME_MOST = 60;           // with these three a full card fits a window of 800 by 600
const RUNNING_MOST = 6;           // in the list, which goes to every window with each change
const ENDED_MOST = 3;

const RESULT = Buffer.from('"tool_use_id":"');
const NAMES_A_TASK = [
  '"name":"Agent"', '"name":"Task"', '"name":"Workflow"', '"run_in_background":true',
  '"name":"Monitor"', '"name":"CronCreate"', '"name":"ScheduleWakeup"',
  '"async_launched"', '"backgroundTaskId":"', '"resumedAgentId":"', '"task_id":"', '<task-notification>',
].map((text) => Buffer.from(text));

const AGENT_TOOLS = new Set(['Agent', 'Task']);
// They have the session begin again by itself, and end with its program. When one is over is not told in every case.
const COMES_BACK = new Set(['Monitor', 'CronCreate', 'ScheduleWakeup']);
const GOES_ON = new Set(['running', 'pending']);
const ENDS = { completed: 'done', failed: 'failed' }; // any other word: stopped
const AGENT_FILE = /^agent-([\w-]+)\.jsonl$/;

const isText = (value) => typeof value === 'string' && value !== '';
const isRecord = (value) => !!value && typeof value === 'object';

/** The names are from a transcript: one line, and not endless. */
function oneLine(text) {
  const line = String(text).slice(0, 1000).replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim();
  return line.length > NAME_MOST ? line.slice(0, NAME_MOST - 1) + '\u2026' : line;
}

/**
 * How many agents a workflow is to start, or 0. Its script starts them as it goes, so only whoever starts it can
 * know: a session says it as plannedAgents in what it gives the workflow.
 */
function plannedOf(args) {
  let given = args;
  if (isText(args)) { try { given = JSON.parse(args); } catch { return 0; } }
  const planned = isRecord(given) ? given.plannedAgents : 0;
  return Number.isSafeInteger(planned) && planned > 0 ? planned : 0;
}

/** [[task, status]] of the notices the program itself wrote in this line. One that is quoted in other text is none. */
function noticesOf(entry) {
  let text = '';
  // Taken from the queue it is written again, with the time of then.
  if (entry.type === 'queue-operation') text = entry.operation === 'enqueue' ? entry.content : '';
  else if (entry.type === 'attachment' && entry.attachment?.type === 'queued_command') text = entry.attachment.prompt;
  else if (entry.type === 'user') text = entry.message?.content;
  if (Array.isArray(text)) text = text.find((block) => block?.type === 'text')?.text;
  if (!isText(text) || !(text.trimStart().startsWith('<task-notification>') || entry.origin?.kind === 'task-notification')) return [];
  return text.split('<task-notification>').slice(1).flatMap((part) => {
    const task = /<task-id>([^<]+)<\/task-id>/.exec(part)?.[1];
    const status = /<status>([^<]+)<\/status>/.exec(part)?.[1];
    return task && status ? [[task.trim(), status.trim()]] : [];
  });
}

/** What one terminal has started. openedAt: what began before belongs to a program that has ended. */
function createTasks(openedAt) {
  const tasks = new Map(); // id -> { id, kind, name, front, startedMs, endMs, status, seenMs }
  const calls = new Map(); // id of a call without its result -> what it is for
  const plans = new Map(); // id of a call that starts a workflow -> how many agents it is to have
  const workflows = new Map(); // id of a workflow -> { name, planned }

  let comesBack = false;

  function begin(id, kind, name, ms, front = false) {
    tasks.delete(id); // to the end of the list
    tasks.set(id, { id, kind, name: oneLine(name), front, startedMs: ms, endMs: null, status: 'running', seenMs: ms });
  }

  function end(id, status, ms) {
    const task = tasks.get(id);
    // A notice can stand in the file again, after the agent was given more to do.
    if (!task || task.endMs !== null || ms < task.startedMs) return;
    task.endMs = ms;
    task.status = ENDS[status] || 'stopped';
    const ended = [...tasks.values()].filter((one) => one.endMs !== null).sort((a, b) => b.endMs - a.endMs);
    for (const old of ended.slice(ENDED_MOST)) tasks.delete(old.id);
  }

  function onCall(block, ms) {
    if (block?.type !== 'tool_use' || !isText(block.id) || !isRecord(block.input)) return;
    if (COMES_BACK.has(block.name)) comesBack = true;
    if (block.name === 'Workflow') plans.set(block.id, plannedOf(block.input.args));
    const { description, subagent_type: type, command, run_in_background: behind } = block.input;
    if (AGENT_TOOLS.has(block.name)) {
      const name = [description, type].find(isText) || 'Agent';
      calls.set(block.id, name);
      begin(block.id, 'agent', name, ms, true);
    } else if (behind === true) calls.set(block.id, [description, command].find(isText));
  }

  function onResult(block, said, ms) {
    if (block?.type !== 'tool_result') return;
    const call = block.tool_use_id;
    const name = calls.get(call);
    calls.delete(call);
    if (isText(said.runId)) {
      const before = workflows.get(said.runId); // taken up again, perhaps without a word of it
      workflows.set(said.runId, { name: isText(said.workflowName) ? oneLine(said.workflowName) : before?.name || '', planned: plans.get(call) || before?.planned || 0 });
    }
    plans.delete(call);
    if (said.status === 'async_launched' && isText(said.agentId)) {
      tasks.delete(call);
      begin(said.agentId, 'agent', [said.description, name].find(isText) || 'Agent', ms);
    } else if (isText(said.backgroundTaskId)) begin(said.backgroundTaskId, 'shell', name || `Shell ${said.backgroundTaskId}`, ms);
    else if (isText(said.resumedAgentId)) begin(said.resumedAgentId, 'agent', tasks.get(said.resumedAgentId)?.name || 'Agent', ms);
    else if (isText(said.task?.task_id)) { if (!GOES_ON.has(said.task.status)) end(said.task.task_id, said.task.status, ms); }
    else if (isText(said.task_id) && /^Successfully stopped/.test(said.message)) end(said.task_id, 'stopped', ms);
    else end(call, block.is_error === true ? 'failed' : 'completed', ms);
  }

  function onLine(line) {
    const wanted = NAMES_A_TASK.some((name) => line.includes(name))
      || (calls.size && line.includes(RESULT) && [...calls.keys()].some((id) => line.includes(id)));
    if (!wanted) return;
    let entry;
    try { entry = JSON.parse(line.toString('utf8')); } catch { return; }
    if (!isRecord(entry) || entry.isSidechain === true) return;
    const ms = Date.parse(entry.timestamp);
    if (!(ms >= openedAt)) return;
    for (const [task, status] of noticesOf(entry)) if (!GOES_ON.has(status)) end(task, status, ms);
    const blocks = Array.isArray(entry.message?.content) ? entry.message.content : [];
    if (entry.type === 'assistant') for (const block of blocks) onCall(block, ms);
    else if (entry.type === 'user') for (const block of blocks) onResult(block, isRecord(entry.toolUseResult) ? entry.toolUseResult : {}, ms);
  }

  return { tasks, workflows, onLine, comesBack: () => comesBack };
}

/**
 * activeSessions   main's: id -> record (projectFolder, exited, isPlainTerminal, realSessionId, priorIds, _openedAt)
 * onChange(key)    workOf() or turnEndedMs() of this session gives another answer
 */
function createSessionWork({
  projectsDir, activeSessions, log, onChange = () => {}, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout,
}) {
  const known = new WeakMap(); // record -> { tasks, onLine, turn, endedMs, files: Map(file -> { offset, timer, reading, again }), reported }
  const readings = new Set();
  let silence = null;
  let bytes = 0;

  const isRead = (session) => !session.exited && !session.isPlainTerminal;
  const idsOf = (key, session) => [session.realSessionId, key, ...(session.priorIds || [])].filter(Boolean);
  const isSilent = (task) => task.kind === 'agent' && now() - task.seenMs >= SILENT_MS;

  function sessionOf(id) {
    for (const [key, session] of activeSessions) if (isRead(session) && idsOf(key, session).includes(id)) return session;
    return null;
  }

  function stateOf(session) {
    let state = known.get(session);
    if (!state) known.set(session, state = {
      ...createTasks(session._openedAt ?? 0), turn: createTurnEnd(session._openedAt ?? 0), endedMs: null, files: new Map(), reported: 'null null',
    });
    return state;
  }

  /**
   * { agents, more, list }, or null when there is nothing to tell. agents: how many run
   * in the background. list: what runs, then what ended last; more: running ones that are
   * not in it. front: the turn of the session waits for this agent.
   */
  function workOf(key, session) {
    const state = isRead(session) && known.get(session);
    if (!state) return null;
    const running = [], ended = [];
    for (const task of state.tasks.values()) (task.endMs === null ? running : ended).push(task);
    const live = running.filter((task) => !isSilent(task));
    const shown = [...live.slice(0, RUNNING_MOST), ...ended.sort((a, b) => b.endMs - a.endMs)];
    if (!shown.length) return null;
    return {
      agents: live.filter((task) => task.kind === 'agent' && !task.front).length,
      more: Math.max(0, live.length - RUNNING_MOST),
      list: shown.map(({ seenMs, ...task }) => task),
    };
  }

  /**
   * When its last turn ended, by its transcript. Null while one runs, and when that is not known: in the
   * middle of a reading too, for the end that was read last can be one of many before the turn that runs.
   */
  function turnEndedMs(session) {
    const { turn, endedMs } = (isRead(session) && known.get(session)) || {};
    return endedMs && turn.endedMs() === endedMs ? endedMs : null;
  }

  /** What a workflow of this session was started as, or ''. */
  const workflowName = (session, id) => known.get(session)?.workflows.get(id)?.name || '';
  /** How many agents it is to start in all, or 0 when its session did not say. */
  const workflowPlan = (session, id) => known.get(session)?.workflows.get(id)?.planned || 0;

  /** Not the transcript of a conversation it has left: another program can go on with that one. */
  function isItsOwn(session, name) {
    const id = path.basename(name, '.jsonl');
    return session.realSessionId ? session.realSessionId === id : activeSessions.get(id) === session;
  }

  function report() {
    let next = Infinity;
    for (const [key, session] of activeSessions) {
      const state = isRead(session) && known.get(session);
      if (!state) continue;
      for (const task of state.tasks.values()) {
        if (task.endMs === null && task.kind === 'agent' && !isSilent(task)) next = Math.min(next, task.seenMs + SILENT_MS);
      }
      const text = `${JSON.stringify(workOf(key, session))} ${turnEndedMs(session)}`;
      if (text === state.reported) continue;
      state.reported = text;
      onChange(key);
    }
    clearTimer(silence);
    silence = next === Infinity ? null : setTimer(report, Math.max(1000, next - now()));
    silence?.unref?.();
  }

  async function bytesAt(file, from, length) {
    const buffer = Buffer.allocUnsafe(length);
    const { bytesRead } = await file.read(buffer, 0, length, from);
    bytes += bytesRead;
    return buffer.subarray(0, bytesRead);
  }

  /** The start of a line that is older than the terminal, not much further back than it has to be. */
  async function startFor(file, size, openedAt) {
    for (let step = FIRST_STEP; step < size; step *= 4) {
      const piece = await bytesAt(file, size - step, Math.min(step, CHUNK_BYTES));
      let at = piece.indexOf(0x0A) + 1; // the line before is most likely cut in two
      for (let end = at && piece.indexOf(0x0A, at); end > 0; end = piece.indexOf(0x0A, at)) {
        const ms = lineTime(piece.subarray(at, end));
        if (ms && ms < openedAt) return size - step + at;
        if (ms) break;
        at = end + 1;
      }
    }
    return 0;
  }

  async function readNew(session, name, place) {
    const { onLine: noteTask, turn } = stateOf(session);
    const isOwn = isItsOwn(session, name);
    const onLine = (line) => { noteTask(line); if (isOwn) turn.onLine(line); };
    const file = await fsp.open(name, 'r');
    try {
      const { size } = await file.stat();
      if (place.offset === null || size < place.offset) place.offset = await startFor(file, size, session._openedAt ?? 0);
      let pieces = [];
      for (let at = place.offset; at < size;) {
        const chunk = await bytesAt(file, at, Math.min(CHUNK_BYTES, size - at));
        if (!chunk.length) return; // it became shorter meanwhile
        let from = 0;
        for (let end = chunk.indexOf(0x0A); end !== -1; end = chunk.indexOf(0x0A, from)) {
          const last = chunk.subarray(from, end);
          onLine(pieces.length ? Buffer.concat([...pieces, last]) : last);
          pieces = [];
          from = end + 1;
          place.offset = at + from;
        }
        if (from < chunk.length) pieces.push(chunk.subarray(from));
        at += chunk.length;
      }
    } finally {
      await file.close();
    }
  }

  async function read(session, name, place) {
    if (place.reading) { place.again = true; return; }
    place.reading = true;
    do {
      place.again = false;
      place.unread = false;
      try { await readNew(session, name, place); } catch (err) {
        place.unread = err.code !== 'ENOENT';
        if (!place.unread) place.offset = null;
        else log.warn(`[session-work] ${path.basename(name)} could not be read: ${err.message}`); // its next change tells
      }
    } while (place.again);
    place.reading = false;
    const state = stateOf(session);
    if (isItsOwn(session, name)) state.endedMs = place.unread ? null : state.turn.endedMs(); // what could not be read can have begun one
    report();
  }

  function placeOf(session, name) {
    const { files } = stateOf(session);
    if (!files.has(name)) files.set(name, { offset: null, timer: null, reading: false, again: false, unread: false });
    return files.get(name);
  }

  function begin(session, name, place) {
    const reading = read(session, name, place).finally(() => readings.delete(reading));
    readings.add(reading);
  }

  function soon(session, name) {
    const place = placeOf(session, name);
    if (place.timer) return;
    place.timer = setTimer(() => {
      place.timer = null;
      if (isRead(session)) begin(session, name, place);
    }, QUIET_MS);
  }

  const transcriptsOf = (key, session) => [...new Set(idsOf(key, session))].map((id) => path.join(projectsDir, session.projectFolder, `${id}.jsonl`));

  /** Reads what is new of one session at once. False when that was not possible. */
  async function readNow(key, session) {
    if (!isRead(session) || !session.projectFolder) return true;
    const names = transcriptsOf(key, session);
    for (const name of names) begin(session, name, placeOf(session, name));
    await Promise.all(readings);
    return !names.some((name) => placeOf(session, name).unread);
  }

  /** Something it started runs, or will have it begin again. */
  function goesOn(key, session) {
    const { list = [], more = 0 } = workOf(key, session) || {};
    return more > 0 || list.some((task) => task.endMs === null) || !!known.get(session)?.comesBack();
  }

  /** relative: "folder/id.jsonl" or that of an agent, as the watch on the projects folder reports it. */
  function noteTranscript(relative) {
    const [, id = '', below, name = '', ...deeper] = relative.split(/[\\/]/);
    const session = sessionOf(path.basename(id, '.jsonl'));
    if (!session) return;
    if (below === undefined) { soon(session, path.join(projectsDir, relative)); return; }
    const task = below === 'subagents' && !deeper.length && known.get(session)?.tasks.get(AGENT_FILE.exec(name)?.[1]);
    if (!task || task.endMs !== null) return;
    const wasSilent = isSilent(task);
    task.seenMs = now();
    if (wasSilent) report();
  }

  /** The watch missed something: what is new is read everywhere, and no agent is taken for silent. */
  function recheck() {
    for (const [key, session] of activeSessions) {
      if (!isRead(session) || !session.projectFolder) continue;
      for (const task of stateOf(session).tasks.values()) task.seenMs = now();
      for (const name of transcriptsOf(key, session)) soon(session, name);
    }
  }

  return { workOf, turnEndedMs, workflowName, workflowPlan, noteTranscript, recheck, readNow, goesOn, settled: () => Promise.all(readings), bytesRead: () => bytes };
}

module.exports = { createSessionWork, noticesOf, SILENT_MS, RUNNING_MOST, ENDED_MOST };
