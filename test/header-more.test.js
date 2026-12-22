'use strict';
// The "…" of the terminal header (public/header-more.js), and what stands beside it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { headerMoreItems } = require('../public/header-more');
const M = require('../public/sidebar-menu');
const { ELEMENTS } = require('../test-support/page-elements');

const read = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');

test('each entry does its own thing, and the next messages come last', () => {
  const did = [];
  const act = Object.fromEntries(['messages', 'work', 'agents'].map((name) => [name, () => did.push(name)]));
  const items = headerMoreItems(act, { next: [{ label: 'Next messages…', onClick: () => did.push('next') }], agentsKey: 'Ctrl+Shift+X' });
  assert.deepEqual(items.map((item) => item.label), ['Message history', 'Work of this session', 'Agents', 'Next messages…']);
  for (const item of items) item.onClick();
  assert.deepEqual(did, ['messages', 'work', 'agents', 'next']);
  assert.equal(items[2].hint, 'Ctrl+Shift+X');
});

test('an entry has the word it has in the menu of the row', () => {
  const act = Object.fromEntries(['messageHistory', 'work', 'agents'].map((name) => [name, () => {}]));
  const all = (items) => items.flatMap((item) => (item.submenu ? all(item.submenu) : [item.label]));
  const row = all(M.sessionItems({ sessionId: 's' }, { alive: true }, act));
  for (const { label } of headerMoreItems({})) assert.ok(row.includes(label), label);
});

test('the button is there for a session, not for a terminal or the log of a task', () => {
  const at = {};
  const make = () => ({ classList: { toggle: (name, on) => { at[name] = on; } }, setAttribute() {}, addEventListener() {}, append(child) { this.firstChild = child; }, set innerHTML(html) { this.firstChild = html; } });
  const button = make();
  const window = {};
  require('node:vm').runInNewContext(read('header-more.js'), {
    window, document: { getElementById: make, createElement: () => button }, PICONS: { dots: () => 'dots' },
    sessionMap: new Map([['s', {}], ['t', { type: 'terminal' }]]), openSessions: new Map([['new', { session: {} }]]),
  });
  const shown = (id) => { window.HeaderMore.showInHeader(id); return [!button.hidden, at['of-session']]; };
  assert.deepEqual([shown('s'), shown('new'), shown('t'), shown(null)], [[true, true], [true, true], [false, true], [false, false]]);
});

test('"Next" stands in the header only while a message waits', () => {
  const buttons = [];
  const node = () => ({ dataset: {}, classList: { toggle() {} }, setAttribute() {}, append(...of) { this.of = of; }, querySelector() { return this.of[1]; } });
  let tell = null;
  const window = { api: { onNextMessagesChanged: (run) => { tell = run; }, nextMessages: async () => ({}) } };
  require('node:vm').runInNewContext(ELEMENTS + read('next-messages.js'), {
    window, console, activeSessionId: 's', sessionMap: new Map([['s', {}]]), openSessions: new Map(),
    document: { getElementById: () => ({ append: (button) => buttons.push(button) }), createElement: node },
  });
  window.NextMessages.showInHeader('s');
  const seen = [!buttons[0].hidden];
  for (const count of [2, 0]) { tell({ id: 's', count, paused: false, why: '' }); seen.push(!buttons[0].hidden); }
  assert.deepEqual(seen, [false, true, false]);
});
