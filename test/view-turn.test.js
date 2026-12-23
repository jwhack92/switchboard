'use strict';
// public/view-turn.js: what the user asked to see last. A session that has taken
// long to open asks it before it comes on screen.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

function boot(more = {}, blocks = []) {
  const heard = {};
  const page = load([cut('public/view-turn.js', '// view-turn.js'), ...blocks].join('\n'), {
    file: 'public/view-turn.js',
    globals: { document: { addEventListener: (type, fn) => { heard[type] = fn; } }, ...more },
  });
  /** Pressed on something inside an element that `selector` names. */
  page.press = (type, selector) => heard[type]({ target: { closest: (list) => (list.split(', ').includes(selector) ? {} : null) } });
  return page;
}

test('the last thing asked for is wanted, the ones before it no longer', () => {
  const page = boot();
  const first = page.takeViewTurn();
  assert.equal(first(), true);
  const second = page.takeViewTurn();
  assert.deepEqual([first(), second()], [false, true]);
});

test('another tab and another card of the grid count, any other click does not', () => {
  const page = boot();
  for (const [type, selector, wanted] of [
    ['click', '.sidebar-tab:not(.active)', false], ['click', '.sidebar-tab', true],
    ['mousedown', '.grid-card', false], ['click', '.session-pin', true], ['mousedown', '.session-item', true],
  ]) {
    const stillWanted = page.takeViewTurn();
    page.press(type, selector);
    assert.equal(stillWanted(), wanted, selector);
  }
});

test('a page counts however it was opened: by its button, a menu, a key or the quick switcher', () => {
  for (const [file, start, end, open] of [
    ['public/settings-panel.js', 'async function openSettingsViewer(', 'const isProject', (page) => page.openSettingsViewer('project', '/p')],
    ['public/jsonl-viewer.js', 'async function showJsonlViewer(', 'const mine', (page) => page.showJsonlViewer({ sessionId: 'a' })],
    ['public/git-graph-panel.js', 'function openSessionHistory(', "openPanelOver({ sessionId, title: 'Git history'", (page) => page.openSessionHistory('a')],
    ['public/agents-page.js', 'async function open(', 'opening = true', (page) => page.open('a')],
    ['public/projects-view.js', 'function selectProject(', "const active = activeSessionId ? sessionMap", (page) => page.selectProject('p')],
  ]) {
    // Only how it begins: the rest waits for main, and the turn has to be taken before that.
    const page = boot({ sessionOf: () => ({}), request: 0, historyScreen: () => '' }, [`${cut(file, start, end)}\n}`]);
    const stillWanted = page.takeViewTurn();
    open(page);
    assert.equal(stillWanted(), false, file);
  }
});

test('a key that goes to another session counts, one with nowhere to go does not', () => {
  const keys = cut('public/grid-view.js', 'function navigateSession(', 'function isTextEditingTarget(');
  for (const grid of [false, true]) {
    for (const others of [false, true]) {
      const card = (left) => ({ getBoundingClientRect: () => ({ left, top: 0, width: 10, height: 10 }) });
      const cards = others ? [card(0), card(100)] : [card(0)];
      const page = boot({
        gridViewActive: grid, gridFocusedSessionId: 'a', activeSessionId: 'a', getOrderedOpenSessionIds: () => (others ? ['a', 'b'] : []),
        gridCards: new Map(cards.map((c, i) => ['ab'[i], c])), terminalsEl: { querySelectorAll: () => cards }, showSession() {}, focusGridCard() {},
      }, [keys]);
      const stillWanted = page.takeViewTurn();
      if (grid) page.navigateGrid('right'); else page.navigateSession(1);
      assert.equal(stillWanted(), !others, `${grid ? 'grid' : 'one session'}, ${others ? 'two' : 'none'} to go to`);
    }
  }
});

test('a new session, a new terminal and a schedule made by hand stay behind what the user has gone to since', async () => {
  for (const [file, start, end, launch] of [
    ['public/app.js', 'async function launchNewSession(', 'async function showTerminalHeader(', (page) => page.launchNewSession({ projectPath: '/p' }, {})],
    ['public/dialogs.js', 'async function launchTerminalSession(', '/**\n * Mount the shared session-config form', (page) => page.launchTerminalSession({ projectPath: '/p' })],
    ['public/dialogs.js', 'async function launchScheduleCreator(', 'function showNewSessionPopover(', (page) => page.launchScheduleCreator({ projectPath: '/p' })],
  ]) {
    for (const goesOn of [false, true]) {
      const placed = [];
      let shownAtOnce = false;
      let ready;
      const page = boot({
        crypto: { randomUUID: () => 'n' }, encodeProjectPath: String, pendingSessions: new Map(), sessionMap: new Map(),
        cachedProjects: [], cachedAllProjects: [], refreshSidebar() {}, pollActiveSessions() {},
        StartOptions: require('../public/start-options'), RelaunchOptions: { remember: () => ({}), started() {} }, resolveDefaultSessionOptions: async () => ({}),
        window: { api: { createScheduleSession: async () => ({ sessionId: 'n' }) } },
        createTerminalEntry: (session) => ({ session }),
        askForTerminal: () => new Promise((resolve) => { assert.ok(shownAtOnce, `${start} on screen, or its console would start with the size of another`); ready = () => resolve({ ok: true }); }),
        placeOpened: (entry, show) => placed.push(show),
        showSession: () => { shownAtOnce = true; },
      }, [cut(file, start, end)]);
      const done = launch(page);
      await new Promise(setImmediate);
      if (goesOn) page.takeViewTurn();
      ready();
      await done;
      // A new session is on screen from the click on, and is not shown again.
      assert.deepEqual(placed, [!goesOn && !shownAtOnce], `${start} ${goesOn ? 'after the user went on' : 'as usual'}`);
    }
  }
});
