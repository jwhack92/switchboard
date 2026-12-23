'use strict';
// The first list of a window: all it needs is asked for at once.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

const settled = () => new Promise((resolve) => setImmediate(() => setImmediate(resolve)));

/** The real loadProjectsNow, with a main process that answers when `answer(channel)` is called. */
function list() {
  const asked = [], drawn = [], waiting = new Map();
  const ask = (name) => () => { asked.push(name); return new Promise((resolve) => waiting.set(name, resolve)); };
  const project = { projectPath: '/work', sessions: [{ sessionId: 'a' }] };
  const lists = { projects: [project], allProjects: [project], tree: { projects: [] }, treeAll: { projects: [] } };
  const steps = [];
  const app = load(cut('public/app.js', 'const sessionMap = new Map();', '// Every reload goes through here')
    + cut('public/app.js', 'async function loadProjectsNow(', '// Sidebar rendering (slugId'), {
    file: 'public/app.js',
    globals: {
      window: { api: { getProjectLists: async () => lists, getActiveTerminals: async () => [] } },
      loadingStatus: { style: {} }, SessionChains: { setOn() {} }, scriptedRuns: { leftOut: [], leaveOut() {} },
      cachedProjects: [], cachedAllProjects: [], cachedProjectTree: null, cachedProjectTreeAll: null, projectsLoadedOnce: false,
      pendingSessions: new Map(), openSessions: new Map(), activePtyIds: new Set(), activeSessionId: null, sessionEventTimes: new Map(),
      dropGoneSessions: () => { steps.push('forget'); return []; },
      pollActiveSessions: ask('running'), hydrateProjectTasks: ask('tasks'), syncProjects: ask('order'),
      refreshSidebar: () => drawn.push('list'), renderDefaultStatus() {}, syncTerminalHeaderName() {},
    },
  });
  return { app, asked, drawn, steps, answer: (name) => waiting.get(name)() };
}

test('start: what the list needs is asked for at once, and the list is drawn when all of it is there', async () => {
  const page = list();
  const loaded = page.app.loadProjectsNow({});
  await settled();
  assert.deepEqual(page.asked.toSorted(), ['order', 'running', 'tasks'], 'none of them waits for another one');
  page.answer('order');
  page.answer('tasks');
  await settled();
  assert.deepEqual([page.steps, page.drawn], [[], []], 'what is gone is only known with what runs');
  page.answer('running');
  await loaded;
  assert.deepEqual([page.steps, page.drawn], [['forget'], ['list']]);
});
