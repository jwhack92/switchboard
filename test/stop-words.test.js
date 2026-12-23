'use strict';
// The questions before sessions are stopped say the same in the same words: public/stop-words.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const words = require('../public/stop-words');

test('what ends unfinished, for one and for several, and nothing when all rest', () => {
  assert.equal(words.unfinished(0), '');
  assert.equal(words.unfinished(1), '1 session is working right now. What it is doing ends unfinished.');
  assert.equal(words.unfinished(2, 1), '2 sessions are working right now. What they are doing ends unfinished. 1 session waits for your answer. What it was doing ends unfinished.');
  assert.equal(words.unfinished(0, 3), '3 sessions wait for your answer. What they were doing ends unfinished.');
});

test('what stays, and a terminal has no conversation', () => {
  assert.equal(words.stays([]), '');
  assert.equal(words.stays([{ type: 'terminal' }]), '');
  assert.equal(words.stays([{}, { type: 'terminal' }]), 'Its conversation stays. The files of your project stay as they are.');
  assert.equal(words.stays([undefined, {}]), 'Their conversations stay. The files of your project stay as they are.');
});

test('no page has these sentences in words of its own, or another word for what is done', () => {
  const dir = path.join(__dirname, '..', 'public');
  const own = /ends unfinished|stays unfinished|will be stopped first|[Dd]elete (?:it anyway|(?:the )?worktree)|(?:confirm|label): '(?:End|Stop it|Stop them and|Delete worktree)|[Tt]ook out of the archive/;
  const found = fs.readdirSync(dir).filter((name) => name.endsWith('.js') && name !== 'stop-words.js' && !name.endsWith('-bundle.js')).flatMap((name) => (
    fs.readFileSync(path.join(dir, name), 'utf8').split('\n').flatMap((line, i) => (own.test(line) && !/^\s*(?:\/\/|\*|\/\*)/.test(line) ? [`${name}:${i + 1} ${line.trim().slice(0, 120)}`] : []))));
  assert.deepEqual(found, []);
});
