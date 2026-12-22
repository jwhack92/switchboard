'use strict';
// The "waiting" chip (public/waiting-mark.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, peek } = require('../test-support/source-cut');

const FILE = 'public/waiting-mark.js';
const SOURCE = fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8');

function boot(answer = []) {
  const chips = [];
  const listeners = {};
  let redraws = 0;
  const ctx = load(SOURCE, {
    file: FILE,
    globals: {
      window: {
        api: { onWaitingSessions: (cb) => { listeners.waiting = cb; }, getWaitingSessions: async () => answer },
        addEventListener: (type, cb) => { listeners[type] = cb; },
      },
      document: {
        createElement: () => ({ textContent: '', title: '', className: '' }),
        querySelectorAll: () => chips,
      },
      updateProjectStatusDots: () => { redraws++; },
      activePtyIds: new Set(),
    },
  });
  const row = (id) => {
    const chip = ctx.buildWaitingChip(id);
    chip.closest = () => ({ dataset: { sessionId: id } });
    chips.push(chip);
    return chip;
  };
  return { ctx, listeners, row, waiting: peek(ctx, 'waitingSessions'), redraws: () => redraws };
}

test('waiting chip: filled in place on the rows of the sessions main names, and on rows drawn later', () => {
  const page = boot();
  const a = page.row('a');
  const b = page.row('b');
  assert.deepEqual([a.textContent, b.textContent, a.className], ['', '', 'waiting-chip']);
  page.listeners.waiting(['a']);
  assert.deepEqual([a.textContent, b.textContent], ['waiting', '']);
  assert.notEqual(a.title, '');
  assert.equal(page.redraws(), 1);
  assert.equal(page.row('a').textContent, 'waiting');
  page.listeners.waiting([]);
  assert.deepEqual([a.textContent, a.title], ['', '']);
});

test('waiting chip: a window that opens later asks main', async () => {
  const page = boot(['a']);
  page.listeners.load();
  await new Promise(setImmediate);
  assert.deepEqual([...page.waiting], ['a']);
});

test('waiting chip: news that comes while app.js is still to load is kept, and draws nothing that needs it', () => {
  const page = boot();
  delete page.ctx.activePtyIds;
  page.listeners.waiting(['a']);
  assert.deepEqual([[...page.waiting], page.redraws()], [['a'], 0]);
});
