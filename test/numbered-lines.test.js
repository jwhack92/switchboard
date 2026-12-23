'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { stripVTControlCharacters } = require('node:util');
const { lineOf, look, parted } = require('../scripts/smoke/numbered');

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
