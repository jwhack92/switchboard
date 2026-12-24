'use strict';
// A session whose terminal could not be opened: what the window shows and what
// Try again asks for (public/open-failure.js, with openSession of public/app.js and
// the status bar line of public/status-note.js). The archive's Undo line
// (public/archive-undo.js) is tested here too: it uses the same page.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');
const { HISTORY_OVER } = require('../test-support/open-failure');
const RelaunchOptions = require('../public/relaunch-options');

const OPEN_SESSION = HISTORY_OVER + cut('public/app.js', 'async function openSession(session, customOptions', '// --- The sessions of the last run ---');
const MODULES = ['public/view-turn.js', 'public/status-note.js', 'public/open-failure.js', 'public/archive-undo.js'];

class El {
  constructor(tag) {
    Object.assign(this, { tagName: tag, className: '', id: '', style: {}, attrs: {}, kids: [], heard: {}, text: '', disabled: false, parent: null });
    this.classList = { contains: (name) => this.className.split(' ').includes(name), add: (name) => { this.className = `${this.className} ${name}`.trim(); } };
  }
  get textContent() { return this.text + this.kids.map((k) => k.textContent).join(''); }
  set textContent(value) { this.text = String(value); this.kids = []; }
  set innerHTML(_value) { throw new Error('no markup from a message'); }
  setAttribute(name, value) { this.attrs[name] = value; }
  appendChild(kid) { kid.parent = this; this.kids.push(kid); return kid; }
  replaceChildren(...kids) { this.kids = kids; }
  insertAdjacentElement(_where, el) { this.after = el; }
  contains(el) { return el === this || this.kids.some((k) => k.contains(el)); }
  remove() { if (this.parent) this.parent.kids.splice(this.parent.kids.indexOf(this), 1); this.parent = null; }
  addEventListener(type, fn) { this.heard[type] = fn; }
  focus() { El.focused = this; }
  all(want, out = []) { for (const k of this.kids) { if (want(k)) out.push(k); k.all(want, out); } return out; }
  querySelectorAll(tag) { return this.all((k) => k.tagName === tag); }
  querySelector(cls) { return this.all((k) => k.className === cls.slice(1))[0] || null; }
  button(label) { return this.querySelectorAll('button').find((b) => b.textContent === label); }
  labels() { return this.querySelectorAll('button').map((b) => b.textContent); }
}

/**
 * answers: what open-terminal says, call by call; a function may throw. The last one repeats.
 * pending: the entries of pendingSessions, by session id.
 */
function boot({ answers = [{ ok: true }], sessions = [], pending = {} } = {}) {
  const info = new El('span');
  const timers = [];
  const calls = { sizes: [], started: [], resized: [], opens: [], shown: [], destroyed: [], archived: [], dialogs: [], messages: [], polls: 0, reloads: 0 };
  const openSessions = new Map();
  const page = { calls, info, timers, openSessions };
  const globals = {
    document: { createElement: (tag) => new El(tag), getElementById: () => info, get activeElement() { return El.focused; }, addEventListener() {}, querySelector: () => null, querySelectorAll: () => [] },
    sizeToStartWith: (entry) => ({ cols: entry.terminal.cols, rows: entry.terminal.rows }), takeStartSize: (entry, size) => { calls.started.push([entry.session.sessionId, size]); },
    flushTerminalBuffer: () => {},
    pathBasename: load(cut('public/projects-view.js', 'function pathBasename(', 'function isPathInside('), { file: 'public/projects-view.js' }).pathBasename,
    setTimeout: (fn, ms) => timers.push({ fn, ms }),
    clearTimeout: (id) => { if (timers[id - 1]) timers[id - 1].fn = () => {}; },
    console: { error() {} },
    window: { api: {
      openTerminal: async (...args) => {
        calls.sizes.push(args.pop());
        calls.opens.push(JSON.parse(JSON.stringify(args)));
        const answer = answers.length > 1 ? answers.shift() : answers[0];
        return typeof answer === 'function' ? answer() : answer;
      },
      resizeTerminal: (...args) => { calls.resized.push([...args, calls.shown.length]); },
      archiveSession: async (id, value) => { calls.archived.push([id, value]); },
    } },
    openSessions,
    sessionMap: new Map(sessions.map((s) => [s.sessionId, s])),
    pendingSessions: new Map(Object.entries(pending)),
    StartOptions: require('../public/start-options'), RelaunchOptions, gridCards: new Map(),
    StopWords: require('../public/stop-words'), sessionBusyState: new Map(),
    activePtyIds: new Set(),
    activeSessionId: null,
    gridViewActive: false,
    cleanDisplayName: (name) => name,
    createTerminalEntry: (session) => {
      const entry = { session, closed: false, element: new El('div'), terminal: { cols: 97, rows: 41, written: '', write(data) { this.written += data; }, focus() { El.focused = entry.element.kids[0]; } } };
      entry.element.appendChild(new El('textarea'));
      openSessions.set(session.sessionId, entry);
      return entry;
    },
    destroySession: (id) => { calls.destroyed.push(id); openSessions.delete(id); },
    resolveDefaultSessionOptions: async () => ({ permissionMode: 'plan' }),
    showSession: (id) => { calls.shown.push(id); page.ctx.activeSessionId = id; },
    showResumeSessionDialog: (session) => { calls.dialogs.push(session.sessionId); },
    showJsonlViewer: (session) => { calls.messages.push(session.sessionId); },
    launchTerminalSession: () => { throw new Error('not expected here'); },
    setSessionMcpActive: () => {},
    refreshSidebar: () => {},
    loadProjects: () => { calls.reloads++; },
    pollActiveSessions: () => { calls.polls++; },
  };
  const source = MODULES.map((file) => cut(file, '// ' + file.slice('public/'.length))).join('\n');
  page.ctx = load(source + '\n' + OPEN_SESSION, { file: 'public/open-failure.js', globals });
  page.panel = (id) => openSessions.get(id).element.kids.find((k) => k.className === 'open-failure') || null;
  page.note = () => (info.after?.kids.length ? info.after : null); // between two notes it is there, and empty
  page.press = async (el) => { el.heard.click(); await settle(); };
  return page;
}
const settle = async () => { for (let i = 0; i < 10; i++) await null; };

const S1 = { sessionId: 's1', projectPath: 'C:\\work\\alpha', name: 'Alpha' };
const GONE = { ok: false, error: 'This folder no longer exists: C:\\work\\alpha' };

test('open failure: a session that does not open is shown with the reason, Try again, settings and messages', async () => {
  const page = boot({ answers: [GONE] });
  await page.ctx.openSession(S1);
  assert.deepEqual(page.calls.shown, ['s1', 's1'], 'at once, and again with the reason');
  const panel = page.panel('s1');
  assert.equal(panel.querySelector('.open-failure-reason').textContent, 'This folder no longer exists: C:\\work\\alpha');
  assert.deepEqual(panel.labels(), ['Try again', 'Change settings…', 'Message history']);
  assert.equal(El.focused, panel, 'the panel has the keyboard, not the dead terminal');
  El.focused = null;
  page.ctx.focusSessionView(page.openSessions.get('s1'));
  assert.equal(El.focused, panel, 'also when a box or a repaint gives the keyboard back');
  await page.press(panel.button('Change settings…'));
  await page.press(panel.button('Message history'));
  assert.deepEqual([page.calls.dialogs, page.calls.messages], [['s1'], ['s1']]);
});

test('the console of a session is asked for with the size of its terminal, and the terminal is told what it started with', async () => {
  const size = { cols: 97, rows: 41, isKnown: true };
  const page = boot({ answers: [{ ok: true, size }] });
  await page.ctx.openSession(S1);
  assert.deepEqual({ ...page.calls.sizes[0] }, { cols: 97, rows: 41 });
  assert.deepEqual(page.calls.started, [['s1', size]]);
  const running = boot({ answers: [{ ok: true, reattached: true }] });
  running.ctx.createTerminalEntry(S1);
  await running.ctx.askForTerminal('s1', 'C:\\work\\alpha', false, null);
  assert.deepEqual(running.calls.started, [], 'one that ran already has its own');
});

test('the size of a terminal that is on screen before its lines are there is told after them', async () => {
  for (const reattached of [true, false]) {
    let told = null;
    const page = boot({ answers: [() => { told = page.calls.resized.length; return { ok: true, reattached }; }] });
    const { showSession } = page.ctx;
    page.ctx.showSession = (id) => { showSession(id); const entry = page.openSessions.get(id); entry.terminal.cols = 120; page.ctx.tellSize(entry); };
    page.ctx.endHistory = () => {};
    await page.ctx.openSession(S1);
    assert.equal(told, 0, 'its console would draw the screen at a size that the lines on their way do not have');
    if (reattached) assert.equal(page.openSessions.get('s1').history.untold, true, 'endHistory() tells it');
    else assert.deepEqual(page.calls.resized[0].slice(0, 3), ['s1', 120, 41], 'none come');
  }
});

test('a session that main has started without the worktree of the settings: one line says so', async () => {
  const page = boot({ answers: [{ ok: true, noWorktree: true }, { ok: true }] });
  assert.equal((await page.ctx.askForTerminal('s1', 'C:\\work\\alpha\\', true, { worktree: true })).ok, true);
  assert.equal(page.note().textContent, 'No worktree, not a git repository: alpha');
  assert.ok(page.timers.at(-1).ms > 0, 'it goes away by itself');
  const other = boot();
  await other.ctx.askForTerminal('s1', '/work/alpha', true, null);
  assert.equal(other.note(), null);
});

test('open failure: a call that rejects is shown like one that is refused', async () => {
  const page = boot({ answers: [() => { throw new Error("Error invoking remote method 'open-terminal': Error: no server"); }] });
  await page.ctx.openSession(S1);
  assert.equal(page.panel('s1').querySelector('.open-failure-reason').textContent, 'no server');
});

test('open failure: another session clicked while this one opens stays on screen, also when this one fails', async () => {
  let answer;
  const page = boot({ answers: [() => new Promise((resolve) => { answer = resolve; })] });
  const opening = page.ctx.openSession(S1);
  await settle();
  assert.deepEqual(page.calls.shown, ['s1'], 'on screen before main has answered');
  assert.equal(page.openSessions.get('s1').opening, true);
  page.ctx.activeSessionId = 's2';
  answer(GONE);
  await opening;
  assert.deepEqual(page.calls.shown, ['s1']);
  assert.ok(page.panel('s1'), 'the reason waits there');
});

test('open failure: Try again opens the same session with the settings of that moment, and the panel goes', async () => {
  const page = boot({ answers: [GONE, { ok: true }] });
  await page.ctx.openSession(S1);
  const entry = page.openSessions.get('s1');
  await page.press(page.panel('s1').button('Try again'));
  assert.deepEqual(page.calls.opens[1], ['s1', 'C:\\work\\alpha', false, { permissionMode: 'plan' }]);
  assert.equal(page.panel('s1'), null);
  assert.equal(page.openSessions.get('s1'), entry, 'the same terminal, which has been getting the output');
  assert.equal(entry.closed, false);
  assert.equal(entry.openFailure, null);
  assert.deepEqual(page.calls.shown, ['s1', 's1', 's1']);
  assert.equal(page.calls.polls, 1);
});

test('open failure: a terminal opened by Try again is told the size of the pane, which was fitted while there was none', async () => {
  const page = boot({ answers: [GONE, GONE, { ok: true }] });
  await page.ctx.openSession(S1);
  await page.press(page.panel('s1').button('Try again'));
  assert.deepEqual(page.calls.resized, [], 'nothing to size yet');
  await page.press(page.panel('s1').button('Try again'));
  assert.deepEqual(page.calls.resized, [['s1', 97, 41, page.calls.shown.length]], 'after it is shown, which may fit it');
});

test('open failure: a click on a session that has since been opened elsewhere attaches to it instead of showing the old reason', async () => {
  const page = boot({ answers: [GONE, { ok: true }] });
  await page.ctx.openSession(S1);
  peek(page.ctx, 'activePtyIds').add('s1');
  await page.ctx.openSession(S1);
  assert.equal(page.calls.opens.length, 2);
  assert.equal(page.panel('s1'), null);
  assert.equal(page.openSessions.get('s1').closed, false);
});

test('open failure: a second Try again while one is under way asks nothing, and a failed one shows the new reason', async () => {
  let answer;
  const page = boot({ answers: [GONE, () => new Promise((resolve) => { answer = resolve; }), { ok: true }] });
  await page.ctx.openSession(S1);
  const retry = page.panel('s1').button('Try again');
  await page.press(retry);
  assert.equal(retry.disabled, true);
  await page.press(retry);
  assert.equal(page.calls.opens.length, 2);
  answer({ ok: false, error: 'The terminal could not be started: access denied' });
  await settle();
  assert.equal(page.panel('s1').querySelector('.open-failure-reason').textContent, 'The terminal could not be started: access denied');
  assert.equal(page.openSessions.get('s1').element.kids.filter((k) => k.className === 'open-failure').length, 1, 'one panel, not two');
  await page.press(page.panel('s1').button('Try again'));
  assert.equal(page.panel('s1'), null);
});

test('open failure: a retry that ends after the user went to another session leaves the view there', async () => {
  let answer;
  const page = boot({ answers: [GONE, () => new Promise((resolve) => { answer = resolve; })] });
  await page.ctx.openSession(S1);
  await page.press(page.panel('s1').button('Try again'));
  page.ctx.activeSessionId = 's2';
  answer({ ok: true });
  await settle();
  assert.deepEqual(page.calls.shown, ['s1', 's1'], 'only before that');
  assert.equal(page.panel('s1'), null);
});

test('open failure: a click on the row shows the panel again and asks nothing; Resume with options is a retry', async () => {
  const launch = RelaunchOptions.remember({ forkFrom: 'old', initialPrompt: 'go', model: 'a' }, () => ({}));
  const page = boot({ answers: [GONE, { ok: true }], pending: { s1: { launch } } });
  const entry = page.ctx.createTerminalEntry(S1);
  page.ctx.sessionOpenFailed(entry, 'x');
  assert.deepEqual(page.panel('s1').labels(), ['Try again', 'Change settings…'], 'there are no messages yet');
  await page.ctx.openSession(S1);
  assert.equal(page.calls.opens.length, 0);
  assert.deepEqual(page.calls.destroyed, []);
  await page.ctx.openSession(S1, { model: 'b' });
  const again = ['s1', S1.projectPath, false, { forkFrom: 'old', initialPrompt: 'go', model: 'b', relaunch: true }];
  assert.deepEqual(page.calls.opens, [again], 'the fork and the prompt are still part of the launch');
  await page.press(page.panel('s1').button('Try again'));
  assert.deepEqual(page.calls.opens, [again, again], 'and so is what was chosen, at the next Try again');
  assert.equal(launch.options.filed, true, 'it ran: main has written down where it belongs');
});

test('open failure: a launch in the background leaves the view alone; its row counts as ended and its panel is there', async () => {
  const page = boot({ pending: { s1: {} } });
  const entry = page.ctx.createTerminalEntry({ ...S1, scheduleId: 'n1' });
  page.ctx.sessionOpenFailed(entry, 'claude was not found on PATH', { focus: false });
  assert.deepEqual(page.calls.shown, []);
  assert.equal(page.note(), null, 'the notice of the schedule says it');
  assert.equal(peek(page.ctx, 'pendingSessions').get('s1').exited, true);
  assert.equal(page.panel('s1').querySelector('.open-failure-reason').textContent, 'claude was not found on PATH');
});

test('open failure: a session that comes with its instructions is not offered the settings form, which would put its own over them', () => {
  const page = boot({ pending: { s1: { launch: RelaunchOptions.remember({ hasTranscript: true, appendSystemPrompt: 'make a schedule' }, () => ({})) } } });
  page.ctx.sessionOpenFailed(page.ctx.createTerminalEntry(S1), 'x');
  assert.deepEqual(page.panel('s1').labels(), ['Try again']);
});

test('open failure: a plain terminal offers Try again only, and a session dismissed meanwhile shows nothing', async () => {
  const page = boot();
  const entry = page.ctx.createTerminalEntry({ sessionId: 't1', projectPath: 'C:\\x', type: 'terminal' });
  page.ctx.sessionOpenFailed(entry, 'x');
  assert.deepEqual(page.panel('t1').labels(), ['Try again']);
  await page.press(page.panel('t1').button('Try again'));
  assert.deepEqual(page.calls.opens, [['t1', 'C:\\x', true, { type: 'terminal' }]]);
  const shown = page.calls.shown.length;
  const gone = page.ctx.createTerminalEntry(S1);
  page.openSessions.delete('s1');
  page.ctx.sessionOpenFailed(gone, 'x');
  assert.equal(gone.element.kids.some((k) => k.className === 'open-failure'), false);
  assert.equal(page.calls.shown.length, shown);
});

test('open failure: a program that did not start after the terminal had opened is the same panel; the keyboard moves only if it was in that terminal', async () => {
  for (const typing of [true, false]) {
    const page = boot({ answers: [{ ok: true }] });
    await page.ctx.openSession(S1, { model: 'b' });
    const entry = page.openSessions.get('s1');
    const elsewhere = new El('input');
    if (typing) entry.terminal.focus(); else El.focused = elsewhere;
    page.ctx.sessionNotStarted(entry, 'The terminal could not be started: Cannot create process, error code: 193');
    const panel = page.panel('s1');
    assert.equal(panel.querySelector('.open-failure-reason').textContent, 'The terminal could not be started: Cannot create process, error code: 193');
    assert.equal(El.focused, typing ? panel : elsewhere);
    assert.deepEqual(page.calls.shown, ['s1'], 'the view stays where it is');
    assert.equal(entry.terminal.written, '\x1bc', 'the text with the reason would stand above a session that Try again starts');
    await page.press(panel.button('Try again'));
    assert.deepEqual(page.calls.opens[1], ['s1', S1.projectPath, false, { model: 'b' }], 'with what was chosen');
    assert.equal(page.panel('s1'), null);
  }
});

test('open failure: showing the session again and choosing its card give the keyboard to the panel, not to the dead terminal', async () => {
  const page = boot({ answers: [GONE] });
  await page.ctx.openSession(S1);
  const entry = page.openSessions.get('s1');
  entry.element.classList = { add() {} };
  const panel = page.panel('s1');
  const globals = {
    window: {}, document: page.ctx.document, openSessions: page.openSessions, sessionMap: new Map(), gridCards: new Map(),
    gridFocusedSessionId: null, gridViewActive: false, placeholder: { style: {} },
    setActiveSession() {}, clearNotifications() {}, hidePlanViewer() {}, showTerminalHeader() {}, fitAndScroll() {},
    focusSessionView: page.ctx.focusSessionView, uncoverGrid() {},
  };
  const show = load(cut('public/terminal-manager.js', 'function showSession(sessionId) {', 'function setupDragAndDrop('), { file: 'public/terminal-manager.js', globals });
  const grid = load(cut('public/grid-view.js', 'function focusGridCard(sessionId', 'function showGridView() {'), { file: 'public/grid-view.js', globals });
  for (const go of [() => show.showSession('s1'), () => grid.focusGridCard('s1')]) {
    El.focused = null;
    go();
    assert.equal(El.focused, panel);
  }
});

test('open failure: in the grid the panel of the active card gets the keyboard back too, and one of its buttons keeps it', async () => {
  const page = boot({ answers: [GONE] });
  await page.ctx.openSession(S1);
  page.ctx.gridViewActive = true;
  const entry = page.openSessions.get('s1');
  El.focused = null;
  page.ctx.focusSessionView(entry);
  assert.equal(El.focused, page.panel('s1'));
  const retry = page.panel('s1').button('Try again');
  retry.focus();
  page.ctx.focusSessionView(entry); // the focus on it has selected the card
  assert.equal(El.focused, retry);
});

test('status note: a timed note gives way to the one before it, waits while the mouse is on it, and is replaced by its own key', async () => {
  const page = boot();
  page.ctx.showStatusNote({ key: 'a', text: 'stays' });
  page.ctx.showStatusNote({ key: 'b', text: 'first', ms: 6000 });
  page.ctx.showStatusNote({ key: 'b', text: 'second', ms: 6000 });
  assert.equal(page.note().textContent, 'second');
  page.info.after.heard.mouseenter();
  page.timers.at(-1).fn();
  assert.equal(page.note().textContent, 'second', 'not from under the mouse');
  page.info.after.heard.mouseleave();
  page.timers.at(-1).fn();
  assert.equal(page.note().textContent, 'stays\u00d7');
  await page.press(page.note().button('\u00d7'));
  assert.equal(page.note(), null);
});

test('archive undo: the line says what was archived and stopped, and Undo takes it back and opens the one that was on screen', async () => {
  const row = { ...S1, archived: 1 };
  const other = { sessionId: 's2', projectPath: 'C:\\work\\beta', name: 'Beta', archived: 1 };
  const page = boot({ sessions: [row, other] });
  page.ctx.noteArchived([other]);
  assert.match(page.note().textContent, /^Archived “Beta”Undo$/);
  assert.equal(page.timers.at(-1).ms, 6000);
  page.ctx.noteArchived([row, other], { stopped: [row], shown: row });
  assert.match(page.note().textContent, /^Archived 2 sessions\. 1 of them was stoppedUndo$/);
  await page.press(page.note().button('Undo'));
  assert.deepEqual(page.calls.archived, [['s1', 0], ['s2', 0]]);
  assert.deepEqual([row.archived, other.archived], [0, 0]);
  assert.equal(page.calls.reloads, 1);
  assert.deepEqual(page.calls.opens.map((args) => args[0]), ['s1'], 'only the one that was on screen');
});

test('archive undo: a stopped session with no transcript has lost its row and is not opened again; nothing archived is no line', async () => {
  const page = boot();
  page.ctx.noteArchived([]);
  assert.equal(page.note(), null);
  page.ctx.noteArchived([S1], { stopped: [S1], shown: S1 });
  assert.match(page.note().textContent, /^Stopped and archived “Alpha”/);
  await page.press(page.note().button('Undo'));
  assert.equal(page.calls.opens.length, 0);
});

test('archive undo: the question for one running session says that a turn under way ends', () => {
  const page = boot();
  require('../test-support/stop-words-in')(page.ctx);
  const asked = () => ({ ...page.ctx.archiveRunningQuestion(S1) });
  assert.deepEqual(asked(), { message: '', title: 'Stop and archive “Alpha”?', confirm: 'Stop and archive', danger: true });
  page.ctx.sessionBusyState.set('s1', true);
  assert.equal(asked().message, 'It is working, and that ends unfinished.');
  // Claude Code runs it, and here is a view of it: nothing is stopped.
  page.ctx.sessionsElsewhere = { s1: { background: true } };
  page.ctx.activePtyIds = new Set(['s1']);
  assert.deepEqual(asked(), { message: 'Only this view closes. The session goes on in the background.', title: 'Archive “Alpha”?', confirm: 'Archive', danger: false });
  page.ctx.sessionsElsewhere = {};
  page.ctx.SessionChains = { titleOf: (session) => session.name, partText: () => ' (part 1 of 3)' };
  assert.match(asked().title, /archive “.+ \(part 1 of 3\)”\?/, 'another part can have the same name');
});

test('only a session that was running already waits for its history, in every way out', async () => {
  const elsewhere = { ok: false, elsewhere: { pid: 1 } };
  const ways = {
    'it did not run': [{ ok: true }],
    'main refuses': [GONE],
    'the call fails': [() => { throw new Error('no answer'); }],
    'it runs in another program': [elsewhere],
    'another window has it, and the user has gone on': [{ ok: false, openElsewhere: true }],
    'another window has it, and it does not come': [{ ok: false, openElsewhere: true }, GONE],
    'it was running': [{ ok: true, reattached: true }],
  };
  for (const [way, answers] of Object.entries(ways)) {
    const page = boot({ answers });
    let entry = null;
    const { openTerminal } = page.ctx.window.api;
    page.ctx.window.api.openTerminal = (...args) => {
      entry = page.openSessions.get('s1');
      assert.ok(entry.history, `${way}: asked for with a place for it`);
      if (way.endsWith('gone on')) page.ctx.activeSessionId = 's2';
      return openTerminal(...args);
    };
    Object.assign(page.ctx, {
      releaseSessionView: (id) => page.openSessions.delete(id), dropUnopened: (id) => page.openSessions.delete(id), fitUnseen() {}, noteElsewhere() {}, settleElsewhere() {}, endHistory() {},
    });
    await page.ctx.openSession(S1, undefined, { restored: way.startsWith('another window') ? { hasTranscript: true } : null });
    if (way === 'it was running') assert.ok(entry.history, 'endHistory() ends it');
    else assert.equal(entry.history, null, way);
  }
});

// --- A session that takes long to open ---

test('a session that opens late stays behind the one the user has gone to since', async () => {
  let ready;
  const page = boot({ answers: [() => new Promise((resolve) => { ready = () => resolve({ ok: true }); }), { ok: true }] });
  const fitted = [];
  page.ctx.fitUnseen = (entry) => fitted.push(entry.session.sessionId);
  const slow = page.ctx.openSession(S1);
  await settle();
  await page.ctx.openSession({ ...S1, sessionId: 's2' });
  assert.deepEqual(page.calls.shown, ['s1', 's2'], 'each at its click');
  ready();
  await slow;
  assert.deepEqual(page.calls.shown, ['s1', 's2'], 'or what is typed into s2 goes on into s1');
  assert.deepEqual(fitted, ['s1'], 'and it has its size when it is shown');
});

test('one that has ended and is opened again behind the screen, by a start set for example', async () => {
  const again = async (more, ended = null) => {
    const page = boot();
    const carded = [], fitted = [];
    Object.assign(page.ctx, { activeSessionId: 's1', wrapInGridCard: (id) => carded.push(id), updateGridCount() {}, fitAndScroll: (entry) => fitted.push(entry), fitUnseen() {}, ...more });
    page.ctx.document.body = new El('body');
    El.focused = page.ctx.document.body;
    if (ended !== null) Object.assign(page.ctx.createTerminalEntry(S1), { closed: true }).element.className = ended;
    await page.ctx.openSession(S1, null, { focus: false });
    const entry = page.openSessions.get('s1');
    return { page, carded, entry, isShown: entry.element.classList.contains('visible'), isFitted: fitted.includes(entry), hasKeys: El.focused === entry.element.kids[0] };
  };
  // In the grid its card went when it was stopped, and it is still the active one.
  const { carded, page } = await again({ gridViewActive: true });
  assert.deepEqual(carded, ['s1'], 'it gets a card');
  assert.deepEqual(page.calls.shown, []);
  // It died on screen, and what it had written stood there until now.
  const died = await again({}, 'terminal-container visible');
  assert.deepEqual([died.isShown, died.isFitted, died.hasKeys], [true, true, true], 'the new terminal is where the old one was');
  assert.deepEqual(died.page.calls.shown, [], 'and no view is changed for it');
  // Something else is there, a task log for example.
  const behind = await again({}, 'terminal-container');
  assert.deepEqual([behind.isShown, behind.hasKeys], [false, false]);
});

test('a session that fails to open late says so in its own place, and one that was clicked twice is shown', async () => {
  let ready;
  const late = (answer) => () => new Promise((resolve) => { ready = () => resolve(answer); });
  const page = boot({ answers: [late(GONE), { ok: true }] });
  const slow = page.ctx.openSession(S1);
  await settle();
  await page.ctx.openSession({ ...S1, sessionId: 's2' });
  const field = El.focused = new El('input');
  ready();
  await slow;
  assert.deepEqual(page.calls.shown, ['s1', 's2']);
  assert.ok(page.panel('s1'), 'the reason waits there');
  assert.equal(El.focused, field);

  const twice = boot({ answers: [late(GONE)] });
  const first = twice.ctx.openSession(S1);
  await settle();
  await twice.ctx.openSession(S1); // it is in the window already, and is shown
  ready();
  await first;
  assert.equal(El.focused, twice.panel('s1'), 'the panel has the keyboard, not the dead terminal');
});

test('archive undo: many at once keep their Undo behind the line of the next archive, and what did not come back is said', async () => {
  const rows = ['a', 'b', 'c', 'd', 'e'].map((sessionId) => ({ sessionId, projectPath: 'C:\\work\\beta', name: sessionId, archived: 1 }));
  const page = boot({ sessions: rows });
  page.ctx.noteArchived(rows.slice(0, 2));
  page.ctx.noteArchived(rows.slice(2, 4));
  page.ctx.noteArchived(rows.slice(4));
  await page.press(page.note().button('Undo'));
  assert.match(page.note().textContent, /^Archived 2 sessions/);
  page.timers.at(-1).fn();
  assert.match(page.note().textContent, /^Archived 2 sessions/, 'the first one has its time once it is in front');
  await page.press(page.note().button('Undo'));
  assert.match(page.note().textContent, /^Unarchived 2 sessions/, 'an Undo by mistake can be taken back');
  assert.deepEqual(page.calls.archived.map(([id]) => id), ['e', 'a', 'b']);
});
