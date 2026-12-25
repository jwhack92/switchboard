'use strict';
// public/ask-page-model.js: what "Ask the knowledge base" says and offers in each state.

const test = require('node:test');
const assert = require('node:assert/strict');
const Model = require('../public/ask-page-model.js');

const note = (name, ...lines) => ({ path: `/book/${name}.md`, title: name, about: '', lines: lines.map((n) => ({ n, text: 'x' })) });
const turn = (more) => ({ ...Model.newTurn(1, 'When is high tide?'), ...more });

test('an answer comes: the notes are read, the text grows, and at the end it has its sources', () => {
  let now = turn({ phase: 'starting', askId: 7, notes: [note('tides', 4), note('boats')] });
  assert.equal(Model.statusText(now), 'Reading 2 notes\u2026');
  now = Model.heard(now, { kind: 'reading', count: 1 });
  assert.equal(Model.statusText(now), 'Reading 1 note\u2026');
  now = Model.heard(now, { kind: 'text', text: 'At' });
  assert.deepEqual([now.phase, now.text], ['writing', 'At']);
  assert.equal(Model.heard(now, { kind: 'reading', count: 3 }), now, 'one more note is opened while it writes: the text stays');
  now = Model.heard(now, { kind: 'done', text: 'At noon.', sources: [{ path: '/book/tides.md', n: 4 }], found: true });
  assert.deepEqual([now.phase, now.text, now.sources.length], ['done', 'At noon.', 1]);
  assert.equal(Model.statusText(now, { model: 'Haiku' }), 'Answer of Haiku');
  assert.equal(Model.heard(now, { kind: 'text', text: 'late' }), now, 'after the end nothing changes');
});

test('what is offered after each end', () => {
  assert.deepEqual(Model.offers(turn({ phase: 'done' })), ['put', 'full']);
  assert.deepEqual(Model.offers(turn({ phase: 'unanswered' })), ['full', 'put']);
  assert.deepEqual(Model.offers(turn({ phase: 'none' })), ['full']);
  assert.deepEqual(Model.offers(turn({ phase: 'none', searchWhy: 'They are still being read.' })), ['again', 'full']);
  assert.deepEqual(Model.offers(turn({ phase: 'failed' })), ['again', 'full']);
  assert.deepEqual(Model.offers(turn({ phase: 'failed', isLimit: true })), ['again'], 'a session would meet the same limit');
  assert.deepEqual(Model.offers(turn({ phase: 'failed', isLogin: true })), ['again']);
  assert.deepEqual(Model.offers(turn({ phase: 'writing' })), []);
});

test('a follow-up takes along the notes the answer before is from, eight in all', () => {
  const many = Array.from({ length: 8 }, (_, i) => note(`n${i}`));
  const before = turn({ phase: 'done', sources: ['a', 'a', 'b', 'c', 'd'].map((name) => ({ path: `/book/${name}.md`, n: 1 })) });
  assert.deepEqual(Model.notesFor(turn({ notes: many }), before).map(Model.nameOfPath), ['n0.md', 'n1.md', 'n2.md', 'n3.md', 'n4.md', 'a.md', 'b.md', 'c.md']);
  assert.deepEqual(Model.notesFor(turn({ notes: many.slice(0, 2) })), ['/book/n0.md', '/book/n1.md']);
});

test('a full session gets the questions before that were answered, as many as main takes', () => {
  const turns = [turn({ phase: 'done', question: 'When?' }), turn({ phase: 'failed', question: 'What?' }), turn({ phase: 'done', question: 'And at night?' })];
  assert.equal(Model.wholeQuestion(turns), 'When?\n\nThen: And at night?');
  const long = 'x'.repeat(Model.FULL_MAX - 5); // main cuts the end off what is longer: that is the question itself
  assert.equal(Model.wholeQuestion([turns[0], turn({ question: long })]), long);
});

test('the text for a prompt says whose words it is, and where from', () => {
  const text = Model.promptText(turn({ text: 'At noon.', sources: [{ path: '/book/tides.md', n: 4, to: 6 }, { path: '/book/boats.md', n: 2, to: 2 }] }));
  assert.equal(text, 'From the notes of my knowledge folder. A model wrote the answer, not I.\n\nQuestion: When is high tide?\n\nAnswer: At noon.\n\nSources:\n- /book/tides.md:4-6\n- /book/boats.md:2\n\n');
  assert.equal(Model.sourceLabel({ path: 'C:\\book\\tides.md', n: 4, to: 6 }), 'tides.md:4-6');
});
