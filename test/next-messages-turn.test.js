'use strict';
// How the last turn ended, out of a transcript (next-messages-turn.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lastTurnEnd, transcriptOf } = require('../next-messages-turn');

const AT = '2026-12-22T10:00:00.000Z';
const user = (content, more) => ({ type: 'user', timestamp: AT, message: { role: 'user', content }, ...more });
const answer = (text, more) => ({ type: 'assistant', timestamp: AT, message: { role: 'assistant', content: [{ type: 'text', text }] }, ...more });

async function endOf(t, ...entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-end-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.jsonl');
  fs.writeFileSync(file, entries.map((one) => (typeof one === 'string' ? one : JSON.stringify(one) + '\n')).join(''));
  return lastTurnEnd(file);
}

const CASES = [
  ['an answer', 'done', [user('go'), answer('It is done.')]],
  ['Esc in the answer', 'stopped', [user('go'), answer('I'), user([{ type: 'text', text: '[Request interrupted by user]' }])]],
  ['Esc at a tool', 'stopped', [user('go'), user([{ type: 'tool_result', tool_use_id: 'x', is_error: true, content: 'no' }]), user([{ type: 'text', text: '[Request interrupted by user for tool use]' }])]],
  ['a usage limit, by its mark', 'limit', [user('go'), answer('Come back later', { isApiErrorMessage: true, error: 'rate_limit' })]],
  ['a usage limit, by its words', 'limit', [user('go'), answer("You've hit your limit · resets 3pm", { isApiErrorMessage: true })]],
  ['an older wording', 'limit', [user('go'), answer('Claude usage limit reached. Your limit will reset at 3pm.', { isApiErrorMessage: true })]],
  ['an error', 'error', [user('go'), answer('API Error: 500 Internal server error', { isApiErrorMessage: true })]],
  ['an error that was got over', 'done', [user('go'), answer('API Error', { isApiErrorMessage: true }), user('again'), answer('Fine.')]],
  ['words about a limit are no limit', 'done', [user('go'), answer('The usage limit reached 50.')]],
  ['no answer', 'open', [answer('before'), user('go')]],
  ['the result of a tool', 'open', [user('go'), user([{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }])]],
  ['a tool that has no result yet', 'open', [user('go'), answer('I look.'), { type: 'assistant', timestamp: AT, message: { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name: 'Bash', input: {} }] } }]],
  ['a command of the program', 'done', [answer('before'), user('<command-name>/model</command-name>'), user('<local-command-stdout>Set</local-command-stdout>')]],
  ['agents, notes and half a line behind it', 'done', [answer('Done.'), user('x', { isSidechain: true }), user('note', { isMeta: true }), { type: 'system', subtype: 'user' }, '{"type":"user","mess']],
];
for (const [name, end, entries] of CASES) {
  test(`${name}: ${end}`, async (t) => {
    const found = await endOf(t, ...entries);
    assert.deepEqual([found.end, found.atMs], [end, Date.parse(AT)]);
  });
}

test('the text of an error is one short line', async (t) => {
  const { text } = await endOf(t, answer('API Error:\n\x1b[31m' + 'x'.repeat(500), { isApiErrorMessage: true }));
  assert.ok(text.length === 160 && text.startsWith('API Error: [31mxxx') && text.endsWith('…'), text);
});

test('no transcript yet, or an empty one: nothing is known', async (t) => {
  assert.equal(await lastTurnEnd(path.join(os.tmpdir(), 'there-is-none.jsonl')), null);
  assert.equal(await endOf(t), null);
});

test('the transcript of a session that went into a worktree is under another project, and is found there', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'turn-end-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const folder of ['-work-app', '-work-app--claude-worktrees-x']) fs.mkdirSync(path.join(dir, folder));
  const moved = path.join(dir, '-work-app--claude-worktrees-x', 'a.jsonl');
  fs.writeFileSync(moved, '');
  assert.equal(await transcriptOf(dir, '-work-app', 'a'), moved);
  const own = path.join(dir, '-work-app', 'a.jsonl');
  fs.writeFileSync(own, '');
  assert.equal(await transcriptOf(dir, '-work-app', 'a'), own);
  assert.equal(await transcriptOf(dir, '-work-app', 'new'), path.join(dir, '-work-app', 'new.jsonl'), 'none yet: where it will be');
});
