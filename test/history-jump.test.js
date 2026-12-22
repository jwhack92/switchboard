'use strict';
// Alt+Up and Alt+Down in a message history (public/history-jump.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'public', 'history-jump.js'), 'utf8');

/** Four messages of the user, 100 high each, in a view 300 high. push(by) moves all of them up. */
function setUp() {
  const heard = new Map(); // 'where type' -> listeners
  const make = (id, more) => ({
    id, style: {}, isConnected: true, childNodes: [1], setAttribute() {}, append() {}, contains: () => true,
    addEventListener: (type, fn) => heard.set(`${id} ${type}`, [...(heard.get(`${id} ${type}`) || []), fn]), ...more,
  });
  const document = { activeElement: null, createElement: () => make('made'), ...make('document') };
  const messages = ['one', 'two', 'three', 'four'].map((id, i) => {
    const el = make(id, { top: i * 100, closest: () => el, focus: () => { document.activeElement = el; } });
    el.getBoundingClientRect = () => ({ top: el.top, bottom: el.top + 100 });
    el.compareDocumentPosition = (other) => (messages.indexOf(other) > i ? 4 : 2);
    return el;
  });
  const body = make('body', { querySelectorAll: () => messages, getBoundingClientRect: () => ({ top: 0, bottom: 300 }) });
  document.getElementById = (id) => (id === 'jsonl-viewer-body' ? body : make(id));
  const push = (by) => { for (const el of messages) el.top -= by; };
  const selected = [];
  vm.runInNewContext(SOURCE, {
    document, navigator: { platform: '' }, Node: { DOCUMENT_POSITION_FOLLOWING: 4 }, requestAnimationFrame() {}, historyPage: null,
    historyKeyPlace: () => 'body', historyIsCovered: () => false, historySay() {}, historySelection: () => false,
    getSelection: () => ({ setBaseAndExtent: (first) => selected.push(first.id) }),
    historyFirstInView: () => messages.find((el) => el.top + 100 > 0), historyGoTo: ({ entry, from }) => push(entry.top - from),
  });
  const tell = (where, type, event = {}) => { for (const fn of heard.get(`${where} ${type}`) || []) fn(event); };
  const down = (shiftKey) => tell('document', 'keydown', { key: 'ArrowDown', altKey: true, shiftKey, target: {}, preventDefault() {} });
  messages[0].focus();
  return { push, selected, down, tell, on: () => document.activeElement.id };
}

test('the next jump starts at the message jumped to, also when what is above it got lower and pushed it out of the view', () => {
  const page = setUp();
  page.down(false);
  assert.equal(page.on(), 'two');
  page.push(150);
  page.down(true);
  assert.deepEqual([page.on(), page.selected], ['three', ['two']]);
});

test('after the user scrolled, the next jump starts at what is in view', () => {
  for (const [type, event] of [['wheel'], ['pointerdown'], ['keydown', { key: 'PageDown' }]]) {
    const page = setUp();
    page.down(false);
    page.tell('body', type, event);
    page.push(150);
    page.down(true);
    assert.deepEqual(page.selected, ['three'], type);
  }
});
