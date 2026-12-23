'use strict';
// A session that was used: main says only that, and the lists of a window become what main would have
// sent (public/session-activity.js). So the lists here are compared with those of main's own code.

const test = require('node:test');
const assert = require('node:assert/strict');

const { create, READ_AGAIN_MS } = require('../public/session-activity');
const { newestFirst, timeOf } = require('../newest-first');
const { createRandom } = require('../scripts/random-user/steps');

const at = (minute) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

/** The order main gives them (session-cache.js, projects.js). */
function foldersOf(sessions) {
  const byPath = new Map([['/empty', { projectPath: '/empty', sessions: [] }]]);
  for (const session of sessions) {
    if (!byPath.has(session.projectPath)) byPath.set(session.projectPath, { projectPath: session.projectPath, sessions: [] });
    byPath.get(session.projectPath).sessions.push(session);
  }
  for (const folder of byPath.values()) newestFirst(folder.sessions);
  return [...byPath.values()].sort((a, b) => (a.sessions.length === 0) - (b.sessions.length === 0) || timeOf(b.sessions[0]) - timeOf(a.sessions[0]));
}
function treeOf(sessions) {
  const projects = ['p0', 'p1', 'p2'].map((id, i) => {
    const mine = sessions.filter((s) => s.project === id);
    const node = { id, status: i === 2 ? 'archived' : 'active', modified: at(-50 - i), sessions: newestFirst(mine.filter((s) => !s.track)), tracks: [{ sessions: newestFirst(mine.filter((s) => s.track)) }] };
    node.lastActivity = mine.map((s) => s.modified).sort().at(-1) || null;
    return node;
  });
  const key = (p) => (p.status === 'active' ? p.lastActivity || p.modified : p.modified);
  return { projects: projects.sort((a, b) => (a.status !== b.status ? (a.status === 'active' ? -1 : 1) : new Date(key(b)) - new Date(key(a)))) };
}
const shape = ({ folders, trees }) => ({
  folders: folders.map((list) => list.map((f) => [f.projectPath, f.sessions.map((s) => [s.sessionId, s.modified, s.messageCount])])),
  trees: trees.map((tree) => tree.projects.map((p) => [p.id, p.lastActivity, p.sessions.map((s) => s.sessionId), p.tracks[0].sessions.map((s) => s.sessionId)])),
});
const listsOf = (sessions) => {
  const shown = sessions.filter((s) => !s.archived);
  return { folders: [foldersOf(shown), foldersOf(sessions)], trees: [treeOf(shown), treeOf(sessions)] };
};

function boot(sessions) {
  const h = { ms: 0, lists: listsOf(sessions), sessions: new Map(sessions.map((s) => [s.sessionId, s])) };
  h.activity = create({ sessions: h.sessions, lists: () => h.lists, now: () => h.ms });
  h.activity.reading();
  h.activity.read();
  return h;
}

test('the lists become the ones main would have sent, whichever sessions were used', () => {
  const random = createRandom(7);
  const pick = (n) => Math.floor(random() * n);
  for (let round = 0; round < 200; round++) {
    const sessions = Array.from({ length: 30 }, (_, i) => ({
      sessionId: `s${i}`, projectPath: `/w/${pick(6)}`, modified: at(i * 3), messageCount: i, archived: pick(5) === 0,
      project: [null, 'p0', 'p1', 'p2'][pick(4)], track: pick(3) === 0,
    }));
    const h = boot(sessions);
    for (let burst = 0; burst < 4; burst++) {
      const used = new Set(Array.from({ length: 1 + pick(5) }, () => pick(30)));
      // No two at the same moment: main leaves their order open. One in three is still older than others.
      const rows = [...used].map((i, n) => ({ sessionId: `s${i}`, modified: at(pick(3) ? 100 + burst * 40 + n : i * 3 + burst + 1), messageCount: 100 + burst }))
        .filter((row) => timeOf(row) >= timeOf(h.sessions.get(row.sessionId)) && !sessions.some((s) => s.modified === row.modified));
      h.activity.note(rows);
      assert.equal(h.activity.apply(), true);
      assert.deepEqual(shape(h.lists), shape(listsOf(sessions)), `round ${round}, burst ${burst}`);
    }
  }
});

const TWO = () => [
  { sessionId: 'a', projectPath: '/w/1', modified: at(1), messageCount: 1 },
  { sessionId: 'b', projectPath: '/w/2', modified: at(2), messageCount: 1 },
];

test('what does not fit changes nothing and says that the lists have to be read', () => {
  for (const wrong of [{ sessionId: 'new', modified: at(9), messageCount: 1 }, { sessionId: 'b', modified: at(1), messageCount: 1 }]) {
    const h = boot(TWO());
    const before = shape(h.lists);
    h.activity.note([{ sessionId: 'a', modified: at(8), messageCount: 2 }, wrong]);
    assert.equal(h.activity.apply(), false);
    assert.deepEqual(shape(h.lists), before);
  }
});

test('the lists are read again after a while, and when the last read had no answer', () => {
  const h = boot(TWO());
  h.ms = READ_AGAIN_MS - 1;
  assert.equal(h.activity.apply(), true);
  h.ms = READ_AGAIN_MS;
  assert.equal(h.activity.apply(), false);
  h.activity.reading();
  assert.equal(h.activity.apply(), false, 'asked for, not here yet');
  h.activity.read();
  assert.equal(h.activity.apply(), true);
});

test('what main said while the lists were on their way is newer than they are', () => {
  const h = boot(TWO());
  h.activity.note([{ sessionId: 'a', modified: at(5), messageCount: 2 }]);
  h.activity.reading();
  h.activity.note([{ sessionId: 'b', modified: at(7), messageCount: 9 }]);
  h.activity.read();
  assert.equal(h.activity.apply(), true);
  assert.deepEqual([h.sessions.get('a').messageCount, h.sessions.get('b').messageCount], [1, 9]);
});
