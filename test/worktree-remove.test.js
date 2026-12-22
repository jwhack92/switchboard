'use strict';
// "Remove worktree…" and "Merge into…" in the menu of a worktree in the list of sessions
// (public/worktree-remove.js). What main lets go: git-worktrees.test.js. In the real app,
// with real repositories: scripts/smoke/stop-and-remove.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const { samePathKey } = require('../public/worktree-groups');
const SessionState = require('../public/session-state');

const TREE = '/w/shop-worktrees/fix';
const SEEN = { branch: 'b', head: '1', question: 7 };

/**
 * rests: whether each running session is at an empty prompt. stays: what main says is in the way.
 * during(page): what happens while the question is open. errors: action -> what main answers instead, 'ready' for the look before a stop.
 * onReady(page): what happens during that look. stops: id -> false for one that does not end.
 */
function page({ rests = [], stays = [], agrees = true, folders = [TREE], signals = {}, during = () => {}, onReady = () => {}, errors = {}, stops = {}, branch = 'b' } = {}) {
  const did = [];
  const add = (rest, folder = TREE) => { const id = `s${sessionMap.size}`; sessionMap.set(id, { sessionId: id, projectPath: folder, rest, name: `Task ${sessionMap.size}` }); activePtyIds.add(id); };
  const sessionMap = new Map();
  const activePtyIds = new Set();
  rests.forEach((rest, i) => add(rest, folders[i]));
  const self = { did, add, sessionMap };
  const context = load(fs.readFileSync(path.join(__dirname, '../public/worktree-remove.js'), 'utf8'), {
    file: 'public/worktree-remove.js',
    globals: {
      samePathKey, SessionState, pathBasename: (name) => name.split('/').pop(), sessionMap, activePtyIds, openSessions: new Map([...sessionMap.keys()].map((id) => [id, {}])),
      sessionSignals: new Map(Object.entries(signals)), archiveAsks: (session) => !session.rest, archivedName: (session) => session.name,
      stopSessionPlain: async (id) => { did.push(`stop ${id}`); return stops[id] !== false; }, refreshSidebar() {},
      GitWorktrees: { questionFor: () => 'This folder is deleted.', changed() {} },
      GitLand: { open: (options) => did.push(options) },
      alertDialog: async (text, { title }) => { did.push(`alert ${title}: ${text}`); },
      confirmDialog: async (text, { confirm }) => { did.push(`ask ${confirm}: ${text}`); during(self); return agrees; },
      showStatusNote: ({ text }) => did.push(`note ${text}`),
      window: { api: { gitWorktrees: async (action, project, folder, target, more) => {
        did.push([action, project, folder, target, more]);
        if (more?.seen) onReady(self);
        const error = errors[more?.seen ? 'ready' : action];
        return error ? { ok: false, error } : { ok: true, stays, path: target, ...SEEN, branch };
      } } },
    },
  });
  return Object.assign(self, { remove: context.window.WorktreeRemove.remove, merge: context.window.WorktreeRemove.merge });
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const stopped = ({ did }) => did.filter((one) => String(one).startsWith('stop'));

test('the session that rests in it is named, looked for once more, and stopped only then', async () => {
  const { did, remove } = page({ rests: [true] });
  await remove(TREE);
  assert.deepEqual(plain(did), [
    ['check', null, TREE, TREE, { atRest: ['s0'] }],
    'ask Stop it and remove: “Task 0” runs in it and rests at an empty prompt. It is stopped first.\n\nThis folder is deleted.',
    ['check', null, TREE, TREE, { atRest: ['s0'], seen: SEEN }],
    'stop s0',
    ['remove', null, TREE, TREE, SEEN],
    'note Removed the worktree “fix”. “Task 0” was stopped. The branch “b” stays.',
  ]);
});

test('without a session it is one look, one question and the removal; one on no branch claims none', async () => {
  const { did, remove } = page({ branch: '' });
  await remove(TREE);
  assert.deepEqual(did.map((one) => (Array.isArray(one) ? one[0] : one)), ['check', 'ask Remove: This folder is deleted.', 'remove', 'note Removed the worktree “fix”.']);
});

test('nothing is stopped when it cannot go, or when the question is cancelled', async () => {
  const blocked = page({ rests: [true], stays: ['1 file is not committed: a.js.'] });
  await blocked.remove(TREE);
  assert.deepEqual(blocked.did.slice(1), ['alert “fix” cannot be removed: 1 file is not committed: a.js.']);
  const cancelled = page({ rests: [true], agrees: false });
  await cancelled.remove(TREE);
  assert.equal(cancelled.did.length, 2);
});

test('nothing is stopped when something came in the way since the question', async () => {
  const cases = {
    'a new file': { errors: { ready: '1 file is not tracked by Git: b.js.' } },
    'another session began': { during: (self) => self.add(true) },
    'it works again': { during: ({ sessionMap }) => { sessionMap.get('s0').rest = false; } },
    'it works again after the second look': { onReady: ({ sessionMap }) => { sessionMap.get('s0').rest = false; } },
    'another one began during the second look': { onReady: (self) => self.add(true) },
  };
  for (const [name, options] of Object.entries(cases)) {
    const one = page({ rests: [true], ...options });
    await one.remove(TREE);
    assert.deepEqual(stopped(one), [], name);
    assert.ok(!one.did.some((what) => what[0] === 'remove'), name);
    assert.match(one.did.at(-1), /^alert “fix” was not removed: [^]*(No session was stopped|Nothing was stopped or removed)\.$/, name);
  }
});

test('one that does not stop ends it: the next is left alone, and what was stopped is told', async () => {
  const one = page({ rests: [true, true, true], folders: [TREE, TREE, TREE], stops: { s1: false } });
  await one.remove(TREE);
  assert.deepEqual(stopped(one), ['stop s0', 'stop s1']);
  assert.equal(one.did.at(-1), 'alert “fix” was not removed: “Task 1” did not stop, so the worktree stays.\n\n“Task 0” was stopped before that. A click in the list starts it again.');
});

test('a removal that fails after the stop says which session was stopped', async () => {
  const { did, remove } = page({ rests: [true, true], folders: [TREE, TREE], errors: { remove: 'A program may be using it.' } });
  await remove(TREE);
  assert.equal(did.at(-1), 'alert “fix” was not removed: A program may be using it.\n\n“Task 0” and “Task 1” were stopped before that. A click in the list starts them again.');
});

test('with one in the way none is offered to be stopped, and each that is says why', async () => {
  const running = { live: true, busy: true };
  const works = page({ rests: [true, false, false, false], folders: [TREE, TREE, TREE, TREE], stays: ['4 sessions are running in it.'], signals: { s1: running, s2: { live: true, needsYou: true }, s3: { live: true, isTerminal: true } } });
  await works.remove(TREE);
  assert.deepEqual(plain(works.did[0].at(-1)), { atRest: [] });
  assert.equal(works.did.at(-1), 'alert “fix” cannot be removed: 4 sessions are running in it.\n\n“Task 1” is working. Wait for it, or stop it.\n\n“Task 2” asks you something. Answer it, or stop it.\n\n“Task 3” is a terminal. Close it first.');
  const waits = page({ rests: [true], stays: ['A session is running in it.'], signals: { s0: { live: true, limit: { untilMs: 1, goOn: true } } } });
  await waits.remove(TREE);
  assert.match(waits.did.at(-1), /goes on by itself/);
  const elsewhere = page({ rests: [true], folders: ['/w/shop'] });
  await elsewhere.remove(TREE);
  assert.deepEqual(stopped(elsewhere), []);
});

test('"Merge into…" offers to remove it afterwards', async () => {
  const { did, merge } = page();
  merge(TREE);
  assert.equal(did[0].place.folder, TREE);
  // Another branch that went along can be in a worktree no session was in: main is asked by way of this one.
  await did[0].remove('/w/shop-worktrees/other');
  assert.deepEqual(did[1].slice(0, 4), ['check', null, TREE, '/w/shop-worktrees/other']);
});
