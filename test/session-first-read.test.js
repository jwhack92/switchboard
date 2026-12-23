'use strict';
// The message a session began with (session-first-read.js), and that the thread answers for it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { firstAsked, TEXT_MAX } = require('../session-first-read');
const { createFilesOfSessions } = require('../workers/session-files');

const user = (content, more) => ({ type: 'user', message: { role: 'user', content }, ...more });
const says = (text) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } });
const command = (name, args = '') => user(`<command-message>${name}</command-message>\n<command-name>/${name}</command-name>\n<command-args>${args}</command-args>`);
const picture = { type: 'image', source: { type: 'base64', data: 'AA==' } };

function of(t, entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'first-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 's1.jsonl');
  fs.writeFileSync(file, entries.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry))).join('\n') + '\n');
  return file;
}
const text = (t, ...entries) => firstAsked(of(t, entries))?.text ?? null;

test('the first message comes whole, with its lines, and not the ones after it', (t) => {
  const first = 'Write the notes:\n\n- read the commits\n\t- all of them';
  assert.deepEqual(firstAsked(of(t, [{ type: 'summary' }, user(first), says('Done.'), user('Now the next')])), { text: first, hasPicture: false, isTooLong: false });
  assert.equal(text(t, user('one'), user('two')), 'one', 'also when nothing answered it');
});

test('what somebody did before the work is not it: /clear, a shell command, notes of the program', (t) => {
  assert.equal(text(t, user('Caveat', { isMeta: true }), command('clear'), user('<local-command-stdout></local-command-stdout>'), user('Paint the gate'), says('ok')), 'Paint the gate');
  assert.equal(text(t, user('<bash-input>ls</bash-input>'), user('<bash-stdout>a</bash-stdout>'), user('Paint the gate')), 'Paint the gate');
  assert.equal(text(t, user('for an agent', { isSidechain: true }), user('<task-notification>x</task-notification>'), user('Paint the gate')), 'Paint the gate');
  assert.equal(text(t, command('review', 'gate.js'), user('Look at gate.js closely', { isMeta: true }), says('ok')), '/review gate.js', 'a skill is work');
  assert.equal(text(t, user('<scheduled-task name="tide" file="x">\nRead the tide\n</scheduled-task>'), says('ok')), 'Read the tide');
});

test('nothing typed is null, and a picture alone too; one beside words is said', (t) => {
  assert.equal(firstAsked(of(t, [says('hello'), '{"type":"user" broken'])), null);
  assert.equal(firstAsked(of(t, [user([picture]), says('ok')])), null);
  assert.deepEqual(firstAsked(of(t, [user([{ type: 'text', text: 'What is this?' }, picture]), says('ok')])), { text: 'What is this?', hasPicture: true, isTooLong: false });
});

test('what cannot be seen does not go along, and one that is too long says so', (t) => {
  assert.equal(text(t, user('paint\u202e the\u200b gate\u0007\r\nred')), 'paint the gate\nred');
  const joined = '\u{1f469}\u200d\u{1f527} \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645';
  assert.equal(text(t, user(joined)), joined, 'what joins an emoji or parts a word is of the text');
  assert.equal(firstAsked(of(t, [user('x'.repeat(TEXT_MAX + 1))])).isTooLong, true);
});

test('the thread answers, and null for a session without a transcript', async (t) => {
  const answers = [];
  const { handle } = createFilesOfSessions({ post: (msg) => answers.push(msg.list) });
  await handle({ type: 'first-asked', ask: 1, dir: of(t, [user('Paint the gate')]).slice(0, -'.jsonl'.length) });
  await handle({ type: 'first-asked', ask: 2, dir: '/nowhere/s2' });
  assert.deepEqual(answers, [{ text: 'Paint the gate', hasPicture: false, isTooLong: false }, null]);
});
