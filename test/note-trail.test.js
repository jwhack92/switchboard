'use strict';
// Back and forward through the notes that were read (public/note-trail.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createNoteTrail } = require('../public/note-trail');

const n = (path) => ({ kind: 'kb', path, title: path });

test('back and forward, each with the place that was left', () => {
  const trail = createNoteTrail();
  assert.deepEqual([trail.canBack(), trail.canForward(), trail.back(), trail.current()], [false, false, null, null]);
  trail.visit(n('a'));
  trail.visit(n('b'), { top: 10 });
  trail.visit(n('c'), { top: 20 });
  assert.deepEqual(trail.back({ top: 30 }), { note: n('b'), place: { top: 20 } });
  assert.deepEqual(trail.back({ top: 21 }), { note: n('a'), place: { top: 10 } });
  assert.equal(trail.back({ top: 11 }), null);
  assert.deepEqual(trail.forward({ top: 12 }), { note: n('b'), place: { top: 21 } });
  assert.deepEqual(trail.forward({ top: 22 }), { note: n('c'), place: { top: 30 } });
  assert.equal(trail.canForward(), false);
});

test('a visit after going back drops what was ahead; the same note again is no step', () => {
  const trail = createNoteTrail();
  for (const p of ['a', 'b', 'c']) trail.visit(n(p));
  trail.back();
  trail.visit(n('b'), { top: 5 });
  assert.equal(trail.canForward(), true);
  trail.visit(n('d'));
  assert.equal(trail.canForward(), false);
  assert.equal(trail.back().note.path, 'b');
  assert.equal(trail.back().note.path, 'a');
});

test('it does not grow without end', () => {
  const trail = createNoteTrail(3);
  for (const p of ['a', 'b', 'c', 'd']) trail.visit(n(p));
  assert.equal(trail.back().note.path, 'c');
  assert.equal(trail.back().note.path, 'b');
  assert.equal(trail.back(), null);
});
