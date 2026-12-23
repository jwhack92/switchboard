'use strict';
// The first list of a window: all it needs is asked for at once.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');

const settled = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

/** The real loadProjectsNow, with a main process that answers when `answer(channel)` is called. */
function list() {
  const asked = [], drawn = [], reasons = [], waiting = new Map();
  const ask = (name) => () => { asked.push(name); return new Promise((resolve) => waiting.set(name, resolve)); };
  const project = { projectPath: '/work', sessions: [{ sessionId: 'a' }] };
  const lists = { projects: [project], allProjects: [project], tree: { projects: [] }, treeAll: { projects: [] } };
  const steps = [];
  const app = load(cut('public/app.js', 'const sessionMap = new Map();', '// Every reload goes through here')
    + cut('public/app.js', 'const activityPatch = ', '// Sidebar rendering (slugId'), {
    file: 'public/app.js',
    globals: {
      window: { api: { getProjectLists: async () => { asked.push('lists'); return lists; }, getActiveTerminals: async () => [] } },
      SessionActivity: require('../public/session-activity'), performance,
      loadingStatus: { style: {} }, SessionChains: { setOn() {} }, scriptedRuns: { leftOut: [], leaveOut() {} },
      cachedProjects: [], cachedAllProjects: [], cachedProjectTree: null, cachedProjectTreeAll: null, projectsLoadedOnce: false,
      pendingSessions: new Map(), openSessions: new Map(), activePtyIds: new Set(), activeSessionId: null, sessionEventTimes: new Map(),
      dropGoneSessions: () => { steps.push('forget'); return []; },
      pollActiveSessions: ask('running'), hydrateProjectTasks: ask('tasks'), syncProjects: ask('order'),
      refreshSidebar: ({ reason }) => { reasons.push(reason); drawn.push('list'); }, syncTerminalHeaderName() {},
    },
  });
  return { app, asked, drawn, reasons, steps, project, answer: (name) => waiting.get(name)() };
}

test('start: what the list needs is asked for at once, and the list is drawn when all of it is there', async () => {
  const page = list();
  const loaded = page.app.loadProjectsNow({});
  await settled();
  assert.deepEqual(page.asked.toSorted(), ['lists', 'order', 'running', 'tasks'], 'none of them waits for another one');
  page.answer('order');
  page.answer('tasks');
  await settled();
  assert.deepEqual([page.steps, page.drawn], [[], []], 'what is gone is only known with what runs');
  page.answer('running');
  await loaded;
  assert.deepEqual([page.steps, page.drawn], [['forget'], ['list']]);
});

test('sessions that were only used are put into the lists that are here, and all else is asked for as before', async () => {
  const page = list();
  const run = async (options) => {
    page.asked.length = 0;
    const loaded = page.app.loadProjectsNow(options);
    await settled();
    for (const name of ['order', 'tasks', 'running']) page.answer(name);
    await loaded;
    return page.asked.toSorted();
  };
  assert.ok((await run({ reason: 'activity' })).includes('lists'), 'nothing was read yet');
  peek(page.app, 'activityPatch').note([{ sessionId: 'a', modified: '2026-01-02T00:00:00.000Z', messageCount: 4 }]);
  assert.deepEqual(await run({ reason: 'activity' }), ['order', 'running', 'tasks']);
  assert.equal(page.project.sessions[0].messageCount, 4);
  assert.equal(page.reasons.at(-1), 'sessions', 'what is drawn knows no other word for it');
  assert.ok((await run({ reason: 'sessions' })).includes('lists'));
  peek(page.app, 'activityPatch').note([{ sessionId: 'unknown', modified: '2026-01-02T00:00:00.000Z', messageCount: 1 }]);
  assert.ok((await run({ reason: 'activity' })).includes('lists'));
});
