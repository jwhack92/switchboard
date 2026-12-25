'use strict';
// The agents and background shells of a running session (session-work.js), read
// from transcripts in a folder of their own. The clock and the timers are given.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createSessionWork, SILENT_MS, RUNNING_MOST, ENDED_MOST } = require('../session-work');

const NOW = Date.parse('2026-12-01T10:00:00.000Z');
const MIN = 60000;
const iso = (ms) => new Date(ms).toISOString();

// The lines as Claude Code 2.1 writes them, without what nobody reads.
const call = (id, name, input, ms = NOW) => ({ type: 'assistant', isSidechain: false, timestamp: iso(ms), message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] } });
const result = (id, toolUseResult, ms = NOW, more = {}) => ({ type: 'user', isSidechain: false, message: { role: 'user', content: [{ tool_use_id: id, type: 'tool_result', content: 'text', ...more }] }, timestamp: iso(ms), toolUseResult });
const launched = (id, agentId, description, ms = NOW) => result(id, { isAsync: true, status: 'async_launched', agentId, description, prompt: 'p' }, ms);
const shell = (id, backgroundTaskId, ms = NOW) => result(id, { stdout: '', stderr: '', interrupted: false, backgroundTaskId }, ms);
const notice = (task, status) => `<task-notification>\n<task-id>${task}</task-id>\n<tool-use-id>t</tool-use-id>\n${status ? `<status>${status}</status>\n` : ''}<summary>Agent "x" ended</summary>\n</task-notification>`;
const queued = (task, status, ms = NOW) => ({ type: 'queue-operation', operation: 'enqueue', timestamp: iso(ms), content: notice(task, status) });
const attached = (task, status, ms = NOW) => ({ type: 'attachment', attachment: { type: 'queued_command', prompt: notice(task, status) }, timestamp: iso(ms) });
const said = (text, ms = NOW, more = {}) => ({ type: 'user', message: { role: 'user', content: text }, timestamp: iso(ms), ...more });

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-work-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'P'));
  const h = { now: NOW, changes: [], timers: [], reads: 0, sessions: new Map() };
  h.session = { projectFolder: 'P', _openedAt: NOW - 10 * MIN };
  h.sessions.set('a', h.session);
  h.work = createSessionWork({
    projectsDir: dir, activeSessions: h.sessions, now: () => h.now, onChange: (key) => h.changes.push(key), log: { warn() {} },
    setTimer: (fn, ms) => { const timer = { fn, ms, unref() {} }; h.timers.push(timer); return timer; },
    clearTimer: (timer) => { h.timers = h.timers.filter((one) => one !== timer); },
  });
  h.file = (id) => path.join(dir, 'P', `${id}.jsonl`);
  h.append = (id, ...lines) => fs.appendFileSync(h.file(id), lines.map((line) => (typeof line === 'string' ? line : JSON.stringify(line) + '\n')).join(''));
  /** The watch reports the file, and the reading that follows has ended. */
  h.told = async (relative = path.join('P', 'a.jsonl')) => {
    h.work.noteTranscript(relative);
    for (const timer of h.timers.filter((one) => one.ms < 1000)) { h.timers = h.timers.filter((one) => one !== timer); timer.fn(); }
    await h.work.settled();
  };
  h.write = async (...lines) => { h.append('a', ...lines); await h.told(); return h.of(); };
  h.of = () => h.work.workOf('a', h.session);
  h.names = () => (h.of()?.list || []).map((one) => `${one.name}: ${one.status}`);
  return h;
}

test('an agent in the background runs from its start to its notice, by whichever line that comes first', async (t) => {
  for (const end of [queued, attached, (task, status, ms) => said(notice(task, status), ms),
    (task, status, ms) => said([{ type: 'text', text: `[SYSTEM NOTIFICATION]\n${notice(task, status)}` }], ms, { origin: { kind: 'task-notification' } })]) {
    const h = rig(t);
    assert.equal(h.of(), null);
    const work = await h.write(call('t1', 'Agent', { description: 'Read the parser' }, NOW - MIN), launched('t1', 'a1', 'Read the parser', NOW - MIN));
    assert.deepEqual(work, { agents: 1, more: 0, list: [{ id: 'a1', kind: 'agent', name: 'Read the parser', front: false, startedMs: NOW - MIN, endMs: null, status: 'running' }] });
    assert.deepEqual((await h.write(end('a1', 'completed'))).list.map((one) => [one.status, one.endMs]), [['done', NOW]]);
    assert.equal(h.of().agents, 0);
    assert.deepEqual(h.changes, ['a', 'a']);
  }
});

test('the end of the turn is told once, and so is what begins the next one', async (t) => {
  const h = rig(t);
  const end = (ms) => ({ type: 'system', subtype: 'turn_duration', isSidechain: false, pendingWorkflowCount: 1, timestamp: iso(ms) });
  await h.write(said('go', NOW - MIN));
  assert.deepEqual([h.work.turnEndedMs(h.session), h.changes], [null, []]);
  await h.write(end(NOW));
  assert.deepEqual([h.work.turnEndedMs(h.session), h.changes], [NOW, ['a']]);
  await h.write({ type: 'system', subtype: 'away_summary', timestamp: iso(NOW + 1) });
  assert.deepEqual(h.changes, ['a']);
  await h.write({ type: 'queue-operation', operation: 'dequeue', timestamp: iso(NOW + MIN) });
  assert.deepEqual([h.work.turnEndedMs(h.session), h.changes], [null, ['a', 'a']]);
  await h.write(end(NOW + 2 * MIN));
  h.session.exited = true;
  assert.equal(h.work.turnEndedMs(h.session), null);
});

const turnEnds = (ms) => ({ type: 'system', subtype: 'turn_duration', isSidechain: false, timestamp: iso(ms) });

test('in the middle of a reading no end counts: the turn that runs can come after it', async (t) => {
  const h = rig(t);
  // Longer than one piece of the reading, as after a restart of the app.
  h.append('a', said('one', NOW - 5 * MIN), turnEnds(NOW - 4 * MIN), { type: 'attachment', timestamp: iso(NOW - 4 * MIN), text: 'x'.repeat(3 * 1024 * 1024) }, said('two', NOW - MIN));
  const seen = new Set();
  let done = false;
  const reading = h.work.readNow('a', h.session).then(() => { done = true; });
  while (!done) { seen.add(h.work.turnEndedMs(h.session)); await new Promise(setImmediate); }
  await reading;
  assert.deepEqual([...seen], [null]);
  await h.write(turnEnds(NOW));
  assert.equal(h.work.turnEndedMs(h.session), NOW);
});

test('a transcript that cannot be read any more says nothing of the turn, until it can', async (t) => {
  const h = rig(t);
  await h.write(said('go', NOW - MIN), turnEnds(NOW));
  const { open } = fs.promises;
  fs.promises.open = async () => { throw Object.assign(new Error('held'), { code: 'EBUSY' }); };
  try { await h.write(said('two', NOW + 1)); } finally { fs.promises.open = open; }
  assert.deepEqual([h.work.turnEndedMs(h.session), h.changes], [null, ['a', 'a']]);
  await h.write(turnEnds(NOW + MIN));
  assert.equal(h.work.turnEndedMs(h.session), NOW + MIN);
});

test('the end of a turn in a conversation that was left is none of this terminal: another program goes on there', async (t) => {
  const h = rig(t);
  await h.write(said('go', NOW - 3 * MIN), turnEnds(NOW - 2 * MIN));
  h.sessions.delete('a');
  h.sessions.set('b', h.session);
  Object.assign(h.session, { realSessionId: 'b', priorIds: ['a'] });
  assert.equal(h.work.turnEndedMs(h.session), NOW - 2 * MIN, 'what was known goes on');
  h.append('b', said('two', NOW - MIN));
  await h.told(path.join('P', 'b.jsonl'));
  await h.write(turnEnds(NOW));
  assert.equal(h.work.turnEndedMs(h.session), null, 'its own turn runs');
  h.append('b', turnEnds(NOW + MIN));
  await h.told(path.join('P', 'b.jsonl'));
  assert.equal(h.work.turnEndedMs(h.session), NOW + MIN);
});

test('how it ended: failed, killed, stopped by a tool, or read with TaskOutput. A notice without a status ends nothing', async (t) => {
  const h = rig(t);
  await h.write(...['a1', 'a2', 'a3', 'a4', 'a5'].map((id) => launched(`t-${id}`, id, id)));
  await h.write(queued('a1', 'failed'), queued('a2', 'killed'),
    result('s', { message: 'Successfully stopped task: a3 (a3)', task_id: 'a3', task_type: 'local_agent' }),
    result('o', { retrieval_status: 'success', task: { task_id: 'a4', status: 'completed' } }), queued('a5', ''),
    result('p', { retrieval_status: 'timeout', task: { task_id: 'a5', status: 'running' } }));
  const { list } = h.of();
  assert.equal(h.of().agents, 1);
  assert.deepEqual([h.names()[0], list.length], ['a5: running', 1 + ENDED_MOST]);
  for (const [end, status] of [[queued('b', 'failed'), 'failed'], [queued('b', 'killed'), 'stopped'],
    [result('s', { message: 'Successfully stopped task: b (b)', task_id: 'b', task_type: 'local_agent' }), 'stopped'],
    [result('o', { retrieval_status: 'success', task: { task_id: 'b', status: 'completed' } }), 'done']]) {
    const one = rig(t);
    await one.write(launched('t', 'b', 'b'), end);
    assert.deepEqual(one.names(), [`b: ${status}`]);
  }
});

test('an agent that gets another message runs again, and the late copy of its first notice does not end that', async (t) => {
  const h = rig(t);
  await h.write(launched('t1', 'a1', 'Read', NOW - 5 * MIN), queued('a1', 'completed', NOW - 4 * MIN));
  await h.write(result('t2', { success: true, message: 'Resuming agent a1', resumedAgentId: 'a1' }, NOW - 3 * MIN), attached('a1', 'completed', NOW - 4 * MIN),
    { ...queued('a1', 'completed', NOW - 2 * MIN), operation: 'remove' });
  assert.deepEqual(h.of().list.map((one) => [one.name, one.status, one.startedMs]), [['Read', 'running', NOW - 3 * MIN]]);
  await h.write(queued('a1', 'completed', NOW));
  assert.equal(h.of().agents, 0);
});

test('a workflow is known by its name from the moment it is started, also one whose script is a file of its own', async (t) => {
  const h = rig(t);
  const flow = (id, runId, workflowName) => result(id, { status: 'async_launched', taskId: 'w1', taskType: 'local_workflow', workflowName, runId, scriptPath: 'D:/work/all.js' });
  assert.equal(await h.write(flow('c1', 'wf_a', 'paint-the-gate'), flow('c2', 'wf_b', 'two\nlines'), flow('c3', 'wf_c', 7)), null, 'it is no agent');
  assert.deepEqual(['wf_a', 'wf_b', 'wf_c', 'wf_other'].map((id) => h.work.workflowName(h.session, id)), ['paint-the-gate', 'two lines', '', '']);
  assert.equal(h.work.workflowName({}, 'wf_a'), '');
});

test('how many agents a workflow is to have is what its session gave it, also when it is taken up again', async (t) => {
  const h = rig(t);
  const flow = (id, runId) => result(id, { status: 'async_launched', taskId: 'w1', taskType: 'local_workflow', workflowName: 'paint', runId });
  const plan = (id) => h.work.workflowPlan(h.session, id);
  await h.write(call('c1', 'Workflow', { scriptPath: 'D:/w/all.js', args: { from: 0, plannedAgents: 948 } }), flow('c1', 'wf_a'));
  assert.equal(plan('wf_a'), 948);
  await h.write(call('c2', 'Workflow', { scriptPath: 'D:/w/all.js', resumeFromRunId: 'wf_a' }), flow('c2', 'wf_a'), call('c3', 'Workflow', { args: '{"plannedAgents":7}' }), flow('c3', 'wf_b'));
  assert.deepEqual([plan('wf_a'), plan('wf_b')], [948, 7]);
  for (const [i, args] of [undefined, null, 'plannedAgents', [5], { plannedAgents: -1 }, { plannedAgents: 2.5 }, { plannedAgents: '9' }].entries()) {
    await h.write(call(`d${i}`, 'Workflow', { args }), flow(`d${i}`, `wf_d${i}`));
    assert.equal(plan(`wf_d${i}`), 0, JSON.stringify(args));
  }
  assert.equal(h.work.workflowPlan({}, 'wf_a'), 0);
});

test('a shell is listed by what it is for, or by its command, and is no agent', async (t) => {
  const h = rig(t);
  await h.write(call('t1', 'Bash', { command: 'npm run dev', run_in_background: true }), shell('t1', 'b1'),
    call('t2', 'Bash', { command: 'make', description: 'Build it', run_in_background: true }), shell('t2', 'b2'),
    shell('t3', 'b3')); // sent to the background by the user, with no word of that in its call
  assert.equal(h.of().agents, 0);
  assert.deepEqual(h.names(), ['npm run dev: running', 'Build it: running', 'Shell b3: running']);
  assert.equal((await h.write(queued('b1', 'completed'))).list.at(-1).status, 'done');
});

test('an agent that the turn waits for is listed as one in front, and ends with its result', async (t) => {
  const h = rig(t);
  await h.write(call('t1', 'Task', { subagent_type: 'Explore' }), call('t2', 'Agent', { description: 'Look' }));
  assert.deepEqual([h.of().agents, h.of().list.map((one) => [one.name, one.front])], [0, [['Explore', true], ['Look', true]]]);
  await h.write(result('t1', { status: 'completed', agentId: 'x' }), result('t2', 'Error', NOW, { is_error: true }));
  assert.deepEqual(h.names().sort(), ['Explore: done', 'Look: failed']);
});

test('what an earlier program of the session started does not count, nor what an agent wrote into the same file', async (t) => {
  const h = rig(t);
  h.append('a', launched('t1', 'old', 'Old', NOW - 60 * MIN), { ...launched('t2', 'side', 'Side'), isSidechain: true });
  await h.told();
  assert.equal(h.of(), null);
});

test('text that only quotes a notice ends nothing, and lines that are no lines of ours do no harm', async (t) => {
  const h = rig(t);
  await h.write(launched('t1', 'a1', 'Read'), result('r', { file: notice('a1', 'completed') }, NOW, { content: notice('a1', 'completed') }),
    said(`what is ${notice('a1', 'completed')}`), 'null\n', '[1,"<task-notification>"]\n', '{"<task-notification>":\n',
    { type: 'user', message: null, x: '"async_launched"' }, { type: 'assistant', timestamp: iso(NOW), message: { content: [null, { type: 'tool_use', name: 'Agent' }] }, x: 'y' },
    { ...launched('t9', 'a9', 'No time'), timestamp: 'never' });
  assert.deepEqual(h.names(), ['Read: running']);
});

test('a line that is cut off is read once it is whole, also when a letter was cut in two', async (t) => {
  const h = rig(t);
  const line = Buffer.from(JSON.stringify(launched('t1', 'a1', 'Größe')) + '\n');
  const cut = line.indexOf(Buffer.from('ö')) + 1;
  fs.writeFileSync(h.file('a'), line.subarray(0, cut));
  await h.told();
  assert.equal(h.of(), null);
  fs.appendFileSync(h.file('a'), line.subarray(cut));
  await h.told();
  assert.deepEqual(h.names(), ['Größe: running']);
});

test('a very long transcript is read from where the program was started, and then only what is new', async (t) => {
  const h = rig(t);
  const old = JSON.stringify({ type: 'user', timestamp: iso(NOW - 60 * MIN), message: { content: 'x'.repeat(100000) } }) + '\n';
  const big = JSON.stringify({ type: 'user', message: { content: 'y'.repeat(3 * 1024 * 1024) }, timestamp: iso(NOW - MIN) }) + '\n'; // one line of several pieces
  fs.writeFileSync(h.file('a'), old.repeat(400));
  h.append('a', launched('t1', 'a1', 'Before the big line', NOW - 2 * MIN), big, launched('t2', 'a2', 'After it', NOW - MIN));
  await h.told();
  assert.deepEqual(h.names(), ['Before the big line: running', 'After it: running']);
  assert.ok(h.work.bytesRead() < 20 * 1024 * 1024, `${h.work.bytesRead()} bytes of ${fs.statSync(h.file('a')).size}`);
  const had = h.work.bytesRead();
  await h.write(queued('a1', 'completed'));
  assert.ok(h.work.bytesRead() - had < 1000);
});

test('a transcript that became shorter or is gone is read again from the start of the program', async (t) => {
  const h = rig(t);
  await h.write(launched('t1', 'a1', 'One'), launched('t2', 'a2', 'Two'));
  fs.writeFileSync(h.file('a'), '');
  await h.write(queued('a1', 'completed'));
  assert.deepEqual(h.names(), ['Two: running', 'One: done']);
  fs.rmSync(h.file('a'));
  await h.told();
  assert.equal(h.of().agents, 1);
});

test('an agent whose transcript is silent for two hours has died, and one that writes has not', async (t) => {
  const h = rig(t);
  await h.write(launched('t1', 'a1', 'Quiet'), launched('t2', 'a2', 'Writes'), shell('t3', 'b1'));
  h.now += SILENT_MS - MIN;
  await h.told(path.join('P', 'a', 'subagents', 'agent-a2.jsonl'));
  h.changes.length = 0;
  h.now += 2 * MIN;
  const [timer] = h.timers;
  assert.equal(h.timers.length, 1, 'one timer, for the next that can fall silent');
  timer.fn();
  assert.deepEqual(h.changes, ['a']);
  assert.equal(h.of().agents, 1);
  assert.deepEqual(h.names(), ['Writes: running', 'Shell b1: running']);
});

test('after a /clear the agents of the conversation before it count on, and its new file can end them', async (t) => {
  const h = rig(t);
  await h.write(launched('t1', 'a1', 'Read'));
  h.sessions.delete('a');
  Object.assign(h.session, { realSessionId: 'b', priorIds: ['a'] });
  h.sessions.set('b', h.session);
  assert.equal(h.work.workOf('b', h.session).agents, 1);
  h.append('b', queued('a1', 'completed'));
  await h.told(path.join('P', 'b.jsonl'));
  assert.equal(h.work.workOf('b', h.session).agents, 0);
  assert.equal(h.changes.at(-1), 'b');
});

test('nothing is read for a session that does not run here, a plain terminal or an ended one', async (t) => {
  const h = rig(t);
  h.append('z', launched('t1', 'a1', 'Read'));
  await h.told(path.join('P', 'z.jsonl'));
  h.append('a', launched('t1', 'a1', 'Read'));
  for (const field of ['isPlainTerminal', 'exited']) {
    h.session[field] = true;
    await h.told();
    assert.equal(h.of(), null);
    h.session[field] = false;
  }
  assert.equal(h.work.bytesRead(), 0);
  h.work.recheck(); // changes were missed: the running ones are read
  await h.told();
  assert.equal(h.of().agents, 1);
});

test('the list is short, names are one plain line, and the number of agents is that of all', async (t) => {
  const h = rig(t);
  const many = Array.from({ length: 40 }, (_, i) => `a${i}`);
  await h.write(...many.map((id) => launched(`t-${id}`, id, `one\n\u202e<b>${'x'.repeat(300)}`)));
  assert.deepEqual([h.of().agents, h.of().list.length, h.of().more], [40, RUNNING_MOST, 40 - RUNNING_MOST]);
  assert.match(h.of().list[0].name, /^one <b>x+…$/);
  assert.ok(h.of().list[0].name.length <= 60);
  await h.write(...many.map((id) => queued(id, 'completed')));
  assert.deepEqual([h.of().agents, h.of().list.length, h.of().more], [0, ENDED_MOST, 0]);
});

test('main.js: the watch tells the reader of every transcript, and the signals ask it', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(src, /workOf: \(key, session\) => \(sessionWork \? sessionWork\.workOf\(key, session\) : null\)/);
  // What it tells of a change: session-model.test.js.
  assert.match(src, /sessionWork\.noteTranscript\(filename\);/);
  assert.match(src, /sessionWork\.recheck\(\);/);
});

test('readNow knows at once what no watch has told, and says when that was not possible', async (t) => {
  const h = rig(t);
  assert.deepEqual([await h.work.readNow('a', h.session), h.work.goesOn('a', h.session)], [true, false], 'no transcript yet');
  h.append('a', shell('t1', 'b1'));
  assert.equal(h.work.goesOn('a', h.session), false);
  assert.deepEqual([await h.work.readNow('a', h.session), h.work.goesOn('a', h.session)], [true, true]);
  h.append('a', queued('b1', 'completed', NOW + 1));
  assert.deepEqual([await h.work.readNow('a', h.session), h.work.goesOn('a', h.session)], [true, false]);
  t.mock.method(require('node:fs/promises'), 'open', async () => { throw Object.assign(new Error('no'), { code: 'EBUSY' }); });
  assert.equal(await h.work.readNow('a', h.session), false);
});

test('one that has itself woken later goes on, though nothing of it runs', async (t) => {
  for (const name of ['CronCreate', 'ScheduleWakeup', 'Monitor']) {
    const h = rig(t);
    await h.write(call('t0', name, {}, NOW - 20 * MIN));
    assert.equal(h.work.goesOn('a', h.session), false, 'that was in a program that has ended');
    assert.equal(await h.write(call('t1', name, { prompt: 'look again' })), null, 'nothing new in the lists');
    assert.equal(h.work.goesOn('a', h.session), true);
  }
});
