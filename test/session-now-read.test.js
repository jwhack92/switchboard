'use strict';
// The last words of a session and what it does now, for its card (session-now-read.js), and who asks.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lastNow } = require('../session-now-read');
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
const of = (t, ...entries) => lastNow(transcript(t, entries));

test('the beginning and the end of the last answer, and the call that has no result yet', async (t) => {
  assert.deepEqual(await of(t, user('Paint the gate'),
    says(text('I looked at the gate.\n\nThe hinges are **fine**. Now I paint it.')), says(call('t1', 'Bash', { command: 'npm test' }))),
  { said: 'I looked at the gate. The hinges are fine. Now I paint it.', last: 'The hinges are fine. Now I paint it.', doing: 'Runs npm test' });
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
  assert.deepEqual(found, { said: 'It is painted.', last: '', doing: '' });
});

test('nothing of an agent, and of a line that is being written', async (t) => {
  const found = await of(t, user('Paint'), says(text('I begin.')), { ...says(text('I am an agent.')), isSidechain: true }, '{"type":"assistant","mess');
  assert.equal(found.said, 'I begin.');
});

test('it looks back only so far', async (t) => {
  const much = 'x'.repeat(700 * 1024);
  const entries = [user('Paint'), says(text('Long ago.'))];
  for (let i = 0; i < 4; i++) entries.push(says(call(`t${i}`, 'Read', { file_path: 'a.js' })), result(`t${i}`, much));
  assert.deepEqual(await of(t, ...entries), { said: '', last: '', doing: '' });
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
    + line('assistant', [{ type: 'tool_use', id: 'b', name: 'Bash', input: { command: 'npm test' } }]));
  let bytes = 0;
  const { open } = fs.promises;
  t.mock.method(fs.promises, 'open', async (...args) => {
    const handle = await open.apply(fs.promises, args);
    const read = handle.read.bind(handle);
    handle.read = async (...what) => { const got = await read(...what); bytes += got.bytesRead; return got; };
    return handle;
  });
  assert.equal((await lastNow(file)).doing, 'Runs npm test');
  assert.ok(bytes <= 2 * 1024 * 1024, `${bytes} bytes were read`);
});
