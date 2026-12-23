'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { stripVTControlCharacters } = require('node:util');
const { lineOf, look, parted, piecesOf } = require('../scripts/smoke/numbered');

/** As a terminal has them: without the colours. */
const lines = (from, to) => stripVTControlCharacters(Array.from({ length: to - from + 1 }, (_, i) => lineOf(from + i)).join('\n'));

test('a line that is missing or there twice is found', () => {
  assert.equal(look(lines(1, 60)).wrong, '');
  assert.match(look(`${lines(1, 40)}\n${lines(44, 60)}`).wrong, /^after line 40 comes line 44/);
  assert.match(look(`${lines(1, 40)}\n${lines(38, 60)}`).wrong, /^after line 40 comes line 38/);
});

test('a line that is another one is shown where it differs, however far back that is', () => {
  const found = (from, to) => look(lines(1, 30).replace(from, to)).wrong;
  const long = lineOf(23).slice(4, -1); // the longest
  assert.match(found(long, `${long.slice(0, 200)}gone${long.slice(204)}`), /^line 23 is another one: after \d+ characters it has "\S*gone\S*" and not "\S{40}"$/);
  assert.match(found(long, `${long}, and more`), /^line 23 is another one: after \d+ characters it has "\S{20},andmore" and not "\S{20}"$/);
  assert.match(found(long, long.slice(0, -4)), /^line 23 is another one: after \d+ characters it has "\S{20}" and not "\S{24}"$/);
});

test('printed without a pause, no piece is so long that Node cuts it at a place of its own', () => {
  // In a process of its own: the test runner writes to this one's output.
  const script = `const out = process.stdout, write = out.write.bind(out), all = [];
    out.write = (text) => all.push(text);
    require('./scripts/smoke/numbered').print(5565, 400, 0, () => write(JSON.stringify(all)));`;
  const written = JSON.parse(execFileSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), encoding: 'utf8' }));
  assert.equal(written.slice(0, -1).join(''), piecesOf(5565, 400).join('')); // its character 8,192 is the ESC of a frame's mark
  assert.ok(Math.max(...written.map((text) => text.length)) < 8192);
});

test('one letter that the console of Windows loses at the edge is let through, and nothing else', () => {
  const printed = `#46:${lineOf(46).slice(4, -1)}`; // of plain letters, several rows long
  const at = 87; // the last of 88 columns
  assert.match(printed[at], /[a-z]/);
  const without = (...places) => [...printed].filter((_, i) => !places.includes(i)).join('');
  const found = (line, options) => look(lines(40, 50).replace(printed, line), { widths: [120, 88], platform: 'win32', ...options });
  const passes = found(without(at));
  assert.equal(passes.wrong, '');
  assert.deepEqual([...passes.notes.keys()], [46]);
  assert.match(passes.notes.get(46), /^line 46 has lost the "[a-z]" in the last of 88 columns: after /);
  assert.equal(found(without(2 * 88 - 1)).wrong, '', 'the second row');
  assert.equal(found(printed).notes.size, 0);

  const other = printed[at + 2] === 'x' ? 'y' : 'x';
  const wide = `#44:${lineOf(44).slice(4, -1)}`; // its first characters take two columns each
  for (const [name, now] of Object.entries({
    'at another place': found(without(at - 3)),
    'two of them': found(without(at, at + 1)),
    'at two edges': found(without(at, 2 * 88 - 1)),
    'and another letter is changed': found(`${printed.slice(0, at)}${printed[at + 1]}${other}${printed.slice(at + 3)}`),
    'another letter in its place': found(`${printed.slice(0, at)}${other}${printed.slice(at + 1)}`),
    'at a width it did not have': found(without(at), { widths: [120, 87] }),
    'no width is known': found(without(at), { widths: [] }),
    'on Linux': found(without(at), { platform: 'linux' }),
    'on a Mac': found(without(at), { platform: 'darwin' }),
  })) {
    assert.match(now.wrong, /^line 46 is another one: /, name);
    assert.equal(now.notes.size, 0, name);
  }

  const cells = 3 + 1 + 2 + 2 + 1 + 2 + 1; // of "#44:", the characters before the first word, and the blanks between
  const letter = [...wide].findIndex((char, i) => i > 7 && /[a-z]/.test(char));
  const lost = (width) => look(lines(40, 50).replace(wide, [...wide].toSpliced(letter, 1).join('')), { widths: [width], platform: 'win32' }).wrong;
  assert.equal(lost(cells + 1), '', 'columns, not characters');
  assert.match(lost(letter + 1), /^line 44/);
});

test('what a program cleared off its screen is no loss, and nothing else is let through by it', () => {
  const cleared = { wiped: [50], atMost: 30 };
  const after = (last, first) => look(`${lines(1, last)}\nwiped\n${lines(first, 70)}`, cleared).wrong;
  assert.equal(after(30, 51), '');
  assert.match(after(30, 53), /^after line 30 comes line 53/, 'two lines printed after it are missing');
  assert.match(after(30, 49), /^after line 30 comes line 49/, 'lines from before it are missing, but not up to it');
  assert.match(after(15, 51), /^after line 15 comes line 51/, 'more is gone than a screen holds');
  assert.match(after(60, 51), /^after line 60 comes line 51/, 'lines are there twice');
  assert.match(look(`${lines(1, 30)}\nwiped\n${lines(51, 60)}\n${lines(63, 70)}`, cleared).wrong, /^after line 60 comes line 63/, 'a loss further down');
});

test('it is said where the text around the lines is another one', () => {
  assert.equal(parted('#1:a~wiped#2:b~', '#1:a~wiped#2:b~#3:c~'), '');
  assert.equal(parted('#1:a~wiped#2:b~', '#1:a~#2:b~#3:c~', 4), '"1:a~" was followed by "wipe" and is now by "#2:b"');
});
