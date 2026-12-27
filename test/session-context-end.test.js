'use strict';
// How full the context of a session was at its end (session-context-end.js), and who asks.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { contextAtEnd, compactedAtEnd } = require('../session-context-end');
const { createFilesOfSessions } = require('../workers/session-files');

const answer = (usage, more = {}) => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-x', content: [{ type: 'text', text: 'x' }], usage }, ...more });
const FULL = { input_tokens: 10, cache_creation_input_tokens: 2000, cache_read_input_tokens: 150000, output_tokens: 700 };

function transcript(t, entries) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'context-end-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const file = path.join(dir, 's1.jsonl');
  fs.writeFileSync(file, entries.map((entry) => (typeof entry === 'string' ? entry : JSON.stringify(entry))).join('\n') + '\n');
  return file;
}

test('it is what the last answer was given to read, without what it wrote', async (t) => {
  assert.equal(await contextAtEnd(transcript(t, [answer({ input_tokens: 5 }), answer(FULL), { type: 'user', message: { role: 'user', content: 'and "usage" now?' } }])), 152010);
});

test('an agent, a message of the app itself, a line cut off and one of another form do not count', async (t) => {
  assert.equal(await contextAtEnd(transcript(t, [answer(FULL),
    answer({ input_tokens: 9 }, { isSidechain: true }),
    { type: 'assistant', message: { model: '<synthetic>', content: [], usage: { input_tokens: 0, output_tokens: 0 } } },
    answer({ input_tokens: 'many' }), answer(null), 'null', '{"type":"assistant","message":{"usage":{"input_tok'])), 152010);
});

test('after a compaction it is what was left, and without that number not known until the next answer', async (t) => {
  const compacted = { type: 'system', subtype: 'compact_boundary', compactMetadata: { trigger: 'manual', preTokens: 152010 } };
  assert.equal(await contextAtEnd(transcript(t, [answer(FULL), compacted])), null);
  assert.equal(await contextAtEnd(transcript(t, [answer(FULL), { ...compacted, compactMetadata: { ...compacted.compactMetadata, postTokens: 21000 } }])), 21000);
  assert.equal(await contextAtEnd(transcript(t, [answer(FULL), compacted, answer({ input_tokens: 30000 })])), 30000);
  assert.equal(await contextAtEnd(transcript(t, [{ type: 'user', message: { content: 'hi' } }])), null);
});

test('compacted since its last answer: when, and how much it had before, until it answers again', async (t) => {
  const compacted = { type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-26T00:50:06.639Z', compactMetadata: { trigger: 'auto', preTokens: 288866, postTokens: 38036 } };
  const said = { atMs: Date.parse(compacted.timestamp), was: 288866 };
  const notes = [{ type: 'attachment' }, { type: 'last-prompt' }, { type: 'assistant', message: { model: '<synthetic>', usage: { input_tokens: 0 } } }];
  const of = async (...entries) => compactedAtEnd(transcript(t, entries));
  assert.deepEqual(await of(answer(FULL), compacted, ...notes), said);
  assert.equal(await of(answer(FULL), compacted, answer({ input_tokens: 90000 })), null);
  assert.equal(await of(answer(FULL)), null);
  assert.equal(await of(compacted, answer(FULL), { ...compacted, isSidechain: true }), null, 'that of an agent');
  assert.deepEqual(await of({ ...compacted, compactMetadata: undefined }), { ...said, was: 0 });
  assert.equal(await of({ ...compacted, timestamp: undefined }), null);
});

test('the reading thread answers it, and null for a session without a transcript', async (t) => {
  const file = transcript(t, [answer(FULL)]);
  const said = [];
  const files = createFilesOfSessions({ post: (msg) => said.push(msg) });
  await files.handle({ type: 'context-end', ask: 1, id: 's1', dir: file.replace(/\.jsonl$/, '') });
  await files.handle({ type: 'context-end', ask: 2, id: 's2', dir: path.join(path.dirname(file), 's2') });
  await files.handle({ type: 'compacted-end', ask: 3, dir: file.replace(/\.jsonl$/, '') });
  await files.handle({ type: 'compacted-end', ask: 4, dir: path.join(path.dirname(file), 's2') });
  assert.deepEqual(said.map(({ list }) => list), [152010, null, null, null]);
  fs.appendFileSync(file, JSON.stringify({ type: 'system', subtype: 'compact_boundary', timestamp: '2026-12-26T00:50:06.639Z', compactMetadata: { preTokens: 152010 } }) + '\n');
  await files.handle({ type: 'compacted-end', ask: 5, dir: file.replace(/\.jsonl$/, '') });
  assert.equal(said.at(-1).list.was, 152010);
});
