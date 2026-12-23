'use strict';
// Transcripts read from the end: transcript-tail.js and the two channels of main.js that use it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { linesFromEnd, readTranscriptPage, lastAssistantMessage } = require('../transcript-tail');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-tail-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

let made = 0;
function fileOf(content) {
  const file = path.join(dir, `${++made}.jsonl`);
  fs.writeFileSync(file, content);
  return file;
}
const jsonl = (entries) => entries.map((e) => JSON.stringify(e) + '\n').join('');
const assistant = (...content) => ({ type: 'assistant', message: { role: 'assistant', content } });
const say = (text) => ({ type: 'text', text });

async function backwards(file, before) {
  const out = [];
  for await (const l of linesFromEnd(file, before)) out.push(l);
  return out;
}

test('lines come last one first, with the byte each starts at, across chunk edges and multi-byte text', async () => {
  // Lines longer than a chunk, lines that end exactly on one, and é in every position around the edges.
  const chunk = 256 * 1024;
  const lines = ['first', 'é'.repeat(chunk), 'x'.repeat(chunk - 1), '', 'a'.repeat(chunk - 7) + 'é', 'middle', 'é'.repeat(chunk / 2) + 'b', 'last'];
  for (const end of ['', '\n']) {
    const file = fileOf(lines.join('\n') + end);
    const bytes = fs.readFileSync(file);
    const got = await backwards(file);
    assert.deepEqual(got.map((l) => l.line).reverse(), lines.filter(Boolean));
    for (const { line, start } of got) {
      const length = Buffer.byteLength(line);
      assert.ok(bytes.subarray(start, start + length).equals(Buffer.from(line)), 'start is where the line begins');
    }
    const middle = got.find((l) => l.line === 'middle');
    assert.equal((await backwards(file, middle.start))[0].line, lines[4], 'before: only what lies in front of it');
  }
  assert.deepEqual(await backwards(fileOf('')), []);
  assert.deepEqual(await backwards(fileOf('\n\r\n\n')), []);
});

test('for the last line of a long transcript little is read, and all of it for the first', async (t) => {
  const file = path.join(dir, 'long.jsonl');
  fs.writeFileSync(file, Array.from({ length: 20000 }, (_, i) => JSON.stringify({ i, text: 'a boat came in' })).join('\n') + '\n');
  let bytes = 0;
  const { open } = fs.promises;
  t.mock.method(fs.promises, 'open', async (...args) => {
    const handle = await open(...args);
    const { read } = handle;
    handle.read = async (...what) => { const answer = await read.apply(handle, what); bytes += answer.bytesRead; return answer; };
    return handle;
  });
  for await (const { line } of linesFromEnd(file)) { assert.equal(JSON.parse(line).i, 19999); break; }
  assert.ok(bytes <= 16 * 1024, `${bytes} bytes for one line`);
  bytes = 0;
  let next = 19999;
  for await (const { line } of linesFromEnd(file)) assert.equal(JSON.parse(line).i, next--);
  assert.equal(next, -1);
  assert.equal(bytes, fs.statSync(file).size, 'each byte once');
});

test('pages put together are the whole transcript, and the last one is at the start', async () => {
  const entries = Array.from({ length: 500 }, (_, i) => ({ i, text: 'é'.repeat(i % 97) }));
  const file = fileOf(jsonl(entries.slice(0, 200)) + 'not json\n' + jsonl(entries.slice(200)) + '{"half":');
  const all = [];
  let before;
  let pages = 0;
  do {
    const page = await readTranscriptPage(file, { before, maxBytes: 2000 });
    all.unshift(...page.entries);
    before = page.start;
    pages++;
  } while (before > 0);
  assert.deepEqual(all, entries);
  assert.ok(pages > 5, `${pages} pages`);
  const whole = await readTranscriptPage(file);
  assert.deepEqual([whole.entries.length, whole.start], [500, 0]);
});

test('the size of a page counts bytes, not characters', async () => {
  const line = JSON.stringify({ a: 'é'.repeat(100) });   // 108 characters, 208 bytes
  const { entries } = await readTranscriptPage(fileOf((line + '\n').repeat(10)), { maxBytes: 400 });
  assert.equal(entries.length, 2);
});

test('a page read after the transcript grew still ends where the shown part begins', async () => {
  const file = fileOf(jsonl(Array.from({ length: 50 }, (_, i) => ({ i }))));
  const last = await readTranscriptPage(file, { maxBytes: 60 });
  fs.appendFileSync(file, jsonl([{ i: 50 }]));
  const previous = await readTranscriptPage(file, { before: last.start, maxBytes: 60 });
  assert.equal(previous.entries.at(-1).i, last.entries[0].i - 1);
});

test('the last reply is the last assistant text, not a tool call, a thought or what the user said about it', async () => {
  const file = fileOf(jsonl([
    assistant(say('old')),
    assistant({ type: 'thinking', thinking: 'hm' }, say('one\r\n'), say('two')),
    assistant({ type: 'tool_use', name: 'Bash', input: {} }),
    assistant(say('  ')),
    { type: 'user', message: { role: 'user', content: 'the assistant is done' } },
  ]) + '{"type":"assistant","mess');
  assert.deepEqual(await lastAssistantMessage(file), { text: 'one\n\n\ntwo', truncated: false });
  const copied = { type: 'api-request-blob', hash: 'h', message: { role: 'assistant', content: [{ type: 'text', text: 'an older one' }] } };
  assert.equal((await lastAssistantMessage(fileOf(jsonl([assistant({ type: 'text', text: 'the newest' }), copied])))).text, 'the newest');
  const long = await lastAssistantMessage(fileOf(jsonl([{ message: { role: 'assistant', content: 'x'.repeat(5000) } }])));
  assert.deepEqual([long.text.length, long.truncated], [4000, true]);
  assert.deepEqual(await lastAssistantMessage(fileOf(jsonl([{ type: 'user' }]))), { text: '', truncated: false });
});

test('main.js: both channels answer from the end of the transcript, and an unknown session or a missing file is an { error }', async () => {
  const handlers = {};
  load(cut('main.js', '// --- IPC: transcripts, read from the end', '// --- IPC: archive-session ---'), {
    file: 'main.js',
    globals: {
      path, PROJECTS_DIR: dir,
      getCachedFolder: (id) => (id === 'unknown' ? null : '.'), sessionKeep: { placeOf: () => null },
      ipcMain: { handle: (name, fn) => { handlers[name] = fn; } },
    },
    modules: { './transcript-tail': undefined },
  });
  const big = (i) => assistant(say(`${i} ` + 'x'.repeat(300 * 1024)));
  const id = path.basename(fileOf(jsonl([0, 1, 2, 3, 4, 5].map(big))), '.jsonl');
  const read = handlers['read-session-jsonl'];

  const last = await read({}, id);
  assert.ok(last.start > 0 && last.entries.length < 6);
  assert.deepEqual(last.entries.at(-1), big(5));
  const first = await read({}, id, last.start);
  assert.deepEqual([first.entries.length + last.entries.length, first.start], [6, 0]);
  for (const bad of [-1, 1.5, '7', NaN, null]) assert.equal((await read({}, id, bad)).start, last.start);

  assert.ok((await handlers['get-session-last-message']({}, id)).text.startsWith('5 xxx'));
  for (const fn of Object.values(handlers)) {
    assert.deepEqual({ ...await fn({}, 'unknown') }, { error: 'This session is not in the list any more. Its transcript may have been deleted.' });
    assert.match((await fn({}, 'no-file')).error, /ENOENT/);
  }
});

test('what is no record is left out of a page, in the file and in a message', async () => {
  const odd = [
    { type: 'user', message: { content: [null, 5, say('kept')] } },
    { type: 'message', role: 'user', content: [null, say('kept too')] },
    { type: 'user', message: null },
  ];
  const { entries } = await readTranscriptPage(fileOf('null\n42\n"text"\n' + jsonl(odd) + '{"half'));
  assert.deepEqual(entries, [
    { type: 'user', message: { content: [say('kept')] } },
    { type: 'message', role: 'user', content: [say('kept too')] },
    { type: 'user', message: null },
  ]);
});
