// public/schedules.js: Save in the dialog, and what is said about a run that
// did not start.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const FILE = 'public/schedules.js';
const settle = () => new Promise(resolve => setImmediate(resolve));

test('Save pressed again while the first one is under way creates one schedule', async () => {
  const created = [];
  const errors = [];
  let answer;
  const field = { value: 'x', checked: true };
  const context = load(cut(FILE, '  let saving = false;', "  dialog.querySelector('.new-session-cancel-btn').onclick = close;"), {
    file: FILE,
    globals: {
      configRequest: null, configReady: true, configs: {}, editing: false, isProject: false, projectId: null, cwd: '/p', schedule: null,
      dialog: { isConnected: true, querySelector: () => field },
      keepConfiguration() {}, currentTiming: () => ({ every: 'day' }), showError: (text) => errors.push(text),
      close() {}, refreshSchedules: async () => {},
      window: { api: { createSchedule: (spec) => { created.push(spec); return new Promise(resolve => { answer = resolve; }); } } },
    },
  });
  context.save();
  context.save();
  await settle();
  context.save();
  await settle();
  assert.equal(created.length, 1);
  answer({ error: 'Give the task a name' });
  await settle();
  assert.deepEqual(errors, ['Give the task a name']);
  context.save();
  await settle();
  assert.equal(created.length, 2, 'after a refusal it can be saved again');
});
