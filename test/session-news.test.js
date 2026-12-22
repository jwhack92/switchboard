'use strict';
// public/session-news.js: what a screen reader is told of sessions that begin to
// need the user, and how often.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load, ROOT } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const SessionState = require('../public/session-state');

function boot() {
  const page = keyPage();
  const at = { focused: true, seen: new Set(), quiet: new Set() };
  const { document } = page;
  document.hasFocus = () => at.focused;
  const window = { sessionAlerts: { staysQuiet: (id) => at.quiet.has(id), isSeen: (id) => at.seen.has(id) } };
  load(fs.readFileSync(path.join(ROOT, 'public/session-news.js'), 'utf8'), {
    file: 'public/session-news.js',
    globals: { ...page.globals, document, window, SessionState, sessionNameOf: (id) => `Name ${id}`, module: undefined },
  });
  const log = document.body.querySelector('#session-news');
  const states = (list) => list.map(([id, state, word = '', limitText = '']) => ({ id, st: { state, word, limitText } }));
  const alarms = (...list) => window.SessionNews.alarms(states(list));
  const begin = (...list) => window.SessionNews.begin(states(list));
  return { at, log, alarms, begin, lines: () => [...log.children].map((el) => el.textContent) };
}

test('a session is told of once, when it begins to need the user; again when it asks again or something else is wrong', () => {
  const { alarms, lines } = boot();
  alarms();
  alarms(['a', 'attention']);
  alarms(['a', 'attention']);
  assert.deepEqual(lines(), ['Name a: Needs you']);
  alarms(['a', 'attention'], ['b', 'error', 'exited 1']);
  assert.deepEqual(lines(), ['Name a: Needs you', 'Name b: Error: exited 1']);
  alarms(['b', 'error', 'exited 1']);
  alarms(['a', 'attention'], ['b', 'error', 'exited 1']);
  assert.deepEqual(lines().at(-1), 'Name a: Needs you');
});

test('nothing of what was so when the window opened, or began while another window was in front', () => {
  const { at, alarms, lines } = boot();
  alarms(['a', 'attention']);
  at.focused = false;
  alarms(['a', 'attention'], ['b', 'attention']);
  at.focused = true;
  alarms(['a', 'attention'], ['b', 'attention']);
  assert.deepEqual(lines(), []);
});

test('the first session that needs the user after the window opened is told of, and one that did before is not', () => {
  const { alarms, begin, lines } = boot();
  begin(['a', 'attention']);
  alarms(['a', 'attention'], ['b', 'attention']);
  assert.deepEqual(lines(), ['Name b: Needs you']);
  begin();    // main answered a second time
  alarms(['a', 'attention'], ['b', 'attention']);
  assert.equal(lines().length, 1);
});

test('a limit that runs out while a session waits is no news of it', () => {
  const { alarms, lines } = boot();
  alarms();
  alarms(['a', 'attention', '', 'limit until 3:00 PM']);
  alarms(['a', 'attention', '', 'limit over']);
  assert.deepEqual(lines(), ['Name a: Needs you · stopped, limit until 3:00 PM']);
});

test('nothing of a session on screen, or one that is told of nowhere', () => {
  const { at, alarms, lines } = boot();
  alarms();
  at.seen.add('a');
  at.quiet.add('b');
  alarms(['a', 'attention'], ['b', 'attention'], ['c', 'attention']);
  assert.deepEqual(lines(), ['Name c: Needs you']);
});

test('many at once are one line, and old lines go', () => {
  const { alarms, lines } = boot();
  alarms();
  const ids = ['a', 'b', 'c', 'd', 'e'];
  alarms(...ids.map((id) => [id, 'attention']));
  assert.deepEqual(lines(), ['5 sessions need you or failed']);
  for (const id of ids) { alarms(); alarms([id, 'attention']); }
  assert.equal(lines().length, 3);
});

test('the line is there, empty, before there is news: a region that comes with its text is not read', () => {
  const { log } = boot();
  assert.equal(log.getAttribute('role'), 'log');
  assert.equal(log.children.length, 0);
});
