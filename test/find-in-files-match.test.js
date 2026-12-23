'use strict';
// find-in-files-match.js: the pattern for a line, the order of names, git grep's output.

const test = require('node:test');
const assert = require('node:assert/strict');
const { caseCounts, linePattern, gitExpression, shownLine, grepReader, rankNames, matchNames, LINE_CHARS, LINE_BYTES } = require('../find-in-files-match');

const names = (paths, typed) => rankNames(paths, typed).map((one) => one.path);

test('case counts only once a capital is typed', () => {
  assert.equal(linePattern('needle').test('a NEEDLE'), true);
  assert.equal(linePattern('Needle').test('a needle'), false);
  assert.equal(caseCounts('\\S+\\B', true), false, 'the capital of a class is none');
  assert.equal(caseCounts('\\SFoo', true), true);
  assert.equal(caseCounts('\\u00E9', true), false);
});

test('words are words, whatever signs are in them, and an expression is one', () => {
  assert.equal(linePattern('a.b(c)[').test('x a.b(c)[ y'), true);
  assert.equal(linePattern('a.b').test('axb'), false);
  assert.equal(linePattern('-e --help').test('git -e --help'), true);
  assert.equal(linePattern('a.b', true).test('axb'), true);
  assert.throws(() => linePattern('(', true), { message: 'Invalid regular expression: Unterminated group' });
});

test('"$" is also before the CR of a CRLF line, but not where it is a sign', () => {
  assert.equal(gitExpression('end$'), 'end(?=\\r?$)');
  assert.equal(gitExpression('\\$5|[$]x$'), '\\$5|[$]x(?=\\r?$)');
});

test('a line is shown without its indentation, with every match marked', () => {
  assert.deepEqual(shownLine('    let a = a;', linePattern('a')), { column: 9, length: 1, text: 'let a = a;', marks: [[4, 5], [8, 9]] });
  const none = shownLine('  other dialect', linePattern('zzz'));
  assert.deepEqual(none, { text: 'other dialect', marks: [] });
});

test('of a long line the part with the match is shown', () => {
  const line = 'x'.repeat(5000) + 'needle' + 'y'.repeat(5000);
  const shown = shownLine(line, linePattern('needle'));
  assert.equal(shown.column, 5001);
  assert.equal(shown.text.length, LINE_CHARS + 2);
  assert.equal(shown.text.slice(...shown.marks[0]), 'needle');
  assert.ok(shown.text.startsWith('…x') && shown.text.endsWith('y…'));
  const whole = shownLine('q'.repeat(9000), linePattern('q+', true));
  assert.equal(whole.length, 9000);
  assert.deepEqual(whole.marks, [[0, LINE_CHARS]]);
});

test('an expression that matches nothing at all does not run for ever', () => {
  assert.deepEqual(shownLine('abc', linePattern('x*', true)), { text: 'abc', marks: [] });
});

function readAll(output, size, onLine = () => {}) {
  const seen = [];
  const read = grepReader((path, number, bytes) => { seen.push([path, number, bytes && bytes.toString()]); return onLine(seen); });
  for (let i = 0; i < output.length; i += size) if (read(output.subarray(i, i + size)) === false) break;
  return seen;
}

test('git grep is read in pieces of any size, with any name', () => {
  const output = Buffer.from('a.txt\0' + '1\0one: 2\r\nodd\nname:3.txt\0' + '12\0é\0x\nold.txt\0' + '7:text\n');
  const wanted = [['a.txt', 1, 'one: 2\r'], ['odd\nname:3.txt', 12, 'é\0x'], ['old.txt', 7, 'text']];
  for (const size of [1, 2, 3, 7, 1000]) assert.deepEqual(readAll(output, size), wanted, `pieces of ${size}`);
});

test('a line that is too long is known by its number, and the next one is read', () => {
  const output = Buffer.concat([Buffer.from('big.js\0' + '3\0'), Buffer.alloc(LINE_BYTES * 2 + 5, 'x'), Buffer.from('\nb.js\0' + '1\0ok\n')]);
  for (const size of [65536, output.length]) assert.deepEqual(readAll(output, size), [['big.js', 3, null], ['b.js', 1, 'ok']]);
});

test('the reader stops when nobody wants more', () => {
  const output = Buffer.from('a\0' + '1\0x\n' + 'a\0' + '2\0x\n' + 'a\0' + '3\0x\n');
  assert.equal(readAll(output, 1000, (seen) => seen.length < 2).length, 2);
});

test('names: the name itself, its beginning, a part of it, a folder, letters', () => {
  const paths = ['src/panel/index.js', 'docs/my-panel.md', 'public/panel.js', 'public/panel-tabs.js', 'lib/p-a-n-e-l.js', 'other.txt'];
  assert.deepEqual(names(paths, 'panel'), ['public/panel.js', 'public/panel-tabs.js', 'docs/my-panel.md', 'src/panel/index.js', 'lib/p-a-n-e-l.js']);
});

test('names: letters are enough, and words come in any order', () => {
  const paths = ['public/file-panel.js', 'test/file-panel.test.js', 'main.js'];
  assert.equal(names(paths, 'fpjs')[0], 'public/file-panel.js');
  assert.deepEqual(names(paths, 'panel test'), ['test/file-panel.test.js']);
  assert.deepEqual(names(paths, 'panelfile'), ['public/file-panel.js', 'test/file-panel.test.js'], 'also inside one word');
  assert.deepEqual(names(paths, 'public\\file'), ['public/file-panel.js'], 'as Windows writes it');
  assert.deepEqual(names(paths, 'zq'), []);
  assert.deepEqual(names(paths, '  '), []);
});

test('names: the letters found are marked', () => {
  const marked = (typed) => rankNames(['public/file-panel.js'], typed)[0].marks.map(([a, b]) => 'public/file-panel.js'.slice(a, b));
  assert.deepEqual(marked('PANEL'), ['panel']);
  assert.deepEqual(marked('fipa'), ['fi', 'pa']);
  assert.deepEqual(marked('js pub'), ['pub', 'js']);
});

test('names by an expression: those with it in the name first', () => {
  const found = matchNames(['test/a.js', 'src/my.test.js', 'b.md'], linePattern('test', true));
  assert.deepEqual(found, [{ path: 'src/my.test.js', marks: [[7, 11]] }, { path: 'test/a.js', marks: [[0, 4]] }]);
  assert.equal(matchNames(['a', 'b'], linePattern('', true)).length, 2);
});

test('names: an accent left out, the number of a line, and a wrong letter where nothing else fits', () => {
  const paths = ['src/main.js', 'src/ui/caf\u00e9-menu.tsx', 'src/login-timeout.ts', 'src/invoice-number.ts'];
  assert.deepEqual(names(paths, 'cafe'), ['src/ui/caf\u00e9-menu.tsx']);
  assert.deepEqual(rankNames(paths, 'cafe')[0].marks.map(([a, b]) => paths[1].slice(a, b)), ['caf\u00e9']);
  assert.deepEqual(names(paths, 'main.js:120'), ['src/main.js']);
  assert.deepEqual(names(paths, 'login timeuot'), ['src/login-timeout.ts']);
  assert.deepEqual(names(paths, 'the invoice numbers'), ['src/invoice-number.ts']);
  assert.deepEqual(names(paths, 'zebra'), []);
  assert.deepEqual(rankNames(paths, 'main.js:120', { turned: false }), [], 'not while typing after an @');
});
