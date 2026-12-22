'use strict';

// The check after a change writes nothing into the page while nothing has changed:
// what is written again is drawn again, in every window, all day.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

/** An element that counts what is written into it. */
function counting(writes, name) {
  const values = { textContent: '', className: '', title: '' };
  const el = { style: {}, setAttribute() {} };
  for (const key of Object.keys(values)) {
    Object.defineProperty(el, key, { get: () => values[key], set: (value) => { values[key] = value; writes.push(`${name}.${key}`); } });
  }
  return el;
}

test('header and status bar: checked again with the same answer, nothing is written', () => {
  const writes = [];
  const [status, ptyTitle, info, note] = ['status', 'pty title', 'status bar', 'note'].map((name) => counting(writes, name));
  const page = load([
    cut('public/app.js', 'function updateTerminalHeader() {', "const terminalHeaderPtyTitle = document.getElementById('terminal-header-pty-title');"),
    cut('public/app.js', 'function updatePtyTitle() {', 'scheduleActiveSessionsPoll();\nwindow.api.onSessionSignals'),
    cut('public/app.js', 'function renderDefaultStatus() {', 'window.api.onStatusUpdate('),
    cut('public/session-elsewhere.js', 'let elsewhereNote = null;', 'function applySessionsElsewhere(list) {'),
  ].join('\n'), {
    file: 'public/app.js',
    globals: {
      activeSessionId: 's1', activePtyIds: new Set(['s1']), openSessions: new Map([['s1', { ptyTitle: 'Count the boats' }]]),
      terminalHeaderStatus: status, terminalHeaderPtyTitle: ptyTitle, terminalStopBtn: { style: {} }, statusBarInfo: info,
      cachedAllProjects: [{ sessions: [1, 2] }], cachedProjectTreeAll: null,
      document: { getElementById: () => ({ prepend() {} }), createElement: () => note },
      runsElsewhere: () => true, elsewhereTitle: () => 'Runs in another program', sessionsElsewhere: { s1: {} },
    },
  });
  const check = () => { page.updateTerminalHeader(); page.renderDefaultStatus(); };
  check();
  assert.deepEqual([status.textContent, status.className, ptyTitle.textContent, info.textContent, note.title],
    ['Running', 'running', 'Count the boats', '1 running \u00b7 2 sessions \u00b7 1 folder', 'Runs in another program']);
  writes.length = 0;
  for (let i = 0; i < 20; i++) check();
  assert.deepEqual(writes, []);

  page.activePtyIds.clear();
  check();
  assert.deepEqual([status.textContent, info.textContent], ['Stopped', '2 sessions \u00b7 1 folder'], 'a change is written');
});
