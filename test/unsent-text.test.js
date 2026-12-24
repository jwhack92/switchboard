'use strict';
// public/unsent-text.js: which text at a prompt counts as not sent, and when a session is
// looked at. The reading of the screen itself is in prompt-screen.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { load } = require('../test-support/source-cut');
const PromptScreen = require('../public/prompt-screen');
const SessionState = require('../public/session-state');

const FILE = 'public/unsent-text.js';
const RULE = '\u2500'.repeat(40);

function boot(t, { isLoading = false } = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const heard = {}, on = {}, reports = [], boxes = {}, typed = {}, seen = { id: null }, focus = { is: true };
  const signals = new Map();
  const entryOf = (id, more) => ({ session: { sessionId: id }, closed: false, ...more });
  const openSessions = new Map(['a', 'b'].map((id) => [id, entryOf(id)]));
  const window = {
    addEventListener: (type, fn) => { heard[type] = fn; },
    sessionAlerts: { isSeen: (id) => focus.is && (seen.id === id || !!seen.grid?.includes(id)) },
    PromptScreen: { ...PromptScreen, promptBox: (read) => (read === null ? null : PromptScreen.promptBox(read)) },
    PromptTyping: { typedAt: (entry) => typed[entry.session.sessionId] || 0 },
    api: {
      leaveUnsent: (ids) => { reports.push(['left', ...ids]); },
      reportUnsentText: async (id, unsent, isLeft) => { reports.push([id, unsent, ...(isLeft ? [true] : [])]); signals.set(id, { ...signals.get(id), unsent }); },
      onSessionSignals: (fn) => { on.signals = fn; },
    },
  };
  load(fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8'), {
    file: FILE,
    globals: {
      window, SessionState, document: { hasFocus: () => focus.is }, setTimeout, ...(isLoading ? {} : { openSessions }), sessionSignals: signals, isOwnedElsewhere: () => false,
      handoffScreenRead: (id) => (boxes[id] === undefined ? null : { rows: ['', RULE, `${boxes.pointer || '\u276f'} ${boxes[id]}`, RULE, ''], cursorY: 2, cursorX: boxes.cursorX ?? 2 + boxes[id].length }),
    },
  });
  const show = (id) => { seen.id = id; window.UnsentText.screenChanged(id); };
  const signal = (id, more) => { signals.set(id, { ...signals.get(id), ...more }); on.signals(id, signals.get(id)); };
  return { seen, signals, show, signal, reports, boxes, typed, focus, heard, openSessions, window, entryOf, wait: (ms = 6000) => t.mock.timers.tick(ms) };
}

test('text that stands at the prompt of a session one leaves is not sent, and it is seen on the way back', (t) => {
  const page = boot(t);
  page.show('a');
  page.boxes.a = 'half a message';
  page.typed.a = 50;
  page.wait();
  assert.deepEqual(page.reports, [], 'while it is on screen, nothing');
  page.show('b');
  page.wait();
  assert.deepEqual(page.reports, [['a', true]]);
  page.show('a');
  assert.deepEqual(page.reports, [['a', true], ['a', false]]);
});

test('while the page is still loading a window can get and lose the focus, and hear of sessions', (t) => {
  const page = boot(t, { isLoading: true });
  page.heard.focus();
  page.focus.is = false;
  page.heard.blur();
  page.signal('a', { busy: true });
  page.heard.pagehide();
  page.wait();
  assert.deepEqual(page.reports, []);
});

test('another program in front counts as leaving, a look back within the moment does not', (t) => {
  const page = boot(t);
  page.show('a');
  page.boxes.a = 'half'; page.typed.a = 50;
  page.focus.is = false; page.heard.blur();
  page.focus.is = true; page.heard.focus();
  page.wait();
  assert.deepEqual(page.reports, []);
  page.focus.is = false; page.heard.blur();
  page.wait();
  assert.deepEqual(page.reports, [['a', true]]);
  page.focus.is = true; page.heard.focus();
  assert.deepEqual(page.reports.at(-1), ['a', false]);
});

test('an empty box, a suggestion of the program and a session nobody typed into say nothing', (t) => {
  const page = boot(t);
  page.show('a');
  page.boxes.a = 'run the tests';
  page.show('b'); page.wait();
  assert.deepEqual(page.reports, [], 'nobody typed');
  // As on Windows 10: the suggestion looks like typed text, but was drawn after the turn that the user's Enter began.
  page.typed.a = 50;
  page.signal('a', { busy: true, busySinceMs: 60 });
  page.signal('a', { busy: false });
  page.show('a'); page.show('b'); page.wait();
  assert.deepEqual(page.reports, []);
  page.typed.a = 70; page.boxes.cursorX = 2;
  page.show('a'); page.show('b'); page.wait();
  assert.deepEqual(page.reports, [], 'the cursor stands before it');
  page.boxes.a = ''; page.boxes.cursorX = undefined;
  page.show('a'); page.show('b'); page.wait();
  assert.deepEqual(page.reports, []);
});

test('text typed while it works is looked at when the turn has ended', (t) => {
  const page = boot(t);
  page.show('a');
  page.signal('a', { busy: true, busySinceMs: 40 });
  page.boxes.a = 'and then the fence'; page.typed.a = 50;
  page.show('b'); page.wait();
  assert.deepEqual(page.reports, []);
  page.signal('a', { busy: false });
  page.wait();
  assert.deepEqual(page.reports, [['a', true]]);
});

test('for the next page that shows it: also what was typed while it works, unless a turn has begun since', async (t) => {
  const page = boot(t);
  page.boxes.a = 'and then the fence';
  page.heard.pagehide();
  assert.deepEqual(page.reports, [], 'nobody typed it');
  page.signal('a', { busy: true, busySinceMs: 40 });
  page.typed.a = 50;
  page.heard.pagehide();
  await page.window.UnsentText.handOver('a');
  assert.deepEqual(page.reports.splice(0), [['left', 'a'], ['a', true, true]]);
  assert.equal(page.window.UnsentText.holds('a'), false, 'no question before a stop: it may still be sent');
  page.signal('a', { busy: true, busySinceMs: 60 });
  page.heard.pagehide();
  assert.deepEqual(page.reports, [], 'that was sent');
});

test('a terminal that ended, was moved or is a plain one is let alone', (t) => {
  const page = boot(t);
  for (const more of [{ closed: true }, { session: { sessionId: 'a', type: 'terminal' } }]) {
    page.openSessions.set('a', page.entryOf('a', more));
    page.boxes.a = 'half'; page.typed.a = 50;
    page.show('a'); page.show('b'); page.wait();
  }
  page.openSessions.set('a', page.entryOf('a'));
  page.show('a'); page.show('b');
  page.openSessions.delete('a');
  page.wait();
  assert.deepEqual(page.reports, []);
});

test('a command for the shell that was not sent counts too, a bare "!" does not', (t) => {
  const page = boot(t);
  page.boxes.pointer = '!';
  page.show('a');
  page.boxes.a = ''; page.typed.a = 50;
  page.show('b'); page.wait();
  assert.deepEqual(page.reports, []);
  page.show('a');
  page.boxes.a = 'npm test'; page.typed.a = 60;
  page.show('b'); page.wait();
  assert.deepEqual(page.reports, [['a', true]]);
});

test('a line that was sent, but is drawn away late, loses its mark: a command such as /cost begins no turn that would end it', (t) => {
  const page = boot(t);
  page.show('a');
  page.boxes.a = '/cost'; page.typed.a = 50;
  page.show('b'); page.wait(500);
  page.boxes.a = '';
  page.wait();
  assert.deepEqual(page.reports.at(-1) || ['a', false], ['a', false]);
});

test('after a reload nobody knows of keys, but text that had the mark gets it again when it is left', (t) => {
  const page = boot(t);
  page.boxes.a = 'half a message';
  page.signals.set('a', { unsent: true });
  page.show('a');
  page.show('b'); page.wait();
  assert.deepEqual(page.reports, [['a', false], ['a', true]]);
  page.show('a');
  page.signal('a', { busy: true, busySinceMs: Date.now() + 5 });
  page.signal('a', { busy: false });
  page.show('b'); page.wait();
  assert.deepEqual(page.reports.at(-1), ['a', false], 'that was sent: what stands there now is a suggestion');
});

test('left for another card of the grid it is still seen; it counts once the grid is gone', (t) => {
  const page = boot(t);
  page.seen.grid = ['a', 'b'];
  page.show('a');
  page.boxes.a = 'half'; page.typed.a = 50;
  page.show('b'); page.wait();
  assert.deepEqual(page.reports, []);
  page.seen.grid = null;
  page.show('b'); page.wait();
  assert.deepEqual(page.reports, [['a', true]]);
});

test('before a quit main hears of every text, also of the one on screen; when the app stays, that one has no mark', (t) => {
  const page = boot(t);
  page.show('a');
  page.boxes.a = 'half a message'; page.typed.a = 50;
  page.boxes.b = '';
  assert.deepEqual(['a', 'b', 'elsewhere'].map((id) => page.window.UnsentText.holds(id)), [true, false, false]);
  page.window.UnsentText.reportAll();
  assert.deepEqual(page.reports, [['a', true]]);
  page.window.UnsentText.seen();
  assert.deepEqual(page.reports, [['a', true], ['a', false]]);
  page.signal('a', { busy: true, busySinceMs: 100 });
  assert.equal(page.window.UnsentText.holds('a'), false, 'it was sent');
  page.signal('elsewhere', { unsent: true });
  assert.equal(page.window.UnsentText.holds('elsewhere'), true, 'as the window that shows it has said');
});

test('a page that goes, and a session that goes to another window, leave the mark: who shows it next knows of no keys', async (t) => {
  const page = boot(t);
  page.show('a');
  page.heard.pagehide();
  assert.deepEqual(page.reports, [], 'nothing stands there');
  page.boxes.a = 'half a message'; page.typed.a = 50;
  page.heard.pagehide();
  assert.deepEqual(page.reports.splice(0), [['left', 'a']]);
  await page.window.UnsentText.handOver('a');
  await page.window.UnsentText.handOver('b');
  assert.deepEqual(page.reports, [['a', true, true]]);
});

test('the page that shows it next takes the mark for the keys: before a stop, and at the next reload', (t) => {
  const page = boot(t);
  page.boxes.a = 'half a message';
  page.show('a');
  assert.equal(page.window.UnsentText.holds('a'), false, 'nobody knows whose text it is');
  page.signals.set('a', { unsent: true });       // read after the terminal was on screen
  page.window.UnsentText.seen();
  assert.deepEqual(page.reports.splice(0), [['a', false]], 'the user sees it');
  assert.equal(page.window.UnsentText.holds('a'), true);
  page.heard.pagehide();
  assert.deepEqual(page.reports, [['left', 'a']]);
  page.boxes.a = '';
  assert.equal(page.window.UnsentText.holds('a'), false);
});

test('whether text at a prompt can be the user\'s: typed since the last turn, or marked', (t) => {
  const page = boot(t);
  const may = () => page.window.UnsentText.mayBeTyped('a');
  assert.equal(may(), false);
  page.typed.a = 50;
  assert.equal(may(), true);
  page.signal('a', { busy: true, busySinceMs: 60 });
  assert.equal(may(), false, 'that was sent');
  page.signals.set('a', { unsent: true });
  assert.equal(may(), true, 'the page was loaded again and knows of no keys');
  assert.equal(page.window.UnsentText.mayBeTyped('elsewhere'), true);
});

test('while a workflow runs text at the prompt is looked at once the turn is over', (t) => {
  const page = boot(t);
  const busy = { busy: true, busySinceMs: 40 };
  page.show('a');
  page.signal('a', busy);
  page.boxes.a = 'and then the fence'; page.typed.a = 50;
  page.show('b'); page.wait();
  page.signal('a', { ...busy, turnUnsure: true });
  page.wait();
  assert.deepEqual(page.reports, []);
  page.signal('a', { ...busy, turnUnsure: undefined, turnOverMs: 60 });
  page.wait();
  assert.deepEqual(page.reports, [['a', true]]);
  page.signal('a', { ...busy, turnOverMs: 60 }); // an agent of it has ended
  page.wait();
  assert.equal(page.reports.length, 1);
  assert.equal(page.window.UnsentText.holds('a'), true, 'before a stop it counts, too');
});

test('"busy" is older than several turns then: what was typed before the last one was sent with it', (t) => {
  const page = boot(t);
  const busy = { busy: true, busySinceMs: 40 };
  page.show('a');
  page.signal('a', { ...busy, turnOverMs: 45 });
  page.boxes.a = 'run the tests'; page.typed.a = 50;
  page.signal('a', { ...busy, turnOverMs: undefined, turnUnsure: true });
  assert.equal(page.window.UnsentText.mayBeTyped('a'), true, 'an Enter alone may have begun nothing');
  page.signal('a', { ...busy, turnUnsure: undefined });
  assert.equal(page.window.UnsentText.mayBeTyped('a'), false);
  page.signal('a', { ...busy, turnOverMs: 70 });
  page.show('b'); page.wait();
  assert.deepEqual(page.reports, [], 'only a suggestion of the program');
});

test('a turn that begins by itself while a workflow runs sends nothing: what was typed before it is still not sent', (t) => {
  const page = boot(t);
  const busy = { busy: true, busySinceMs: 40 };
  page.show('a');
  page.signal('a', { ...busy, turnOverMs: 45 });
  page.boxes.a = 'and then the fence'; page.typed.a = 50;
  page.signal('a', { ...busy, turnOverMs: undefined });
  assert.equal(page.window.UnsentText.mayBeTyped('a'), true);
  page.show('b'); page.wait();
  page.signal('a', { ...busy, turnOverMs: 70 });
  page.wait();
  assert.deepEqual(page.reports, [['a', true]]);
  assert.equal(page.window.UnsentText.holds('a'), true, 'a quit asks');
});
