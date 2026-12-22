'use strict';
// A window that nobody works in has no running animation (public/at-rest.js, at-rest.css).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { createRest, REST_AFTER_MS } = require('../public/at-rest');
const PUBLIC = path.join(__dirname, '..', 'public');

/** A window whose keyboard, sight and clock the test moves. */
function page({ focused = true, hidden = false } = {}) {
  const heard = {};
  const target = { addEventListener: (type, run) => { heard[type] = run; } };
  const timers = new Map();
  const shown = [];
  let next = 1;
  const document = { ...target, hidden, hasFocus: () => focused };
  const rest = createRest({
    window: target, document, show: (on) => shown.push(on),
    setTimeout: (run, ms) => { timers.set(next, { run, ms }); return next++; }, clearTimeout: (id) => timers.delete(id),
  });
  return {
    shown, rest, timers,
    keyboard(on) { focused = on; heard[on ? 'focus' : 'blur'](); },
    sight(on) { document.hidden = !on; heard.visibilitychange(); },
    minute() { for (const [id, { run, ms }] of [...timers]) { assert.equal(ms, REST_AFTER_MS); timers.delete(id); run(); } },
  };
}

test('a window rests a minute after the keyboard left it, and wakes when it is back', () => {
  const p = page();
  assert.equal(p.timers.size, 0, 'nothing runs while it has the keyboard');
  p.keyboard(false);
  assert.deepEqual(p.shown, []);
  p.minute();
  assert.deepEqual(p.shown, [true]);
  assert.equal(p.timers.size, 0, 'and nothing runs while it rests');
  p.keyboard(true);
  assert.deepEqual(p.shown, [true, false]);
});

test('a short look at another window changes nothing', () => {
  const p = page();
  p.keyboard(false);
  p.keyboard(true);
  assert.equal(p.timers.size, 0);
  assert.deepEqual(p.shown, []);
});

test('a covered window rests at once, and one that comes back in sight without the keyboard for a minute more', () => {
  const p = page();
  p.keyboard(false);
  p.sight(false);
  assert.deepEqual([p.shown, p.timers.size], [[true], 0]);
  p.sight(true);
  assert.deepEqual([p.shown, p.timers.size], [[true, false], 1]);
  p.minute();
  assert.deepEqual(p.shown, [true, false, true]);
});

test('a window that opens behind others or without the keyboard rests too', () => {
  assert.deepEqual(page({ focused: false, hidden: true }).shown, [true]);
  const beside = page({ focused: false });
  beside.minute();
  assert.equal(beside.rest.isResting(), true);
});

test('every endless animation and every animated picture stands still in a window at rest', () => {
  const rest = fs.readFileSync(path.join(PUBLIC, 'at-rest.css'), 'utf8');
  const moving = [];
  for (const name of fs.readdirSync(PUBLIC).filter((file) => file.endsWith('.css') && file !== 'at-rest.css')) {
    const text = fs.readFileSync(path.join(PUBLIC, name), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const [, selectors, body] of text.matchAll(/([^{}]+)\{([^{}]*)\}/g)) if (/animation[^;]*\binfinite\b|busy-spinner\.png/.test(body)) moving.push(...selectors.split(',').map((one) => one.trim()));
  }
  assert.ok(moving.length >= 8, String(moving));
  assert.deepEqual(moving.filter((selector) => !rest.includes(`.at-rest ${selector}`)), []);
});
