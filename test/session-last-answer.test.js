'use strict';
// session-last-answer.js: the last answer of a session is whole, is its own, and is of its last turn.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { TEXT_MAX } = require('../session-last-answer');
const { createFilesOfSessions } = require('../workers/session-files');

const START = Date.parse('2026-12-22T08:00:00Z');
const says = (text) => [{ type: 'text', text }];
const user = (content, more) => ['user', content, more];
const claude = (id, content, more, message) => ['assistant', typeof content === 'string' ? says(content) : content, more, { id, ...message }];
const USE = [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }];
const RESULT = user([{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'ok' }]);
const ESC = user(says('[Request interrupted by user for tool use]'));
const BEFORE = [user('Plan the gate'), claude('old', 'The answer before.')];

/** What a page gets for a transcript of these lines. tail: a line that is being written. */
async function read(t, lines, tail = '') {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'answer-')), 's');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  fs.writeFileSync(dir + '.jsonl', lines.map(([type, content, more, message], i) => JSON.stringify({
    type, timestamp: new Date(START + i * 1000).toISOString(), message: { role: type, content, ...message }, ...more,
  }) + '\n').join('') + tail);
  let answer;
  await createFilesOfSessions({ post: (msg) => { answer = msg; } }).handle({ type: 'last-answer', ask: 1, dir });
  assert.equal(answer.error, undefined);
  return answer.list && [answer.list.how, answer.list.text];
}

test('the last message of the turn is it, whole: its blocks, a table, code, and no thinking, no agent', async (t) => {
  const table = '| a | b |\n|---|---|\n| 1 | 2 |', code = '```js\nlight(lamp);\n```';
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('a', 'I look first.'), claude('a', USE), RESULT,
    claude('b', [{ type: 'thinking', thinking: 'Hm' }]), claude('b', table), claude('b', code), claude('s', 'An agent', { isSidechain: true })]), ['done', `${table}\n\n${code}`]);
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('b', '![A gate](gate.png)')]), ['done', '![A gate](gate.png)']);
});

test('one that was longer than a message can be has its first part too', async (t) => {
  const goesOn = user('Output token limit hit. Resume directly.', { isMeta: true });
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('a', '1. one'), goesOn, claude('b', '2. two'), goesOn, claude('c', '3. three')]), ['done', '1. one\n2. two\n3. three']);
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('a', 'Before the hook'), user('Stop hook feedback: no', { isMeta: true }), claude('b', 'After it')]), ['done', 'After it']);
});

test('300 KB are whole, and what no prompt takes is said to be too long', async (t) => {
  const long = 'a line of it\n'.repeat(24000).trim();
  assert.deepEqual(await read(t, [user('Go'), claude('a', long)]), ['done', long]);
  assert.deepEqual(await read(t, [user('Go'), claude('a', 'x'.repeat(TEXT_MAX + 1))]), ['done', '']);
});

test('words of a turn without an end are told from an answer', async (t) => {
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('a', 'I look first.'), claude('a', USE), ESC]), ['stopped', 'I look first.']);
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('a', 'I look first.'), claude('a', USE), RESULT]), ['open', 'I look first.'], 'its last words are not written yet');
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('a', 'One.')], '{"type":"assistant","message":{"id":"a"'), ['open', 'One.'], 'a line is being written');
  const resumed = claude('n', 'No response requested.', {}, { model: '<synthetic>' });
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('a', 'I look first.'), claude('a', USE), ESC, resumed]), ['stopped', 'I look first.'], 'no model said that');
});

test('an error of the service or a limit is no answer', async (t) => {
  const error = claude('e', 'API Error: 529 Overloaded', { isApiErrorMessage: true }, { model: '<synthetic>' });
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), claude('a', 'The first half'), error]), ['failed', 'The first half']);
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), error]), ['failed', '']);
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), error, claude('a', 'It went on.')]), ['done', 'It went on.']);
});

test('never one of the turn before, but /compact and /cost are no turn', async (t) => {
  assert.deepEqual(await read(t, [...BEFORE, user('Go')]), ['open', '']);
  assert.deepEqual(await read(t, [...BEFORE, user('Go'), ESC]), ['stopped', '']);
  const compact = [user('The conversation so far', { isCompactSummary: true }), user('<command-name>/compact</command-name>'), user('<local-command-stdout>Compacted</local-command-stdout>')];
  assert.deepEqual(await read(t, [...BEFORE, ...compact]), ['done', 'The answer before.']);
  assert.equal(await read(t, [user('<command-name>/clear</command-name>'), user('<local-command-stdout></local-command-stdout>')]), null);
});
