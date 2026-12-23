'use strict';
// When a terminal's buffered output is written: on the next frame in a window
// that is on screen, on a timer in a hidden one and for the cards of the grid
// nobody types into, at once when too much waits.
// The code is cut out of public/terminal-manager.js and public/app.js and run
// against a fake clock, so both halves are the ones that ship.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { cut, load, peek } = require('../test-support/source-cut');

const MANAGER = 'public/terminal-manager.js';
const BUFFERING = cut(MANAGER, '// --- Terminal write buffering ---', '// --- Raw output recorder');
const SCHEDULING = cut(MANAGER, 'function windowIsHidden()', '// --- Terminal lifecycle helpers ---');
const LISTENER = cut('public/app.js', 'window.api.onTerminalData(', 'window.api.onSessionForked(');

const START = '\x1b[?2026h';
const END = '\x1b[?2026l';

function boot({ hidden = false, grid = null, out = [] } = {}) {
  let time = 1000;
  let nextId = 1;
  const timers = new Map();
  const frames = new Map();
  const visibility = [];
  let receive = null;
  const writes = [];
  const settled = [];   // sessions whose write was followed by a repaint and a scroll
  const makeEntry = (name) => {
    const entry = { name, repaints: 0 };
    entry.terminal = {
      buffer: { active: { viewportY: 0, baseY: 0 } },
      write(data, done) { writes.push(data); if (done) done(); },
      scrollToBottom() { if (entry.repaints) settled.push(name); }, scrollLines() {},
    };
    return entry;
  };
  const openSessions = new Map(['s1', 's2', 's3'].map(id => [id, makeEntry(id)]));
  const document = {
    hidden,
    addEventListener: (type, cb) => { if (type === 'visibilitychange') visibility.push(cb); },
  };
  const ctx = load(BUFFERING + SCHEDULING + LISTENER, {
    file: MANAGER,
    globals: {
      window: { api: { onTerminalData: (cb) => { receive = cb; } } },
      document,
      openSessions,
      activeSessionId: 's1',
      gridViewActive: !!grid,
      gridCards: new Map((grid || []).map(id => [id, { dataset: {} }])),
      gridFocusedSessionId: null,
      GridCards: { isOut: (id) => out.includes(id) },
      sessionOwners: new Map(), sessionBusyState: new Map(),
      attentionSessions: new Set(), unreadByHand: new Set(), responseReadySessions: new Set(), finishedAway: new Set(),
      dropFinishedAlert: () => false, announceFinishedSoon: () => {},
      rekeySessionEventTime: () => {},
      isAtBottom: () => true,
      scheduleSettledRepaint: (entry) => { entry.repaints++; },
      recordRaw: () => {}, noteOutputForCheck: () => {},
      Date: { now: () => time },
      setTimeout: (cb, ms) => { const id = nextId++; timers.set(id, { cb, at: time + ms }); return id; },
      clearTimeout: id => timers.delete(id),
      requestAnimationFrame: (cb) => { const id = nextId++; frames.set(id, cb); return id; },
      cancelAnimationFrame: id => frames.delete(id),
    },
  });
  return {
    writes, settled,
    limit: peek(ctx, 'MAX_PENDING_OUTPUT'),
    piece: peek(ctx, 'MAX_WRITE'),
    pending: () => Math.max(0, ...[...peek(ctx, 'terminalWriteBuffers').values()].map((buf) => buf.size)),
    delay: peek(ctx, 'HIDDEN_FLUSH_MS'),
    cardDelay: peek(ctx, 'CARD_FLUSH_MS'),
    waiting: () => peek(ctx, 'terminalWriteBuffers').size,
    receive: (data, id = 's1') => receive(id, data),
    /** What onSessionForked does with the maps. */
    rekey(oldId, newId) {
      openSessions.set(newId, openSessions.get(oldId));
      openSessions.delete(oldId);
      ctx.rekeySessionMaps(oldId, newId);
    },
    /** One animation frame. A hidden window gets none. */
    frame() {
      if (document.hidden) return;
      const due = [...frames.values()];
      frames.clear();
      due.forEach(cb => cb());
    },
    framesAsked: () => frames.size,
    advance(ms) {
      const end = time + ms;
      for (;;) {
        const [id, timer] = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0] || [];
        if (!id) break;
        timers.delete(id);
        time = timer.at;
        timer.cb();
      }
      time = end;
    },
    setHidden(value) { document.hidden = value; visibility.forEach(cb => cb()); },
  };
}

test('on screen: chunks are written together on the next frame', () => {
  const page = boot();
  page.receive('one '); page.receive('two');
  page.advance(10);
  assert.deepEqual(page.writes, []);
  page.frame();
  assert.deepEqual(page.writes, ['one two']);
});

test('a session behind the one on screen is written on a timer: no frame is asked for', () => {
  const page = boot();
  page.receive('one ', 's2'); page.receive('two', 's2');
  assert.equal(page.framesAsked(), 0);
  page.frame();
  assert.deepEqual(page.writes, []);
  page.advance(page.delay);
  assert.deepEqual(page.writes, ['one two']);
});

test('hidden window: output is written on a timer, with no frame at all', () => {
  const page = boot({ hidden: true });
  page.receive('one '); page.receive('two');
  assert.deepEqual(page.writes, []);
  page.advance(page.delay);
  assert.deepEqual(page.writes, ['one two']);
});

test('hidden window: output that never pauses does not hold its own flush back', () => {
  const page = boot({ hidden: true });
  for (let i = 0; i < 100; i++) { page.receive('x'); page.advance(20); }
  assert.ok(page.writes.length >= 6, `2 s of output in ${page.writes.length} writes`);
});

test('hidden window: frames split over two chunks do not hold it back either', () => {
  // Each chunk that opens a synchronized update cancels the scheduled flush.
  const page = boot({ hidden: true });
  for (let i = 0; i < 50; i++) {
    page.receive(START + 'half'); page.advance(20);
    page.receive('half' + END); page.advance(20);
  }
  assert.ok(page.writes.length >= 6, `2 s of output in ${page.writes.length} writes`);
  for (const data of page.writes) assert.ok(data.endsWith(END), 'and each write ends on a whole frame');
});

test('a window hidden with output waiting for a frame still writes it', () => {
  const page = boot();
  page.receive('last words');
  page.setHidden(true);
  page.advance(page.delay);
  assert.deepEqual(page.writes, ['last words']);
});

test('coming back on screen writes what is left at once', () => {
  const page = boot({ hidden: true });
  page.receive('waiting');
  page.setHidden(false);
  assert.deepEqual(page.writes, ['waiting']);
  page.advance(5000); page.frame();
  assert.equal(page.writes.length, 1, 'and only once');
});

test('a change of visibility does not cut a synchronized update in half', () => {
  const page = boot();
  page.receive(START + 'half');
  page.setHidden(true);
  page.setHidden(false);
  assert.deepEqual(page.writes, []);
  page.receive('half' + END);
  page.frame();
  assert.deepEqual(page.writes, [START + 'halfhalf' + END]);
});

test('too much waiting is written at once, also inside a synchronized update', () => {
  for (const [name, open] of [['plain output', ''], ['synchronized update', START]]) {
    const page = boot();
    page.receive(open + 'x'.repeat(page.limit / 2));
    assert.equal(page.writes.length, 0, name);
    page.receive('x'.repeat(page.limit / 2));
    const all = open + 'x'.repeat(page.limit);
    assert.ok(page.writes.join('') === all, name);
    assert.ok(page.writes.every((data) => data.length <= page.piece), name + ': in pieces xterm can pause between');
    assert.equal(page.waiting(), 0, name);
    page.frame(); page.advance(5000);
    assert.ok(page.writes.join('') === all, name + ': nothing is written twice');
  }
});

test('output waiting when the session gets a new id is written, not stranded', () => {
  // The scheduled flush knows only the old id.
  for (const [name, hidden, data] of [
    ['on screen', false, 'last words'],
    ['hidden window', true, 'last words'],
    ['synchronized update', false, START + 'half'],
  ]) {
    const page = boot({ hidden });
    page.receive(data);
    page.rekey('s1', 's9');
    page.frame(); page.advance(10000);
    assert.deepEqual(page.writes, [data], name);
    assert.equal(page.waiting(), 0, name);
  }
});

test('a terminal behind the one in view is written to on the timer, the one in view on the next frame', () => {
  const page = boot();
  page.receive('seen'); page.receive('behind', 's2');
  page.frame();
  assert.deepEqual(page.writes, ['seen']);
  for (let i = 0; i < 9; i++) { page.advance(16); page.frame(); page.receive('.', 's2'); }
  assert.deepEqual(page.writes, ['seen']);
  page.advance(page.delay);
  assert.deepEqual(page.writes, ['seen', 'behind.........']);
});

test('the card with the keyboard is written to on the next frame, the others together a moment later', () => {
  const page = boot({ grid: ['s1', 's2', 's3'] });
  page.receive('a', 's2');
  page.advance(30);
  for (const id of ['s1', 's3']) page.receive(id, id);
  page.frame();
  assert.deepEqual(page.writes, ['s1']);
  page.advance(page.cardDelay - 30);
  assert.deepEqual(page.writes, ['s1', 'a', 's3'], 'at the same moment, whenever their output came');
});

test('a card that never pauses is written to ten times a second, and nothing is lost', () => {
  const page = boot({ grid: ['s1', 's2'] });
  for (let i = 0; i < 125; i++) { page.receive('x', 's2'); page.advance(16); page.frame(); }
  assert.ok(page.writes.length >= 19 && page.writes.length <= 21, `2 s of output in ${page.writes.length} writes`);
  page.advance(page.cardDelay);
  assert.equal(page.writes.join('').length, 125);
});

test('a card whose program asks its terminal something has the answer at once', () => {
  const page = boot({ grid: ['s1', 's2'] });
  page.receive('text', 's2');
  page.receive('\x1b[6n', 's2');
  assert.deepEqual(page.writes, ['text\x1b[6n']);
});

test('a card in a window that is hidden meanwhile is still written to, once', () => {
  const page = boot({ grid: ['s1', 's2'] });
  page.receive('x', 's2');
  page.setHidden(true);
  page.advance(page.delay);
  assert.deepEqual(page.writes, ['x']);
  page.setHidden(false);
  page.frame(); page.advance(1000);
  assert.deepEqual(page.writes, ['x']);
});

test('a terminal behind that prints a lot never has more waiting than one write may have', () => {
  const page = boot();
  const chunk = 'x'.repeat(10000);
  for (let i = 0; i < 100; i++) {
    page.receive(chunk, 's2');
    assert.ok(page.pending() < page.piece);
  }
  page.advance(page.delay);
  assert.equal(page.writes.join('').length, 1000000);
  assert.ok(page.writes.every((data) => data.length <= page.piece));
});

test('a program behind that asks its terminal something has the answer at once, also when the question comes in two chunks', () => {
  for (const question of ['\x1b[6n', '\x1b[c', '\x1b[>c', '\x1b[>q', '\x1b[?2026$p', '\x1b]11;?\x07', '\x1b]4;1;?\x07', '\x1bP$qm\x1b\\', '\x1b]52;c;aGk=\x07']) {
    for (const chunks of [['text' + question], ['text' + question.slice(0, 2), question.slice(2)]]) {
      const page = boot();
      for (const chunk of chunks) page.receive(chunk, 's2');
      assert.deepEqual(page.writes, ['text' + question], JSON.stringify(chunks));
    }
  }
  const page = boot();
  page.receive('\x1b[31mred\x1b[0m \x1b[2J\x1b[3;4H\x1b[?25l\x1b]0;can you?\x07\x1b]8;;http://a.b/?c\x07', 's2');
  assert.deepEqual(page.writes, [], 'what asks nothing waits');
});

test('back in a window that was hidden, only the terminal in view is written at once', () => {
  const page = boot({ hidden: true });
  page.receive('seen'); page.receive('behind', 's2');
  page.setHidden(false);
  assert.deepEqual(page.writes, ['seen']);
  page.advance(page.delay);
  assert.deepEqual(page.writes, ['seen', 'behind']);
});

test('every pane on screen is repainted and kept at the bottom after a write', () => {
  const settledAfterWrites = (options) => {
    const page = boot(options);
    for (const id of ['s1', 's2', 's3']) page.receive('x', id);
    page.frame(); page.advance(page.delay);
    assert.equal(page.writes.length, 3);
    return page.settled;
  };
  assert.deepEqual(settledAfterWrites({}), ['s1'], 'single view: the active session');
  assert.deepEqual(settledAfterWrites({ grid: ['s1', 's2'] }), ['s1', 's2'], 'grid: each card, focused or not');
});

test('the caret of the terminal\'s unseen text field does not blink: each blink is a frame of the window', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  assert.match(css, /\.xterm-helper-textarea \{\s*caret-animation: manual;/);
});

test('a card that is scrolled out of view is written to as rarely as a terminal behind another one, but for the active one', () => {
  const page = boot({ grid: ['s1', 's2', 's3'], out: ['s1', 's3'] });
  for (const id of ['s1', 's2', 's3']) page.receive(`${id} `, id);
  page.frame();
  assert.deepEqual(page.writes, ['s1 '], 'the active one, wherever it is');
  page.advance(page.cardDelay);
  assert.deepEqual(page.writes, ['s1 ', 's2 '], 'the one in view');
  page.advance(page.delay - page.cardDelay);
  assert.deepEqual(page.writes, ['s1 ', 's2 ', 's3 ']);
});
