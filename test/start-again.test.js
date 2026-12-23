'use strict';
// public/start-again.js: which message goes into the field for a new session, and what is said when there is none.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../public/start-again.js'), 'utf8');
const [first, last] = [{ sessionId: 'first', projectPath: '/w/pier' }, { sessionId: 'last', projectPath: '/w/pier' }];

async function open(session, { isOn = true, answer = { text: 'Fix the lamp', hasPicture: false, isTooLong: false } } = {}) {
  const said = { asked: [], notes: [], opened: [] };
  const window = {
    api: { sessionFirstAsked: async (id) => { said.asked.push(id); return answer; } },
    StartBox: { openWith: (what) => said.opened.push(what) },
  };
  vm.runInNewContext(SOURCE, { window, takeViewTurn: () => () => true, showCopyNote: (text) => said.notes.push(text),
    SessionChains: { isOn: () => isOn, partsOf: () => [first, last], nameOf: () => 'Fix the lamp' } });
  await window.StartAgain.open(session);
  return said;
}

test('the row of work that went on in new sessions gives the message all of it began with', async () => {
  const { asked, opened } = await open(last);
  assert.deepEqual(asked, ['first']);
  assert.deepEqual([opened[0].text, opened[0].projectPath], ['Fix the lamp', '/w/pier']);
  assert.deepEqual((await open(last, { isOn: false })).asked, ['last'], 'each session has a row of its own');
});

test('without a message nothing opens, and it does not say that there was none', async () => {
  const { notes, opened } = await open(first, { answer: null });
  assert.deepEqual([notes, opened], [['No first message that somebody typed was found.'], []]);
});
