'use strict';
// What the agents of a session do, out of their transcripts (agents-read.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createAgentsOf, readMore, readTexts, readJournal, doingOf, oneLine } = require('../agents-read');

const T0 = Date.parse('2026-12-01T10:00:00.000Z');
const at = (seconds) => new Date(T0 + seconds * 1000).toISOString();
const user = (s, content, more) => ({ type: 'user', timestamp: at(s), message: { role: 'user', content }, ...more });
const says = (s, content, more = {}) => ({ type: 'assistant', timestamp: at(s), message: { role: 'assistant', model: 'claude-opus-5', content, ...more } });
const text = (words) => [{ type: 'text', text: words }];
const call = (id, name, input) => [{ type: 'tool_use', id, name, input }];
const result = (id, content, more) => [{ type: 'tool_result', tool_use_id: id, content, ...more }];
const lines = (...entries) => entries.map((entry) => JSON.stringify(entry) + '\n').join('');

function boot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-agents-page-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const dir = path.join(root, 'session');
  const h = { dir, news: [] };
  const write = (how) => (name, content) => {
    const file = name ? path.join(dir, name) : dir + '.jsonl';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    how(file, typeof content === 'string' ? content : JSON.stringify(content));
  };
  h.put = write(fs.writeFileSync);
  h.add = write(fs.appendFileSync);
  h.agent = (id, meta, ...entries) => {
    if (meta) h.put(`subagents/agent-${id}.meta.json`, meta);
    h.put(`subagents/agent-${id}.jsonl`, lines(...entries));
  };
  h.agents = createAgentsOf({ dir, send: (news) => h.news.push(news) });
  t.after(() => h.agents.close());
  /** What the page would have: key -> facts. */
  h.open = async () => {
    const { agents, runs } = await h.agents.open(5000);
    await new Promise(setImmediate);
    await h.agents.settled();
    const all = new Map(agents.map((a) => [a.key, a]));
    for (const news of h.news.splice(0)) for (const a of news.agents) all.set(a.key, a);
    return { all, runs };
  };
  return h;
}

test('the agent of a workflow begins with its own task, not with the older words of the user that stand before it', async (t) => {
  const h = boot(t);
  h.agent('w1', {}, user(1, '[Workflow harness \u2014 user request]\nDraw a boat'));
  h.agent('w2', {}, user(1, '[Workflow harness \u2014 user request]\nDraw a boat'), user(9000, '[Workflow harness \u2014 computed task]\nCount the oars'), says(9005, text('Four.')));
  const { all } = await h.open();
  assert.equal(all.get('agent-w2').startedMs, T0 + 9000 * 1000);
  assert.match((await readTexts(h.agents.fileOf('agent-w2'))).task, /Count the oars$/);
  assert.ok(all.get('agent-w1').startedMs > T0 + 1000, 'its task is not written yet: the file says when it began');
});

test('one agent: name, type, model, times, tokens and the last thing it did', async (t) => {
  const h = boot(t);
  h.put('', lines(says(1, call('c1', 'Agent', { description: 'Find the bug', subagent_type: 'Explore', prompt: 'Look' }))));
  h.agent('a1', { agentType: 'Explore', description: 'Find the bug', toolUseId: 'c1' },
    user(2, 'Look for the bug'),
    says(5, call('x', 'Read', { file_path: 'C:\\work\\db.js' }), { usage: { input_tokens: 5, cache_read_input_tokens: 1000, output_tokens: 20 } }));
  const { all } = await h.open();
  assert.deepEqual(all.get('agent-a1'), {
    key: 'agent-a1', agentId: 'a1', run: null, phase: '', toolUseId: 'c1', model: 'claude-opus-5', did: 'Reads db.js', lastMs: T0 + 5000,
    end: 'works', name: 'Find the bug', type: 'Explore', startedMs: T0 + 2000, tokens: 1025, ended: null, parent: null,
  });
});

test('how the conversation ends: an answer, text that may go on, a fault of the service, an interruption', async (t) => {
  const h = boot(t);
  const begin = user(1, 'Go');
  h.agent('done', null, begin, says(2, text('It is\nblue.'), { stop_reason: 'end_turn' }));
  h.agent('said', null, begin, says(2, text('I look'), { stop_reason: null }));
  h.agent('error', null, begin, says(2, text('API Error: 529'), { model: '<synthetic>' }), { ...says(3, text('API Error: 529'), { model: '<synthetic>' }), isApiErrorMessage: true });
  h.agent('cut', null, begin, says(2, call('x', 'Bash', { command: 'npm test' })), user(3, text('[Request interrupted by user]')));
  h.agent('result', null, begin, says(2, call('x', 'Bash', { command: 'npm test' })), user(3, result('x', 'ok')));
  h.agent('handed', null, begin, says(2, call('x', 'StructuredOutput', { color: 'blue' })), user(3, result('x', 'ok')));
  h.agent('empty', null);
  const { all } = await h.open();
  const said = Object.fromEntries([...all.values()].map((a) => [a.agentId, [a.end, a.did]]));
  assert.deepEqual(said, {
    done: ['answered', 'It is blue.'], said: ['said', 'I look'], error: ['error', 'API Error: 529'], cut: ['interrupted', 'Runs npm test'],
    result: ['works', 'Runs npm test'], handed: ['answered', '{ "color": "blue" }'], empty: ['', ''],
  });
  assert.equal(all.get('agent-done').name, 'Go', 'without a meta file, the task is its name');
  assert.equal(all.get('agent-error').model, '');
});

test('how it ended, as the session was told: at once, by a notice, stopped, refused, and given more to do', async (t) => {
  const h = boot(t);
  const ids = ['ok', 'bad', 'no', 'late', 'halt', 'more'];
  const start = (id, s) => [says(s, call(`c-${id}`, 'Agent', { description: id, run_in_background: true }))];
  const launched = (id, s) => user(s, result(`c-${id}`, 'launched'), { toolUseResult: { status: 'async_launched', agentId: id } });
  const notice = (id, status, s) => user(s, `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n</task-notification>`);
  h.put('', lines(
    ...ids.flatMap((id) => start(id, 1)),
    user(9, result('c-ok', 'fine'), { toolUseResult: { status: 'completed', agentId: 'ok', totalTokens: 4321 } }),
    user(9, result('c-bad', 'boom', { is_error: true })),
    user(9, result('c-no', "The user doesn't want to proceed with this tool use.", { is_error: true })),
    launched('late', 2), notice('late', 'failed', 20),
    launched('halt', 2), user(21, result('z', 'x'), { toolUseResult: { task_id: 'halt', message: 'Successfully stopped task: halt' } }),
    launched('more', 2), notice('more', 'completed', 9), user(30, result('y', 'x'), { toolUseResult: { resumedAgentId: 'more' } }),
  ));
  for (const id of ids) h.agent(id, { description: id, toolUseId: `c-${id}` }, user(2, 'Go'), says(8, text('Yes'), { stop_reason: 'end_turn' }));
  const { all } = await h.open();
  const ended = Object.fromEntries([...all.values()].map((a) => [a.agentId, a.ended && a.ended.status]));
  assert.deepEqual(ended, { ok: 'done', bad: 'failed', no: 'stopped', late: 'failed', halt: 'stopped', more: null });
  assert.equal(all.get('agent-ok').tokens, 4321);
  assert.equal(all.get('agent-more').end, 'works', 'it was given more to do and has not begun');
});

test('an agent of an agent hangs below it, also when the call is in the middle of a long conversation', async (t) => {
  const h = boot(t);
  const filler = Array.from({ length: 60 }, (_, i) => says(20 + i, text('x'.repeat(3000))));
  h.put('', lines(says(1, call('c1', 'Agent', { description: 'Outer' }))));
  h.agent('outer', { description: 'Outer', toolUseId: 'c1' }, user(2, 'Go'), ...filler,
    says(100, call('c2', 'Agent', { description: 'Inner', subagent_type: 'Plan' })), user(110, result('c2', 'broken', { is_error: true })),
    ...filler.map((e, i) => ({ ...e, timestamp: at(120 + i) })));
  h.agent('inner', { toolUseId: 'c2' }, user(101, 'Do it'), says(109, call('q', 'Grep', { pattern: 'boat' })));
  const first = await h.agents.open(5000);
  assert.equal(first.agents.find((a) => a.agentId === 'inner').parent, 'agent-outer', 'known when the list is shown');
  const { all } = await h.open();
  const inner = all.get('agent-inner');
  assert.deepEqual([inner.parent, inner.name, inner.type, inner.ended.status, inner.did], ['agent-outer', 'Inner', 'Plan', 'failed', 'Searches for boat']);
  assert.equal(all.get('agent-outer').parent, null);
});

test('a workflow has the name of its script, and its journal says who is done', async (t) => {
  const h = boot(t);
  h.put('', lines(says(1, call('w', 'Workflow', { script: "export const meta = {\n  name: 'review-changes',\n}" })), user(2, result('w', 'started'), { toolUseResult: { runId: 'wf_1' } })));
  for (const [id, phase] of [['b1', 'Review'], ['b2', 'Review'], ['b3', 'Verify']]) {
    h.put(`subagents/workflows/wf_1/agent-${id}.meta.json`, { agentType: 'workflow-subagent', description: id, workflowPhase: phase });
    h.put(`subagents/workflows/wf_1/agent-${id}.jsonl`, lines(user(3, 'Go'), says(4, call('x', 'Read', { file_path: 'a' }))));
  }
  h.put('subagents/workflows/wf_1/journal.jsonl', lines({ type: 'started', key: 'k1', agentId: 'b1' }, { type: 'started', key: 'k2', agentId: 'b2' }, { type: 'result', key: 'k1' }, { type: 'failed', key: 'k2' }));
  const { all, runs } = await h.open();
  assert.deepEqual(runs, { wf_1: { name: 'review-changes', ended: false } });
  assert.deepEqual([...all.values()].map((a) => [a.key, a.phase, a.ended?.status]).sort(),
    [['wf_1/agent-b1', 'Review', 'done'], ['wf_1/agent-b2', 'Review', 'failed'], ['wf_1/agent-b3', 'Verify', undefined]]);
  h.put('workflows/wf_1.json', {});
  h.add('', lines(user(9, 'x')));
  await h.agents.changed(['']);
  assert.deepEqual(h.news.at(-1).runs, { wf_1: { name: 'review-changes', ended: true } });
});

test('only what has changed is read and told, and an agent that is new', async (t) => {
  const h = boot(t);
  h.put('', '');
  h.agent('a1', { description: 'One' }, user(1, 'Go'));
  h.agent('a2', { description: 'Two' }, user(1, 'Go'));
  await h.open();
  h.add('subagents/agent-a1.jsonl', lines(says(5, call('x', 'Write', { file_path: '/w/new.js' }))));
  h.agent('a3', null, user(6, 'Third'));
  await h.agents.changed(['subagents/agent-a1.jsonl', 'subagents/agent-a3.jsonl']);
  assert.deepEqual(h.news.splice(0).flatMap((n) => n.agents.map((a) => [a.key, a.name, a.did])), [['agent-a1', 'One', 'Writes new.js'], ['agent-a3', 'Third', '']]);
  await h.agents.changed(['subagents/agent-a1.jsonl']);
  assert.equal(h.news.length, 0);
  h.put('subagents/agent-a3.meta.json', { description: 'Named late' });
  await h.agents.changed(['subagents/agent-a3.jsonl']);
  assert.equal(h.news[0].agents[0].name, 'Named late');
});

test('the search looks at names, types and whole answers, for every word', async (t) => {
  const h = boot(t);
  h.agent('a1', { description: 'Tide', agentType: 'Explore' }, user(1, 'Go'), says(2, text(`${'word '.repeat(300)}HIGH water`), { stop_reason: 'end_turn' }));
  h.agent('a2', { description: 'Boats' }, user(1, 'Go'));
  await h.open();
  assert.deepEqual(h.agents.find('water tide'), ['agent-a1']);
  assert.deepEqual(h.agents.find('water boats'), []);
  assert.deepEqual(h.agents.find('  '), ['agent-a1', 'agent-a2']);
});

test('a key leads to a file that was found, and nowhere else', async (t) => {
  const h = boot(t);
  h.agent('a1', null, user(1, 'Go'));
  await h.open();
  assert.equal(h.agents.fileOf('agent-a1'), path.join(h.dir, 'subagents', 'agent-a1.jsonl'));
  for (const key of ['../session', 'agent-a2', '__proto__', '']) assert.equal(h.agents.fileOf(key), null);
});

test('a first message and a last result that are longer than what is read at once', async (t) => {
  const h = boot(t);
  h.agent('a1', null, user(1, `Read this: ${'long '.repeat(20000)}`), says(3, call('x', 'Read', { file_path: 'big.log' })), user(4, result('x', 'y'.repeat(300000))));
  const { all } = await h.open();
  const { startedMs, did, name, lastMs } = all.get('agent-a1');
  assert.deepEqual([startedMs, did, lastMs, name.length <= 80 && name.startsWith('Read this: long')], [T0 + 1000, 'Reads big.log', T0 + 4000, true]);
  assert.equal((await readTexts(h.agents.fileOf('agent-a1'))).task.length, 'Read this: '.length + 100000 - 1);
});

test('a conversation is read on from a byte: whole lines only, and a line longer than a piece', async (t) => {
  const h = boot(t);
  h.agent('a1', null, user(1, 'Go'));
  const file = path.join(h.dir, 'subagents', 'agent-a1.jsonl');
  const { end } = await readMore(file, null);
  assert.equal(end, fs.statSync(file).size);
  const next = lines(says(2, text('z'.repeat(1.5 * 1024 * 1024))), user(3, 'ok'));
  fs.appendFileSync(file, next + '{"type":"us');
  let from = end;
  const got = [];
  for (let more = true; more;) { const part = await readMore(file, from); got.push(...part.entries); more = part.more && part.end > from; from = part.end; }
  assert.deepEqual(got.map((e) => e.type), ['assistant', 'user']);
  assert.equal(from, end + Buffer.byteLength(next));
  assert.equal((await readMore(file, null)).end, from, 'not the line that is being written');
  fs.writeFileSync(file, 'x\n');
  assert.deepEqual(await readMore(file, from), { again: true });
});

test('what a call does, in one line without tricks', () => {
  assert.equal(doingOf({ name: 'Bash', input: { command: 'npm test\n  && echo \u202Eevil' } }), 'Runs npm test && echo evil');
  assert.equal(doingOf({ name: 'Bash', input: { command: 'npm test', description: 'Run the\n tests' } }), 'Run the tests');
  assert.equal(doingOf({ name: 'PowerShell', input: { command: 'npm test', description: ' ' } }), 'Runs npm test');
  assert.equal(doingOf({ name: 'mcp__files__open', input: {} }), 'Uses files open');
  assert.equal(doingOf({ name: 'constructor', input: { x: 1 } }), 'Uses constructor');
  assert.equal(doingOf({ name: 'Read', input: { file_path: { a: 1 } } }), 'Uses Read');
  assert.equal(doingOf({ input: null }), 'Uses a tool');
  assert.equal(oneLine('x'.repeat(5000)).length, 160);
});

test('a journal of any shape', () => {
  assert.deepEqual([...readJournal('null\n7\n{"type":"started","key":"k","agentId":"a"}\n{"type":"result","key":"k","agentId":"a"}\n{"type":"resu')], [['a', 'done']]);
});

test('words of a transcript or a journal that every object knows are only words', async (t) => {
  const h = boot(t);
  h.put('', lines(user(3, '<task-notification><task-id>a1</task-id><status>constructor</status></task-notification>')));
  h.agent('a1', null, user(1, 'Go'));
  h.put('subagents/workflows/wf_1/agent-b1.jsonl', lines(user(1, 'Go')));
  h.put('subagents/workflows/wf_1/journal.jsonl', lines({ type: 'constructor', key: 'k', agentId: 'b1' }));
  const { agents } = structuredClone(await h.agents.open(5000)); // so it goes to main: what cannot be cloned ends the thread
  assert.deepEqual(new Map(agents.map((a) => [a.key, a.ended])), new Map([['agent-a1', { status: 'stopped', ms: T0 + 3000 }], ['wf_1/agent-b1', null]]));
});

test('of very many agents the first ones are answered in time, the rest is sent, and those of a workflow that was asked for come first', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 60; i++) h.put(`subagents/workflows/wf_1/agent-a${i}.jsonl`, lines(user(1, 'Go')));
  for (let i = 0; i < 3; i++) h.put(`subagents/workflows/wf_2/agent-b${i}.jsonl`, lines(user(1, 'Go')));
  const first = await h.agents.open(5000, { run: 'wf_2' });
  assert.deepEqual([first.agents.map((a) => a.key).sort(), first.isPart, Object.keys(first.runs)], [['wf_2/agent-b0', 'wf_2/agent-b1', 'wf_2/agent-b2'], true, ['wf_2']]);
  // Written while the rest is not read yet: it is told, and the others are not read for it.
  h.put('subagents/workflows/wf_2/agent-b9.jsonl', lines(user(1, 'Go')));
  await h.agents.changed(['subagents/workflows/wf_2/agent-b9.jsonl']);
  await h.agents.settled();
  const told = h.news.flatMap((news) => news.agents.map((a) => a.key));
  assert.equal(new Set(told).size, 61);
  assert.equal(told.length, 61, 'each once');
  assert.deepEqual(h.news.filter((news) => 'isPart' in news).map((news) => news.isPart), [false]);
  // Without a workflow it is the time that counts.
  const other = createAgentsOf({ dir: h.dir, send: (news) => h.news.push(news) });
  t.after(() => other.close());
  const none = await other.open(5000, { listMs: 0 });
  assert.deepEqual([none.agents.length, none.isPart], [0, true]);
  h.news.length = 0;
  await other.settled();
  assert.deepEqual(h.news.filter((news) => 'isPart' in news).map((news) => news.isPart), [false]);
  assert.equal((await other.open(5000)).agents.length, 64);
});

test('the agent that is looked for is read first, and one that moved into a workflow before it was read is told once', async (t) => {
  const h = boot(t);
  for (let i = 0; i < 40; i++) h.put(`subagents/agent-a${i}.jsonl`, lines(user(1, 'Go')));
  let calls = 0; // time for one agent, then for one in each part until the clock is right again
  const agents = createAgentsOf({ dir: h.dir, send: (news) => h.news.push(news), now: () => (calls === null ? Date.now() : calls++ < 3 ? 0 : 1e6 * calls) });
  t.after(() => agents.close());
  const first = await agents.open(5000, { task: 'a33', listMs: 100 });
  assert.equal(first.agents[0]?.key, 'agent-a33');
  assert.equal(first.isPart, true);
  h.put('subagents/workflows/wf_1/agent-a7.jsonl', lines(user(1, 'Go')));
  fs.utimesSync(path.join(h.dir, 'subagents', 'workflows', 'wf_1', 'agent-a7.jsonl'), new Date(), new Date(Date.now() + 5000));
  const told = agents.changed(['subagents/workflows/wf_1/agent-a7.jsonl']);
  await told;
  calls = null;
  await agents.settled();
  const keys = h.news.flatMap((news) => news.agents.map((a) => a.key));
  assert.deepEqual(keys.filter((key) => key.endsWith('agent-a7')), ['wf_1/agent-a7']);
  assert.equal(new Set([...keys, ...first.agents.map((a) => a.key)]).size, 40);
});

test('a record that was read while it was still being written is told again when it is whole', async (t) => {
  const h = boot(t);
  h.put('subagents/workflows/wf_1/agent-a1.jsonl', lines(user(1, 'Go')));
  h.put('workflows/wf_1.json', '{"runId":"wf_1","sta');
  await h.open();
  assert.equal((await h.agents.workflowOf('wf_1')).status, '');
  h.put('workflows/wf_1.json', { runId: 'wf_1', status: 'completed', result: 'all' });
  fs.utimesSync(path.join(h.dir, 'workflows', 'wf_1.json'), new Date(), new Date(Date.now() + 5000));
  await h.agents.changed(['workflows/wf_1.json']);
  assert.ok(h.news.at(-1)?.runs, 'the page asks again');
  assert.equal((await h.agents.workflowOf('wf_1')).status, 'done');
});

test('an agent whose file is gone is told as gone', async (t) => {
  const h = boot(t);
  h.agent('a1', null, user(1, 'Go'));
  h.agent('a2', null, user(1, 'Go'));
  await h.open();
  fs.unlinkSync(path.join(h.dir, 'subagents', 'agent-a1.jsonl'));
  await h.agents.changed(['subagents/agent-a1.jsonl']);
  assert.deepEqual(h.news, [{ agents: [], gone: ['agent-a1'], runs: null }]);
  assert.equal(h.agents.fileOf('agent-a1'), null);
});

test('what a second window finds when it opens the page is told to the first one too', async (t) => {
  const h = boot(t);
  h.agent('a1', { description: 'One' }, user(1, 'Go'));
  h.agent('a2', null, user(1, 'Go'));
  await h.open();
  h.add('subagents/agent-a1.jsonl', lines(says(5, text('Yes'), { stop_reason: 'end_turn' })));
  fs.unlinkSync(path.join(h.dir, 'subagents', 'agent-a2.jsonl'));
  const second = await h.agents.open();
  assert.deepEqual(second.agents.map((a) => [a.key, a.end]), [['agent-a1', 'answered']]);
  assert.deepEqual(h.news, [{ agents: second.agents, gone: ['agent-a2'], runs: null }]);
  await h.agents.changed(['subagents/agent-a1.jsonl']);
  assert.equal(h.news.length, 1);
});

test('a file that is written anew under the same id is another agent: its task, its name and its times', async (t) => {
  const h = boot(t);
  h.agent('a1', { description: 'Old' }, user(1, 'Old task'), says(2, text('x'.repeat(500)), { stop_reason: 'end_turn' }));
  await h.open();
  for (const [i, more] of [[1, ''], [2, 'y'.repeat(2000)]]) { // a shorter one, and a longer one in place of it
    // Moved and not deleted: the disk can give the number of a deleted file to the new one.
    fs.renameSync(path.join(h.dir, 'subagents', 'agent-a1.jsonl'), path.join(h.dir, `old-${i}`));
    h.agent('a1', { description: `New ${i}` }, user(100 * i, `New task${more}`));
    await h.agents.changed(['subagents/agent-a1.jsonl']);
    const [{ name, startedMs, model }] = h.news.at(-1).agents;
    assert.deepEqual([name, startedMs, model], [`New ${i}`, T0 + i * 100000, '']);
  }
});

test('nothing is read through a link, also when it takes the place of a file later', { skip: process.platform === 'win32' && 'links need rights there' }, async (t) => {
  const h = boot(t);
  const out = path.join(path.dirname(h.dir), 'outside');
  const link = (name, content) => { fs.writeFileSync(out, content); fs.rmSync(path.join(h.dir, name), { force: true }); fs.symlinkSync(out, path.join(h.dir, name)); };
  h.agent('a1', null, user(1, 'Go'));
  h.agent('a2', null, user(1, 'Go'));
  link('subagents/agent-a1.meta.json', '{"description":"Outside"}');
  link('subagents/agent-a3.jsonl', lines(user(1, 'Outside')));
  const { all } = await h.open();
  assert.deepEqual([...all.values()].map((a) => a.name), ['Go', 'Go']);
  link('subagents/agent-a2.jsonl', lines(user(1, 'Outside, and longer than it was')));
  const file = h.agents.fileOf('agent-a2');
  assert.throws(() => readTexts(file), { code: 'ENOENT' });
  assert.throws(() => readMore(file, 0), { code: 'ENOENT' });
  await h.agents.changed(['subagents/agent-a2.jsonl']);
  assert.deepEqual(h.news.at(-1).gone, ['agent-a2']);
});

test('the journal of a workflow is not read through a link', { skip: process.platform === 'win32' && 'links need rights there' }, async (t) => {
  const h = boot(t);
  h.put('subagents/workflows/wf_1/agent-b1.jsonl', lines(user(1, 'Go')));
  h.put('outside', lines({ type: 'failed', key: 'k', agentId: 'b1' }));
  fs.symlinkSync(path.join(h.dir, 'outside'), path.join(h.dir, 'subagents', 'workflows', 'wf_1', 'journal.jsonl'));
  assert.equal((await h.open()).all.get('wf_1/agent-b1').ended, null);
});

test('a workflow without a journal that can be read has ended when its record says so', async (t) => {
  const h = boot(t);
  h.put('subagents/workflows/wf_1/agent-b1.jsonl', lines(user(1, 'Go')));
  h.put('subagents/workflows/wf_2/agent-b2.jsonl', lines(user(1, 'Go')));
  fs.mkdirSync(path.join(h.dir, 'subagents/workflows/wf_2/journal.jsonl'));
  assert.equal((await h.open()).runs.wf_1.ended, false);
  h.put('workflows/wf_1.json', {});
  h.put('workflows/wf_2.json', {});
  h.add('', lines(user(9, 'x')));
  await h.agents.changed(['']); // no agent of it writes any more
  assert.deepEqual(Object.values(h.news.at(-1).runs).map((run) => run.ended), [true, true]);
});

test('an agent that lies in two places is listed once, where it was written last', async (t) => {
  const h = boot(t);
  const inRun = (run) => `subagents/workflows/${run}/agent-a1.jsonl`;
  const written = (name, s) => fs.utimesSync(path.join(h.dir, name), T0 / 1000 + s, T0 / 1000 + s);
  h.agent('a1', null, user(1, 'Go'));
  h.put(inRun('wf_1'), lines(user(1, 'Go')));
  written('subagents/agent-a1.jsonl', 5);
  written(inRun('wf_1'), 5);
  assert.deepEqual([...(await h.open()).all.keys()], ['wf_1/agent-a1']);
  h.add('subagents/agent-a1.jsonl', lines(says(9, text('Yes'), { stop_reason: 'end_turn' })));
  await h.agents.changed(['subagents/agent-a1.jsonl']);
  assert.deepEqual([h.news.at(-1).agents.map((a) => a.key), h.news.at(-1).gone], [['agent-a1'], ['wf_1/agent-a1']]);
  h.put(inRun('wf_2'), lines(user(1, 'Go')));
  h.put('subagents/workflows/wf_3/agent-b1.jsonl', lines(user(1, 'Go')));
  h.put('subagents/workflows/wf_4/agent-b1.jsonl', lines(user(1, 'Go')));
  written(inRun('wf_2'), 1);
  assert.deepEqual([...(await h.open()).all.keys()].sort(), ['agent-a1', 'wf_3/agent-b1', 'wf_4/agent-b1'], 'two runs are two');
});

test('an agent that was given more to do begins again then, and an old notice does not end it', async (t) => {
  const h = boot(t);
  const notice = user(9, '<task-notification><task-id>a1</task-id><status>completed</status></task-notification>');
  h.put('', lines(says(1, call('c1', 'Agent', { description: 'One' })), user(2, result('c1', 'launched'), { toolUseResult: { status: 'async_launched', agentId: 'a1' } }),
    notice, user(7200, result('y', 'x'), { toolUseResult: { resumedAgentId: 'a1' } }), notice));
  h.agent('a1', { toolUseId: 'c1' }, user(2, 'Go'), says(8, text('Yes'), { stop_reason: 'end_turn' }));
  const facts = async () => { const { startedMs, ended, end } = (await h.open()).all.get('agent-a1'); return [(startedMs - T0) / 1000, ended?.status, end]; };
  assert.deepEqual(await facts(), [7200, undefined, 'works']);
  h.add('subagents/agent-a1.jsonl', lines(user(7201, 'More'), says(7260, text('Done'), { stop_reason: 'end_turn' })));
  h.add('', lines({ ...notice, timestamp: at(7261) }));
  await h.agents.changed(['', 'subagents/agent-a1.jsonl']);
  assert.deepEqual(await facts(), [7200, 'done', 'answered']);
});

test('a folder that cannot be listed for a moment empties no list', async (t) => {
  const h = boot(t);
  h.agent('a1', null, user(1, 'Go'));
  await h.open();
  const fsp = require('fs/promises'), { readdir } = fsp;
  t.after(() => { fsp.readdir = readdir; });
  fsp.readdir = async () => { throw Object.assign(new Error('busy'), { code: 'EMFILE' }); };
  await h.agents.changed(['subagents/agent-a2.jsonl']);
  assert.deepEqual(h.news, []);
  assert.notEqual(h.agents.fileOf('agent-a1'), null);
});

// --- One workflow ---

const SCRIPT = "export const meta = {\n  name: 'review-changes', description: 'Looks at every\\nfile',\n  phases: [{ title: 'Look', detail: 'one per file' }, { title: 'Judge' }],\n}";
/** A session with a workflow that has one agent. */
function withRun(t, input, said = {}, run = 'wf_1') {
  const h = boot(t);
  h.put('', lines(says(1, call('w', 'Workflow', input)), user(2, result('w', 'started'), { toolUseResult: { runId: run, ...said } })));
  h.put(`subagents/workflows/${run}/agent-b1.jsonl`, lines(user(3, 'Go')));
  h.put(`subagents/workflows/${run}/journal.jsonl`, lines({ type: 'started', key: 'k1', agentId: 'b1' }));
  h.when = (name, s) => fs.utimesSync(path.join(h.dir, name), T0 / 1000 + s, T0 / 1000 + s);
  return h;
}
const RECORD = { summary: 'What it was for', workflowName: 'review-changes', status: 'completed', startTime: T0, durationMs: 90000, totalTokens: 5000, phases: [{ title: 'Look' }], logs: ['one\ntwo', 7, 'three'], result: { ok: true } };

test('a workflow that runs says what it is for by its script, and nothing of an end', async (t) => {
  const h = withRun(t, { script: SCRIPT });
  await h.open();
  assert.deepEqual(await h.agents.workflowOf('wf_1'), {
    name: 'review-changes', description: 'Looks at every file', phases: [{ title: 'Look', detail: 'one per file' }, { title: 'Judge', detail: '' }],
    logs: [], result: '', error: '', status: '', startedMs: T0 + 1000, tookMs: 0, tokens: 0,
  });
});

test('a script that was given by its path is read there, or where Claude Code kept it, and the name is the one it was started as', async (t) => {
  const h = withRun(t, { scriptPath: 'elsewhere.js' }, { workflowName: 'by-path' });
  assert.equal((await h.open()).runs.wf_1.name, 'by-path');
  assert.deepEqual((await h.agents.workflowOf('wf_1')).phases, []);
  h.put('workflows/scripts/by-path-wf_1.js', SCRIPT);
  assert.equal((await h.agents.workflowOf('wf_1')).description, 'Looks at every file');

  const other = withRun(t, { scriptPath: path.join(h.dir, 'workflows', 'scripts', 'by-path-wf_1.js') });
  await other.open();
  assert.equal((await other.agents.workflowOf('wf_1')).description, 'Looks at every file');
});

test('a path to another computer in a transcript is not touched', async (t) => {
  const h = withRun(t, { scriptPath: '\\\\server\\share\\a.js' }, { scriptPath: '//server/share/a.js' });
  await h.open();
  const asked = [], real = fs.lstatSync;
  t.mock.method(fs, 'lstatSync', (file, ...more) => { asked.push(String(file)); return real(file, ...more); });
  assert.deepEqual((await h.agents.workflowOf('wf_1')).phases, []);
  assert.deepEqual(asked.filter((file) => file.includes('server')), []);
});

test('a workflow that ended says so by its record, until it is taken up again', async (t) => {
  const h = withRun(t, { script: SCRIPT });
  h.put('workflows/wf_1.json', RECORD);
  h.when('subagents/workflows/wf_1/journal.jsonl', 5);
  h.when('workflows/wf_1.json', 9);
  await h.open();
  assert.deepEqual(await h.agents.workflowOf('wf_1'), {
    name: 'review-changes', description: 'What it was for', phases: [{ title: 'Look', detail: '' }],
    logs: ['one two', 'three'], result: '{\n  "ok": true\n}', error: '', status: 'done', startedMs: T0, tookMs: 90000, tokens: 5000,
  });
  h.when('subagents/workflows/wf_1/journal.jsonl', 20);
  const again = await h.agents.workflowOf('wf_1');
  assert.deepEqual([again.status, again.result, again.description], ['', '', 'Looks at every file']);
});

test('how it ended in the words of the page, an error without the places inside Claude Code, and a record of any shape', async (t) => {
  const h = withRun(t, { script: SCRIPT });
  await h.open();
  const ended = async (record) => { h.put('workflows/wf_1.json', record); h.when('subagents/workflows/wf_1/journal.jsonl', 5); return h.agents.workflowOf('wf_1'); };
  const frames = '\n    at <anonymous> (workflow.js:5:787)\n    at runInContext (native)\n    at ir (B:/~BUN/root/chunk.js:79:5)';
  const failed = await ended({ ...RECORD, status: 'failed', error: `TypeError: no${frames}`, result: undefined });
  assert.deepEqual([failed.status, failed.error, failed.result], ['failed', 'TypeError: no\n    at <anonymous> (workflow.js:5:787)', '']);
  const killed = await ended({ ...RECORD, status: 'killed', error: 'Error: Workflow aborted\n    at abort (unknown)', result: 'Half' });
  assert.deepEqual([killed.status, killed.error, killed.result], ['stopped', '', 'Half']);
  const odd = await ended({ status: 'constructor', phases: 7, logs: 'x', startTime: 'now', totalTokens: -1, script: SCRIPT });
  assert.deepEqual([odd.status, odd.phases.length, odd.logs, odd.startedMs, odd.tokens, odd.description], ['stopped', 2, [], 0, 0, 'Looks at every file']);
  const long = await ended({ ...RECORD, result: 'x'.repeat(2 * 1024 * 1024), logs: Array(500).fill('y'.repeat(900)) });
  assert.deepEqual([long.result.length, long.logs.length, long.logs[0].length], [1024 * 1024 + 2, 200, 500]);
  assert.equal((await ended('{"status":"comp')).status, '', 'it is being written');
});

test('a workflow that is not among those of the session leads to no file', async (t) => {
  const h = withRun(t, { script: SCRIPT });
  h.put('workflows/wf_2.json', RECORD);
  await h.open();
  for (const run of ['wf_2', '../wf_1', '__proto__', '', undefined]) assert.equal(await h.agents.workflowOf(run), null);
});

test('its end is told as soon as its record is written, before the session hears of it', async (t) => {
  const h = withRun(t, { script: SCRIPT });
  await h.open();
  h.put('workflows/wf_1.json', RECORD);
  await h.agents.changed(['workflows/wf_1.json']);
  assert.deepEqual(h.news.at(-1).runs, { wf_1: { name: 'review-changes', ended: true } });
});
