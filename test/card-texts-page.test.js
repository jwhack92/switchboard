'use strict';
// The texts of the cards in a page (public/card-texts.js): whose step calls, and what counts as going to a session.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'card-texts.js'), 'utf8');

function boot() {
  const h = { told: [], changed: [] };
  const window = { api: { onCardText: (fn) => { h.text = fn; }, cardTexts: async () => ({ ok: true, texts: {}, isOn: true }), cardTextSeen: (id) => h.told.push(id), onSettingsChanged() {} } };
  load(SOURCE, { file: 'public/card-texts.js', globals: { window, document: { addEventListener() {}, hidden: false } } });
  h.texts = window.CardTexts;
  h.texts.onChange = (id) => h.changed.push(id);
  h.text({ sessionId: 'a', where: 'Done.', now: '', next: 'Choose a color', isYours: true, atMs: 1 });
  h.changed.length = 0;
  return h;
}

test('who goes to a session is not called for its step any more, and main hears of it', () => {
  const h = boot();
  assert.equal(h.texts.of('a').isYours, true);
  h.texts.seen('a');
  h.texts.seen('a');
  h.texts.seen('unknown');
  assert.deepEqual([h.texts.of('a').isYours, h.texts.of('a').next, h.changed, h.told], [false, 'Choose a color', ['a'], ['a', 'a', 'unknown']]);
});

test('what the page brings up by itself is not that, also when it fails', () => {
  const h = boot();
  assert.equal(h.texts.byItself(() => { h.texts.seen('a'); return 7; }), 7);
  assert.throws(() => h.texts.byItself(() => { throw new Error('no room'); }), /no room/);
  assert.deepEqual([h.texts.of('a').isYours, h.told], [true, []]);
  h.texts.seen('a');
  assert.deepEqual(h.told, ['a']);
});
