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
  assert.deepEqual(await lastTyped(file), { text, hasPicture: false, isTooLong: false, atMs: Date.parse(AT), how: 'turn' });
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
  assert.deepEqual(await read(t, user('First'), command, user('<local-command-stdout></local-command-stdout>')), ['First', 'turn']);
  assert.deepEqual(await read(t, user('First'), user('<bash-input>ls</bash-input>'), user('<bash-stdout>a</bash-stdout>'), user('x', { isSidechain: true }), user('y', { isMeta: true }), '{"type":"user" broken'), ['First', 'turn']);
  assert.equal(await read(t, says('hello')), null);
  assert.equal(await read(t, user('First'), user([{ type: 'image', source: {} }])), null, 'a picture alone: the message before it is not the last');
});

test('the thread answers for it, and with null without a transcript', async (t) => {
  const file = of(t, [user('First')]);
  const said = [];
  const { handle } = createFilesOfSessions({ post: (msg) => said.push(msg) });
  await handle({ type: 'last-typed', ask: 1, dir: file.slice(0, -6) });
  await handle({ type: 'last-typed', ask: 2, dir: file.slice(0, -6) + 'x' });
  assert.deepEqual(said.map(({ list }) => list && list.text), ['First', null]);
});
