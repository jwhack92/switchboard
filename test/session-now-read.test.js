'use strict';
// The last words of a session and what it does now, for its card (session-now-read.js), and who asks.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lastNow } = require('../session-now-read');
const { saysOf } = require('../public/active-model');
const { createFilesOfSessions } = require('../workers/session-files');

const user = (content, more) => ({ type: 'user', message: { role: 'user', content }, ...more });
const says = (...content) => ({ type: 'assistant', message: { role: 'assistant', content } });
const text = (words) => ({ type: 'text', text: words });
const call = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (id, content = 'ok') => user([{ type: 'tool_result', tool_use_id: id, content }]);

function transcript(t, entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'now-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 's1.jsonl');
  fs.writeFileSync(file, entries.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry))).join('\n') + '\n');
  return file;
}
const NONE = { said: '', full: '', end: '', last: '', asks: '', notes: '', doing: '', did: '', typed: '', asked: '' };
const of = (t, ...entries) => lastNow(transcript(t, entries));

test('the beginning and the end of the last answer, and the call that has no result yet', async (t) => {
  assert.deepEqual(await of(t, user('Paint the gate'),
    says(text('I looked at the gate.\n\nThe hinges are **fine**. Now I paint it.')), says(call('t1', 'Bash', { command: 'npm test', description: 'Run the tests' }))),
  { ...NONE, asked: 'Paint the gate', said: 'I looked at the gate. The hinges are fine. Now I paint it.', full: 'I looked at the gate. The hinges are fine. Now I paint it.', last: 'The hinges are fine. Now I paint it.', doing: 'Run the tests', did: 'Run the tests' });
});

test('a call that has its result is over', async (t) => {
  const { doing } = await of(t, user('Paint'), says(text('I begin.')), says(call('t1', 'Bash', { command: 'npm test' })), result('t1'));
  assert.equal(doing, '');
});

test('a paragraph that only leads to a list is not the last word', async (t) => {
  const { last } = await of(t, user('Paint'), says(text('Two hinges are loose.\n\nThis is what I do next:')));
  assert.equal(last, 'Two hinges are loose.');
});

test('what was said before the message of the user is no word of this turn', async (t) => {
  const found = await of(t, user('Paint'), says(text('It is painted.')), user('And the fence?'));
  assert.deepEqual(found, { ...NONE, said: 'It is painted.', full: 'It is painted.', typed: 'And the fence?', asked: 'And the fence?' });
});

// Answers as Claude Code writes them, and what a card says while the turn goes on and once it is over.
const card = async (t, state, ...entries) => saysOf({ state }, { now: await of(t, ...entries) });

test('a list at the end comes with the line that leads to it, also when that is a heading', async (t) => {
  const paint = (lead) => says(text(`The gate is painted.\n\n${lead}\n\n- the fence\n- the lamp`));
  assert.equal(await card(t, 'running', user('Paint'), paint('## What is left')), 'What is left: \u2022 the fence \u2022 the lamp');
  assert.equal(await card(t, 'running', user('Paint'), paint('What is left:')), 'What is left: \u2022 the fence \u2022 the lamp');
  assert.equal(await card(t, 'running', user('Paint'), says(text('Next:\n\n1. Sand it\n\n2. Paint it'))), 'Next: 1. Sand it 2. Paint it');
  assert.equal(await card(t, 'ready', user('Paint'), paint('## What is left')), 'The gate is painted. What is left: \u2022 the fence \u2022 the lamp');
});

test('a finished one that asks something at its end says that, with the choices', async (t) => {
  const long = 'I looked at every gate on the quay, and most of them can be painted from the outside without a boat. ';
  const of1 = (end) => card(t, 'ready', user('Paint'), says(text(`${long}\n\n${end}`)));
  assert.equal(await of1('Shall I paint the two others as well?'), 'Shall I paint the two others as well?');
  assert.equal(await of1(`${long}Shall I paint the two others as well?`), 'Shall I paint the two others as well?');
  assert.equal(await of1(`${long}Shall I paint the others, e.g. those at the pier?`), 'Shall I paint the others, e.g. those at the pier?');
  assert.equal(await of1('Which color?\n\n1. Red\n2. Blue'), 'Which color? 1. Red 2. Blue');
  assert.equal(await of1('\u6b8b\u308a\u306e\u4e8c\u3064\u3082\u5857\u308a\u307e\u3059\u304b\uff1f'), '\u6b8b\u308a\u306e\u4e8c\u3064\u3082\u5857\u308a\u307e\u3059\u304b\uff1f');
  assert.match(await of1('Why was it red? The old paint came through.'), /^I looked at every gate/);
});

test('code, tables and headings are left out, unless the answer is only that', async (t) => {
  const code = '```js\nconst a = 1;\n\nmodule.exports = { a };\n```';
  assert.equal(await card(t, 'running', user('Paint'), says(text(`I add a script.\n\n${code}`))), 'I add a script.');
  assert.equal(await card(t, 'ready', user('Paint'), says(text('Run this:\n\n```sh\nnpm start\n```'))), 'Run this: npm start');
  assert.equal(await card(t, 'ready', user('Paint'), says(text('## Summary\n\nRed is faster.\n\n| a | b |\n|---|---|\n| 1 | 2 |'))), 'Red is faster.');
  assert.equal(await card(t, 'ready', user('Paint'), says(text(code))), 'const a = 1; module.exports = { a };');
});

test('a turn without a word says its last call, and before that what it was asked', async (t) => {
  const read = says(call('t1', 'Bash', { command: 'cat gate.js | head', description: 'Look at the gate' }));
  assert.equal(await card(t, 'running', user('Paint'), read, result('t1')), 'Look at the gate');
  assert.equal(await card(t, 'running', user('Paint'), says(text('Painted.')), user('And the fence?')), 'You: And the fence?');
  assert.equal(await card(t, 'running', user('Paint'), says(call('t1', 'TodoWrite', { todos: [] }))), 'You: Paint');
});

test('no command and no name of a file is ever on a card', async (t) => {
  const calls = [['Bash', { command: 'cd /w && node -e 1' }], ['PowerShell', { command: 'Get-Item x' }], ['Read', { file_path: '/w/gate.js' }], ['Edit', { file_path: '/w/gate.js' }], ['Grep', { pattern: 'a+' }], ['mcp__x__y', {}]];
  for (const [name, input] of calls) {
    assert.equal(await card(t, 'running', user('Paint the gate'), says(call('t1', name, input))), 'You: Paint the gate', name);
    assert.equal(await card(t, 'attention', user('Paint the gate'), says(call('t1', name, input))), 'You: Paint the gate', name);
  }
});

test('what Claude noted since its last words is newer than they are', async (t) => {
  const note = (thinking) => says({ type: 'thinking', thinking, signature: 's' });
  const run = (id) => says(call(id, 'Bash', { command: 'npm test', description: 'Run the tests' }));
  const shown = (...entries) => card(t, 'running', user('Paint'), ...entries);
  assert.equal(await shown(says(text('I look at the gate first.')), run('t1'), result('t1'), note('The hinges are fine, so I paint it now.'), note(''), run('t2')), 'The hinges are fine, so I paint it now.');
  assert.equal(await shown(note('The hinges come first.'), run('t1'), result('t1'), says(text('The hinges are done.')), run('t2')), 'The hinges are done.');
  assert.equal(await shown(note(''), run('t1')), 'Run the tests');
  assert.equal(await shown(note('The gate is old.'), says(text('Painted.')), user('And the fence?'), note('')), 'You: And the fence?');
  // A finished one says its answer, not what it noted on the way.
  assert.equal(await card(t, 'ready', user('Paint'), note('Nearly done.'), says(text('The gate is painted.'))), 'The gate is painted.');
});

test('interrupted before a word it says what it was asked, not the answer before that', async (t) => {
  const stop = user([text('[Request interrupted by user]')]);
  assert.equal(await card(t, 'idle', user('Paint'), says(text('Painted.')), user('And the fence?'), stop), 'You: And the fence?');
  assert.equal(await card(t, 'idle', user('Paint'), says(text('I sand it first.')), stop), 'I sand it first.');
});

test('a command of Claude Code, /clear and the shell of the user are nothing it was asked', async (t) => {
  const before = [user('Paint'), says(text('Painted.'))];
  const compacted = [user('A summary', { isCompactSummary: true }), user('<command-name>/compact</command-name>'), user('<local-command-stdout>Compacted</local-command-stdout>')];
  assert.equal(await card(t, 'idle', ...before, ...compacted), 'Painted.');
  assert.equal(await card(t, 'idle', ...before, user('<bash-input>ls</bash-input>'), user('<bash-stdout>a</bash-stdout>')), 'Painted.');
  assert.equal(await card(t, 'idle', user('<command-name>/clear</command-name>')), '');
});

test('one whose agent is back goes on with what it said', async (t) => {
  const back = user('<task-notification>\n<status>completed</status>\n</task-notification>', { origin: { kind: 'task-notification' } });
  assert.equal(await card(t, 'running', user('Paint'), says(text('Two agents paint. I look at it then.')), back), 'Two agents paint. I look at it then.');
});

test('what no model said is not its last word, but an error is', async (t) => {
  const made = (words, more) => ({ type: 'assistant', message: { role: 'assistant', model: '<synthetic>', content: [text(words)] }, ...more });
  const before = [user('Paint'), says(text('I paint.'))];
  assert.equal(await card(t, 'idle', ...before, made('No response requested.')), 'I paint.');
  assert.equal(await card(t, 'idle', ...before, made('Claude AI usage limit reached|1766530800', { isApiErrorMessage: true, error: 'rate_limit' })), 'I paint.');
  assert.equal(await card(t, 'idle', ...before, made('API Error: Overloaded', { isApiErrorMessage: true, error: 'overloaded' })), 'API Error: Overloaded');
});

test('while its question is not read from the screen, the call says it', async (t) => {
  assert.equal(await card(t, 'attention', user('Paint'), says(text('One thing.')), says(call('t1', 'AskUserQuestion', { questions: [{ question: 'Which color?' }] }))), 'Which color?');
  assert.equal(await card(t, 'attention', user('Paint'), says(call('t1', 'AskUserQuestion', { questions: 7 }))), 'Has a question for you');
  assert.equal(await card(t, 'attention', user('Plan'), says(call('t1', 'ExitPlanMode', { plan: '# Paint' }))), 'Has a plan to approve');
});

test('nothing of an agent, and of a line that is being written', async (t) => {
  const found = await of(t, user('Paint'), says(text('I begin.')), { ...says(text('I am an agent.')), isSidechain: true }, '{"type":"assistant","mess');
  assert.equal(found.said, 'I begin.');
});

test('it looks back only so far', async (t) => {
  const much = 'x'.repeat(700 * 1024);
  const entries = [user('Paint'), says(text('Long ago.'))];
  for (let i = 0; i < 4; i++) entries.push(says(call(`t${i}`, 'Bash', { command: 'cat a.js', description: `Look at part ${i}` })), result(`t${i}`, much));
  assert.deepEqual(await of(t, ...entries), { ...NONE, did: 'Look at part 3' });
});

test('the worker answers for a session, and with null for one without a transcript', async (t) => {
  const file = transcript(t, [user('Paint'), says(text('I begin.'))]);
  const posted = [];
  const files = createFilesOfSessions({ post: (msg) => posted.push(msg) });
  await files.handle({ type: 'now', ask: 1, dir: file.replace(/\.jsonl$/, '') });
  await files.handle({ type: 'now', ask: 2, dir: path.join(path.dirname(file), 'none') });
  assert.deepEqual(posted.map(({ ask, list }) => [ask, list && list.said]), [[1, 'I begin.'], [2, null]]);
});

test('a line longer than what is read at most is not read to its beginning', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'now-read-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'long.jsonl');
  const line = (type, content) => JSON.stringify({ type, message: { role: type, content } }) + '\n';
  fs.writeFileSync(file, line('user', [{ type: 'tool_result', tool_use_id: 'a', content: 'x'.repeat(12 * 1024 * 1024) }])
    + line('assistant', [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }]));
  let bytes = 0;
  const { open } = fs.promises;
  t.mock.method(fs.promises, 'open', async (...args) => {
    const handle = await open.apply(fs.promises, args);
    const read = handle.read.bind(handle);
    handle.read = async (...what) => { const got = await read(...what); bytes += got.bytesRead; return got; };
    return handle;
  });
  assert.equal((await lastNow(file)).doing, 'Run the tests');
  assert.ok(bytes <= 2 * 1024 * 1024, `${bytes} bytes were read`);
});

test('full has more of the answer than said, by the same rules', async (t) => {
  const part = 'The gate at the quay was red once, and nobody knows since when it is green. ';
  const { said, full } = await of(t, user('Paint'), says(text(`${part.repeat(6)}\n\n\`\`\`js\nconst a = 1;\n\`\`\`\n\n## Next\n\nI paint **both**.`)));
  assert.ok(said.length <= 240 && said.endsWith('\u2026'));
  assert.equal(full, `${part.repeat(6)}I paint both.`);
  const { full: long, end } = await of(t, says(text(`${part.repeat(60)}Shall I paint it?`)));
  assert.ok(end.startsWith('The gate at the quay') && end.endsWith('green. Shall I paint it?') && end.length > 1300, 'whole sentences to the end');
  assert.equal((await of(t, says(text('paint '.repeat(600))))).end, '', 'no sentence begins in it');
  assert.ok(long.length > 1400 && long.length <= 1500 && long.endsWith('\u2026'), String(long.length));
  const secret = await of(t, says(text(`${part.repeat(12)} PASSWORD=swordfish and so on.`)));
  assert.match(secret.full, /PASSWORD=\[hidden\] and so on\.$/);
});

test('what the user asked last is there after an answer too: no command, and nothing of others', async (t) => {
  const back = user('<task-notification>\n<status>completed</status>\n</task-notification>', { origin: { kind: 'task-notification' } });
  const queued = { type: 'attachment', attachment: { type: 'queued_command', prompt: 'And the lamp' } };
  const asked = async (...entries) => (await of(t, ...entries)).asked;
  const step = says(call('t1', 'Bash', { command: 'npm test' }));
  assert.equal(await asked(user('Paint the gate'), says(text('I begin.')), step, result('t1'), back, says(text('Painted.'))), 'Paint the gate');
  assert.equal(await asked(user('Paint the gate'), says(text('I begin.')), queued, says(text('Both.'))), 'And the lamp');
  assert.equal(await asked(user('Paint the gate'), user('<command-name>/deploy</command-name>\n<command-args>now</command-args>'), user('<bash-input>ls</bash-input>'), says(text('Done.'))), 'Paint the gate');
  assert.equal(await asked(user('/srv/gate is locked'), says(text('I see.'))), '/srv/gate is locked');
  assert.equal(await asked(user('x'.repeat(500)), says(text('I see.'))).then((words) => words.length), 240);
  const found = await of(t, user('Paint'), says(text('An older answer.')), says(call('t2', 'Bash', { description: 'Sand it' })), says(text('Painted.')));
  assert.deepEqual([found.said, found.did, found.typed, found.asked], ['Painted.', '', '', 'Paint'], 'the rest is as of the last answer');
});
