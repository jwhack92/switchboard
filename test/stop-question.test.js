'use strict';
// What the question before "Stop all" says of the sessions (confirmStopWork, public/projects-view.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

/** signals: { id: { needsYou } }. Answers the text of the box, and closes it with Cancel. */
async function question(running, signals = {}, options) {
  const boxes = [];
  const element = () => {
    const buttons = {};
    return { setAttribute() {}, appendChild() {}, remove() {}, querySelector: (name) => (buttons[name] ||= { focus() {} }) };
  };
  const { confirmStopWork } = load(cut('public/projects-view.js', 'function confirmStopWork(', '/**\n * Marking a track done pauses'), {
    file: 'public/projects-view.js',
    globals: {
      document: { createElement: () => { boxes.push(element()); return boxes.at(-1); }, body: { appendChild() {} }, addEventListener() {}, removeEventListener() {} },
      escapeHtml: (text) => text, sessionTitle: (session) => session.sessionId, holdDialogKeys: () => ({ release() {} }), shownPlace: () => '',
      StopWords: require('../public/stop-words'), sessionSignals: new Map(Object.entries(signals)),
    },
  });
  const answer = confirmStopWork({ name: 'the grid' }, { tasks: [], busy: [], ...running }, options);
  const box = boxes[1];
  box.querySelector('.add-project-cancel-btn').onclick();
  assert.equal(await answer, false);
  return { hint: /add-project-hint">([^<]*)</.exec(box.innerHTML)[1], names: [...box.innerHTML.matchAll(/np-tree-item">([^<]*)</g)].map((m) => m[1]) };
}
const [a, b, c] = ['a', 'b', 'c'].map((sessionId) => ({ sessionId }));

test('a session that asks is named as one that needs you, and what it was doing ends unfinished', async () => {
  assert.deepEqual(await question({ sessions: [a, b, c], busy: [b] }, { a: { needsYou: true }, b: { needsYou: false } }), {
    hint: '1 session is working right now. What it is doing ends unfinished. 1 session waits for your answer. What it was doing ends unfinished. Their conversations stay. The files of your project stay as they are.',
    names: ['a  · needs you', 'b  · working', 'c'],
  });
  assert.equal((await question({ sessions: [a, b] }, { a: { needsYou: true }, b: { needsYou: true } })).hint, '2 sessions wait for your answer. What they were doing ends unfinished. Their conversations stay. The files of your project stay as they are.');
});

test('one that works again after its question is only said to work, and with neither only what stays is said', async () => {
  assert.deepEqual((await question({ sessions: [a], busy: [a] }, { a: { needsYou: true } })).names, ['a  · working']);
  assert.deepEqual(await question({ sessions: [a] }), { hint: 'Its conversation stays. The files of your project stay as they are.', names: ['a'] });
});
