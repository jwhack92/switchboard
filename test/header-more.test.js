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

const ACTS = ['details', 'messages', 'work', 'git', 'agents', 'copyId'];

test('each entry does its own thing, and what left the header stands below the pages', () => {
  const did = [];
  const act = Object.fromEntries(ACTS.map((name) => [name, () => did.push(name)]));
  const one = (label) => [{ label, onClick: () => did.push(label) }];
  const items = headerMoreItems(act, { next: one('Next messages…'), handoff: one('Hand off'), ide: one('IDE emulation'), agentsKey: 'Ctrl+Shift+X' });
  assert.deepEqual(items.map((item) => item.label || '-'), ['Next messages…', 'Hand off', '-', 'Message history', 'Details', 'Agents', 'Work of this session', 'Git history', 'IDE emulation', '-', 'Copy session ID']);
  for (const item of items) item.onClick?.();
  assert.deepEqual(did, ['Next messages…', 'Hand off', 'messages', 'details', 'agents', 'work', 'git', 'IDE emulation', 'copyId']);
  assert.equal(items.find((item) => item.label === 'Agents').hint, 'Ctrl+Shift+X');
});

test('without the hook and the emulation there is no gap where they would be, and a terminal has a folder and an ID', () => {
  assert.deepEqual(headerMoreItems({}).map((item) => item.label || '-'), ['Message history', 'Details', 'Agents', 'Work of this session', 'Git history', '-', 'Copy session ID']);
  assert.deepEqual(headerMoreItems({}, { isTerminal: true }).map((item) => item.label), ['Git history', 'Copy session ID']);
});

test('an entry has the word it has in the menu of the row, and they stand in the same order', () => {
  const act = Object.fromEntries(['messageHistory', 'work', 'agents', 'copyId'].map((name) => [name, () => {}]));
  const all = (items) => items.flatMap((item) => (item.submenu ? all(item.submenu) : [item.label]));
  const row = all(M.sessionItems({ sessionId: 's' }, { alive: true }, act));
  const both = headerMoreItems({}).map((item) => item.label).filter((label) => label && label !== 'Git history');
  assert.deepEqual(row.filter((label) => both.includes(label)), both);
});

test('the button is there for a session and a terminal, not for the log of a task', () => {
  const at = {};
  const make = () => ({ classList: { toggle: (name, on) => { at[name] = on; } }, setAttribute() {}, addEventListener() {}, append(child) { this.firstChild = child; }, set innerHTML(html) { this.firstChild = html; } });
  const button = make();
  const window = {};
  require('node:vm').runInNewContext(read('header-more.js'), {
    window, document: { getElementById: make, createElement: () => button }, PICONS: { dots: () => 'dots' },
    sessionMap: new Map([['s', {}], ['t', { type: 'terminal' }]]), openSessions: new Map([['new', { session: {} }]]),
  });
  const shown = (id) => { window.HeaderMore.showInHeader(id); return [!button.hidden, at['of-session'], at['of-claude']]; };
  assert.deepEqual([shown('s'), shown('new'), shown('t'), shown(null)], [[true, true, true], [true, true, true], [true, true, false], [false, false, false]]);
});

test('"Next" stands in the header only while a message waits', () => {
  const buttons = [];
  const node = () => ({ dataset: {}, classList: { toggle() {} }, setAttribute() {}, append(...of) { this.of = of; }, querySelector() { return this.of[1]; } });
  let tell = null;
  const window = { api: { onNextMessagesChanged: (run) => { tell = run; }, nextMessages: async () => ({}) } };
  require('node:vm').runInNewContext(ELEMENTS + read('next-messages.js'), {
    window, console, activeSessionId: 's', sessionMap: new Map([['s', {}]]), openSessions: new Map(),
    document: { getElementById: () => ({ insertBefore: (button) => buttons.push(button) }), createElement: node },
  });
  window.NextMessages.showInHeader('s');
  const seen = [!buttons[0].hidden];
  for (const count of [2, 0]) { tell({ id: 's', count, paused: false, why: '' }); seen.push(!buttons[0].hidden); }
  assert.deepEqual(seen, [false, true, false]);
});

test('in a narrow header "…" stands on the line of the name, which leaves it room, and the buttons\' line is as high without Hand off', () => {
  const looks = read('looks.css').replace(/\r\n/g, '\n');
  assert.match(looks, /#terminal-header \{ position: relative;/);
  const [, narrow] = /@container terminal-header \(max-width: 660px\) \{([\s\S]*?)\n\}/.exec(looks);
  assert.match(narrow, /#terminal-header #header-more-btn \{ position: absolute; right: 16px; top: 6px; \}/);
  assert.match(narrow, /#terminal-header\.of-session #terminal-header-info \{ min-width: 0; max-width: calc\(100% - 34px\); \}/);
  assert.match(narrow, /\.of-session #terminal-header-controls \{ min-height: 23px; \}/);
});

test('the narrower the header, the more of what is also elsewhere makes way, and never what is pressed all the time', () => {
  const looks = read('looks.css').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');
  const tiers = [...looks.matchAll(/@container terminal-header \(max-width: (\d+)px\) \{([\s\S]*?)\n\}/g)];
  // What is not there, whatever else is, in a header with this much room inside (the header less its 32 px of padding).
  const gone = (room) => tiers.filter(([, max]) => room <= Number(max))
    .flatMap(([, , body]) => [...body.matchAll(/([^{}\n]+) \{ display: none; \}/g)])
    .filter(([, selector]) => !selector.includes(':has('))
    .flatMap(([, selector]) => selector.match(/[#.][\w-]+/g))
    .filter((name) => name !== '#terminal-header-controls').sort();
  assert.deepEqual(gone(600), []);
  assert.deepEqual(gone(428), ['#elsewhere-note', '#remote-mark'], 'a window 800 wide, the Sessions tab: the bar stays while nothing crowds it');
  assert.deepEqual(gone(232), ['#elsewhere-note', '#header-pull', '#model-btn', '#next-messages-btn', '#remote-mark', '.handoff-meter-track', '.mcp-toggle', '.sf-note'], 'and the Projects tab: a header of 264 px');
});
