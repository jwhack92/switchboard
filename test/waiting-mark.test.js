'use strict';
// The "waiting" chip (public/waiting-mark.js) and its place in a project's roll-up dot.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cut, load, peek } = require('../test-support/source-cut');

const FILE = 'public/waiting-mark.js';
const SOURCE = fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8');
const ACTIVITY = cut('public/projects-view.js', 'function sessionActivity(session) {', 'const GROUP_STATE_ORDER');

function boot(answer = []) {
  const chips = [];
  const listeners = {};
  let redraws = 0;
  const ctx = load(SOURCE + '\n' + ACTIVITY, {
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
      attentionSessions: new Set(), responseReadySessions: new Set(['b']), sessionBusyState: new Map(),
      isSessionRunning: () => true,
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

test('waiting: a project shows "needs you" for a question already seen, until it is answered', () => {
  const page = boot();
  const state = (id) => page.ctx.sessionActivity({ sessionId: id });
  page.listeners.waiting(['a', 'b']);
  assert.deepEqual([state('a'), state('b')], ['attention', 'attention']);
  page.listeners.waiting([]);
  assert.deepEqual([state('a'), state('b')], ['idle', 'ready']);
});
