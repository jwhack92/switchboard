'use strict';
// search-index.js on the real better-sqlite3: the short ways it takes find exactly what a look at
// every message finds, and what happens to the file while a search gives way does not matter to it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { inSearchIndex } = require('../test-support/in-search-index');

test('any words in any conversations: the same sessions and the same passages as a look at every message', async () => {
  const out = await inSearchIndex(`
    const { plainSearch } = require('./test-support/plain-search');
    let seed = 7;
    const below = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
    // How often a search is asked to give way depends on the files. It has numbers of its own, so that the questions stay the same.
    let turn = 11;
    const givesWay = (often) => { turn = (turn * 1103515245 + 12345) % 2147483648; return turn / 2147483648 < often; };
    const some = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
    const pick = (list) => list[below(list.length)];
    // Not sort(() => below(3) - 1): what comes of that is a matter of the engine, and each Electron would get other questions.
    const mixed = (list) => { for (let n = list.length - 1; n > 0; n--) { const other = below(n + 1); [list[n], list[other]] = [list[other], list[n]]; } return list; };
    // Few pieces, so that all the trigrams of a word are often there without the word.
    const PIECES = ['a', 'ab', 'ba', 'abc', 'bcd', 'cab', 'CAB', 'x7', '%', '"', "'", 'c++', '\\u00e9', 'e\\u0301', '\\u00c9', '\\u03c3', '\\u03c2', '\\u03a3', '\\u706f', '\\u5854', '\\ud83d\\ude00', '-', '*'];
    const { unmarked } = require('./public/search-rank');
    const word = (most) => some(1 + below(most), () => pick(PIECES)).join('');
    const seen = { questions: 0, yields: 0, found: 0, nothing: 0, titleOnly: 0, short: 0, twins: 0 };
    for (let round = 0; round < 25; round++) {
      const said = new Map();
      const vocabulary = some(6 + below(30), () => word(4));
      const names = some(3 + below(12), (i) => 'f' + round + '-' + i % 3 + '/s' + i);
      for (const name of names) {
        const own = some(1 + below(8), () => pick(vocabulary));
        said.set(name, some(below(4) ? below(12) : 25 + below(50), (n) => ({ uuid: name + n, text: some(1 + below(12), () => pick(below(3) ? own : vocabulary)).join(pick([' ', ' ', '\\n', ''])).normalize('NFC') })));
        put(name, ...said.get(name).map((m) => say(pick(['user', 'assistant']), m.text, m.uuid)));
      }
      // Which file is read first goes by its time: given here, and not left to how quick the computer is.
      const times = mixed(names.map((_, n) => n));
      names.forEach((name, n) => fs.utimesSync(fileOf(name), 1e9 + times[n], 1e9 + times[n]));
      const i = make({ many: pick([1, 40, 1e6]), textCost: pick([0.1, 1, 100]), atOnce: pick([1, 30, 1e4]) });
      readAll(i);
      const paths = mixed(names.concat('f/not read').filter(() => below(8)));
      for (let n = 0; n < 60; n++) {
        const phrase = () => { const text = [...(pick([...said.values()].flat()) || { text: 'a' }).text]; const at = below(text.length); return '"' + text.slice(at, at + 1 + below(9)).join('').replace(/"/g, '') + '"'; };
        const words = wordsOf(some(1 + below(4), () => pick([() => pick(vocabulary), () => word(2), () => [...pick(vocabulary)].slice(0, 2).join(''), phrase])()).join(' '));
        // The same word with and without its accents, each with titles of its own.
        const twin = words.map(unmarked).find((w) => !words.includes(w));
        if (twin && below(2)) words.splice(below(words.length + 1), 0, twin);
        if (!words.length || !paths.length) continue;
        const request = { words, paths, inTitle: words.map(() => (below(3) ? [] : [...paths.keys()].filter(() => !below(4)))), passages: pick([0, 2, 100]) };
        const often = pick([0, 0.2, 1]);
        const steps = i.search(request, () => givesWay(often));
        let step;
        while (!(step = steps.next()).done) seen.yields++;
        const right = plainSearch(request, (name) => said.get(name) || []);
        if (JSON.stringify(step.value) !== JSON.stringify(right)) return { round, request, got: step.value, right };
        seen.questions++;
        if (right.places.length) seen.found++; else seen.nothing++;
        if (right.passages.includes(null)) seen.titleOnly++;
        if (words.some((w) => [...w].length < 3)) seen.short++;
        if (new Set(words.map(unmarked)).size < words.length) seen.twins++;
      }
      i.close();
      for (const name of names) fs.rmSync(fileOf(name));
    }
    return seen;`);
  assert.ok(out.questions > 1000, JSON.stringify(out));
  for (const what of ['yields', 'found', 'nothing', 'titleOnly', 'short', 'twins']) assert.ok(out[what] > 25, what + ' ' + JSON.stringify(out));
});

test('two words that differ in their accents alone keep each its own titles', async () => {
  const out = await inSearchIndex(`
    put('f/said', say('user', 'abc ae', 'u'));
    put('f/not said', say('user', 'abc', 'v'));
    readAll(index);
    const paths = ['f/said', 'f/not said'];
    const ask = (words, inTitle, more) => run(index.search({ words, inTitle, paths, ...more })).places.join('');
    const both = (one, other) => ['ae a\u00e9', 'a\u00e9 ae'].map((q) => ask(q.split(' '), [one, other]));
    return {
      first: both([0, 1], []), second: both([], [0, 1]), each: both([1], [1]), none: both([], []),
      long: ask(['cafe', 'caf\u00e9'], [[0, 1], [1]]),
      most: ask(['ae', 'a\u00e9', 'zz'], [[1], [], []], { some: true }),
    };`);
  assert.deepEqual(out, { first: ['0', '0'], second: ['0', '0'], each: ['01', '01'], none: ['0', '0'], long: '1', most: '0' });
});

test('every character there is can be found by itself: the index folds none in another way than the search', async () => {
  const out = await inSearchIndex(`
    const { foldPlain: fold } = require('./search-text');
    // The rare forms: capitals, second forms, combining marks, what is no character, half an emoji.
    const chars = [];
    for (let c = 1; c < 0x110000; c++) {
      const char = String.fromCodePoint(c);
      if (char.toLowerCase() !== char || char.toUpperCase() !== char || /\\p{M}|\\p{Cn}/u.test(char) && c % 65536 > 65533 || c >= 0xd800 && c < 0xe000 && c % 64 === 0) chars.push(char);
    }
    const lines = chars.map((char, i) => say('user', 'x ' + char, i));
    put('f/s', ...lines);
    readAll(index);
    const Database = require('better-sqlite3');
    const db = new Database(dbPath);
    db.exec("CREATE VIRTUAL TABLE temp.terms USING fts5vocab('main', 'words', 'row')");
    const has = db.prepare('SELECT 1 FROM terms WHERE term >= ? AND term < ? || char(1114111)');
    const missing = chars.filter((char) => char.trim() && !has.get(fold(char), fold(char)));
    db.close();
    const found = ['\\uffff', '\\ufffe', '\\ud83d'].map((char) => find(index, char, ['f/s']).places.length);
    return { some: chars.length > 2500, missing: missing.map((c) => c.codePointAt(0).toString(16)), found };`);
  assert.deepEqual(out, { some: true, missing: [], found: [1, 1, 1] });
});

test('one question to the index is about a part of the messages, so that a search can give way after it', async () => {
  const out = await inSearchIndex(`
    const paths = Array.from({ length: 30 }, (_, s) => 'f/s' + s);
    paths.forEach((name, s) => put(name, ...Array.from({ length: 10 }, (_, n) => say('user', n ? 'needl eedle threa hread' : 'needle ' + s + ' thread', name + n))));
    readAll(index);
    let most = 0, asked = 0;
    const Database = class extends require('better-sqlite3') {
      prepare(sql) {
        const statement = super.prepare(sql);
        if (/ MATCH /.test(sql)) {
          const all = statement.all;
          statement.all = (...args) => { const rows = all.apply(statement, args); asked++; most = Math.max(most, rows.length); return rows; };
        }
        return statement;
      }
    };
    const i = make({ Database, atOnce: 40, many: 1e6 });
    const ask = (q, some) => {
      const words = wordsOf(q);
      const steps = i.search({ words, paths: some, inTitle: words.map(() => []), passages: 1 }, () => true);
      most = asked = 0;
      let between = 0, before = 0, step;
      while (!(step = steps.next()).done) { between = Math.max(between, asked - before); before = asked; }
      return { found: step.value.places.length, most, between, asked };
    };
    return { two: ask('needle thread', paths), one: ask('needle', paths), short: ask('ne', paths), few: ask('needle', ['f/s3']) };`);
  for (const [what, found] of [['two', 30], ['one', 30], ['short', 30], ['few', 1]]) {
    assert.equal(out[what].found, found, what);
    assert.ok(out[what].most <= 40 && out[what].between <= 1, what + ' ' + JSON.stringify(out[what]));
  }
  assert.equal(out.few.asked, 1, 'messages of other sessions are not asked for');
});

test('what is read or dropped while a search gives way changes nothing in it', async () => {
  const out = await inSearchIndex(`
    const paths = ['f/dropped', 'f/grows', 'f/rewritten', 'f/stays', 'f/comes'];
    put('f/dropped', say('user', 'needle in the dropped one', 'd'), say('user', 'thread', 'd2'));
    put('f/grows', say('user', 'needle', 'g1'), say('user', 'needle and thread', 'g2'));
    put('f/rewritten', say('user', 'needle', 'r'), say('user', 'thread', 'r2'));
    put('f/stays', say('user', 'thread', 's1'), say('user', 'needle', 's2'));
    readAll(index);
    const ask = (q) => { const words = wordsOf(q); return { words, paths, inTitle: words.map(() => []), passages: 9 }; };
    const said = ({ places, passages }) => places.join('') + ' ' + passages.map((p) => p.uuid).join(' ');
    const queries = ['needle thread', 'needle', 'ne', 'n th'];
    const before = queries.map((q) => said(run(index.search(ask(q)))));
    const change = () => {
      fs.rmSync(fileOf('f/dropped')); readAll(index);
      put('f/comes', say('user', 'needle and thread', 'c')); readAll(index);   // it gets the number of the dropped one
      put('f/grows', say('user', 'needle and thread', 'g3'));
      fs.writeFileSync(fileOf('f/rewritten'), say('user', 'zzz', 'x'));
      readAll(index);
    };
    // A search that is on its way in each of its steps while everything changes.
    const during = [];
    const under = queries.flatMap((q) => Array.from({ length: 12 }, (_, stop) => {
      const steps = index.search(ask(q), () => true);
      let step = steps.next();
      for (let n = 0; n < stop && !step.done; n++) step = steps.next();
      return { q, steps, step };
    }));
    change();
    for (const { q, steps, step } of under) during.push([q, said(step.done ? step.value : run(steps))]);
    const wrong = during.filter(([q, answer]) => answer !== before[queries.indexOf(q)]);
    return { wrong, before, after: queries.map((q) => said(run(index.search(ask(q))))) };`);
  assert.deepEqual(out, {
    wrong: [],
    before: ['0123 d g2 r s2', '0123 d g2 r s2', '0123 d g2 r s2', '0123 d g2 r2 s1'],
    after: ['134 g3 s2 c', '134 g3 s2 c', '134 g3 s2 c', '134 g3 s1 c'],
  });
});

test('a search that is left closes its connection, and the file can be deleted', async () => {
  const out = await inSearchIndex(`
    put('f/s', ...Array.from({ length: 20 }, () => say('user', 'needle')));
    readAll(index);
    let open = 0;
    const Database = class extends require('better-sqlite3') { constructor(...args) { super(...args); open++; } close() { open--; return super.close(); } };
    const i = make({ Database });
    const request = { words: ['needle', 'ne'], paths: ['f/s'], inTitle: [[], []] };
    const stopped = Array.from({ length: 3 }, (_, n) => { const steps = i.search(request, () => true); for (let k = 0; k <= n; k++) steps.next(); return steps; });
    const during = open;
    for (const steps of stopped) steps.return();
    const after = open;
    index.close();
    i.remove();
    return { during, after, there: fs.existsSync(dbPath) };`);
  assert.deepEqual(out, { during: 4, after: 1, there: false });
});
