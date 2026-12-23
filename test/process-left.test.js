const test = require('node:test');
const assert = require('node:assert/strict');
const { leftOf, createLeft } = require('../public/process-left');

// The words of the column "Still open" in Processes (public/process-left.js), and when main is asked.

const words = (state, more = {}) => leftOf({ st: { state, ...more.st }, files: { count: 0, names: [] }, ...more, ...(more.st && { st: { state, ...more.st } }) });

test('one that rests with nothing open says that nothing was found, not that there is nothing', () => {
  assert.deepEqual(words('idle'), { text: 'Nothing found', title: '', kind: 'none' });
  assert.equal(words('idle', { tasks: { done: 3, total: 3 } }).text, 'Nothing found');
});

test('what it does stands first, then its files and its tasks', () => {
  const files = { count: 2, names: ['a.js', 'lib/b.js'] };
  assert.equal(words('attention').text, 'Waits for your answer');
  assert.equal(words('running', { files, tasks: { done: 1, total: 3 } }).text, 'Works, 2 files not committed, 2 of 3 tasks open');
  assert.equal(words('running', { st: { behind: true } }).text, 'Works in the background');
  assert.equal(words('ready').text, 'Finished, not read yet');
  assert.equal(words('idle', { st: { limitText: 'limit over' } }).text, 'Stopped at a limit');
  assert.equal(words('error', { st: { word: 'turn failed' } }).text, 'Turn failed');
  assert.equal(words('idle', { files: { count: 1, names: ['a.js'] } }).text, '1 file not committed');
  assert.equal(words('idle', { files }).title, '2 files not committed\na.js\nlib/b.js');
  assert.match(words('idle', { files: { count: 12, names: ['a.js'] } }).title, /and 11 more$/);
});

test('what is not known is said: files git did not tell, those main still looks for, a terminal', () => {
  assert.equal(words('idle', { files: null }).text, 'Files not known');
  assert.equal(words('idle', { files: undefined }).text, 'Looking\u2026');
  assert.equal(words('running', { files: undefined }).text, 'Works');
  assert.equal(leftOf({ st: { state: 'idle' }, isTerminal: true }).kind, 'unknown');
});

test('main is asked again when a turn is over, and not while nothing ends; an answer after the end is nothing', async () => {
  const states = { a: 'running', b: 'idle' };
  let asked = 0, drawn = 0;
  Object.assign(globalThis, {
    stateForId: (id) => ({ state: states[id] }), sessionSignals: new Map([['b', { tasks: { done: 0, total: 1 } }]]),
    window: { api: { sessionsLeft: async () => { asked++; return { a: { count: 1, names: ['x'] }, b: { count: 0, names: [] } }; } } },
  });
  const settled = () => new Promise((resolve) => setImmediate(resolve));
  try {
    const left = createLeft(() => { drawn++; });
    left.look(['a', 'b']);
    assert.equal(left.of({ sessionId: 'b' }).text, '1 of 1 tasks open');
    left.ask();
    left.ask(); // while the first is on its way: once more after it
    await settled();
    await settled();
    assert.deepEqual([asked, drawn], [2, 2]);
    assert.equal(left.of({ sessionId: 'a' }).text, 'Works, 1 file not committed');
    assert.equal(left.of({ sessionId: 'new' }).text, 'Looking\u2026', 'started since');
    left.look(['a', 'b']);
    assert.equal(asked, 2);
    states.a = 'idle';
    left.look(['a', 'b']);
    assert.equal(asked, 3);
    left.close();
    await settled();
    assert.equal(drawn, 2);
  } finally { for (const name of ['stateForId', 'sessionSignals', 'window']) delete globalThis[name]; }
});
