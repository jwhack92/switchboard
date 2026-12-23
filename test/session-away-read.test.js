'use strict';
// What a session said and changed while the user was away: read from the end of its transcript.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lastWords, lastAnswer, plainParagraph, TEXT_MAX, ANSWER_MAX } = require('../session-away-read');
const { createFilesOfSessions } = require('../workers/session-files');

const START = Date.parse('2026-12-22T08:00:00Z');
const SECRET = `sk-ant-${'a1b2c3d4'.repeat(4)}`;

function transcript(t, entries) {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'away-')), 's');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true, force: true }));
  fs.writeFileSync(dir + '.jsonl', entries.map(([minute, type, content, more]) => JSON.stringify({
    type, cwd: path.dirname(dir), timestamp: new Date(START + minute * 60000).toISOString(), message: { role: type, content }, ...more,
  }) + '\n').join(''));
  return dir;
}
const says = (text) => [{ type: 'text', text }];
let calls = 0;
const edit = (minute, file) => {
  const id = `toolu_${calls += 1}`;
  return [[minute, 'assistant', [{ type: 'tool_use', id, name: 'Edit', input: { file_path: file } }]],
    [minute, 'user', [{ type: 'tool_result', tool_use_id: id, content: 'ok' }]]];
};

async function away(dir, since) {
  let answer;
  const { handle } = createFilesOfSessions({ post: (msg) => { answer = msg; }, keyFor: (name) => name });
  await handle({ type: 'away', ask: 1, id: 's', dir, since });
  assert.equal(answer.error, undefined);
  return answer.list;
}

test('Markdown becomes plain words, cut, without secrets and escape sequences', () => {
  assert.equal(plainParagraph('## Done\n\n- **All** `tests` pass, see [the log](https://x.example/a)\n- one <b>more</b>\n'), 'Done \u2022 All tests pass, see the log \u2022 one <b>more</b>');
  assert.equal(plainParagraph('| a | b |\n|---|---|\n| 1 | 2 |'), 'a b 1 2');
  assert.equal(plainParagraph('Run:\n```sh\nnpm test\n```\nthen **stop**'), 'Run: npm test then stop');
  assert.equal(plainParagraph('snake_case_name and 2 * 3'), 'snake_case_name and 2 * 3');
  assert.ok(!plainParagraph(`the key ${SECRET}`).includes(SECRET));
  assert.ok(!/[\x1b\u202e]/.test(plainParagraph('a\x1b[31mred\x1b[0m\u202eb')));
  assert.ok([...plainParagraph('word '.repeat(500))].length <= TEXT_MAX);
});

test('the last words are Claude\'s own: no tool, no thinking, no agent', async (t) => {
  const dir = transcript(t, [
    [0, 'user', 'go'], [1, 'assistant', says('The answer')],
    [2, 'assistant', [{ type: 'thinking', thinking: 'hm' }]], [2, 'assistant', [{ type: 'tool_use', id: 'x', name: 'Bash', input: {} }]],
    [3, 'assistant', says('of an agent'), { isSidechain: true }], [4, 'user', 'thanks, "assistant"'],
  ]);
  fs.appendFileSync(dir + '.jsonl', '{"type":"assistant","message":{"content":[{"type":"te'); // being written
  assert.equal(await lastWords(dir + '.jsonl'), 'The answer');
});

test('the files changed since then, over several turns; a turn that began before counts whole', async (t) => {
  const dir = transcript(t, [
    [0, 'user', 'first'], ...edit(1, '/p/old.js'), [2, 'assistant', says('ok')],
    [10, 'user', 'second'], ...edit(11, '/p/a.js'), ...edit(20, '/p/b.js'), [21, 'assistant', says('ok')],
    [30, 'user', '<task-notification>done</task-notification>'], ...edit(31, '/p/c.js'), [32, 'assistant', says('All done')],
  ]);
  const at = (minute) => START + minute * 60000;
  const names = ({ files }) => files.map((file) => path.basename(file.path));
  const all = await away(dir, at(5));
  assert.deepEqual(names(all), ['c.js', 'b.js', 'a.js']);
  assert.equal(all.text, 'All done');
  assert.deepEqual(names(await away(dir, at(31.5))), ['c.js']);
});

test('no transcript yet', async (t) => {
  const dir = transcript(t, []);
  assert.deepEqual(await away(dir, START), { text: '', more: false, files: [] });
  assert.equal(await away(dir + '-gone', START), null);
});

test('a session that asks shows nothing of the turn before; words of the turn that the user saw begin stay', async (t) => {
  const at = (minute) => START + minute * 60000;
  const before = [[0, 'user', 'first'], [1, 'assistant', says('The old answer')]];
  assert.equal((await away(transcript(t, [...before, [10, 'user', 'second']]), at(11))).text, '');
  assert.equal((await away(transcript(t, [...before, [10, 'user', 'second'], [12, 'assistant', says('I look')]]), at(13))).text, 'I look');
  assert.equal((await away(transcript(t, before), at(5))).text, 'The old answer');
});

test('the whole answer is the one the few lines are from, and it is said whether there is more', async (t) => {
  const long = `# Done\n\n- **one**\n- two ${'x'.repeat(500)}`;
  const dir = transcript(t, [[0, 'user', 'go'], [1, 'assistant', says(long)], [2, 'assistant', [{ type: 'tool_use', id: 'y', name: 'Bash', input: {} }]]]);
  const { text, more } = await away(dir, START);
  assert.ok(text.startsWith('Done \u2022 one'));
  assert.equal(more, true);
  assert.deepEqual(await lastAnswer(dir + '.jsonl', START), { text: long, isCut: false });
  assert.deepEqual(await lastAnswer(dir + '.jsonl', START + 5 * 60000), { text: '', isCut: false }, 'an older one is no answer to this');
  assert.equal((await away(transcript(t, [[0, 'user', 'go'], [1, 'assistant', says('It is lit.')]]), START)).more, false);
  const huge = await lastAnswer(transcript(t, [[1, 'assistant', says('word '.repeat(ANSWER_MAX))]]) + '.jsonl', 0);
  assert.deepEqual([huge.text.length, huge.isCut], [ANSWER_MAX, true]);
});

test('a message whose blocks are lines of their own is one answer, and the message before it is none of it', async (t) => {
  const block = (minute, id, content) => [minute, 'assistant', [content], { message: { role: 'assistant', id, content: [content] } }];
  const text = (words) => ({ type: 'text', text: words });
  const dir = transcript(t, [
    [0, 'user', 'go'], block(1, 'm1', text('I look first.')), block(1, 'm1', { type: 'tool_use', id: 'z', name: 'Bash', input: {} }),
    [2, 'user', [{ type: 'tool_result', tool_use_id: 'z', content: 'ok' }]],
    block(3, 'm2', { type: 'thinking', thinking: 'hm' }), block(3, 'm2', text('| a |\n|---|\n| 1 |')), block(3, 'm2', text('The end.')),
  ]);
  assert.equal((await lastAnswer(dir + '.jsonl', START)).text, '| a |\n|---|\n| 1 |\n\nThe end.');
});

test('the line of a resumed session is no answer, an error is one, and of a picture alone the whole is offered', async (t) => {
  const own = (words, more) => [2, 'assistant', [], { message: { role: 'assistant', id: 'x', model: '<synthetic>', content: says(words) }, ...more }];
  const answer = [1, 'assistant', says('The answer')];
  assert.equal((await away(transcript(t, [[0, 'user', 'go'], answer, own('No response requested.')]), START)).text, 'The answer');
  assert.equal((await away(transcript(t, [[0, 'user', 'go'], answer, own('You have hit your limit', { isApiErrorMessage: true })]), START)).text, 'You have hit your limit');
  const { text, more } = await away(transcript(t, [[0, 'user', 'go'], answer, [3, 'assistant', says('![](chart.png)')]]), START);
  assert.deepEqual([text, more], ['', true], 'not the answer before it');
});
