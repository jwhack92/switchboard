'use strict';
// Where a message history was left (public/history-place.js), and that the Agents page leaves it alone.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// What the browser tells about the size of the view.
class ResizeObserver { constructor(fn) { ResizeObserver.tell = fn; } observe() {} }
const height = (px) => () => ({ height: px });

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'history-place.js'), 'utf8');

test('the place in the history of a session outlasts a look at its Agents page', () => {
  const timers = new Map(), gone = [];
  let ids = 0, agentsOpen = false;
  const body = { scrollHeight: 5000, scrollTop: 1000, clientHeight: 500 };
  const entry = { dataset: { uuid: 'u1' }, isConnected: true, getBoundingClientRect: height(50) };
  const page = { el: { querySelector: (selector) => (selector.includes('u1') ? entry : null) } };
  const context = vm.createContext({ ResizeObserver,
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
  const context = vm.createContext({ ResizeObserver,
    document: { getElementById: () => ({ addEventListener() {} }) }, window: {},
    jsonlViewerBody: { scrollHeight: 5000, scrollTop: 4500, clientHeight: 500 }, historyPage: page, historyAgents: { shown: () => ({ sessionId: 's', agentKey: null }) },
    historyPlace: () => ({ entry: { dataset: { uuid: 'u1' }, getBoundingClientRect: height(50) }, from: 7 }), setTimeout: (fn) => { note = fn; }, clearTimeout() {},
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

test('in a view of another width the message that was read stays in it, and the end stays the end', () => {
  const went = [], frames = [];
  let from = 7, tall = 100;
  const entry = { dataset: { uuid: 'u1' }, isConnected: true, getBoundingClientRect: () => ({ height: tall }) };
  const body = { scrollHeight: 5000, scrollTop: 1000, clientHeight: 500, clientWidth: 900 };
  const context = vm.createContext({ ResizeObserver,
    document: { getElementById: () => ({ addEventListener() {} }) }, window: {}, jsonlViewerBody: body, historyPage: {}, historyAgents: { shown: () => ({ sessionId: 's' }) },
    historyPlace: () => ({ entry, from }), historyGoTo: (place) => went.push(place.from), historyLayOut() {}, setTimeout() {}, clearTimeout() {}, requestAnimationFrame: (fn) => frames.push(fn),
  });
  const left = vm.runInContext(`${SOURCE}; HistoryLeft`, context);
  const tell = (to) => { Object.assign(body, to); ResizeObserver.tell([{ target: body }]); while (frames.length) frames.shift()(); };
  tell({});
  left.scrolled();
  tell({ clientHeight: 400 });
  assert.deepEqual(went, [], 'only the height');
  tell({ clientWidth: 300 });
  assert.deepEqual(went, [7, 7], 'and once more when the heights are known');
  went.length = 0;
  from = -40;
  left.scrolled();
  tall = 200;
  tell({ clientWidth: 200 });
  assert.deepEqual(went, [-80, -80], 'as far down in a long message as before');
  went.length = 0;
  Object.assign(body, { scrollTop: 4600 });
  left.scrolled();
  tell({ clientWidth: 100, scrollHeight: 9000 });
  assert.deepEqual([went, body.scrollTop], [[], 9000]);
  tell({ clientWidth: 0, clientHeight: 0 }); // hidden
  left.reset();
  tell({ clientWidth: 500, clientHeight: 400 });
  assert.equal(body.scrollTop, 9000, 'another conversation');
});
