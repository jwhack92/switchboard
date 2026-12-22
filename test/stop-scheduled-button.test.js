'use strict';
// "Stop scheduled tasks" in the status bar (public/app.js, public/schedules.js): it stands
// there once there is something it could stop, and whenever that is not known.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

function boot() {
  const h = { list: [], made: 0 };
  const make = () => ({ classList: { toggle() {} }, addEventListener() {} });
  const bar = { ...make(), children: [], replaceChildren() { this.children = []; }, appendChild(el) { this.children.push(el); } };
  h.page = load([
    cut('public/schedules.js', 'let cachedSchedules = [];', 'function scheduleById('),
    cut('public/app.js', "const stopEl = document.getElementById('status-bar-stop');", 'async function engageStop() {'),
    'function set(to) { stopState = { ...stopState, ...to }; renderStopControl(); }',
  ].join('\n'), {
    file: 'public/app.js',
    globals: {
      window: { api: { listSchedules: async () => { if (h.list instanceof Error) throw h.list; return h.list; } } },
      engageStop() {}, clearStop() {}, setTimeout, clearTimeout,
      document: { getElementById: (id) => (id === 'status-bar-stop' ? bar : bar.children.find((el) => el.id === id) || null), createElement: () => { h.made++; return make(); } },
    },
  });
  h.words = () => bar.children.map((el) => el.textContent);
  return h;
}

test('no scheduled task: no button. One is made: it comes, and is not made anew while nothing changes', async () => {
  const h = boot();
  h.page.renderStopControl();
  assert.deepEqual(h.words(), ['Stop scheduled tasks'], 'the list was not read yet');
  await h.page.loadSchedules();
  assert.deepEqual(h.words(), []);
  h.list = [{ id: 'a' }];
  await h.page.loadSchedules();
  assert.deepEqual(h.words(), ['Stop scheduled tasks']);
  const { made } = h;
  await h.page.loadSchedules();
  assert.equal(h.made, made);
});

test('it is there when the list cannot be read, while one still runs, and a stop in force is always said', async () => {
  const h = boot();
  await h.page.loadSchedules();
  h.list = new Error('no answer');
  await h.page.loadSchedules();
  assert.deepEqual(h.words(), ['Stop scheduled tasks']);
  h.list = [];
  await h.page.loadSchedules();
  assert.deepEqual(h.words(), []);
  h.page.set({ children: [{ pid: 1 }] });
  assert.deepEqual(h.words(), ['Stop scheduled tasks']);
  h.page.set({ children: [], halted: { halted: true, reason: null } });
  assert.deepEqual(h.words(), ['Scheduled tasks stopped', 'Resume']);
  await h.page.loadSchedules();
  assert.deepEqual(h.words(), ['Scheduled tasks stopped', 'Resume']);
});
