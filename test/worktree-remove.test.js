'use strict';
// "Remove worktree…" and "Merge into…" in the menu of a worktree in the list of sessions
// (public/worktree-remove.js). What main lets go: git-worktrees.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const { samePathKey } = require('../public/worktree-groups');

const TREE = '/w/shop-worktrees/fix';

/** rests: whether each running session is at an empty prompt. stays: what main says is in the way. */
function page({ rests = [], stays = [], agrees = true, folders = [TREE] } = {}) {
  const did = [];
  const sessions = rests.map((rest, i) => ({ sessionId: `s${i}`, projectPath: folders[i] || TREE, rest }));
  const context = load(fs.readFileSync(path.join(__dirname, '../public/worktree-remove.js'), 'utf8'), {
    file: 'public/worktree-remove.js',
    globals: {
      samePathKey, pathBasename: (name) => name.split('/').pop(),
      sessionMap: new Map(sessions.map((one) => [one.sessionId, one])), activePtyIds: new Set(sessions.map((one) => one.sessionId)),
      archiveAsks: (session) => !session.rest,
      stopSessionPlain: async (id) => { did.push(`stop ${id}`); return true; }, refreshSidebar() {},
      GitWorktrees: { questionFor: () => 'This folder is deleted.', changed() {} },
      GitLand: { open: (options) => did.push(options) },
      alertDialog: async (text, { title }) => { did.push(`alert ${title}: ${text}`); },
      confirmDialog: async (text) => { did.push(`ask ${text}`); return agrees; },
      showStatusNote: ({ text }) => did.push(`note ${text}`),
      window: { api: { gitWorktrees: async (action, project, folder, target, more) => { did.push([action, project, folder, target, more]); return { ok: true, stays, path: target, branch: 'b', head: '1', question: 7 }; } } },
    },
  });
  return { did, remove: context.window.WorktreeRemove.remove, merge: context.window.WorktreeRemove.merge };
}
const plain = (value) => JSON.parse(JSON.stringify(value));

test('a worktree is removed after one question, and the session that rests in it is stopped then', async () => {
  const { did, remove } = page({ rests: [true] });
  await remove(TREE);
  assert.deepEqual(plain(did), [
    ['check', null, TREE, TREE, { atRest: 1 }],
    'ask This folder is deleted.\n\nThe session in it rests. It is stopped first, and its conversation stays.',
    'stop s0',
    ['remove', null, TREE, TREE, { branch: 'b', head: '1', question: 7 }],
    'note Removed the worktree “fix”. Its branch and its conversations stay.',
  ]);
});

test('nothing is stopped when it cannot go, or when the question is cancelled', async () => {
  const blocked = page({ rests: [true], stays: ['1 file is not committed: a.js.'] });
  await blocked.remove(TREE);
  assert.deepEqual(blocked.did.slice(1), ['alert “fix” cannot be removed: 1 file is not committed: a.js.']);
  const cancelled = page({ rests: [true], agrees: false });
  await cancelled.remove(TREE);
  assert.equal(cancelled.did.length, 2);
});

test('with one at work in it none is offered to be stopped, and one in another folder is left alone', async () => {
  const works = page({ rests: [true, false], stays: ['2 sessions are running in it.'] });
  await works.remove(TREE);
  assert.deepEqual(plain(works.did[0].at(-1)), { atRest: 0 });
  const elsewhere = page({ rests: [true], folders: ['/w/shop'] });
  await elsewhere.remove(TREE);
  assert.ok(!elsewhere.did.some((one) => String(one).startsWith('stop')));
});

test('"Merge into…" offers to remove it afterwards', async () => {
  const { did, merge } = page();
  merge(TREE);
  assert.equal(did[0].place.folder, TREE);
  // Another branch that went along can be in a worktree no session was in: main is asked by way of this one.
  await did[0].remove('/w/shop-worktrees/other');
  assert.deepEqual(did[1].slice(0, 4), ['check', null, TREE, '/w/shop-worktrees/other']);
});
