'use strict';
// The renderer half of session restore: public/session-restore-runner.js (the
// list opened one session at a time, the bar, and when each is asked for), the
// two functions of public/app.js it is given, and the setting.
//
// The runner is a module and is required. app.js cannot be loaded in a test, so
// its pieces are cut out of the source and run against fakes
// (test-support/source-cut.js): what is tested is the text that ships.
//
// Not covered here: how the bar looks, that Tab reaches it, and that a session
// opened behind the others really gets the size of the pane. Those need the app.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT, cut, load } = require('../test-support/source-cut');
const { OPEN_FAILURE, panelElement } = require('../test-support/open-failure');
const { runRestore, renderRestoreBar, startSessionRestore } = require('../public/session-restore-runner');

const entry = (sessionId) => ({ sessionId, projectPath: '/work/' + sessionId, projectFolder: '-work-' + sessionId });
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Just enough of a page: elements with children, text, attributes and clicks. */
function fakePage() {
  class El {
    constructor(tag) {
      this.tagName = tag.toUpperCase();
      this.children = [];
      this.attributes = {};
      this.listeners = {};
      this.parentNode = null;
      this.className = '';
      this.text = '';
      this.ownerDocument = { createElement: (t) => new El(t) };
    }
    get textContent() { return this.children.length ? this.children.map((c) => c.textContent).join('') : this.text; }
    set textContent(value) { this.children = []; this.text = String(value); }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
    append(...kids) { for (const kid of kids) { kid.parentNode = this; this.children.push(kid); } }
    prepend(...kids) { for (const kid of kids) kid.parentNode = this; this.children.unshift(...kids); }
    remove() {
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((c) => c !== this);
      this.parentNode = null;
    }
    click() { for (const fn of this.listeners.click || []) fn({}); }
    all(tag) { return this.children.flatMap((c) => [...(c.tagName === tag ? [c] : []), ...c.all(tag)]); }
  }
  const body = new El('body');
  body.append(new El('div')); // the app itself
  return {
    body,
    bars: () => body.children.filter((c) => c.className === 'restore-bar'),
    message: () => body.children.find((c) => c.className === 'restore-bar')?.all('SPAN')[0].textContent ?? null,
    button: (label) => body.all('BUTTON').find((b) => b.textContent === label),
  };
}

// --- runRestore ---

test('runRestore opens entries one at a time in order with the gap between them', async () => {
  const log = [];
  const result = await runRestore({ sessions: [entry('a'), entry('b'), entry('c')], activeSessionId: null }, {
    openOne: async (e) => { log.push('open ' + e.sessionId); await settle(); log.push('done ' + e.sessionId); },
    showActive: () => log.push('show'),
    wait: async (ms) => { log.push('wait ' + ms); },
    gapMs: 500,
  });
  assert.deepEqual(log, ['open a', 'done a', 'wait 500', 'open b', 'done b', 'wait 500', 'open c', 'done c']);
  assert.deepEqual(result, { opened: 3, failed: 0, error: null });
});

test('runRestore continues after an entry that throws and counts it as failed', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const opened = [];
  const result = await runRestore({ sessions: [entry('a'), entry('b'), entry('c')], activeSessionId: null }, {
    openOne: async (e) => { if (e.sessionId !== 'c') throw new Error('no folder ' + e.sessionId); opened.push(e.sessionId); },
    showActive: () => {},
    wait: async () => {},
  });
  assert.deepEqual(opened, ['c']);
  assert.deepEqual(result, { opened: 1, failed: 2, error: 'no folder a' });
});

test('runRestore shows the saved active session last, only if it opened', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const go = async (activeSessionId, broken) => {
    const log = [];
    await runRestore({ sessions: [entry('a'), entry('b')], activeSessionId }, {
      openOne: async (e) => { if (e.sessionId === broken) throw new Error('x'); log.push(e.sessionId); },
      showActive: (id) => log.push('show ' + id),
      wait: async () => {},
    });
    return log;
  };
  assert.deepEqual(await go('a', null), ['a', 'b', 'show a']);
  assert.deepEqual(await go('a', 'a'), ['b']);
  assert.deepEqual(await go(null, null), ['a', 'b']);
});

// --- The bar ---

test('renderRestoreBar names the counts', () => {
  const textFor = (counts) => {
    const page = fakePage();
    renderRestoreBar(page.body, counts, { onAccept() {}, onDismiss() {} });
    return page.message();
  };
  assert.equal(textFor({ sessions: 6, windows: 2 }), 'Reopen 6 sessions in 2 windows from last time?');
  assert.equal(textFor({ sessions: 3, windows: 1 }), 'Reopen 3 sessions from last time?');
  assert.equal(textFor({ sessions: 1, windows: 1 }), 'Reopen 1 session from last time?');
});

test('the bar comes first on the page, with real buttons in reading order, so Tab reaches it before anything else', () => {
  const page = fakePage();
  const bar = renderRestoreBar(page.body, { sessions: 2, windows: 1 }, { onAccept() {}, onDismiss() {} });
  assert.equal(page.body.children[0], page.bars()[0]);
  const buttons = page.bars()[0].all('BUTTON');
  assert.deepEqual(buttons.map((b) => b.textContent), ['Reopen', 'Dismiss']);
  assert.ok(buttons.every((b) => b.type === 'button' && b.attributes.tabindex === undefined));
  bar.update({ sessions: 1, windows: 1 });
  assert.equal(page.message(), 'Reopen 1 session from last time?');
  assert.deepEqual(page.bars()[0].all('BUTTON'), buttons, 'an update keeps the buttons, and so the focus');
  bar.remove();
  assert.equal(page.bars().length, 0);
});

test('Reopen and Dismiss each call their handler once and remove the bar', () => {
  for (const [label, expected] of [['Reopen', ['accept']], ['Dismiss', ['dismiss']]]) {
    const page = fakePage();
    const calls = [];
    renderRestoreBar(page.body, { sessions: 1, windows: 1 }, { onAccept: () => calls.push('accept'), onDismiss: () => calls.push('dismiss') });
    const pressed = page.button(label);
    const other = page.button(label === 'Reopen' ? 'Dismiss' : 'Reopen');
    pressed.click();
    assert.equal(page.bars().length, 0);
    pressed.click();
    other.click();
    assert.deepEqual(calls, expected);
  }
});

// --- When to ask, and when to fetch the list ---

/** status: what main answers now. list: what it hands out after an answer (or at once, with 'auto'). */
function start({ status = null, list = null, auto = false, ready = Promise.resolve(), openOne, acceptFails = false } = {}) {
  const page = fakePage();
  const h = { page, status, calls: [], opened: [], shown: [], said: [] };
  let handOut = auto ? list : null;
  const api = {
    restoreStatus: async () => h.status,
    restoreAccept: async () => {
      h.calls.push('accept');
      h.status = null;
      handOut = list;
      if (acceptFails) throw new Error('no window');
    },
    restoreDismiss: async () => { h.calls.push('dismiss'); h.status = null; },
    restoreTake: async () => { h.calls.push('take'); return handOut; },
    restoreForget: async () => { h.calls.push('forget'); },
  };
  h.restore = startSessionRestore({
    api, container: page.body, ready,
    openOne: openOne || (async (e) => { h.opened.push(e.sessionId); }),
    showActive: (id) => h.shown.push(id),
    wait: async () => {},
    say: (text, action) => { h.said.push(text); h.action = action; },
  });
  return h;
}
const LIST = { sessions: [entry('a'), entry('b')], activeSessionId: 'b' };

test('start: the bar shows, and Reopen fetches the list and runs it', async () => {
  const h = start({ status: { sessions: 2, windows: 1 }, list: LIST });
  await settle();
  assert.equal(h.page.message(), 'Reopen 2 sessions from last time?');
  assert.deepEqual(h.opened, [], 'nothing opens before the answer');
  h.page.button('Reopen').click();
  await settle();
  assert.deepEqual(h.calls, ['take', 'accept', 'take']);
  assert.deepEqual(h.opened, ['a', 'b']);
  assert.deepEqual(h.shown, ['b']);
  assert.equal(h.page.bars().length, 0);
});

test('start: Dismiss tells main and opens nothing', async () => {
  const h = start({ status: { sessions: 2, windows: 1 }, list: LIST });
  await settle();
  h.page.button('Dismiss').click();
  await settle();
  assert.deepEqual(h.calls, ['take', 'dismiss']);
  assert.deepEqual(h.opened, []);
  assert.equal(h.page.bars().length, 0);
});

test('start: a window with a list and no question (a restored window, or the automatic setting) runs it at once', async () => {
  const h = start({ list: LIST, auto: true });
  await settle();
  assert.deepEqual(h.opened, ['a', 'b']);
  assert.equal(h.page.bars().length, 0);
});

test('start: the list is not fetched until the window is ready', async () => {
  let ready;
  const h = start({ list: LIST, auto: true, ready: new Promise((resolve) => { ready = resolve; }) });
  await settle();
  assert.deepEqual(h.calls, []);
  ready();
  await settle();
  assert.deepEqual(h.opened, ['a', 'b']);
});

test('start: Reopen pressed before the window is ready runs the list once', async () => {
  let ready;
  const h = start({ status: { sessions: 2, windows: 1 }, list: LIST, ready: new Promise((resolve) => { ready = resolve; }) });
  await settle();
  h.page.button('Reopen').click();
  await settle();
  ready();
  await settle();
  assert.deepEqual(h.opened, ['a', 'b']);
});

test('start: main failing to make a window does not keep this one from reopening its sessions', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const h = start({ status: { sessions: 2, windows: 2 }, list: LIST, acceptFails: true });
  await settle();
  h.page.button('Reopen').click();
  await settle();
  assert.deepEqual(h.opened, ['a', 'b']);
});

test('check: the bar follows main: it appears, counts down, and goes when nothing is left to ask', async () => {
  const h = start();
  await settle();
  assert.equal(h.page.bars().length, 0);
  h.status = { sessions: 3, windows: 2 }; // the window that was asking closed
  await Promise.all([h.restore.check(), h.restore.check()]);
  assert.equal(h.page.bars().length, 1, 'two checks at once make one bar');
  h.status = { sessions: 1, windows: 1 };
  await h.restore.check();
  assert.equal(h.page.message(), 'Reopen 1 session from last time?');
  h.status = null; // the last one was opened by hand
  await h.restore.check();
  assert.equal(h.page.bars().length, 0);
});

test('check: an answer from main that was on its way when the button was pressed does not bring the bar back', async () => {
  const h = start({ status: { sessions: 2, windows: 1 }, list: LIST });
  await settle();
  const late = h.restore.check();
  h.page.button('Dismiss').click();
  await late;
  await settle();
  assert.equal(h.page.bars().length, 0);
});

test('sessions that did not reopen are named by count and reason, in the status bar: a bar would push down the ones that did', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const h = start({ list: LIST, auto: true, openOne: async (e) => { if (e.sessionId === 'a') throw new Error('project directory no longer exists: /work/a'); } });
  await settle();
  assert.deepEqual(h.said, ['1 of 2 sessions did not reopen (project directory no longer exists: /work/a). It stays on the list for the next start.']);
  assert.equal(h.page.bars().length, 0);
  assert.ok(!h.calls.includes('forget'), 'it stays on the list');
  assert.equal(h.action.label, 'Forget it');
  h.action.run();
  assert.equal(h.calls.at(-1), 'forget', 'one that never can would come back at every start');
});

test('a session that opened and whose program then did not start is counted too, during the restore or after it', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const late = {};
  const h = start({ list: { sessions: ['a', 'b', 'c', 'd'].map(entry), activeSessionId: null }, auto: true, openOne: async (e, notStarted) => {
    late[e.sessionId] = notStarted;
    if (e.sessionId === 'b') { late.a('error code: 193'); throw new Error('no folder'); }
  } });
  await settle();
  assert.deepEqual(h.said, ['2 of 4 sessions did not reopen (error code: 193). They stay on the list for the next start.']);
  late.c('x');
  assert.match(h.said.at(-1), /^3 of 4 sessions/);
  assert.equal(h.action.label, 'Forget them');
});

// --- app.js: opening one session behind whatever is on screen ---

function bootOpen({ sessions = [], open = {}, ownedElsewhere = [], reply = { ok: true }, grid = false, active = null, focus = 'BODY', area = '', task = null, clicked = false, hasSize = false } = {}) {
  const calls = [];
  const openSessions = new Map(Object.entries(open));
  const sessionMap = new Map(sessions.map((s) => [s.sessionId, s]));
  const ctx = load(
    OPEN_FAILURE + cut('public/app.js', 'async function openSession(session, customOptions', '// Handle window resize'), {
      file: 'public/app.js',
      globals: {
        openSessions, sessionMap,
        activeSessionId: active,
        activeTaskView: task,
        gridViewActive: grid,
        gridCards: new Map(),
        pendingSessions: new Map(),
        terminalArea: { style: { display: area } },
        document: { createElement: panelElement, activeElement: { matches: (selector) => selector.split(', ').includes(focus) } },
        isOwnedElsewhere: (id) => ownedElsewhere.includes(id),
        resolveDefaultSessionOptions: async ({ projectPath }) => ({ from: projectPath }),
        StartOptions: require('../public/start-options'), RelaunchOptions: require('../public/relaunch-options'),
        createTerminalEntry: (session) => {
          const made = { session, closed: false, element: panelElement(), terminal: { cols: 100, rows: 40, write: (text) => calls.push('write ' + text.trim()) } };
          openSessions.set(session.sessionId, made);
          return made;
        },
        destroySession: (id) => { calls.push('destroy ' + id); openSessions.delete(id); },
        releaseSessionView: (id) => { calls.push('release ' + id); openSessions.delete(id); },
        showSession: (id) => { calls.push('show ' + id); ctx.activeSessionId = id; }, takeViewTurn: () => () => true,
        wrapInGridCard: (id) => calls.push('card ' + id),
        updateGridCount: () => calls.push('count'),
        fitAndScroll: (made) => calls.push('fit ' + made.session.sessionId),
        fitForHistory: (made, size) => Object.assign(made.terminal, size), sizeToStartWith: ({ lastSize = null }) => lastSize,
        takeStartSize: (made, size) => calls.push(`starts ${made.session.sessionId} ${size.cols}x${size.rows}`),
        fitUnseen: (made) => calls.push('fit unseen ' + made.session.sessionId),
        keepSizeUnseen: (made) => calls.push('keeps its size ' + made.session.sessionId),
        endHistory: (_made, done) => done(hasSize),
        askForRedraw: (made) => calls.push('redraw ' + made.session.sessionId),
        pollActiveSessions: () => calls.push('poll'),
        activePtyIds: new Set(), refreshSidebar() {}, flushTerminalBuffer() {},
        window: { api: {
          openTerminal: async (id, projectPath, isNew, options, size) => {
            calls.push(['open', id, projectPath, isNew, { ...options }, ...(size ? [{ ...size }] : [])]);
            if (clicked) ctx.activeSessionId = id;
            return reply.openElsewhere && !options.unlessOpenElsewhere ? { ok: true } : reply;
          },
          resizeTerminal: (id, cols, rows) => calls.push(`size ${id} ${cols}x${rows}`),
        } },
      },
    });
  return { ctx, calls, openSessions, sessionMap };
}

test('openRestoredSession resumes from the recorded directory, and shows and focuses nothing', async () => {
  const known = { sessionId: 'a', projectPath: '/work/a/.worktrees/x', name: 'A' };
  const h = bootOpen({ sessions: [known] });
  await h.ctx.openRestoredSession(entry('a'));
  assert.deepEqual(h.calls, [['open', 'a', '/work/a', false, { from: '/work/a', hasTranscript: true, unlessOpenElsewhere: true }], 'fit unseen a', 'poll']);
  assert.equal(h.openSessions.get('a').session, known, "the row's own session, not a copy: a re-key changes it in place");
});

test('one that ran on is asked for a new drawing when it opens behind another or gets a card, and not twice on screen', async () => {
  const running = { ok: true, reattached: true };
  for (const [boot, wanted] of [
    [{ reply: running }, ['fit unseen a', 'redraw a']],
    [{ reply: running, grid: true }, ['card a', 'count', 'fit a', 'redraw a']],
    [{ reply: running, hasSize: true }, ['keeps its size a', 'redraw a']], // not measured: no header is there yet
    [{ reply: running, hasSize: true, grid: true }, ['card a', 'count', 'fit a', 'redraw a']],
    [{ reply: running, clicked: true }, ['size a 100x40']],
    [{ grid: true }, ['card a', 'count', 'fit a']], // it has just started, and draws itself
  ]) {
    const h = bootOpen({ sessions: [entry('a')], ...boot });
    await h.ctx.openRestoredSession(entry('a'));
    assert.deepEqual(h.calls.slice(1, -1), wanted);
  }
});

test('openRestoredSession starts a session with the size its terminal had, where the record has it', async () => {
  const size = { cols: 170, rows: 54 };
  const h = bootOpen({ sessions: [entry('a')], reply: { ok: true, size: { ...size, isKnown: true } } });
  await h.ctx.openRestoredSession({ ...entry('a'), ...size });
  assert.deepEqual(h.calls[0].at(-1), size);
  assert.equal(h.calls[1], 'starts a 170x54');
});

test('openRestoredSession starts a new shell for a terminal, under the id its name is kept by', async () => {
  const h = bootOpen();
  let read = 0;
  h.ctx.loadProjects = () => { read += 1; };
  await h.ctx.openRestoredSession({ ...entry('t'), projectFolder: null, type: 'terminal' });
  assert.deepEqual(h.calls[0], ['open', 't', '/work/t', false, { type: 'terminal' }]);
  const { type, summary } = h.sessionMap.get('t');
  assert.deepEqual([type, summary], ['terminal', 'Terminal']);
  assert.equal(read, 1, 'or it would run without a row');
});

test('openRestoredSession opens a session the lists do not have', async () => {
  const h = bootOpen();
  await h.ctx.openRestoredSession(entry('a'));
  assert.equal(h.calls[0][1], 'a');
  assert.equal(h.sessionMap.get('a').projectPath, '/work/a');
});

test('openRestoredSession leaves alone what was opened by hand in the meantime, here or in another window', async () => {
  const here = bootOpen({ sessions: [entry('a')], open: { a: { closed: false } } });
  await here.ctx.openRestoredSession(entry('a'));
  assert.deepEqual(here.calls, []);
  const there = bootOpen({ sessions: [entry('a')], ownedElsewhere: ['a'] });
  await there.ctx.openRestoredSession(entry('a'));
  assert.deepEqual(there.calls, []);
});

test('openRestoredSession leaves a session where it is that another window was just opening, unless it was clicked here too', async () => {
  const reply = { ok: false, openElsewhere: true, error: 'x' };
  const h = bootOpen({ sessions: [entry('a')], reply });
  await h.ctx.openRestoredSession(entry('a'), () => {});
  assert.deepEqual(h.calls.slice(1), ['release a']);
  assert.equal(h.openSessions.size, 0, 'no panel: it did not fail');
  const clicked = bootOpen({ sessions: [entry('a')], reply, clicked: true });
  await clicked.ctx.openRestoredSession(entry('a'), () => {});
  assert.deepEqual(clicked.calls[1], ['open', 'a', '/work/a', false, { from: '/work/a', hasTranscript: true }]);
  assert.equal(clicked.openSessions.get('a').closed, false);
});

test('openRestoredSession leaves word for a program that does not start after all, and Retry then starts the same', async () => {
  const h = bootOpen({ sessions: [entry('a')] });
  const said = [];
  await h.ctx.openRestoredSession(entry('a'), (error) => said.push(error));
  const made = h.openSessions.get('a');
  h.ctx.sessionNotStarted(made, 'error code: 193');
  h.ctx.sessionNotStarted(made, 'again');
  assert.deepEqual(said, ['error code: 193'], 'once');
  h.calls.length = 0;
  await h.ctx.retryOpen(made);
  assert.deepEqual(h.calls[0], ['open', 'a', '/work/a', false, { from: '/work/a', hasTranscript: true }]);
});

test('openRestoredSession throws what main answered when the terminal could not be opened', async () => {
  const h = bootOpen({ sessions: [entry('a')], reply: { ok: false, error: 'project directory no longer exists: /work/a' } });
  await assert.rejects(h.ctx.openRestoredSession(entry('a')), { message: 'project directory no longer exists: /work/a' });
  const made = h.openSessions.get('a');
  assert.equal(made.closed, true);
  assert.equal(h.calls.length, 1, 'nothing is shown: the bar says it');
  h.ctx.window.api.openTerminal = async (...args) => { h.calls.push(['open', ...args.slice(0, 3), { ...args[3] }]); return { ok: true }; };
  await h.ctx.retryOpen(made);
  assert.deepEqual(h.calls[1], ['open', 'a', '/work/a', false, { from: '/work/a', hasTranscript: true }], 'Retry: the recorded directory, and that there is a transcript');
});

test('a restored session that the user has tried by hand without success is tried again behind the view, and reported', async () => {
  const h = bootOpen({ sessions: [entry('a')], reply: { ok: false, error: 'no' } });
  await h.ctx.openSession(entry('a'));
  h.ctx.activeSessionId = 'b';
  h.calls.length = 0;
  await assert.rejects(h.ctx.openRestoredSession(entry('a')), { message: 'no' });
  assert.deepEqual(h.calls, [['open', 'a', '/work/a', false, { from: '/work/a', hasTranscript: true }]]);
});

test('in the grid a restored session gets its card, without taking the focus', async () => {
  const h = bootOpen({ sessions: [entry('a')], grid: true });
  await h.ctx.openRestoredSession(entry('a'));
  assert.deepEqual(h.calls.slice(1), ['card a', 'count', 'fit a', 'poll']);
});

test('a restored session that is clicked while it opens stays on screen, and its PTY is told the size it missed', async () => {
  const h = bootOpen({ sessions: [entry('a')], clicked: true });
  await h.ctx.openRestoredSession(entry('a'));
  assert.deepEqual(h.calls.slice(1), ['size a 100x40', 'poll']);
});

test('a session whose launch was refused counts as running again once a click has opened it', async () => {
  const h = bootOpen({ sessions: [entry('a')], open: { a: { closed: true } } });
  h.ctx.pendingSessions.set('a', { exited: true });
  await h.ctx.openSession(entry('a'));
  assert.equal(h.ctx.pendingSessions.get('a').exited, false);
});

test('openSession from a click shows the session before main has opened it, in its own directory, and tells the size after', async () => {
  const h = bootOpen({ sessions: [entry('a')] });
  await h.ctx.openSession(entry('a'));
  assert.deepEqual(h.calls, ['show a', ['open', 'a', '/work/a', false, { from: '/work/a' }], 'size a 100x40', 'poll']);
  await h.ctx.openSession(entry('a'));
  assert.equal(h.calls.at(-1), 'show a');
});

test('showRestoredSession shows the saved session, unless the user is on something else by now', () => {
  const shows = ({ open, ...options }) => {
    const h = bootOpen({ ...options, open: { a: { closed: false }, ...open } });
    h.ctx.showRestoredSession('a');
    return h.calls;
  };
  assert.deepEqual(shows({}), ['show a']);
  assert.deepEqual(shows({ active: 'gone' }), ['show a'], 'an active id with nothing open behind it');
  assert.deepEqual(shows({ active: 'b', open: { b: {} } }), [], 'another session is on screen');
  assert.deepEqual(shows({ task: { label: 't' } }), [], 'a task log is');
  assert.deepEqual(shows({ area: 'none' }), [], 'settings, stats or a file is');
  assert.deepEqual(shows({ focus: 'input' }), [], 'typing in a field');
});

test('showRestoredSession shows nothing when the session is not open here any more', () => {
  for (const open of [{}, { a: { closed: true } }]) {
    const h = bootOpen({ sessions: [entry('a')], open });
    h.ctx.showRestoredSession('a');
    assert.deepEqual(h.calls, [], 'taken by another window, or ended, while the rest opened');
  }
});

test('app.js reports the session it shows, and asks again when the windows or the owners change', () => {
  const sent = [];
  const marked = new Set(['active']); // the row in the list
  const ctx = load(cut('public/app.js', 'function setActiveSession(id) {', '// Persist slug group expand state'), {
    file: 'public/app.js',
    globals: {
      activeSessionId: null,
      sessionStorage: { setItem() {}, removeItem() {} },
      document: { querySelectorAll: () => [{ classList: { remove: (name) => marked.delete(name) } }] },
      window: { api: { noteActiveSession: (id) => sent.push(id) } },
    },
  });
  ctx.setActiveSession('a');
  assert.equal(marked.size, 1);
  ctx.setActiveSession(null);
  assert.deepEqual(sent, ['a', null]);
  assert.equal(marked.size, 0, 'without a session no row is marked as the one on screen');

  let checks = 0;
  const listeners = {};
  const page = load(cut('public/app.js', 'window.api.onSessionOwnerChanged(', '// Highlight this window as a drop target'), {
    file: 'public/app.js',
    globals: {
      knownWindows: [], sessionOwners: new Map(), isOwnedElsewhere: () => false, updateRunningIndicators() {}, checkSessionsSoon() {},
      sessionRestore: { check: () => { checks++; } },
      window: { api: { onSessionOwnerChanged: (fn) => { listeners.owner = fn; }, onWindowsChanged: (fn) => { listeners.windows = fn; } } },
    },
  });
  assert.ok(page);
  listeners.windows([{ id: 1 }]);
  listeners.owner({ sessionId: 'a', windowId: 1 });
  assert.equal(checks, 2);
});

test('index.html loads the runner once, before app.js', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const tag = '<script defer src="session-restore-runner.js"></script>';
  assert.equal(html.split(tag).length - 1, 1);
  assert.ok(html.indexOf(tag) < html.indexOf('<script defer src="app.js"></script>'));
});

// --- The setting ---

async function settingsPanel(stored) {
  const elements = new Map();
  const el = (key) => {
    if (!elements.has(key)) {
      elements.set(key, {
        focus() {}, style: {}, textContent: '', innerHTML: '', value: '', checked: false, listeners: {},
        addEventListener(type, fn) { this.listeners[type] = fn; },
        querySelector: (selector) => el(selector),
        querySelectorAll: () => [],
        parentElement: { insertBefore() {} }, remove() {},
      });
    }
    return elements.get(key);
  };
  const saved = [];
  const window = { api: {
    getSetting: async () => stored,
    getSettingDefaults: async () => ({ restoreOnStartup: 'ask' }),
    getShellProfiles: async () => [],
    getAppVersion: async () => '0.0.0',
    onUpdaterEvent() {}, updaterCheck() {},
    mergeSetting: async (key, value) => { saved.push([key, value]); },
  } };
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'public', 'settings-panel.js'), 'utf8'), vm.createContext({
    window, document: { getElementById: el, createElement: () => el('new') },
    escapeHtml: String, nameFields() {}, shortProjectPath: String, setTimeout() {},
    ...require('../test-support/no-notify-settings'), TERMINAL_THEMES: {}, PERMISSION_MODES: [], sessionStorage: { getItem: () => null },
  }), { filename: 'public/settings-panel.js' });
  await window.openSettingsViewer('global');
  return {
    html: el('settings-viewer-body').innerHTML,
    save: async (choice) => {
      el('#sv-restore-startup').value = choice;
      await el('#sv-save-btn').listeners.click();
      return saved[0][1].restoreOnStartup;
    },
  };
}

test('settings: "Reopen last sessions at startup" shows the stored choice and saves a changed one', async () => {
  const selected = (html) => /id="sv-restore-startup">([\s\S]*?)<\/select>/.exec(html)[1]
    .match(/<option value="\w+" selected>[^<]+/g);
  const fresh = await settingsPanel({});
  assert.match(fresh.html, /Reopen last sessions at startup/);
  assert.deepEqual(selected(fresh.html), ['<option value="ask" selected>Ask']);
  assert.equal(await fresh.save('ask'), undefined, 'not touched, not written');
  const changed = await settingsPanel({ restoreOnStartup: 'off' });
  assert.deepEqual(selected(changed.html), ['<option value="off" selected>Off']);
  assert.equal(await changed.save('auto'), 'auto');
});
