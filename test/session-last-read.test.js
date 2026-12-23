'use strict';
// The message the user sent last (session-last-read.js), and that the thread answers for it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { lastTyped } = require('../session-last-read');
const { createFilesOfSessions } = require('../workers/session-files');

const AT = '2026-12-23T10:00:00.000Z';
const user = (content, more) => ({ type: 'user', timestamp: AT, message: { role: 'user', content }, ...more });
const says = (text) => ({ type: 'assistant', timestamp: AT, message: { role: 'assistant', content: [{ type: 'text', text }] } });
const queue = (operation, content) => ({ type: 'queue-operation', operation, timestamp: AT, ...(content && { content }) });
const taken = (prompt) => ({ type: 'attachment', timestamp: AT, attachment: { type: 'queued_command', prompt } });

function of(t, entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'last-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 's1.jsonl');
  fs.writeFileSync(file, entries.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry))).join('\n') + '\n');
  return file;
}
const read = async (t, ...entries) => { const got = await lastTyped(of(t, entries)); return got && [got.text, got.how]; };

test('the last message comes whole, with its lines and its time, whatever Claude did after it', async (t) => {
  const text = 'Paint it:\n\n- red\n\t- twice';
  const file = of(t, [user('First'), says('ok'), user(text), says('I paint'), user([{ type: 'tool_result', tool_use_id: 'x', content: 'done' }]), user('[Request interrupted by user]')]);
  assert.deepEqual(await lastTyped(file), { text, hasPicture: false, isTooLong: false, atMs: Date.parse(AT), how: 'over' });
});

test('one that was typed into a running turn is told apart: it began no turn', async (t) => {
  assert.deepEqual(await read(t, user('First'), queue('enqueue', 'Second')), ['Second', 'waiting']);
  assert.deepEqual(await read(t, user('First'), queue('enqueue', 'Second'), queue('remove'), taken('Second')), ['Second', 'within']);
  assert.deepEqual(await read(t, user('First'), queue('enqueue', 'Second'), queue('dequeue'), user('Second')), ['Second', 'turn']);
  assert.deepEqual(await read(t, user('First'), queue('enqueue', 'Second'), queue('popAll')), ['First', 'turn'], 'it was given back to the prompt');
  assert.deepEqual(await read(t, user('First'), queue('enqueue', '<task-notification>\n<task-id>a</task-id>')), ['First', 'turn'], 'nobody typed that');
});

test('commands of Claude Code itself and of the shell, notes and agents are not it', async (t) => {
  const command = user('<command-name>/clear</command-name>\n<command-args></command-args>');
  assert.deepEqual(await read(t, user('First'), command, user('<local-command-stdout></local-command-stdout>')), ['First', 'over']);
  assert.deepEqual(await read(t, user('First'), user('<bash-input>ls</bash-input>'), user('<bash-stdout>a</bash-stdout>'), user('x', { isSidechain: true }), user('y', { isMeta: true }), '{"type":"user" broken'), ['First', 'over']);
  assert.equal(await read(t, says('hello')), null);
  assert.deepEqual(await lastTyped(of(t, [user('First'), user([{ type: 'image', source: {} }])])), { isPicture: true }, 'a picture alone: the message before it is not the last');
});

test('the thread answers for it, and with null without a transcript', async (t) => {
  const file = of(t, [user('First')]);
  const said = [];
  const { handle } = createFilesOfSessions({ post: (msg) => said.push(msg) });
  await handle({ type: 'last-typed', ask: 1, dir: file.slice(0, -6) });
  await handle({ type: 'last-typed', ask: 2, dir: file.slice(0, -6) + 'x' });
  assert.deepEqual(said.map(({ list }) => list && list.text), ['First', null]);
});

test('a turn that is over, and one that something else began after it, are told apart from the one that runs', async (t) => {
  const note = '<task-notification>\n<task-id>a</task-id>\n</task-notification>';
  const call = { type: 'assistant', timestamp: AT, message: { role: 'assistant', stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'x', name: 'Bash', input: {} }] } };
  const end = { type: 'assistant', timestamp: AT, message: { role: 'assistant', stop_reason: 'end_turn', content: [{ type: 'text', text: 'Done' }] } };
  assert.deepEqual(await read(t, user('First'), call, { ...end, isSidechain: true }), ['First', 'turn'], 'an agent in it has ended');
  assert.deepEqual(await read(t, user('First'), call, queue('enqueue', note), queue('remove'), taken(note)), ['First', 'turn'], 'taken into it');
  for (const later of [[end], [{ type: 'system', subtype: 'turn_duration', durationMs: 1 }], [queue('enqueue', note), queue('dequeue'), user(note)], [queue('enqueue', note), queue('dequeue')]]) {
    assert.deepEqual(await read(t, user('First'), ...later), ['First', 'over']);
  }
});

test('what the user sent last is found among the notes of tasks that wait beside it', async (t) => {
  const note = '<task-notification>\n<task-id>a</task-id>\n</task-notification>';
  assert.deepEqual(await read(t, user('First'), queue('enqueue', note), queue('enqueue', 'Second'), queue('dequeue'), user(note)), ['Second', 'waiting']);
  assert.deepEqual(await read(t, user('First'), queue('enqueue', 'Second'), queue('dequeue')), ['Second', 'over'], 'its own line is not written yet');
  assert.deepEqual(await read(t, user('First'), queue('enqueue', '/model opus'), queue('dequeue'), user('<command-name>/model</command-name>\n<command-args>opus</command-args>'), user('<local-command-stdout>ok</local-command-stdout>')), ['First', 'over']);
});

test('200 KB and characters of all kinds arrive whole; what could end a paste does not', async (t) => {
  const kinds = 'a\u200bb \u{1f3f4}\u{e0067}\u{e0062}\u{e007f} \ue0b0 \u05e9\u200f "\'`$(x)` \\ \u202e';
  assert.equal((await lastTyped(of(t, [user(`${kinds}\x1b[201~\r\nend`)]))).text, `${kinds}[201~\nend`);
  const long = 'line of a log\n'.repeat(16000) + 'end';
  const got = await lastTyped(of(t, [user(long)]));
  assert.deepEqual([got.text === long, got.isTooLong], [true, false]);
  assert.equal((await lastTyped(of(t, [user('x'.repeat(500001))]))).isTooLong, true);
});
