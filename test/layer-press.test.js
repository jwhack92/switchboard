'use strict';
// A press is for what lay under the pointer when it began (public/layer-press.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { watchPresses, GROUNDS } = require('../public/layer-press');

/** An element; layer: the ground it lies in, or itself for a ground. */
const el = (layer = null, isGround = false) => {
  const one = { matches: (list) => isGround && list === GROUNDS, closest: (list) => (list !== GROUNDS ? null : isGround ? one : layer) };
  return one;
};

function boot() {
  const heard = {};
  watchPresses((type, fn) => { heard[type] = fn; });
  const send = (type, target, detail) => {
    const e = { target, detail, isDropped: false, preventDefault() {}, stopImmediatePropagation() { this.isDropped = true; } };
    heard[type](e);
    return e.isDropped;
  };
  /** One press and its click, on the same thing or let go on another. Says what of it did not arrive. */
  const press = (target, detail = 1, up = target) => [send('mousedown', target, detail), send('click', up, detail)];
  return { press, send };
}

test('the second click of a double click does not close the box that the first one opened', () => {
  const { press, send } = boot();
  const [entry, ground] = [el(), el(null, true)];
  assert.deepEqual(press(entry), [false, false]);
  assert.deepEqual(press(ground, 2), [true, true]);
  assert.equal(send('dblclick', ground, 2), true);
  assert.deepEqual(press(ground), [false, false], 'a click of its own closes it');
});

test('nor does it press what came under the pointer: in the box that opened, or on the page once a box is gone', () => {
  const { press } = boot();
  const ground = el(null, true);
  press(el());
  assert.deepEqual(press(el(ground), 2), [true, true]);
  press(ground);
  assert.deepEqual(press(el(), 2), [true, true]);
});

test('a double click within one layer is one, also where a menu is drawn anew after each press', () => {
  const { press } = boot();
  const ground = el(null, true);
  press(el(ground));
  assert.deepEqual(press(el(ground), 2), [false, false]);
  press(el());
  assert.deepEqual(press(el(), 2), [false, false]);
});

test('text that was selected in a box and let go beside it is no click on the ground', () => {
  const { press, send } = boot();
  const ground = el(null, true);
  assert.deepEqual(press(el(ground), 1, ground), [false, true]);
  assert.equal(send('click', ground, 0), false, 'a program or a key that clicks is meant');
});

test('a box that got smaller with the first click is not closed by the second one, which meets its ground', () => {
  const { press } = boot();
  const ground = el(null, true);
  press(el(ground));
  assert.deepEqual(press(ground, 2), [true, true]);
  assert.deepEqual(press(ground), [false, false], 'a click of its own closes it');
  assert.deepEqual(press(ground, 2), [false, false], 'and so does a double click beside it');
});
