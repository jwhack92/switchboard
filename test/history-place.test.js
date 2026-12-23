'use strict';
// Where a message history was left (public/history-place.js), and that the Agents page leaves it alone.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'history-place.js'), 'utf8');

test('the place in the history of a session outlasts a look at its Agents page', () => {
  const timers = new Map(), gone = [];
  let ids = 0, agentsOpen = false;
  const body = { scrollHeight: 5000, scrollTop: 1000, clientHeight: 500 };
  const entry = { dataset: { uuid: 'u1' }, isConnected: true };
  const page = { el: { querySelector: (selector) => (selector.includes('u1') ? entry : null) } };
  const context = vm.createContext({
    document: { getElementById: () => ({ addEventListener() {} }) }, window: { AgentsPage: { isOpen: () => agentsOpen } },
    jsonlViewerBody: body, historyPage: page, historyAgents: { shown: () => ({ sessionId: 's', agentKey: null }) },
    historyPlace: () => ({ entry, from: 7 }), historyGoTo: (place) => gone.push(place.from), CSS: { escape: String }, requestAnimationFrame() {},
    setTimeout: (fn) => { timers.set(++ids, fn); return ids; }, clearTimeout: (id) => timers.delete(id),
  });
  const left = vm.runInContext(`${SOURCE}; HistoryLeft`, context);
  const scroll = (to) => { Object.assign(body, to); left.scrolled(); for (const fn of timers.values()) fn(); timers.clear(); };
  scroll({});
  agentsOpen = true;
  scroll({ scrollTop: 0, scrollHeight: 500 }); // emptied, before an agent is shown or because there is none
  agentsOpen = false;
  left.goBack('s');
  assert.deepEqual(gone, [7]);
  scroll({ scrollTop: 0 });
  left.goBack('s');
  assert.deepEqual(gone, [7], 'one that was left at its end opens there');
});

test('the lower edge of a part from far up is a place to come back to, and not the end', () => {
  let note;
  const page = { behind: true, el: { querySelector: () => null } };
  const context = vm.createContext({
    document: { getElementById: () => ({ addEventListener() {} }) }, window: {},
    jsonlViewerBody: { scrollHeight: 5000, scrollTop: 4500, clientHeight: 500 }, historyPage: page, historyAgents: { shown: () => ({ sessionId: 's', agentKey: null }) },
    historyPlace: () => ({ entry: { dataset: { uuid: 'u1' } }, from: 7 }), setTimeout: (fn) => { note = fn; }, clearTimeout() {},
  });
  const left = vm.runInContext(`${SOURCE}; HistoryLeft`, context);
  left.scrolled();
  note();
  assert.equal(left.uuidOf('s'), 'u1');
  page.behind = false;
  left.scrolled();
  note();
  assert.equal(left.uuidOf('s'), undefined);
});
