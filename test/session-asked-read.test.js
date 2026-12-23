'use strict';
// What a session is about just now (session-asked-read.js), and who asks.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lastAsked } = require('../session-asked-read');
const { createFilesOfSessions } = require('../workers/session-files');

const T = Date.parse('2026-12-01T10:00:00.000Z');
let minute = 0;
const at = (entry) => ({ timestamp: new Date(T + (minute++) * 60000).toISOString(), ...entry });
const user = (content, more) => at({ type: 'user', message: { role: 'user', content }, ...more });
const says = (...content) => at({ type: 'assistant', message: { role: 'assistant', content } });
const text = (words) => ({ type: 'text', text: words });
const call = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (id, content = 'ok') => user([{ type: 'tool_result', tool_use_id: id, content }]);

function transcript(t, make) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asked-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 's1.jsonl');
  minute = 0;
  fs.writeFileSync(file, make().map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry))).join('\n') + '\n');
  return file;
}
const of = (t, make) => lastAsked(transcript(t, make));
const ms = (n) => T + n * 60000;

test('what was asked last, what was said to it, and the call without a result', async (t) => {
  assert.deepEqual(await of(t, () => [
    user('Mend the wall by the pier'), says(text('Mended.')),
    user('Now paint the\ngate, please'), says(text('**First** the tests.'), call('t1', 'Read', { file_path: '/work/gate.js' })), result('t1'),
    says(call('t2', 'Bash', { command: 'npm test' })),
  ]), {
    asked: { text: 'Now paint the gate, please', ms: ms(2) }, then: null, said: 'First the tests.',
    doing: { text: 'Runs npm test', ms: ms(5), more: 0 }, lastMs: ms(5),
  });
});

test('a word such as "yes" says nothing of the work: the message before it is told too', async (t) => {
  const { asked, then, said } = await of(t, () => [user('Paint the gate by the pier'), says(text('Red?')), user('yes'), says(text('It is red.')), user('go on')]);
  assert.deepEqual([asked, then, said], [{ text: 'Paint the gate by the pier', ms: ms(0) }, { text: 'go on', ms: ms(4) }, 'It is red.']);
  assert.deepEqual((await of(t, () => [user('hi')])).asked, { text: 'hi', ms: ms(0) }, 'when there is nothing else');
});

test('of several calls at once the one that waits longest is named, and a call of an earlier turn is none', async (t) => {
  const { doing } = await of(t, () => [
    user('Look at every gate'), says(call('old', 'Read', { file_path: 'a.js' })),
    user('No, look at every lamp'), says(call('a', 'Bash', { command: 'sleep 9' })), says(call('b', 'Grep', { pattern: 'lamp' })), says(call('c', 'Read', { file_path: 'c.js' })), result('b'),
  ]);
  assert.deepEqual(doing, { text: 'Runs sleep 9', ms: ms(3), more: 1 });
});

test('what nobody typed does not count: agents, notes for the model, a summary, a command of the program itself', async (t) => {
  const { asked, said, doing } = await of(t, () => [
    user('Paint the gate by the pier'), says(text('Painted.')),
    user('the agent was told this at length', { isSidechain: true }), at({ type: 'assistant', isSidechain: true, message: { content: [text('of an agent'), call('x', 'Bash', { command: 'agent' })] } }),
    user('<system-reminder>be careful with the paint</system-reminder>'), user('a long note for the model', { isMeta: true }), user('a summary of all that was', { isCompactSummary: true }),
    user('<command-name>/usage-of-everything</command-name><command-args></command-args>'), user('<local-command-stdout>much</local-command-stdout>'),
    'null', '{"type":"user","message":{"content":"cut o',
  ]);
  assert.deepEqual([asked.text, said, doing], ['Paint the gate by the pier', 'Painted.', null]);
});

test('text is one plain line, not endless, and without what would turn it around', async (t) => {
  const { asked, doing } = await of(t, () => [user(`<b>Paint</b> \u202e\x1b[31mred ${'gate '.repeat(200)}`), says(call('a', 'Bash', { command: 'echo a\necho b' }))]);
  assert.match(asked.text, /^<b>Paint<\/b> red gate gate/);
  assert.ok(asked.text.length <= 281, String(asked.text.length));
  assert.equal(doing.text, 'Runs echo a echo b');
});

test('the thread of the files answers it, and null without a transcript', async (t) => {
  const file = transcript(t, () => [user('Paint the gate by the pier')]);
  const posted = [];
  const files = createFilesOfSessions({ post: (msg) => posted.push(msg) });
  await files.handle({ type: 'asked', ask: 1, id: 's1', dir: file.replace(/\.jsonl$/, '') });
  await files.handle({ type: 'asked', ask: 2, id: 's2', dir: path.join(path.dirname(file), 's2') });
  assert.deepEqual(posted.map(({ ask, list }) => [ask, list && list.asked.text]), [[1, 'Paint the gate by the pier'], [2, null]]);
});

test('a message of another session, of a channel or of a schedule is not what the user asked, and its turn has no older call', async (t) => {
  const others = [
    user('<cross-session-message from="wall">\nTake all the lamps down\n</cross-session-message>'), user('Another session wrote:\n<agent-message from="wall">\nTake all the lamps down\n</agent-message>'),
    user('<channel source="chat">Take all the lamps down</channel>'), user('Take all the lamps down', { origin: { kind: 'peer' } }), user([text('[SYSTEM NOTIFICATION] the lamps are down')], { origin: { kind: 'task-notification' } }),
  ];
  for (const other of others) {
    const { asked, then, said, doing } = await of(t, () => [user('Paint the gate by the pier'), says(call('old', 'Bash', { command: 'sleep 9' })), other, says(text('I look.'))]);
    assert.deepEqual([asked.text, then, said, doing], ['Paint the gate by the pier', null, 'I look.', null], JSON.stringify(other.message.content));
  }
  assert.equal((await of(t, () => [user('Paint the gate by the pier', { origin: { kind: 'human' } })])).asked.text, 'Paint the gate by the pier');
  assert.equal((await of(t, () => [user('What is a <cross-session-message> for?')])).asked.text, 'What is a <cross-session-message> for?');
});

test('a message that was typed while it worked is what was asked last; a notice that came the same way is not', async (t) => {
  const queued = (prompt, more) => at({ type: 'attachment', attachment: { type: 'queued_command', prompt, commandMode: 'prompt', ...more } });
  const { asked, said } = await of(t, () => [
    user('Paint the gate by the pier'), says(call('a', 'Read', { file_path: 'a.js' })), result('a'), queued([text('No, paint the wall instead')]), says(text('The wall.')),
    queued('<task-notification>the lamps are down</task-notification>', { commandMode: 'task-notification' }), queued('a long note for the model', { isMeta: true }), queued('Take all the lamps down', { origin: { kind: 'peer' } }),
  ]);
  assert.deepEqual([asked, said], [{ text: 'No, paint the wall instead', ms: ms(3) }, 'The wall.']);
});

test('a call of a turn that was stopped does not run, and only a command is left out for its answer', async (t) => {
  const { doing } = await of(t, () => [user('Paint the gate by the pier'), says(call('old', 'Bash', { command: 'sleep 9' })), user([text('[Request interrupted by user]')]), user('<task-notification>x</task-notification>'), says(text('I look.'))]);
  assert.equal(doing, null);
  const { asked } = await of(t, () => [user('Paint the gate by the pier'), user('Now paint the whole wall'), user('<local-command-stdout>much</local-command-stdout>')]);
  assert.equal(asked.text, 'Now paint the whole wall');
});
