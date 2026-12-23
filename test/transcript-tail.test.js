'use strict';
// Transcripts read from the end: transcript-tail.js and the two channels of main.js that use it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { linesFromEnd, readTranscriptPage, readTranscriptOn, readTranscriptPlace, NEAR_BYTES } = require('../transcript-tail');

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

test('main.js: the channel answers from the end of the transcript, and an unknown session or a missing file is an { error }', async () => {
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

  for (const fn of Object.values(handlers)) {
    assert.deepEqual({ ...await fn({}, 'unknown') }, { error: 'This session is not in the list any more. Its transcript may have been deleted.' });
    assert.match((await fn({}, 'no-file')).error, /ENOENT/);
    for (const bad of [{}, [], 7, null]) assert.match((await fn({}, bad)).error, /not in the list/);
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

// --- A place far from the end ---

const line = (i, more) => ({ type: 'user', uuid: `u-${i}`, parentUuid: `u-${i - 1}`, message: { content: `${i} ` + 'x'.repeat(50 * 1024) }, ...more });
/** Some 7 MB. */
const long = (n = 140) => Array.from({ length: n }, (_, i) => line(i));

test('a message far up is found with what is around it, and all that follows can be read from there', async (t) => {
  const file = fileOf(jsonl(long()));
  for (const place of [{ uuid: 'u-20' }, { uuid: 'u-0' }, { first: true }]) {
    const got = await readTranscriptPlace(file, place);
    const at = place.uuid ? Number(place.uuid.slice(2)) : 0;
    assert.equal(place.uuid ? got.entries.at(-1).uuid : got.entries[0].uuid, `u-${at}`);
    assert.ok(got.entries.length < 10, 'only what is around it');
    const ids = got.entries.map((entry) => entry.uuid);
    for (let { end } = got, more = true; more;) {
      const next = await readTranscriptOn(file, end, { upTo: got.upTo });
      ids.push(...next.entries.map((entry) => entry.uuid));
      ({ end, more } = next);
    }
    const before = got.start ? (await readTranscriptPage(file, { before: got.start, maxBytes: Infinity })).entries.map((entry) => entry.uuid) : [];
    assert.deepEqual([...before, ...ids], long().map((entry) => entry.uuid));
  }
});

test('a place near the end is on the last page; one that is not there, or no place at all, is missing', async () => {
  const file = fileOf(jsonl(long()));
  const last = await readTranscriptPage(file);
  assert.deepEqual(await readTranscriptPlace(file, { uuid: 'u-130' }), { ...last, missing: false });
  for (const place of [{ uuid: 'u-999' }, { uuid: 'x"y' }, { uuid: 7 }, {}, null, 'first']) assert.deepEqual(await readTranscriptPlace(file, place), { ...last, missing: true });
  assert.ok(NEAR_BYTES < 7e6);
});

test('a place is the message itself: not one that quotes it, but the copy in a fork, and a tool call by its id', async () => {
  const lines = long();
  lines[3] = line(3, { quoted: { uuid: 'u-40' }, message: { content: '"uuid":"u-40"' } });
  lines[50] = line(50, { forkedFrom: { sessionId: 's', messageUuid: 'other' } });
  lines[60] = { ...assistant({ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }), uuid: 'u-60' };
  lines[61] = line(61, { message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: 'done' }] } });
  const file = fileOf(jsonl(lines));
  const found = async (place) => (await readTranscriptPlace(file, place)).entries.at(-1).uuid;
  assert.equal(await found({ uuid: 'u-40' }), 'u-40');
  assert.equal(await found({ uuid: 'other' }), 'u-50');
  assert.equal(await found({ call: 'toolu_1' }), 'u-60');
});

test('an id across the edge of what is read at a time is found', async () => {
  for (const shift of [0, 10, 20, 30, 40]) {
    const first = JSON.stringify({ type: 'user', uuid: 'a', message: { content: '' } }).length;
    const file = fileOf(jsonl([{ type: 'user', uuid: 'a', message: { content: 'x'.repeat(1024 * 1024 - first - shift) } }, { type: 'user', uuid: 'wanted', message: { content: 'here' } }, ...long()]));
    assert.equal((await readTranscriptPlace(file, { uuid: 'wanted' })).entries.at(-1).message.content, 'here', `${shift} bytes before it`);
  }
});

test('one that grows is read up to the size it had, and half a line at its end is left out', async () => {
  const file = fileOf(jsonl(long()) + '{"type":"user","uuid":"half');
  const got = await readTranscriptPlace(file, { first: true });
  fs.appendFileSync(file, '"}\n' + jsonl([line(500)]));
  const rest = await readTranscriptOn(file, got.end, { upTo: got.upTo, maxBytes: Infinity });
  assert.deepEqual([rest.entries.at(-1).uuid, rest.more, rest.end], ['u-139', false, got.upTo]);
});

test('replaced by a shorter one it says so, and does not take the new text for what came before', async () => {
  const file = fileOf(jsonl(long()));
  const { start } = await readTranscriptPage(file);
  fs.writeFileSync(file, jsonl([line(0)]));
  await assert.rejects(readTranscriptPage(file, { before: start }), /written anew/);
  await assert.rejects(readTranscriptOn(file, start), /written anew/);
});

test('shorter than it was, but longer than what is still to be read: that is another conversation too', async () => {
  const file = fileOf(jsonl(long()));
  const last = await readTranscriptPage(file, { maxBytes: 1 });
  const { before, size } = { before: Math.floor(last.start / 4), size: last.size };
  fs.appendFileSync(file, jsonl([line(500)])); // one that grew is still the same
  assert.equal((await readTranscriptPage(file, { before: last.start, size })).size > size, true);
  fs.writeFileSync(file, jsonl(long()).slice(0, 2 * before));
  await assert.rejects(readTranscriptPage(file, { before, size }), /written anew/);
});

test('what a tool answered goes to the page once; which agent it was stays', async () => {
  const answer = (toolUseResult) => ({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'out' }] }, toolUseResult });
  const { entries } = await readTranscriptPage(fileOf(jsonl([answer({ stdout: 'out' }), answer('Error: x'), answer({ agentId: 'a', content: 'long' }), answer(null)])));
  assert.deepEqual(entries.map((entry) => entry.toolUseResult), [undefined, undefined, { agentId: 'a', runId: undefined }, undefined]);
});
