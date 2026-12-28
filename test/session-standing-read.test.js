'use strict';
// What was said last in a session, for the text on its card (session-standing-read.js), and who reads it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { standingOf } = require('../session-standing-read');
const { createFilesOfSessions } = require('../workers/session-files');

let clock = 0;
const at = () => new Date(1_900_000_000_000 + ++clock * 1000).toISOString();
const user = (content, more) => ({ type: 'user', timestamp: at(), message: { role: 'user', content }, ...more });
const says = (...content) => ({ type: 'assistant', timestamp: at(), message: { role: 'assistant', model: 'claude-x', content } });
const text = (words) => ({ type: 'text', text: words });
const call = (id, name, input) => ({ type: 'tool_use', id, name, input });
const result = (id) => user([{ type: 'tool_result', tool_use_id: id, content: 'ok' }]);

function transcript(t, entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'standing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 's1.jsonl');
  fs.writeFileSync(file, entries.map((entry) => JSON.stringify(entry)).join('\n') + '\n');
  return file;
}
const of = (t, ...entries) => standingOf(transcript(t, entries));
const lines = ({ pieces }) => pieces.map(({ who, text: words }) => `${who}: ${words}`);

test('what both said, in order, with the time of the last word of each', async (t) => {
  const asked = user('Paint the gate');
  const last = says(text('The gate is blue.\n\nNow the hinges.'));
  const found = await of(t, asked, says(text('I begin.')), says(call('t1', 'Bash', { command: 'x' })), result('t1'), last, says(call('t2', 'Bash', { command: 'y' })));
  assert.deepEqual(lines(found), ['user: Paint the gate', 'claude: I begin.', 'claude: The gate is blue.\nNow the hinges.']);
  assert.deepEqual([found.typedMs, found.wordsMs], [asked, last].map((entry) => Date.parse(entry.timestamp)), 'a tool is no word');
});

test('a command run with "!" is no word for a text, but the user did something', async (t) => {
  const said = says(text('Run the start.'));
  const ran = user('<bash-input>npm start</bash-input>');
  const found = await of(t, user('Paint'), said, ran);
  assert.deepEqual(lines(found), ['user: Paint', 'claude: Run the start.']);
  assert.deepEqual([found.typedMs, found.wordsMs], [ran, said].map((entry) => Date.parse(entry.timestamp)));
});

test('three messages of the user and eight pieces of Claude, the newest', async (t) => {
  const found = await of(t, ...[1, 2, 3, 4].flatMap((n) => [user(`Message ${n}`), ...[1, 2, 3, 4].map((m) => says(text(`Answer ${n}.${m}`)))]));
  assert.deepEqual(lines(found), ['user: Message 2', 'user: Message 3', ...[1, 2, 3, 4].map((m) => `claude: Answer 3.${m}`), 'user: Message 4', ...[1, 2, 3, 4].map((m) => `claude: Answer 4.${m}`)]);
});

test('6000 characters of Claude at most, and a long one with its beginning and its end', async (t) => {
  const long = (name) => `${name} begins. ${'word '.repeat(2000)}${name} ends.`;
  const { pieces } = await of(t, user('x'.repeat(900)), says(text(long('One'))), says(text(long('Two'))), says(text(long('Three'))));
  assert.equal(pieces[0].text.length, 300);
  assert.ok(pieces.slice(1).reduce((sum, one) => sum + one.text.length, 0) <= 6010);
  assert.match(pieces.at(-1).text, /^Three begins\.[^]* \u2026 [^]*Three ends\.$/);
  assert.match(pieces.at(-2).text, /Two ends\.$/);
});

test('a secret is hidden before anything is cut', async (t) => {
  const { pieces } = await of(t, user(`${'a '.repeat(145)}ghp_${'q1W2'.repeat(9)}`), says(text(`${'b '.repeat(745)}ghp_${'q1W2'.repeat(9)} ${'c '.repeat(2000)}`)));
  assert.doesNotMatch(JSON.stringify(pieces), /ghp_|q1W/);
});

test('an open question is told, one with an answer not', async (t) => {
  const ask = (id, question) => says(call(id, 'AskUserQuestion', { questions: [{ question }] }));
  assert.deepEqual(lines(await of(t, user('Paint'), ask('t1', 'Which color?'), result('t1'), ask('t2', 'And the hinges?'))), ['user: Paint', 'user: ok', 'asks: And the hinges?']);
  const chosen = user([{ type: 'tool_result', tool_use_id: 't1', content: [{ type: 'text', text: '"Which color?"="Blue"' }] }]);
  const found = await of(t, user('Paint'), says(text('Two would do.')), ask('t1', 'Which color?'), chosen, says(call('t2', 'Bash', { command: 'x' })), result('t2'));
  assert.deepEqual(lines(found), ['user: Paint', 'claude: Two would do.', 'user: "Which color?"="Blue"']);
  assert.deepEqual([found.typedMs, found.wordsMs], [Date.parse(chosen.timestamp), Date.parse(chosen.timestamp)], 'as if it had been typed');
  const refused = user([{ type: 'tool_result', tool_use_id: 't1', is_error: true, content: 'The user does not want this.' }]);
  assert.deepEqual(lines(await of(t, user('Paint'), ask('t1', 'Which color?'), refused)), ['user: Paint']);
});

test('the answers to long questions and the approval of a long plan are there', async (t) => {
  const [one, two] = ['a'.repeat(280), 'b'.repeat(280)];
  const answer = user([{ type: 'tool_result', tool_use_id: 't1', content: `Your questions have been answered: "${one}"="Blue", "${two}"="Oak"` }]);
  const found = await of(t, user('Paint'), says(call('t1', 'AskUserQuestion', { questions: [{ question: one }, { question: two }] })), answer);
  assert.match(found.pieces.at(-1).text, /="Blue".*="Oak"/);
  const steps = 'One more step. '.repeat(3000);
  const approval = { ...user([{ type: 'tool_result', tool_use_id: 't2', content: `User has approved your plan. ${steps}` }]), toolUseResult: { plan: steps } };
  const approved = await of(t, user('Paint'), says(call('t2', 'ExitPlanMode', { plan: steps })), approval);
  assert.equal(approved.typedMs, Date.parse(approval.timestamp));
  assert.match(approved.pieces.at(-1).text, /^User has approved your plan\./);
  assert.equal(approved.pieces.at(-1).text.length, 300);
});

test('what nobody typed, a helper, an error, code and a command of the program are left out', async (t) => {
  const found = await of(t, user('Paint the gate'), says(text('Done:\n\n```js\nsecretCode()\n```\n\nIt is blue.')),
    user('<task-notification>\n<task-id>a</task-id>\n</task-notification>'), { ...says(text('I am a helper')), isSidechain: true },
    { ...says(text('API Error')), isApiErrorMessage: true }, user('<command-name>/cost</command-name>'), user('<local-command-stdout>$1</local-command-stdout>'));
  assert.deepEqual(lines(found), ['user: Paint the gate', 'claude: Done:\nIt is blue.']);
  assert.deepEqual(await of(t, { type: 'summary' }), { pieces: [], wordsMs: 0, typedMs: 0 });
});

test('the thread answers for it, and null without a transcript', async (t) => {
  const file = transcript(t, [user('Paint'), says(text('Blue.'))]);
  const posted = [];
  const { handle } = createFilesOfSessions({ post: (msg) => posted.push(msg) });
  await handle({ type: 'standing', ask: 1, dir: file.slice(0, -6) });
  await handle({ type: 'standing', ask: 2, dir: path.join(path.dirname(file), 'none') });
  assert.deepEqual([posted[0].list.pieces.length, posted[1].list], [2, null]);
});

test('one character that is left is no way around the 6000', async (t) => {
  const { pieces } = await of(t, user('x'), ...[2500, 2999, 3000].map((length) => says(text('y'.repeat(length)))));
  assert.deepEqual(pieces.map((one) => one.text.length), [1, 2999, 3000]);
});
