'use strict';
// public/ended-terminals.js: the terminal of a session that died goes once its
// end was dismissed. With the real applySessionSignal and teardown.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { cut, load } = require('../test-support/source-cut');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const EXITED = { live: false, exit: { code: 3, signal: null, atMs: 1 } };

function page() {
  const openSessions = new Map(), gridCards = new Map(), told = [];
  const window = { api: { closeTerminal: (id) => told.push(id) } };
  const ctx = load([
    read('public/ended-terminals.js'),
    cut('public/signals-client.js', 'function applySessionSignal(', 'function stateForId('),
    cut('public/terminal-manager.js', 'function teardownSessionView(', '// Did the user end this session'),
    cut('public/terminal-manager.js', 'function destroySession(', '// Hand this session'),
  ].join('\n'), { file: 'public/ended-terminals.js', globals: {
    window, openSessions, gridCards, activeSessionId: null, sessionSignals: new Map(), terminalWriteBuffers: new Map(), webglPool: null,
    tellWhoNeedsYou() {}, redrawIfStateChanged() {}, updateGridCount() {}, clearTimeout,
  } });
  const terminals = [];
  return {
    ctx, openSessions, gridCards, told,
    live: () => terminals.filter((one) => !one.disposed).length,
    show(id) { ctx.activeSessionId = id; window.EndedTerminals?.letGo(); },
    open(id) {
      const terminal = { disposed: false, dispose() { this.disposed = true; } };
      terminals.push(terminal);
      openSessions.set(id, { terminal, element: { remove() {} }, closed: false });
      this.show(id);
    },
    die(id) { openSessions.get(id).closed = true; ctx.applySessionSignal(id, EXITED); },
    dismiss(id) { ctx.applySessionSignal(id, null); },
  };
}

test('sessions that died and were dismissed do not keep their terminals', () => {
  const h = page();
  h.open('work');
  for (let i = 0; i < 30; i++) {
    h.open(`s${i}`);
    h.die(`s${i}`);
    h.show('work');
    h.dismiss(`s${i}`);
  }
  assert.equal(h.live(), 1, `${h.live()} terminals for one session`);
  assert.deepEqual([...h.openSessions.keys()], ['work']);
});

test('one that was not dismissed stays to be read, and one that runs is never touched', () => {
  const h = page();
  h.open('dead');
  h.die('dead');
  h.open('work');
  h.ctx.applySessionSignal('dead', { ...EXITED, faultId: 'f' });
  assert.ok(h.openSessions.has('dead'));
  h.ctx.applySessionSignal('work', { live: true });
  h.dismiss('work');
  h.show(null);
  assert.ok(h.openSessions.has('work'));
});

test('dismissed while it is on screen it goes when another one is shown', () => {
  const h = page();
  h.open('dead');
  h.die('dead');
  h.dismiss('dead');
  assert.ok(h.openSessions.has('dead'), 'it is being looked at');
  h.show('other');
  assert.ok(!h.openSessions.has('dead'));

  h.open('card');
  h.die('card');
  h.gridCards.set('card', { remove() {} });
  h.show('other');
  h.dismiss('card');
  assert.ok(h.openSessions.has('card'), 'its card is on screen');
  h.gridCards.clear();
  h.show('other');
  assert.ok(!h.openSessions.has('card'));
});

test('started again here before it went, the new terminal is left alone', () => {
  const h = page();
  h.open('s');
  h.die('s');
  h.dismiss('s');
  h.openSessions.delete('s'); // as openSession does
  h.open('s');
  h.show('other');
  assert.equal(h.openSessions.get('s').terminal.disposed, false);
});

test('the page loads it, and tells it when something else comes on screen', () => {
  assert.match(read('public/index.html'), /"ended-terminals\.js"/);
  assert.match(cut('public/app.js', 'function setActiveSession(id) {', '// Persist slug group expand state'), /EndedTerminals\?\.letGo\(\)/);
});
