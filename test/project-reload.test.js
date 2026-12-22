'use strict';
// When a window reads the project lists again (public/project-reload.js), and what the open project
// page redraws when only sessions moved (public/projects-view.js).

const test = require('node:test');
const assert = require('node:assert/strict');

const ProjectReload = require('../public/project-reload');
const { cut, load } = require('../test-support/source-cut');

const settled = async () => { for (let i = 0; i < 5; i++) await new Promise((resolve) => setImmediate(resolve)); };

function boot() {
  const timers = new Map();
  let lastId = 0;
  const h = { ms: 0, visible: true, empty: false, loads: [] };
  h.reload = ProjectReload.create({
    now: () => h.ms,
    onScreen: () => h.visible,
    isEmpty: () => h.empty,
    setTimer: (fn, ms) => { timers.set(++lastId, { fn, at: h.ms + ms }); return lastId; },
    clearTimer: (id) => timers.delete(id),
    load: (options) => new Promise((resolve, reject) => h.loads.push({ ...options, resolve, reject })),
  });
  h.advance = (ms) => {
    const end = h.ms + ms;
    for (;;) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      h.ms = due[1].at;
      due[1].fn();
    }
    h.ms = end;
  };
  h.asked = () => h.loads.map(({ resort, reason }) => [resort, reason]);
  return h;
}

test('one load runs at a time, and all who ask meanwhile get the one that follows', async () => {
  const h = boot();
  const first = h.reload.load();
  const second = h.reload.load({ reason: 'sessions' });
  const third = h.reload.load({ resort: true, reason: 'sessions' });
  assert.equal(second, third);
  assert.deepEqual(h.asked(), [[false, 'project']]);
  h.loads[0].resolve('one');
  assert.equal(await first, 'one');
  await settled();
  assert.deepEqual(h.asked(), [[false, 'project'], [true, 'sessions']]);
  h.loads[1].resolve('two');
  assert.equal(await third, 'two');
});

test('the first list is read at once, and further changes while it is read together', async () => {
  const h = boot();
  h.empty = true;
  h.reload.changed();
  assert.equal(h.loads.length, 1, 'nobody waits 300 ms before an empty list');
  h.reload.changed();
  h.reload.changed();
  assert.equal(h.loads.length, 1);
  h.empty = false;
  h.loads[0].resolve();
  await settled();
  h.advance(300);
  assert.equal(h.loads.length, 2);
  h.reload.changed();
  assert.equal(h.loads.length, 2, 'with a list there it waits for the quiet again');
});

test('the wider reason wins in the load that follows', async () => {
  const h = boot();
  h.reload.load();
  h.reload.load({ reason: 'sessions' });
  h.reload.load();
  h.loads[0].resolve();
  await settled();
  assert.deepEqual(h.asked()[1], [false, 'project']);
});

test('a load that fails tells its caller and does not stop the next one', async () => {
  const h = boot();
  const first = h.reload.load();
  const second = h.reload.load();
  h.loads[0].reject(new Error('gone'));
  await assert.rejects(first, /gone/);
  await settled();
  h.loads[1].resolve('fine');
  assert.equal(await second, 'fine');
});

test('a load that never ends holds nobody up for more than 15 s', async () => {
  const h = boot();
  h.reload.load();
  const waited = h.reload.load({ resort: true });
  h.advance(15000);
  const later = h.reload.load();
  assert.deepEqual(h.asked(), [[false, 'project'], [true, 'project']]);
  h.loads[0].resolve();   // it answers after all: the one that runs now stays the one that runs
  await settled();
  h.reload.load();
  assert.equal(h.loads.length, 2);
  h.loads[1].resolve('new');
  assert.deepEqual(await Promise.all([waited, later]), ['new', 'new']);
});

test('changes are collected: 300 ms of quiet, at the latest 2 s after the first', () => {
  const h = boot();
  h.reload.changed('sessions');
  h.advance(299);
  assert.equal(h.loads.length, 0);
  h.advance(1);
  assert.deepEqual(h.asked(), [[false, 'sessions']]);

  const busy = boot();
  for (let i = 0; i < 19; i++) { busy.reload.changed(i === 3 ? 'project' : 'sessions'); busy.advance(100); }
  assert.equal(busy.loads.length, 0);
  busy.reload.changed('sessions');
  busy.advance(100);
  assert.deepEqual(busy.asked(), [[false, 'project']]);
});

test('a change without a reason is a project change', () => {
  const h = boot();
  h.reload.changed();
  h.advance(300);
  assert.deepEqual(h.asked(), [[false, 'project']]);
});

test('while the lists are not on screen a change waits, and one load catches up', () => {
  const h = boot();
  h.visible = false;
  h.reload.changed('sessions');
  h.advance(5000);
  h.reload.changed('sessions');
  h.advance(5000);
  h.reload.resume();
  assert.equal(h.loads.length, 0);
  assert.equal(h.reload.pending(), true);
  h.visible = true;
  h.reload.resume();
  h.reload.resume();
  assert.deepEqual(h.asked(), [[false, 'sessions']]);
  assert.equal(h.reload.pending(), false);
});

test('a load that is asked for takes the waiting change with it', () => {
  const h = boot();
  h.reload.changed('project');
  h.reload.load({ reason: 'sessions' });
  h.advance(5000);
  assert.deepEqual(h.asked(), [[false, 'project']]);
});

test('a track card is built again when something it shows of a session moved', () => {
  const page = load(cut('public/projects-view.js', '/** What a track card is currently showing of its sessions. */', '/**\n * What a session changes besides'), {
    file: 'public/projects-view.js',
    globals: { sessionState: () => '', sessionEventTime: () => 0, sessionTitle: (s) => s.name || s.aiTitle, formatDate: (d) => `minute ${d.getUTCMinutes()}` },
  });
  const session = { sessionId: 's1', aiTitle: 'One', modified: '2026-01-01T00:01:10Z', messageCount: 2 };
  const key = page.cardSessionKey([session]);
  assert.equal(page.cardSessionKey([{ ...session, modified: '2026-01-01T00:01:50Z', slug: 'x' }]), key);
  for (const change of [{ aiTitle: 'Two' }, { messageCount: 3 }, { modified: '2026-01-01T00:02:00Z' }]) {
    assert.notEqual(page.cardSessionKey([{ ...session, ...change }]), key, JSON.stringify(change));
  }
});

test('the hint of an empty project goes with its first session, also when only sessions moved', () => {
  const page = load(cut('public/projects-view.js', 'function applySessionStatus(project) {', '// --- Session hook: keep the project'), {
    file: 'public/projects-view.js',
    globals: {
      projectViewer: { querySelector: (sel) => (sel === '.ws-hint' ? hint : null), querySelectorAll: () => [] },
      updateProjectHeaderStatus() {}, runningTasksFor: () => 0, projectTab: () => 'overview',
    },
  });
  let removed = 0;
  const hint = { remove: () => { removed++; } };
  page.applySessionStatus({ sessions: [], tracks: [] });
  assert.equal(removed, 0);
  page.applySessionStatus({ sessions: [{ sessionId: 's1' }], tracks: [] });
  assert.equal(removed, 1);
});

test('the More menu of an open page is made from the project as last loaded', () => {
  const drawn = { id: 'p1', sessions: [] };
  const more = {};
  const shown = [];
  let loaded = { id: 'p1', sessions: ['new'] };
  load(cut('public/projects-view.js', "projectViewer.querySelector('#ws-more').onclick", "projectViewer.querySelector('#ws-tasks').onclick"), {
    file: 'public/projects-view.js',
    globals: {
      project: drawn, projectViewer: { querySelector: () => more }, findTreeProject: () => loaded,
      showProjectMenu: (project) => shown.push(project),
    },
  });
  more.onclick({});
  loaded = null;   // not in the lists any more
  more.onclick({});
  assert.deepEqual(shown.map((p) => p.sessions), [['new'], []]);
});
