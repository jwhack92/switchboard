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

// A folder and a thread of its own each, and most of the time a disk or a clock is waited for: some at a time.
test.describe('the index', { concurrency: 4 }, () => {

test('the whole conversation is stored, message by message', async () => {
  const out = await inSearchIndex(`${TEXTS}
    put('f/s', say('user', 'x'.repeat(19990) + ' tail-word', 'u0'));
    for (let i = 0; i < 100; i++) put('f/s', say('assistant', 'answer ' + i, 'a' + i));
    put('f/s', JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', content: 'not this' }] } }) + '\\n', 'not json\\n');
    readAll(index);
    const all = rows();
    return { n: index.counts().messages, files: index.counts().files, first: all[0].text.slice(-9), last: [all.at(-1).uuid, all.at(-1).text] };`);
  assert.deepEqual(out, { n: 101, files: 1, first: 'tail-word', last: ['a99', 'answer 99'] });
});

test('only what is new is read', async () => {
  const out = await inSearchIndex(`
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

test('it stops and goes on in the middle of a file', async () => {
  const out = await inSearchIndex(`${TEXTS}
    for (let i = 0; i < 50; i++) put('f/s', say('user', 'message ' + i));
    const atEnd = index.readSome('f/s', 0), n = index.counts().messages;
    const other = make(); // the first one is not closed: a crash
    readAll(other);
    return { atEnd, n, all: other.counts().messages, different: new Set(texts()).size };`);
  assert.deepEqual(out, { atEnd: false, n: 1, all: 50, different: 50 });
});

test('a step is written whole or not at all', async () => {
  const out = await inSearchIndex(`
    put('f/s', say('user', 'one'), say('user', 'two'), say('user', 'boom'));
    const failing = make({ deflate: (text) => { if (text === 'boom') throw new Error('boom'); return zlib.deflateRawSync(text); } });
    let threw = false;
    try { failing.readSome('f/s', Infinity); } catch { threw = true; }
    const n = index.counts();
    readAll(index);
    return { threw, n: [n.messages, n.files], then: index.counts().messages };`);
  assert.deepEqual(out, { threw: true, n: [0, 0], then: 3 });
});

test('a line that is still being written waits', async () => {
  const out = await inSearchIndex(`${TEXTS}
    const line = say('user', 'late \\u00e9 one');
    put('f/s', say('user', 'p'.repeat(5000)), line.slice(0, 30));
    readAll(index);
    const before = index.counts().messages;
    put('f/s', line.slice(30));
    readAll(index);
    return { before, texts: texts().slice(1) };`);
  assert.deepEqual(out, { before: 1, texts: ['late é one'] });
});

test('a rewritten transcript is read again', async () => {
  // Longer than the 4 KB hashHead looks at: the hash alone would not see (b) and (c).
  const out = await inSearchIndex(`${TEXTS}
    const write = (first, last) => { put('f/s'); fs.writeFileSync(fileOf('f/s'), say('user', first + 'p'.repeat(6000)) + say('user', last)); };
    const seen = () => { readAll(index); return texts().map((t) => t.replace(/p+$/, '')); };
    write('one', 'aaa');
    const all = [seen()];
    write('two', 'aaa');
    fs.utimesSync(fileOf('f/s'), 9e8, 9e8); // the clock may stand still between two writes
    all.push(seen());
    write('two', 'bbb');
    fs.utimesSync(fileOf('f/s'), 1e9, 1e9);
    all.push(seen());
    fs.truncateSync(fileOf('f/s'), fs.statSync(fileOf('f/s')).size - say('user', 'bbb').length);
    all.push(seen());
    return all;`);
  assert.deepEqual(out, [['one', 'aaa'], ['two', 'aaa'], ['two', 'bbb'], ['two']]);
});

test('what is gone is dropped, what cannot be read is not', async () => {
  const out = await inSearchIndex(`${TEXTS}
    put('f/a', say('user', 'aa')); put('f/b', say('user', 'bb')); put('g/c', say('user', 'cc'));
    // A name that starts like the folder's is another folder.
    put('f-2/d', say('user', 'dd'));
    readAll(index);
    fs.rmSync(fileOf('f/b')); fs.rmSync(path.join(projects, 'g'), { recursive: true, maxRetries: 10, retryDelay: 200 });
    const seen = index.changed();
    const left = texts().sort();
    const words = raw((db) => db.prepare('SELECT count(*) FROM words').pluck().get(), { readonly: true });
    fs.rmSync(path.join(projects, 'f-2'), { recursive: true, maxRetries: 10, retryDelay: 200 });
    const one = index.changedIn('f-2', ['d']);
    const nowhere = createSearchIndex({ dbPath, projectsDir: path.join(projects, 'not there') });
    nowhere.open();
    return { seen, left, words, one, after: texts(), nowhere: nowhere.changed(), kept: nowhere.counts().messages };`);
  assert.deepEqual(out, {
    seen: { files: 2, changed: [] }, left: ['aa', 'dd'], words: 2, one: [], after: ['aa'], nowhere: { files: 0, changed: [] }, kept: 1,
  });
});

test('a report about a folder while the projects folder is away drops nothing', async () => {
  const out = await inSearchIndex(`${TEXTS}
    put('f/a', say('user', 'aa')); put('f/b', say('user', 'bb'));
    readAll(index);
    fs.renameSync(projects, projects + '-away');
    const seen = [index.changedIn('f', ['a']), index.changedIn('f')];
    const kept = texts().sort();
    fs.renameSync(projects + '-away', projects);
    return { seen, kept, back: index.changed() };`);
  assert.deepEqual(out, { seen: [[], []], kept: ['aa', 'bb'], back: { files: 2, changed: [] } });
});

test('a file of another version, or that is no database', async () => {
  const out = await inSearchIndex(`${TEXTS}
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

test('complete stays false until every file was read once, and is kept', async () => {
  const out = await inSearchIndex(`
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

// --- The query ---

test('query: every word, in any order, over several messages', async () => {
  const out = await inSearchIndex(`
    put('f/s1', say('user', 'the context'), say('assistant', 'something else'), say('user', 'a handoff'));
    put('f/s2', say('user', 'context only'));
    put('f/s3', say('user', 'Handoff for the CONTEXT'));
    readAll(index);
    const paths = ['f/s1', 'f/s2', 'f/s3'];
    return ['handoff context', 'context', 'nowhere', 'context nowhere'].map((q) => find(index, q, paths).places)
      .concat([find(index, 'context', ['f/s2', 'f/not indexed', 'f/s3']).places]);`);
  assert.deepEqual(out, [[0, 2], [0, 1, 2], [], [], [0, 2]]);
});

test('query: a word may be in the title only', async () => {
  const out = await inSearchIndex(`
    put('f/s1', say('user', 'nothing')); put('f/s2', say('user', 'the context', 'm2'));
    readAll(index);
    return find(index, 'handoff context', ['f/s1', 'f/s2', 'f/unread'], { inTitle: [[1, 2], [2]], passages: 5 });`);
  assert.deepEqual(out, { places: [1, 2], passages: [{ uuid: 'm2', find: 'context', snippet: 'the context' }, null] });
});

test('query: three characters in a row are not yet the word', async () => {
  const out = await inSearchIndex(`
    put('f/no', say('user', 'abc xbcd')); put('f/yes', say('user', 'xabcdx'));
    readAll(index);
    return find(index, 'abcd', ['f/no', 'f/yes']).places;`);
  assert.deepEqual(out, [1]);
});

test('query: also at the end of a long conversation', async () => {
  const out = await inSearchIndex(`
    for (let i = 0; i < 299; i++) put('f/s', say('user', 'message ' + i));
    put('f/s', say('assistant', 'the lighthouse', 'last'));
    readAll(index);
    return find(index, 'lighthouse', ['f/s'], { passages: 1 }).passages[0].uuid;`);
  assert.equal(out, 'last');
});

test('query: one and two characters, accents, capitals, quotes, signs', async () => {
  const out = await inSearchIndex(`
    put('f/a', say('user', 'goes in PO 12'), say('user', 'CAFE\\u0301'), say('user', 'handoff context'), say('user', 'a+b and 100%'));
    put('f/b', say('user', 'CAF\\u00c9'), say('user', 'c:\\\\x'), say('user', '\\u65e5\\u672c\\u8a9e'), say('user', 'context handoff'));
    readAll(index);
    return ['po', 'caf\\u00e9', '"context handoff"', 'a+b', '100%', 'c:\\\\x', '\\u65e5\\u672c\\u8a9e', '\\u65e5\\u672c', 'he"x', 'zq', 'po handoff', 'q po']
      .map((q) => find(index, q, ['f/a', 'f/b'], { passages: 9 }).places.join(''));`);
  assert.deepEqual(out, ['0', '01', '1', '0', '0', '1', '1', '1', '', '', '0', '']);
});

test('query: a short word that is in few messages is found without reading the others', async () => {
  const out = await inSearchIndex(`
    for (let i = 0; i < 300; i++) put('f/a', say('user', 'boat ' + i, 'a' + i));
    put('f/a', say('user', 'the last two are \\u706f\\u5854', 'end'), say('user', 'boat', 'later'));
    put('f/b', say('user', 'x7', 'whole'), say('user', '\\u706f\\u5854 first', 'first'), say('user', 'ends in \\u706f', 'one'));
    put('f/c', say('user', 'nothing'));
    readAll(index);
    let read = 0;
    const counted = make({ inflate: (bytes) => { read++; return zlib.inflateRawSync(bytes).toString(); } });
    const ask = (q) => { read = 0; const { places, passages } = find(counted, q, ['f/a', 'f/b', 'f/c'], { passages: 9 }); return [places.join(''), passages.map((p) => p.uuid).join(' '), read < 9]; };
    return ['\\u706f\\u5854', '\\u706f', 'x7', '7', '%', 'boat \\u5854', '\\u5854 t'].map(ask);`);
  assert.deepEqual(out, [
    ['01', 'end first', true], ['01', 'end one', true], ['1', 'whole', true], ['01', 'a297 whole', true], ['', '', true],
    ['0', 'later', true], ['01', 'end first', true],
  ]);
});

test('query: a short word that is nearly everywhere is looked for in the newest messages, the rest where that is cheaper', async () => {
  const out = await inSearchIndex(`
    put('f/common', ...Array.from({ length: 50 }, (_, i) => say('user', 'aa ' + i, 'c' + i)));
    put('f/deep', say('user', 'an a', 'deep'), ...Array.from({ length: 50 }, () => say('user', 'zz')));
    put('f/none', ...Array.from({ length: 50 }, () => say('user', 'zz')));
    readAll(index);
    const ask = (i) => { const { places, passages } = find(i, 'a', ['f/none', 'f/deep', 'f/common', 'f/unknown'], { passages: 9 }); return places.join('') + ' ' + passages.map((p) => p.uuid).join(' '); };
    const one = ask(index);
    index.close();
    const all = [1, 1e6].map((cost) => { const i = make({ many: 1, textCost: cost }); const said = ask(i); i.close(); return said; });
    return [one, ...all];`);
  assert.deepEqual(out, ['12 deep c49', '12 deep c49', '12 deep c49']);
});

test('query: two forms of one letter are the same, in the text and in the search', async () => {
  const out = await inSearchIndex(`
    put('f/a', say('user', '\\u03c9\\u03c2'), say('user', '5 \\u00b5m'));
    put('f/b', say('user', '\\u03a9\\u03a3'), say('user', '5 \\u03bcm'));
    readAll(index);
    return ['\\u03c9\\u03c2', '\\u03c9\\u03c3', '\\u03a9\\u03a3', '\\u00b5m', '\\u03bcm', '"5 \\u00b5m"'].map((q) => find(index, q, ['f/a', 'f/b']).places.join(''));`);
  assert.deepEqual(out, ['01', '01', '01', '01', '01', '01']);
});

test('query: the passage is the newest message with all words, else the newest with the longest', async () => {
  const out = await inSearchIndex(`
    put('f/s', say('user', 'context handoff meter', 'm1'), say('user', 'context handoff', 'm2'), say('user', 'context', 'm3'));
    put('f/t', say('user', 'context', 'm4'), say('user', 'zebra', 'm5'));
    readAll(index);
    const at = (q, name) => { const { uuid, find: f } = find(index, q, [name], { passages: 1 }).passages[0]; return [uuid, f]; };
    return [at('context handoff', 'f/s'), at('context meter', 'f/s'), at('context zebra', 'f/t')];`);
  assert.deepEqual(out, [['m2', 'context handoff'], ['m1', 'context'], ['m4', 'context']]);
});

test('query: the order is that of the list, and only so many passages as asked for', async () => {
  const out = await inSearchIndex(`
    for (const id of ['a', 'b', 'c', 'd']) put('f/' + id, say('user', 'needle in ' + id));
    readAll(index);
    const { places, passages } = find(index, 'needle', ['f/d', 'f/b', 'f/a', 'f/c'], { passages: 2 });
    return { places, passages: passages.map((p) => p.snippet), none: find(index, 'needle', ['f/d']).passages };`);
  assert.deepEqual(out, { places: [0, 1, 2, 3], passages: ['needle in d', 'needle in b'], none: [] });
});

test('query: a dropped session is not found any more, and its number is used again safely', async () => {
  const out = await inSearchIndex(`
    put('f/a', say('user', 'apple')); put('f/b', say('user', 'banana'));
    readAll(index);
    fs.rmSync(fileOf('f/b'));
    readAll(index);
    put('f/c', say('user', 'cherry'));
    readAll(index);
    return ['apple', 'banana', 'cherry'].map((q) => find(index, q, ['f/a', 'f/b', 'f/c']).places);`);
  assert.deepEqual(out, [[0], [], [2]]);
});

test('query: an index that names a missing message is damaged', async () => {
  const out = await inSearchIndex(`${TEXTS}
    put('f/a', say('user', 'apple'));
    readAll(index);
    raw((db) => db.exec('DELETE FROM messages'));
    try { find(index, 'apple', ['f/a']); return 'no error'; } catch (err) { return isDamage(err); }`);
  assert.equal(out, true);
});

test('a number is found whole, and the passage is where it stands', async () => {
  const out = await inSearchIndex(`
    put('f/a', say('user', 'see #1234, then #123 again', 'u1'));
    put('f/b', say('user', 'only #1234 and &#123; here'));
    put('f/c', say('user', 'https://github.com/o/r/pull/123/files'));
    readAll(index);
    const ask = (word) => run(index.search({ words: [word], paths: ['f/a', 'f/b', 'f/c'], inTitle: [[]], passages: 3, numbered: true }));
    return [ask('#123'), ask('/pull/123').places, ask('/pull/12').places];`);
  assert.deepEqual(out[0].places, [0]);
  assert.deepEqual([out[0].passages[0].uuid, out[0].passages[0].find], ['u1', '#123']);
  assert.deepEqual(out.slice(1), [[2], []]);
});

// --- The order, and words with an error ---

test('query: in the order of their worth; a message of the user before a newer one of Claude, words in a row before others', async () => {
  const out = await inSearchIndex(`
    put('f/far', say('user', 'login'), say('user', 'timeout'));
    put('f/claude', say('assistant', 'the login has a timeout'));
    put('f/own', say('user', 'timeout at the login', 'mine'), say('assistant', 'login timeout', 'its'));
    put('f/row', say('user', 'a login timeout'));
    put('f/summary', JSON.stringify({ type: 'user', isCompactSummary: true, message: { role: 'user', content: 'login and timeout' } }) + '\\n');
    put('f/title', say('user', 'nothing'));
    readAll(index);
    const paths = ['far', 'claude', 'summary', 'own', 'row', 'title'].map((id) => 'f/' + id);
    const request = { words: ['login', 'timeout'], paths, inTitle: [[5], [5]], points: [0, 0, 0, 0, 0, 110], passages: 9 };
    const { places, points, passages } = run(index.search(request));
    const plain = run(index.search({ ...request, points: undefined }));
    return { order: places.map((p) => paths[p].slice(2)), sorted: points.every((p, i) => !i || p <= points[i - 1]), own: passages[2].uuid, plain: plain.places, more: 'points' in plain };`);
  assert.deepEqual(out, { order: ['title', 'row', 'own', 'claude', 'summary', 'far'], sorted: true, own: 'mine', plain: [0, 1, 2, 3, 4, 5], more: false });
});

test('query: whose message it is, is known also of what is written later, and of a file read again', async () => {
  const out = await inSearchIndex(`
    for (let i = 0; i < 20; i++) put('f/s', say(i % 3 ? 'assistant' : 'user', 'word' + i));
    readAll(index);
    const ask = () => Array.from({ length: 23 }, (_, i) => run(index.search({ words: ['word' + i], paths: ['f/s'], inTitle: [[]], points: [0], numbered: true })).points[0] === 30 ? 'u' : '-').join('');
    const first = ask();
    put('f/s', say('user', 'word20'), say('assistant', 'word21'), say('user', 'word22'));
    readAll(index);
    const second = ask();
    fs.rmSync(fileOf('f/s'));
    put('f/s', say('assistant', 'word0'), say('user', 'word1'));
    readAll(index);
    return [first, second, ask().slice(0, 3)];`);
  assert.deepEqual(out, ['u--u--u--u--u--u--u----', 'u--u--u--u--u--u--u-u-u', '-u-']);
});

test('query: what a word with an error was meant to be, and what has most of the words', async () => {
  const out = await inSearchIndex(`
    put('f/a', say('user', 'the connection has a timeout'));
    put('f/b', say('user', 'a timeout'));
    put('f/c', say('user', 'nothing here'));
    readAll(index);
    const near = (...words) => run(index.search({ near: words })).instead;
    const some = (...words) => run(index.search({ words, paths: ['f/c', 'f/b', 'f/a'], inTitle: words.map(() => []), points: [0, 0, 0], some: true })).places;
    return [near('conection', 'timeuot', 'timeout', 'zzzz', '4711', 'ab'), some('connection', 'timeout', 'lamp'), some('timeout', 'lamp'), some('lamp', 'pier')];`);
  assert.deepEqual(out, [['connection', 'timeout', 'timeout', null, null, 'ab'], [2], [1, 2], []]);
});

});
