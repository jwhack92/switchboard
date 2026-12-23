'use strict';
// What the question before "Stop all" says of the sessions (confirmStopWork, public/projects-view.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { cut, load } = require('../test-support/source-cut');

/** signals: { id: { needsYou, busy } }. Answers what confirmDialog gets. */
async function question(running, signals = {}, { busy = [], ...options } = {}) {
  let asked = null;
  const { confirmStopWork } = load(cut('public/projects-view.js', 'const pausesText = (count)', '/**\n * Marking a track done pauses'), {
    file: 'public/projects-view.js',
    globals: {
      sessionTitle: (session) => session.sessionId, confirmDialog: async (message, more) => { asked = { message, ...more }; return false; },
      StopWords: require('../test-support/stop-words-in')(vm.createContext({ sessionSignals: new Map(Object.entries(signals)), sessionBusyState: new Map(busy.map((id) => [id, true])), SessionState: require('../public/session-state') })),
    },
  });
  assert.equal(await confirmStopWork({ name: 'the grid' }, { tasks: [], ...running }, options), false);
  const parts = asked.message.split('\n\n');
  return { ...asked, hint: parts.length > 1 ? parts[0] : '', names: parts.at(-1).split('\n') };
}
const [a, b, c] = ['a', 'b', 'c'].map((sessionId) => ({ sessionId }));

test('a session that asks is named as one that needs you, and what it was doing ends unfinished', async () => {
  const { hint, names, title, danger } = await question({ sessions: [c, a, b] }, { a: { needsYou: true }, b: { needsYou: false } }, { busy: ['b'] });
  assert.equal(hint, '1 session is working, 1 waits for your answer. What they are doing ends unfinished.');
  assert.deepEqual(names, ['a · needs you', 'b · working', 'c'], 'those that lose something come first');
  assert.deepEqual([title, danger], ['Stop 3 sessions in the grid?', true]);
});

test('one that works again after its question is only said to work, and with neither nothing is said but the name', async () => {
  assert.deepEqual((await question({ sessions: [a] }, { a: { needsYou: true } }, { busy: ['a'] })).names, ['a · working']);
  assert.equal((await question({ sessions: [a] })).message, 'a');
});

test('one that works in another window, and one whose agents go on, are named too', async () => {
  const { hint, names } = await question({ sessions: [a, b] }, { a: { busy: true, busySinceMs: 5 }, b: { work: { agents: 2, list: [] } } });
  assert.equal(hint, '1 session is working, 1 works in the background. What they are doing ends unfinished.');
  assert.deepEqual(names, ['a · working', 'b · works in the background']);
});

test('of many the first six are named, and how many more there are; one more than six is named too', async () => {
  const some = (n) => ({ sessions: Array.from({ length: n }, (_, i) => ({ sessionId: `s${i}` })) });
  assert.deepEqual((await question(some(7))).names.length, 7);
  assert.deepEqual((await question(some(20))).names.slice(5), ['s5', 'and 14 more']);
});

test('a project that is marked as done says what stops and what pauses, and is red only when something stops', async () => {
  const done = await question({ sessions: [a], tasks: [{ label: 'dev' }] }, {}, { markDone: true, schedules: [{}, {}] });
  assert.equal(done.title, 'Mark “the grid” as done?');
  assert.equal(done.hint, 'This stops 1 session and 1 task. Its 2 scheduled tasks pause until you reopen it.');
  assert.deepEqual([done.names, done.confirm, done.danger], [['a', 'dev'], 'Stop and mark as done', true]);
  const pauses = await question({ sessions: [] }, {}, { markDone: true, schedules: [{}] });
  assert.deepEqual([pauses.message, pauses.confirm, pauses.danger], ['Its scheduled task pauses until you reopen it.', 'Mark as done', false]);
});
