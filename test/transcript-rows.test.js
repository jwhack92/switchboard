'use strict';
// A scan leaves out what it need not read of a transcript: the rows have to be those of
// test-support/plain-transcript.js, which reads everything. Transcripts are made at random, always
// the same ones; SCAN_SEED=<n> makes others, SCAN_FILES=<n> more of them.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { once } = require('events');
const { Worker } = require('worker_threads');
const { readSessionFile } = require('../harnesses/claude');
const { firstCwd } = require('../derive-project-path');
const { encodeProjectPath } = require('../encode-project-path');
const { takeTurns, scanLineBytes, scanLines, withoutLongTexts, CUT } = require('../jsonl-scan');
const { plainRow, plainCwd, linesOf } = require('../test-support/plain-transcript');

const SEED = Number(process.env.SCAN_SEED) || 1;
const FILES = Number(process.env.SCAN_FILES) || 120;
const FOLDER = '-home-me-app';
const HERE = '/home/me/app';
const idOf = (n) => `${String(n).padStart(8, '0')}-1111-4222-8333-444444444444`;
const OWN = idOf(0);

const tempDir = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-rows-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
};

/** A row without what tells how much was read for it. */
const kept = (row) => {
  if (!row) return row;
  const { bytesRead, ...rest } = row;
  return rest;
};

/** Numbers from a seed, and what is made of them. Text is written as one character for each byte (latin1). */
function maker(seed) {
  let state = seed >>> 0;
  const random = () => { // mulberry32
    state = (state + 0x6D2B79F5) >>> 0;
    let x = Math.imul(state ^ (state >>> 15), state | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  const chance = (p) => random() < p;
  const upTo = (n) => Math.floor(random() * n);
  const one = (list) => list[upTo(list.length)];
  const utf8 = (s) => Buffer.from(s, 'utf8').toString('latin1');

  const PLAIN = ['a word ', 'x', '    ', '"type":"user"'.replaceAll('"', '\\"'), '\\n', '\\t', '\\\\', '\\/', '\\u00e9', '\\ud83d\\ude00', '\\ud83d', '\\u0000',
    '<bash-input>', '<scheduled-task name=\\"Nightly\\">', '{', '}', '[', ']', ':', ',', utf8('é'), utf8('日本語'), utf8('😀'), utf8('\u2028'), '\x7f', '\\"', '\\\\\\"'];
  const ODD = ['\xff', '\xc3', '\xe6\x97', '\xed\xa0\x80', '\xf0\x9f\x98'];              // no UTF-8, and still valid in JSON
  const BROKEN = ['\t', '\r', '\x00', '\x1f', '\\x', '\\u12', '\\u12g4', '\\', '\\u', '"']; // no JSON
  const LENGTHS = [0, 1, 20, 100, 250, 255, 256, 257, 600, 2048, 5000];

  /** What stands between the quotes of a text of about that many bytes. */
  const body = (length) => {
    const unit = chance(0.3) ? 'A' : Array.from({ length: 1 + upTo(12) }, () => one(chance(0.1) ? ODD : PLAIN)).join('');
    let s = 'b'.repeat(upTo(5)) + unit.repeat(Math.ceil(length / unit.length)) + (chance(0.5) ? one(PLAIN) : '');
    if (length === 0) s = '';
    if (chance(0.03)) { const at = upTo(s.length + 1); s = s.slice(0, at) + one(BROKEN) + s.slice(at); }
    return s;
  };
  const escaped = (s) => [...s].map((c) => (chance(0.3) ? '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0') : c)).join('');
  const text = (s) => `"${chance(0.05) ? escaped(s) : s}"`;
  const long = () => `"${body(chance(0.03) ? 60000 + upTo(300000) : one(LENGTHS))}"`;
  const space = () => (chance(0.05) ? one([' ', '  ', '\t', '\r', ' \t ']) : '');
  const list = (values) => '[' + values.map((v) => space() + v + space()).join(',') + ']';
  const object = (pairs) => '{' + pairs.map(([k, v]) => space() + text(k) + space() + ':' + space() + v).join(',') + space() + '}';
  const shuffled = (items) => items.map((item) => [random(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);

  const time = () => new Date(Date.UTC(2026, upTo(12), 1 + upTo(28), upTo(24))).toISOString();
  const KEYS = ['type', 'timestamp', 'cwd', 'slug', 'message', 'content', 'text', 'role', 'customTitle', 'aiTitle', '0', '__proto__', 'usage', 'sessionId', 'id', 'forkedFrom', 'prUrl'];
  /** Anything: what a field does not expect, and what is found beside the fields. */
  const anything = (depth = 0) => one([
    () => long(), () => 'null', () => 'true', () => '-1.5e3', () => '[]', () => '{}', () => '""', () => `"${'\\u0001cut'}"`,
    () => (chance(0.1) ? one(['01', '+1', 'nul', '\xa0', "'a'", '1.']) : '7'),
    () => (depth > 3 ? '0' : list(Array.from({ length: upTo(4) }, () => anything(depth + 1)))),
    () => (depth > 3 ? '0' : object(Array.from({ length: upTo(5) }, () => [one(KEYS), chance(0.5) ? text(one(['user', 'assistant', time(), HERE])) : anything(depth + 1)]))),
    () => '['.repeat(500) + ']'.repeat(500),
  ])();
  const or = (value) => (chance(0.05) ? anything() : value);

  const block = () => {
    const pairs = [['type', text('text')], ['text', long()]];
    if (chance(0.2)) pairs.push(['text', long()]);
    return chance(0.4) ? object([['tool_use_id', text('t1')], ['type', text('tool_result')], ['content', long()]]) : object(shuffled(pairs));
  };
  const message = () => {
    const content = one([long, () => list([block(), block()]), () => list([]), block, () => object([['0', block()]])]);
    return chance(0.1) ? long() : object([['role', text('user')], ['content', or(content())]]);
  };
  const ids = () => text(one([OWN, OWN, OWN, idOf(1), idOf(2), 'no id']));
  const address = () => text(`https://${one(['github.com', 'github.com', 'git.example:8443', 'no host'])}/${one(['a', 'x-'.repeat(130), 'y'.repeat(200), 'z'.repeat(480), '..'])}/b/${one(['pull', 'pull', '-/merge_requests', 'issues'])}/${upTo(30)}`);
  const cloudId = () => `session_${one(['abcdef', 'x'.repeat(90)])}${upTo(30)}`;
  /** What a tool or a command answers that made a cloud session: as an address, as lines and as JSON, short and long. */
  const cloudReport = () => {
    const [id, words] = [cloudId(), 'w '.repeat(one([1, 100, 200, 4000, 12000]))];
    const address = `https://claude.ai/code/${id}`;
    return JSON.stringify(one([
      { sessionUrl: address + one(['', '?from=cli', `?q=${'y'.repeat(300)}`]) },
      { stdout: `Created cloud session: ${words}\nView: ${address}?from=cli&m=0\nResume with: claude --teleport ${id}` },
      { stdout: JSON.stringify({ ok: true, session_id: id, url: address, title: words }) },
      { stdout: `${words}${id}` },
    ]));
  };
  const sources = () => list(Array.from({ length: upTo(4) }, () => or(object(shuffled([['type', or(text(one(['claude_code_session', 'claude_code_session', 'other'])))], ['id', or(ids())]])))));
  const record = () => {
    const pairs = [['type', or(text(one(['user', 'user', 'user', 'assistant', 'assistant', 'assistant', 'message', 'system', 'custom-title', 'ai-title', 'pr-link', 'derived-from'])))]];
    if (chance(0.6)) pairs.push(['sessionId', or(ids())]);
    if (chance(pairs[0][1].includes('pr-link') ? 0.95 : 0.1)) pairs.push(['prUrl', or(address())]);
    if (chance(0.3)) pairs.push(['sessions', or(sources())]);
    if (chance(0.05)) pairs.push(['forkedFrom', or(object([['sessionId', or(ids())], ['messageUuid', ids()]]))]);
    if (chance(0.3)) pairs.push(['entrypoint', chance(0.1) ? long() : or(text(one(['cli', 'sdk-cli', 'sdk-ts', 'sdk-cli', 'sdk-' + 'x'.repeat(300)])))]);
    if (chance(0.2)) pairs.push([one(['isMeta', 'isCompactSummary']), one([() => 'true', () => 'false', () => anything()])()]);
    if (chance(0.9)) pairs.push(['timestamp', or(text(time()))]);
    if (chance(0.7)) pairs.push(['cwd', or(text(one([HERE, HERE, '/home/me/app/sub', '/home/me-app', 'C:\\\\app'])))]);
    if (chance(0.8)) pairs.push(['message', or(message())]);
    if (chance(0.3)) pairs.push(['slug', or(text(one(['calm-river', utf8('größe')])))]);
    if (chance(0.3)) pairs.push(['role', or(text(one(['user', 'assistant', 'system'])))]);
    if (chance(0.3)) pairs.push([one(['customTitle', 'aiTitle']), chance(0.3) ? long() : text(utf8('Ein Titel ü ') + upTo(9))]);
    if (chance(0.5)) pairs.push(['toolUseResult', chance(0.3) ? cloudReport() : anything()]);
    if (chance(0.1)) pairs.push([body(300), anything()]);
    if (chance(0.15)) pairs.push([one(pairs)[0], or(text(one(['user', time(), HERE])))]);
    return object(chance(0.5) ? shuffled(pairs) : pairs);
  };
  const line = () => {
    let s = chance(0.95) ? record() : anything();
    if (chance(0.04)) s = s.slice(0, upTo(s.length));
    if (chance(0.02)) { const at = upTo(s.length); s = s.slice(0, at) + String.fromCharCode(upTo(256)) + s.slice(at + 1); }
    if (chance(0.02)) s = '\xef\xbb\xbf' + s;
    if (chance(0.02)) s += one([' ', ',', 'null', '\x00']);
    return s;
  };
  const transcript = (most = 40) => {
    const end = chance(0.2) ? '\r\n' : '\n';
    let s = chance(0.05) ? '\xef\xbb\xbf' : '';
    for (let n = upTo(most); n >= 0; n--) s += line() + (chance(0.05) ? end + end : end);
    if (chance(0.3)) s += line();
    return Buffer.from(s, 'latin1');
  };
  return { random, chance, upTo, one, line, transcript };
}

test('a line without its long texts is valid when the whole line is, and the same but for them', () => {
  const make = maker(SEED);
  const parse = (s) => { try { return { value: JSON.parse(s) }; } catch { return null; } };
  /** The same value, but where `short` has the mark the whole one has a text of at least 256 bytes. */
  const same = (short, whole) => {
    if (short === CUT) return whole === CUT || (typeof whole === 'string' && whole.length >= 42);
    if (short === null || typeof short !== 'object') return Object.is(short, whole);
    if (whole === null || typeof whole !== 'object' || Array.isArray(short) !== Array.isArray(whole)) return false;
    return Object.keys(short).every((k) => k === CUT || (Object.hasOwn(whole, k) && same(short[k], whole[k])))
      && Object.keys(whole).every((k) => Object.hasOwn(short, k) || k.length >= 42);
  };
  let cut = 0, refused = 0;
  for (let i = 0; i < FILES * 20; i++) {
    const bytes = Buffer.from(make.line().replaceAll('\n', ' '), 'latin1');
    // Where a line starts in the buffer, and what an earlier one left behind it.
    const at = make.upTo(9);
    const data = Buffer.allocUnsafeSlow(at + bytes.length + 1 + make.upTo(9)).fill(make.one(['"', 'n', '0', '\\', '\n']));
    bytes.copy(data, at);
    const whole = parse(bytes.toString('utf8'));
    const text = withoutLongTexts(data, at, at + bytes.length);
    if (text === null) {
      if (!whole) refused++;
      else assert.doesNotMatch(bytes.toString('latin1'), /A{256}/, 'a long text was left in');
      continue;
    }
    cut++;
    const short = parse(text);
    const about = `SCAN_SEED=${SEED}, line ${i}: ${bytes.toString('latin1').slice(0, 300)}`;
    assert.equal(!!short, !!whole, about);
    if (whole) assert.ok(same(short.value, whole.value), about);
  }
  assert.ok(cut > FILES && refused > FILES / 10, `${cut} lines were cut, ${refused} refused`);
});

test('the rows of random odd transcripts are those of a plain reading, also when read on from an earlier row', (t) => {
  const dir = tempDir(t);
  const make = maker(SEED + 1000);
  let rows = 0, resumed = 0;
  const found = { scripted: 0, pulls: 0, forkedFrom: 0 };
  for (let i = 0; i < FILES; i++) {
    const about = `SCAN_SEED=${SEED}, transcript ${i}`;
    const file = path.join(dir, `${idOf(i % 3)}.jsonl`); // over another one as well, as a rewrite does
    const bytes = make.transcript();
    const until = make.chance(0.5) ? bytes.length : make.upTo(bytes.length);
    fs.writeFileSync(file, bytes.subarray(0, until));
    const early = readSessionFile(file, FOLDER, null);
    assert.deepEqual(kept(early), plainRow(file, FOLDER), about);
    assert.equal(firstCwd(file), plainCwd(file), about);
    if (early) rows++;
    for (const field in found) if (early?.[field]) found[field]++;
    fs.appendFileSync(file, bytes.subarray(until));
    if (make.chance(0.5)) fs.appendFileSync(file, make.transcript(5));
    const late = readSessionFile(file, FOLDER, null, early);
    assert.deepEqual(kept(late), plainRow(file, FOLDER), about + ', read on');
    if (late && late.bytesRead < fs.statSync(file).size) resumed++;
  }
  assert.ok(rows > FILES / 4 && resumed > FILES / 40, `${rows} rows, ${resumed} read on`);
  assert.ok(Object.values(found).every((n) => n > FILES / 20), JSON.stringify(found));
});

test('each field is read as it is, short or long, beside long texts, first or later in the file', (t) => {
  const dir = tempDir(t);
  // Written with an escape for each character, as JSON allows: six times as many bytes.
  const ESCAPED = '\u0002';
  const json = (value) => JSON.stringify(value).replace(/"\\u0002([^"]*)"/g, (_, s) => `"${[...s].map((c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')).join('')}"`);
  const TIME = '2026-03-04T05:06:07.000Z', LATER = '2026-03-05T00:00:00.000Z';
  const LONG_PATH = HERE + '/' + 'sub/'.repeat(100);
  const NAME = 'session-'.repeat(12); // a session whose id, with escapes, is long enough to be cut out
  const url = (name) => `https://github.com/${name}/app/pull/7`;
  const said = (more, content = 'a question') => ({ type: 'user', timestamp: TIME, message: { role: 'user', content }, ...more });
  const source = (id, type = 'claude_code_session') => ({ type: 'derived-from', sessionId: OWN, sessions: [{ type: 'other', id: idOf(5) }, { type, id }] });
  const pull = (prUrl, more) => ({ type: 'pr-link', prNumber: 7, prUrl, timestamp: LATER, ...more });
  // What the record is, and what the row has to say of it. own: the name of the transcript.
  const cases = [
    [said({ cwd: HERE }), { cwd: HERE }],
    [said({ cwd: ESCAPED + HERE.repeat(6) }), { cwd: null }],
    [said({ cwd: LONG_PATH }), { cwd: LONG_PATH }, { folder: encodeProjectPath(LONG_PATH) }],
    [said({ timestamp: ESCAPED + LATER + 'x'.repeat(30) }), { lastTimestamp: LATER + 'x'.repeat(30) }],
    [said({ timestamp: LATER, isMeta: true }), { lastTimestamp: TIME }],
    [said({ timestamp: LATER, isMeta: 'yes'.repeat(200) }), { lastTimestamp: TIME }],
    [said({ timestamp: LATER, isMeta: '' }), { lastTimestamp: LATER }],
    [said({ timestamp: LATER, isCompactSummary: true }), { lastTimestamp: TIME }],
    [said({ timestamp: LATER, isCompactSummary: 'x'.repeat(256) }), { lastTimestamp: TIME }],
    [said({ timestamp: LATER, type: 'system' }), { lastTimestamp: TIME, messageCount: 1 }],
    [said({ timestamp: LATER, type: 'message', role: 'assistant' }), { lastTimestamp: LATER, messageCount: 2 }],
    [said({ timestamp: LATER, type: 'message', role: ESCAPED + 'assistant'.repeat(5) }), { lastTimestamp: TIME, messageCount: 1 }],
    [said({ entrypoint: 'sdk-cli' }), { scripted: 1 }],
    [said({ entrypoint: 'sdk-' + 'x'.repeat(300) }), { scripted: 1 }],
    [said({ entrypoint: ESCAPED + 'sdk-' + 'x'.repeat(40) }), { scripted: 1 }],
    [said({ entrypoint: 'cli' + 'x'.repeat(300) }), { scripted: 0 }],
    [said({ entrypoint: '' }), { scripted: null }],
    [pull(url('me')), { pulls: JSON.stringify([url('me')]), lastTimestamp: TIME }],
    [pull(ESCAPED + url('me' + 'x'.repeat(20))), { pulls: JSON.stringify([url('me' + 'x'.repeat(20))]) }],
    [pull(url('x'.repeat(300)), { sessionId: OWN }), { pulls: JSON.stringify([url('x'.repeat(300))]) }],
    [pull(url('x'.repeat(500))), { pulls: null }],
    [pull(url('me'), { sessionId: idOf(1) }), { pulls: null }],
    [pull(url('me'), { sessionId: 'x'.repeat(300) }), { pulls: null }],
    [pull(url('me'), { sessionId: ESCAPED + NAME }), { pulls: JSON.stringify([url('me')]) }, { own: NAME }],
    [said({ prUrl: url('me') }, [{ type: 'text', text: json(pull(url('me'))) }, { type: 'tool_result', content: url('me') }]), { pulls: null }],
    [said({ forkedFrom: { sessionId: idOf(3), messageUuid: idOf(4) } }), { forkedFrom: idOf(3) }],
    [said({ forkedFrom: { sessionId: ESCAPED + idOf(3), messageUuid: idOf(4) } }), { forkedFrom: idOf(3) }],
    [said({ forkedFrom: { sessionId: idOf(3).repeat(9) } }), { forkedFrom: null }],
    [said({ forkedFrom: idOf(3).repeat(9) }), { forkedFrom: null }],
    [said({ forkedFrom: { sessionId: OWN } }), { forkedFrom: null }],
    [source(idOf(3)), { forkedFrom: idOf(3) }],
    [source(ESCAPED + idOf(3), ESCAPED + 'claude_code_session'), { forkedFrom: idOf(3) }],
    [source(idOf(3), 'claude_code_session'.repeat(20)), { forkedFrom: null }],
    [source(idOf(3).repeat(9)), { forkedFrom: null }],
    [{ ...source(idOf(3)), sessions: 'x'.repeat(300) }, { forkedFrom: null }],
    [{ ...source(idOf(3)), sessionId: idOf(1) }, { forkedFrom: null }],
    [{ ...source(idOf(3)), sessionId: ESCAPED + NAME }, { forkedFrom: idOf(3) }, { own: NAME }],
    [said({ slug: 'calm-river' }), { slug: 'calm-river' }],
    [said({ slug: 'calm-river-'.repeat(40) }), { slug: 'calm-river-'.repeat(40) }],
    [{ type: 'custom-title', customTitle: 'a title '.repeat(50) }, { customTitle: 'a title '.repeat(50) }],
    [{ type: 'ai-title', aiTitle: 'a title '.repeat(50) }, { aiTitle: 'a title '.repeat(50) }],
  ];
  const OUTPUT = { stdout: 'the output of a command\n'.repeat(400) };
  const beside = [(record) => record, (record) => ({ ...record, toolUseResult: OUTPUT }), (record) => ({ toolUseResult: OUTPUT, ...record })];
  const question = said(), many = said({}, 'enough words '.repeat(50));
  for (const [record, expected, { own = OWN, folder = FOLDER } = {}] of cases) {
    const file = path.join(dir, own + '.jsonl');
    for (const [n, add] of beside.entries()) {
      // First, second, behind so much text that no more of it is kept, and without a newline behind it.
      for (const [place, before, after] of [['first', [], [question]], ['second', [question], []], ['late', Array(20).fill(many), []], ['last', [question], null]]) {
        const about = `${json(record).slice(0, 200)}, ${place}, ${n}`;
        fs.writeFileSync(file, [...before, add(record), ...(after || [])].map(json).join('\n') + (after ? '\n' : ''));
        const row = kept(readSessionFile(file, folder, null));
        assert.deepEqual(row, plainRow(file, folder), about);
        for (const field in expected) {
          if (field === 'messageCount') assert.equal(row[field] - (place === 'late' ? 19 : 0), expected[field], about);
          else assert.equal(row[field], expected[field], about + ': ' + field);
        }
      }
    }
  }
});

test('texts, characters and escapes that lie across the border of the buffer', (t) => {
  const file = path.join(tempDir(t), 'border.jsonl');
  const said = (content, more = {}) => JSON.stringify({ type: 'user', timestamp: '2026-01-01T00:00:00Z', cwd: HERE, message: { content }, ...more });
  const BORDER = 256 * 1024;
  for (let shift = -12; shift <= 12; shift++) {
    const lines = [said('q'), said([{ type: 'tool_result', content: '' }], { out: 'x' }), said('😀é\\"\n日本語'.repeat(40)), said('end')];
    const missing = BORDER + shift - Buffer.byteLength(lines.slice(0, 2).join('\n'));
    lines[1] = lines[1].replace('"x"', JSON.stringify('x'.repeat(missing)));
    fs.writeFileSync(file, lines.join('\n') + '\n');
    assert.deepEqual(kept(readSessionFile(file, FOLDER, null)), plainRow(file, FOLDER), `shifted by ${shift}`);
  }
  // Far longer than the buffer, with the fields behind the text, and nested deeper than any function could call itself.
  const deep = '['.repeat(200000) + ']'.repeat(200000);
  fs.writeFileSync(file, `${said('q')}\n{"out":"${'QUJD'.repeat(1.5e6)}","deep":${deep},${said('after it').slice(1)}\n{"out":"${'QUJD'.repeat(1e5)}\n${said('last')}`);
  const row = kept(readSessionFile(file, FOLDER, null));
  assert.deepEqual(row, plainRow(file, FOLDER));
  assert.equal(row.messageCount, 3);
});

test('the first prompt is found behind any number of long answers, and its whole text is looked at', (t) => {
  const file = path.join(tempDir(t), 'late.jsonl');
  const said = (type, content) => JSON.stringify({ type, message: { content } }) + '\n';
  const answers = said('assistant', 'an answer '.repeat(300)).repeat(20);
  fs.writeFileSync(file, answers + said('user', 'x'.repeat(3000) + '<bash-input>') + said('user', 'x'.repeat(3000) + '<scheduled-task name="Nightly">'));
  const row = kept(readSessionFile(file, FOLDER, null));
  assert.deepEqual(row, plainRow(file, FOLDER));
  assert.equal(row.summary, 'Scheduled: Nightly');
});

test('a line is handed on whole, however the reads fall', (t) => {
  const file = path.join(tempDir(t), 'lines.jsonl');
  const make = maker(SEED + 2000);
  const readSync = fs.readSync;
  t.mock.method(fs, 'readSync', (fd, buffer, offset, length, position) => readSync(fd, buffer, offset, Math.min(length, 1 + make.upTo(make.one([10, 5000, 400000]))), position));
  for (let i = 0; i < 40; i++) {
    const bytes = make.transcript(8);
    fs.writeFileSync(file, bytes);
    const from = make.chance(0.5) ? 0 : make.upTo(bytes.length);
    const lines = linesOf(bytes.subarray(from));
    const seen = [];
    const { consumed, tail, read } = scanLines(file, from, (line) => { seen.push(line); });
    assert.deepEqual(seen, lines.filter(({ line, end }) => line && end !== null).map(({ line }) => line));
    assert.deepEqual([consumed, read], [from + (lines.findLast(({ end }) => end !== null)?.end ?? 0), bytes.length - from]);
    assert.equal(tail, lines.at(-1)?.end === null ? lines.at(-1).line : '');
  }
});

test('a scan inside a scan does not touch the lines of the outer one', (t) => {
  const dir = tempDir(t);
  const [outer, inner] = ['a', 'b'].map((c) => {
    const file = path.join(dir, c);
    fs.writeFileSync(file, (c.repeat(1000) + '\n').repeat(900));
    return file;
  });
  let n = 0;
  scanLines(outer, 0, (line) => {
    assert.match(line, /^a{1000}$/);
    if (n++ % 100 === 0) scanLines(inner, 0, (other) => { assert.match(other, /^b{1000}$/); });
  });
  assert.equal(n, 900);
});

test('scanLineBytes hands on whole lines only, and stops when it is told to', (t) => {
  const file = path.join(tempDir(t), 'bytes.jsonl');
  fs.writeFileSync(file, 'one\n\n' + 'é'.repeat(200000) + '\nthree\nno end');
  const scan = (stopAt) => {
    const seen = [];
    const { consumed, tail, stopped } = scanLineBytes(file, 0, (line) => { seen.push(line.toString('utf8')); return seen.length !== stopAt; });
    return { seen: seen.map((line) => line.slice(0, 5)), consumed, tail, stopped };
  };
  assert.deepEqual(scan(0), { seen: ['one', 'ééééé', 'three'], consumed: 400012, tail: true, stopped: false });
  assert.deepEqual(scan(2), { seen: ['one', 'ééééé'], consumed: 400006, tail: false, stopped: true });
});

test('threads take turns at a very long line, and none waits for ever', (t) => {
  const dir = tempDir(t);
  const [long, usual] = ['long', 'usual'].map((name) => path.join(dir, name));
  fs.writeFileSync(long, Buffer.alloc(33 * 1024 * 1024, 'x'));
  fs.appendFileSync(long, '\nlast\n');
  fs.writeFileSync(usual, ('x'.repeat(1024 * 1024) + '\n').repeat(40));
  const turns = new Int32Array(new SharedArrayBuffer(4));
  takeTurns(turns);
  t.after(() => takeTurns(null));
  let waits = 0, during = () => {};
  t.mock.method(Atomics, 'wait', () => { waits++; during(); });
  const scan = (file, onLine = () => {}) => { let lines = 0; scanLineBytes(file, 0, () => { lines++; onLine(); }); return lines; };

  assert.equal(scan(long, () => assert.equal(turns[0], 1, 'it has its turn')), 2);
  assert.equal(turns[0], 0, 'and gives it back');
  assert.throws(() => scan(long, () => { throw new Error('stop'); }), /stop/);
  assert.equal(turns[0], 0, 'after an error too');
  assert.equal(waits, 0);

  turns[0] = 1; // another thread
  assert.equal(scan(usual), 40);
  assert.equal(waits, 0, 'the size of the file does not matter');
  during = () => { turns[0] = 0; };
  assert.equal(scan(long), 2);
  assert.deepEqual([waits, turns[0]], [1, 0]);

  turns[0] = 1;
  t.mock.timers.enable({ apis: ['Date'] });
  during = () => t.mock.timers.tick(4000); // woken too early, and nobody gives it back
  assert.equal(scan(long), 2);
  assert.deepEqual([waits, turns[0]], [4, 1], 'the turn of another is not given back');
});

test('transcripts that grow, shrink, go away or cannot be opened during the scan', (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 's.jsonl');
  const make = maker(SEED + 3000);
  const good = Buffer.from(JSON.stringify({ type: 'user', message: { content: 'q' }, out: 'x'.repeat(400000) }) + '\n');
  const bytes = Buffer.concat([good, make.transcript(), Buffer.from('\n'), good]);
  let change = null;
  const readSync = fs.readSync;
  t.mock.method(fs, 'readSync', (...args) => {
    // The first read is that of the head.
    if (args[1].length > 4096) { change?.(); change = null; }
    return readSync(...args);
  });
  const read = (during) => {
    fs.writeFileSync(file, bytes);
    change = during;
    let unread = 0;
    const row = kept(readSessionFile(file, FOLDER, null, null, () => { unread++; }));
    assert.equal(change, null, 'the change came during the scan');
    return { row, unread };
  };

  const grown = read(() => fs.appendFileSync(file, good));
  const whole = plainRow(file, FOLDER);
  assert.equal(grown.row.indexedBytes, bytes.length, 'what comes later is left for the next time');
  assert.equal(grown.row.messageCount, whole.messageCount - 1);
  assert.deepEqual(kept(readSessionFile(file, FOLDER, null, grown.row)), whole);

  assert.deepEqual(read(() => fs.truncateSync(file, 200)), { row: null, unread: 1 });
  assert.equal(read(() => fs.rmSync(file)).unread, 0);

  const cannot = (what) => { let unread = 0; assert.equal(readSessionFile(what, FOLDER, null, null, () => { unread++; }), null); return unread; };
  fs.rmSync(file, { force: true });
  assert.equal(cannot(file), 0, 'a transcript that is gone need not be looked at again');
  fs.writeFileSync(file, bytes);
  t.mock.method(fs, 'openSync', () => { throw Object.assign(new Error('held by another program'), { code: 'EBUSY' }); });
  assert.equal(cannot(file), 1);
  assert.equal(firstCwd(file), null);
});

test('what the scan of all folders finds does not depend on which thread is first', async (t) => {
  const dir = tempDir(t);
  const make = maker(SEED + 4000);
  const names = ['-home-me-app', '-home-me-app-sub', 'other'];
  for (const name of names) fs.mkdirSync(path.join(dir, name));
  for (let i = 0; i < 90; i++) fs.writeFileSync(path.join(dir, names[i % 7 ? 0 : 1 + (i % 2)], `s${i}.jsonl`), make.transcript(12));
  const scan = async () => {
    const worker = new Worker(path.join(__dirname, '..', 'workers', 'scan-projects.js'), { workerData: { projectsDir: dir } });
    const folders = [];
    worker.on('message', (msg) => { if (msg.type === 'folder') folders[msg.n] = msg.result; });
    await once(worker, 'exit');
    return folders;
  };
  const first = await scan();
  assert.deepEqual(first.map(({ folder }) => folder), fs.readdirSync(dir).filter((name) => first.some(({ folder }) => folder === name)));
  for (const { folder, sessions } of first) {
    const rows = fs.readdirSync(path.join(dir, folder)).map((name) => plainRow(path.join(dir, folder, name), folder)).filter(Boolean);
    assert.deepEqual(sessions.map((row) => ({ ...kept(row), projectPath: null })), rows);
  }
  for (let i = 0; i < 4; i++) assert.deepEqual(await scan(), first);
});

test('a few large transcripts are shared out among threads as many small ones are, and a few small ones are not', async (t) => {
  // Counts the threads that are asked for help, on a computer with that many processors.
  const counting = `
    const threads = require('worker_threads');
    require('os').availableParallelism = () => threads.workerData.processors;
    threads.Worker = class extends threads.Worker {
      constructor(...args) { super(...args); threads.parentPort.postMessage({ type: 'helper' }); }
    };
    require(threads.workerData.scan);`;
  const helpers = async (count, bytes, processors = 8) => {
    const dir = tempDir(t);
    fs.mkdirSync(path.join(dir, FOLDER));
    for (let i = 0; i < count; i++) {
      const file = path.join(dir, FOLDER, `s${i}.jsonl`);
      fs.writeFileSync(file, JSON.stringify({ type: 'user', cwd: HERE, message: { content: 'q' } }) + '\n');
      if (bytes) fs.truncateSync(file, bytes); // longer, without writing all of it
    }
    const worker = new Worker(counting, { eval: true, workerData: { projectsDir: dir, processors, scan: path.join(__dirname, '..', 'workers', 'scan-projects.js') } });
    let helped = 0, rows = 0;
    worker.on('message', (msg) => {
      if (msg.type === 'helper') helped++;
      if (msg.type === 'folder') rows += msg.result.sessions.length;
    });
    await once(worker, 'exit');
    assert.equal(rows, count);
    return helped;
  };
  const LARGE = 25 * 1024 * 1024;
  assert.equal(await helpers(4, LARGE), 3);
  assert.equal(await helpers(2, LARGE), 1, 'no more threads than transcripts');
  assert.equal(await helpers(4, LARGE, 3), 1, 'one processor is left to the app');
  assert.equal(await helpers(4, LARGE, 1), 0);
  assert.equal(await helpers(4), 0);
  assert.equal(await helpers(70), 3);
});
