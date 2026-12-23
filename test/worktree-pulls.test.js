'use strict';
// Which pull request a worktree has (worktree-pulls.js), and what its row says of it
// (public/worktree-pulls.js). git is a stand-in, and nobody asks GitHub.

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const { createWorktreePulls } = require('../worktree-pulls');
const { labelOf, titleOf } = require('../public/worktree-pulls');
const { wordsOf } = require('../public/pull-checks');
const { standOf, argsFor, askable } = require('../pull-checks-read');

const at = (...names) => path.join(os.tmpdir(), 'switchboard-no-such', ...names);
const url = (n, repo = 'acme/boats') => `https://github.com/${repo}/pull/${n}`;
const [ONE, TWO] = ['a'.repeat(40), 'b'.repeat(40)];
const entry = (name, branch, head = ONE, main = false) => ({ path: at(name), branch, head, main });
const REMOTES = 'origin\tgit@github.com:Acme/boats.git (fetch)\norigin\tgit@github.com:Acme/boats.git (push)\n';

async function of(entries, { seen = [], made = [], sessions = [], remotes = REMOTES } = {}) {
  const asked = [];
  const pulls = createWorktreePulls({ git: { read: async (args) => { asked.push(args); return { stdout: remotes }; } }, seen: () => seen, made: () => made, sessions: () => sessions });
  const answer = await pulls.of(at('boats'), entries);
  return { asked, of: (name) => answer[at(name)] };
}
const pull = (n, more) => ({ url: url(n), state: 'open', head: ONE, branch: 'fix', owner: 'acme', ...more });

test('a pull request belongs to the worktree of its branch, also when no session is left', async () => {
  const found = await of([entry('boats', 'main', TWO, true), entry('fix', 'fix'), entry('other', 'other')], { seen: [pull(4)] });
  assert.deepEqual(found.of('fix'), { url: url(4), by: 'branch', moved: false });
  assert.deepEqual([found.of('boats'), found.of('other')], [undefined, undefined]);
  const made = await of([entry('fix', 'fix')], { made: [{ url: url(5), branch: 'fix' }] });
  assert.deepEqual(made.of('fix'), { url: url(5), by: 'branch', moved: false }, 'made in the app, and never looked at');
});

test('an open one goes before a newer one that is closed, then the newest counts', async () => {
  const first = async (...seen) => (await of([entry('fix', 'fix')], { seen })).of('fix').url;
  assert.equal(await first(pull(4), pull(9, { state: 'closed' }), pull(6, { state: 'draft' })), url(6));
  assert.equal(await first(pull(4, { state: 'merged' }), pull(9, { state: 'closed' })), url(9));
});

test('the same name of a branch elsewhere is another branch', async () => {
  const none = async (...seen) => assert.equal((await of([entry('fix', 'fix')], { seen })).of('fix'), undefined);
  await none(pull(4, { url: url(4, 'acme/cars') }));
  await none(pull(4, { owner: 'stranger' }));
});

test('from a fork into the repository it came from: the session in the folder says so', async () => {
  const seen = [pull(7, { url: url(7, 'upstream/boats') })];
  assert.equal((await of([entry('fix', 'fix')], { seen })).of('fix'), undefined);
  const sessions = [{ folder: at('fix', 'src'), urls: [url(7, 'upstream/boats')] }];
  assert.equal((await of([entry('fix', 'fix')], { seen, sessions })).of('fix').by, 'branch');
  const unnamed = [pull(8, { owner: 'me' })]; // pushed to an address, and not to a remote
  assert.equal((await of([entry('fix', 'fix')], { seen: unnamed, sessions: [{ folder: at('fix'), urls: [url(8)] }] })).of('fix').url, url(8));
  const both = `${REMOTES}upstream\thttps://github.com/upstream/boats (fetch)\n`;
  assert.equal((await of([entry('fix', 'fix')], { seen, remotes: both })).of('fix').url, url(7, 'upstream/boats'));
});

test('without a known branch the one that a session in the folder opened is told, as such, and never in the main folder', async () => {
  const sessions = [{ folder: at('boats'), urls: [url(1)] }, { folder: at('boats', 'trees', 'fix'), urls: [url(3), url(2)] }];
  const found = await of([entry('boats', 'main', ONE, true), { ...entry('x', 'fix'), path: at('boats', 'trees', 'fix') }], { sessions });
  assert.equal(found.of('boats'), undefined);
  assert.deepEqual(found.of(path.join('boats', 'trees', 'fix')), { url: url(3), by: 'folder', moved: false });
  // It is known to be of another branch.
  assert.equal((await of([entry('fix', 'fix')], { sessions: [{ folder: at('fix'), urls: [url(3)] }], seen: [pull(3, { branch: 'old' })] })).of('fix'), undefined);
});

test('one that was seen before the app kept the branch is known by its last commit', async () => {
  const seen = [pull(4, { branch: undefined, owner: undefined, state: 'merged' })];
  assert.equal((await of([entry('fix', 'fix')], { seen })).of('fix').by, 'branch');
  assert.equal((await of([entry('fix', 'fix', TWO)], { seen })).of('fix'), undefined);
});

test('git is asked once, and not at all when no pull request is known', async () => {
  assert.equal((await of([entry('fix', 'fix')])).asked.length, 0);
  assert.deepEqual((await of([entry('fix', 'fix'), entry('b', 'b')], { seen: [pull(4)] })).asked, [['remote', '-v']]);
});

test('commits that came after it are said where it is over, and in the title of any', async () => {
  const found = (await of([entry('fix', 'fix', TWO)], { seen: [pull(4, { state: 'merged' })] })).of('fix');
  assert.equal(found.moved, true);
  const link = askable(url(4));
  const stand = { state: 'merged', checks: 'passed', failed: [], more: 0, changes: false, comments: 0 };
  assert.equal(labelOf(link, found, stand, wordsOf), '#4 merged, other commits here since');
  assert.equal(labelOf(link, found, { ...stand, state: 'open' }, wordsOf), '#4 open, checks passed');
  assert.match(titleOf(link, found, { ...stand, state: 'open' }, wordsOf), /^Open pull request #4 of acme\/boats in the browser: open, checks passed\. The last commit here is another one/);
  assert.equal(labelOf(link, found, null), '#4', 'the switch is off');
  assert.match(titleOf(link, { by: 'folder' }, null), /A session in this folder opened it/);
});

test('the branch comes with the question that is asked anyway, and only a plain name is kept', () => {
  assert.match(argsFor(askable(url(4))).join(' '), /headRefName,headRepositoryOwner/);
  const answer = (more) => standOf(JSON.stringify({ state: 'OPEN', ...more }));
  assert.deepEqual([answer({ branch: 'fix/größe', owner: 'acme' })].map(({ branch, owner }) => [branch, owner]), [['fix/größe', 'acme']]);
  for (const branch of [null, 7, 'a b', 'a\nb', 'x'.repeat(300)]) assert.equal(answer({ branch }).branch, '');
});
