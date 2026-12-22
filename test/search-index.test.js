'use strict';
// search-index.js on the real better-sqlite3: each body runs in the Electron binary run as Node, on
// folders of its own (test-support/in-search-index.js says what it sees).

const test = require('node:test');
const assert = require('node:assert/strict');
const { inSearchIndex } = require('../test-support/in-search-index');

/** For the bodies: the texts that are stored, in order, and another connection to the file. */
const TEXTS = `
  const Database = require('better-sqlite3');
  const raw = (fn, options) => { const db = new Database(dbPath, options); try { return fn(db); } finally { db.close(); } };
  const rows = () => raw((db) => db.prepare('SELECT * FROM messages ORDER BY id').all().map((r) => ({ ...r, text: zlib.inflateRawSync(r.text).toString() })), { readonly: true });
  const texts = () => rows().map((r) => r.text);
`;

test('the whole conversation is stored, message by message', () => {
  const out = inSearchIndex(`${TEXTS}
    put('f/s', say('user', 'x'.repeat(19990) + ' tail-word', 'u0'));
    for (let i = 0; i < 100; i++) put('f/s', say('assistant', 'answer ' + i, 'a' + i));
    put('f/s', JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'not this' }] } }) + '\\n', 'not json\\n');
    readAll(index);
    const all = rows();
    return { n: index.counts().messages, files: index.counts().files, first: all[0].text.slice(-9), last: [all.at(-1).uuid, all.at(-1).text] };`);
  assert.deepEqual(out, { n: 101, files: 1, first: 'tail-word', last: ['a99', 'answer 99'] });
});

test('only what is new is read', () => {
  const out = inSearchIndex(`
    for (let i = 0; i < 1000; i++) put('f/s', say('user', 'word '.repeat(200) + i));
    put('f/other', say('user', 'hi'));
    const first = readAll(index).length;
    const size = fs.statSync(fileOf('f/s')).size, before = index.counts().messages;
    put('f/s', say('user', 'new'));
    let bytes = 0;
    const real = fs.readSync;
    fs.readSync = (...args) => { const n = real(...args); bytes += n; return n; };
    const second = readAll(index);
    const read = bytes;
    return { first, size, second, added: index.counts().messages - before, read, third: readAll(index), idle: bytes - read };`);
  assert.equal(out.first, 2);
  assert.ok(out.size > 1e6);
  assert.deepEqual([out.second, out.added, out.third, out.idle], [['f/s'], 1, [], 0]);
  assert.ok(out.read < 10000, `${out.read} bytes read`);
});

test('it stops and goes on in the middle of a file', () => {
  const out = inSearchIndex(`${TEXTS}
    for (let i = 0; i < 50; i++) put('f/s', say('user', 'message ' + i));
    const atEnd = index.readSome('f/s', 0), n = index.counts().messages;
    const other = make(); // the first one is not closed: a crash
    readAll(other);
    return { atEnd, n, all: other.counts().messages, different: new Set(texts()).size };`);
  assert.deepEqual(out, { atEnd: false, n: 1, all: 50, different: 50 });
});

test('a step is written whole or not at all', () => {
  const out = inSearchIndex(`
    put('f/s', say('user', 'one'), say('user', 'two'), say('user', 'boom'));
    const real = zlib.deflateRawSync;
    zlib.deflateRawSync = (text) => { if (text === 'boom') throw new Error('boom'); return real(text); };
    let threw = false;
    try { index.readSome('f/s', Infinity); } catch { threw = true; }
    const n = index.counts();
    zlib.deflateRawSync = real;
    readAll(index);
    return { threw, n: [n.messages, n.files], then: index.counts().messages };`);
  assert.deepEqual(out, { threw: true, n: [0, 0], then: 3 });
});

test('a line that is still being written waits', () => {
  const out = inSearchIndex(`${TEXTS}
    const line = say('user', 'late \\u00e9 one');
    put('f/s', say('user', 'p'.repeat(5000)), line.slice(0, 30));
    readAll(index);
    const before = index.counts().messages;
    put('f/s', line.slice(30));
    readAll(index);
    return { before, texts: texts().slice(1) };`);
  assert.deepEqual(out, { before: 1, texts: ['late é one'] });
});

test('a rewritten transcript is read again', () => {
  // Longer than the 4 KB hashHead looks at: the hash alone would not see (b) and (c).
  const out = inSearchIndex(`${TEXTS}
    const write = (first, last) => { put('f/s'); fs.writeFileSync(fileOf('f/s'), say('user', first + 'p'.repeat(6000)) + say('user', last)); };
    const seen = () => { readAll(index); return texts().map((t) => t.replace(/p+$/, '')); };
    write('one', 'aaa');
    const all = [seen()];
    write('two', 'aaa');
    all.push(seen());
    write('two', 'bbb');
    fs.utimesSync(fileOf('f/s'), 1e9, 1e9);
    all.push(seen());
    fs.truncateSync(fileOf('f/s'), fs.statSync(fileOf('f/s')).size - say('user', 'bbb').length);
    all.push(seen());
    return all;`);
  assert.deepEqual(out, [['one', 'aaa'], ['two', 'aaa'], ['two', 'bbb'], ['two']]);
});

test('what is gone is dropped, what cannot be read is not', () => {
  const out = inSearchIndex(`${TEXTS}
    put('f/a', say('user', 'aa')); put('f/b', say('user', 'bb')); put('g/c', say('user', 'cc'));
    // A name that starts like the folder's is another folder.
    put('f-2/d', say('user', 'dd'));
    readAll(index);
    fs.rmSync(fileOf('f/b')); fs.rmSync(path.join(projects, 'g'), { recursive: true });
    const seen = index.changed();
    const left = texts().sort();
    const words = raw((db) => db.prepare('SELECT count(*) FROM words').pluck().get(), { readonly: true });
    fs.rmSync(path.join(projects, 'f-2'), { recursive: true });
    const one = index.changedIn('f-2', ['d']);
    const nowhere = createSearchIndex({ dbPath, projectsDir: path.join(projects, 'not there') });
    nowhere.open();
    return { seen, left, words, one, after: texts(), nowhere: nowhere.changed(), kept: nowhere.counts().messages };`);
  assert.deepEqual(out, {
    seen: { files: 2, changed: [] }, left: ['aa', 'dd'], words: 2, one: [], after: ['aa'], nowhere: { files: 0, changed: [] }, kept: 1,
  });
});

test('a file of another version, or that is no database', () => {
  const out = inSearchIndex(`${TEXTS}
    put('f/a', say('user', 'aa'));
    readAll(index);
    index.close();
    raw((db) => db.exec('UPDATE info SET version = 99'));
    const other = make();
    const empty = [other.counts().messages, other.complete()];
    other.close();
    fs.writeFileSync(dbPath, 'not a database '.repeat(500));
    let damage = null;
    try { other.open(); } catch (err) { damage = isDamage(err); }
    other.remove();
    other.open();
    readAll(other);
    return { empty, damage, again: other.counts().messages, wrongRequest: isDamage(new Error('x')), full: isDamage({ code: 'SQLITE_FULL' }) };`);
  assert.deepEqual(out, { empty: [0, false], damage: true, again: 1, wrongRequest: false, full: false });
});

test('complete stays false until every file was read once, and is kept', () => {
  const out = inSearchIndex(`
    put('f/a', say('user', 'aa'), say('user', 'bb'));
    index.changed();
    index.readSome('f/a', Infinity);
    const before = index.complete();
    index.finish();
    const after = index.complete();
    index.close();
    return [before, after, make().complete()];`);
  assert.deepEqual(out, [false, true, true]);
});
