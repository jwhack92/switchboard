'use strict';
// "Make a pull request…" (pull-make.js), against throwaway repositories, a bare one on
// the disk for origin, and a stand-in for gh. git may use no other way than the disk
// here (GIT_ALLOW_PROTOCOL), so nothing can reach a server.

process.env.GIT_ALLOW_PROTOCOL = 'file';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require('../test-support/patient-git'); // before git.js
const { createPullMake, wordsFor, titleOfBranch } = require('../pull-make');
const { createGh } = require('../gh-run');
const { registerPullMakeIpc } = require('../pull-make-ipc');
const { createPullsMade } = require('../pulls-made');
const { linksOf } = require('../public/pull-requests');
const { ghStandin } = require('../test-support/gh-standin');
const { gitIn, configure, commitAll, commitSame, hashOf, setRef, bareOf, checkoutNew, repoWith } = require('../test-support/git-repo');

const REPO = 'acme/harbor';
const URL_OF = (number) => `https://github.com/${REPO}/pull/${number}`;
const NONE = { has: ['GET'], out: [] };
const MADE = { has: ['POST'], out: { url: URL_OF(42) } };
const FOUND = { has: ['GET'], out: [{ number: 41, url: URL_OF(41), into: 'main', head: 'claude/fix-the-login' }] };

function setUp(t, { branch = 'claude/fix-the-login', url = `https://github.com/${REPO}.git`, files = { 'a.txt': '1\n' } } = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb pull é ')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = repoWith(files, path.join(base, 'repo'));
  const origin = bareOf(repo, path.join(base, 'origin.git'));
  const lines = [];
  const log = { info: (text) => lines.push(text), warn: (text) => lines.push(text) };
  // As after "remote add", "fetch", "remote set-head" and "checkout -b": five programs for each test.
  configure(repo, { 'remote.origin.url': url, 'remote.origin.fetch': '+refs/heads/*:refs/remotes/origin/*', [`url.${origin.split(path.sep).join('/')}.insteadOf`]: url });
  setRef(repo, 'refs/remotes/origin/main', hashOf(repo));
  fs.writeFileSync(path.join(repo, '.git/refs/remotes/origin/HEAD'), 'ref: refs/remotes/origin/main\n');
  if (branch) checkoutNew(repo, branch);
  const { gh, says, calls } = ghStandin(path.join(base, 'gh'));
  says([NONE, MADE]);
  const pulls = createPullMake({ log, gh });
  const commit = (name, message, text = name) => { fs.writeFileSync(path.join(repo, name), text); return commitAll(repo, message); };
  const hook = (script) => { const file = path.join(repo, '.git/hooks/pre-push'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 }); };
  const there = (name = 'claude/fix-the-login') => { try { return hashOf(origin, `refs/heads/${name}`); } catch { return ''; } };
  const makeAll = async (more, options, seen) => { seen ||= await pulls.look(repo); assert.equal(seen.stops, ''); return pulls.make(repo, { ...seen, draft: false, ...more }, options); };
  return { base, repo, origin, pulls, commit, hook, there, says, calls, makeAll, lines, log, gh };
}

test('the title and the text come from the commits, and the template stands below', () => {
  assert.equal(titleOfBranch('claude/fix-the_login'), 'Fix the login');
  assert.deepEqual(wordsFor('x', [{ subject: 'Fix it', body: 'Because.' }], 1, ''), { title: 'Fix it', body: 'Because.' });
  assert.deepEqual(wordsFor('a/two-things', [{ subject: 'B', body: 'b' }, { subject: 'A', body: '' }], 2, '## What\n'), { title: 'Two things', body: '- A\n- B\n\n## What' });
  assert.match(wordsFor('x', [{ subject: 'B', body: '' }], 3, '').body, /^- 2 older commits\n- B$/);
  const long = wordsFor('x', [{ subject: 'w'.repeat(300), body: 'more' }], 1, '');
  assert.equal(long.title.length, 256);
  assert.equal(long.title.replace('…', '') + long.body.split('\n')[0].replace('…', ''), 'w'.repeat(300), 'nothing is lost');
});

test('it applies to a branch with commits of its own and a remote on GitHub, and nobody is asked for that', async (t) => {
  const { repo, pulls, commit, calls } = setUp(t);
  assert.equal((await pulls.facts(repo)).applies, false, 'no commit yet');
  commit('b.txt', 'Add b');
  const facts = await pulls.facts(repo);
  assert.deepEqual([facts.applies, facts.repo, facts.commitCount, facts.made], [true, REPO, 1, null]);
  gitIn(repo, 'checkout', '-q', 'main');
  commit('c.txt', 'On main');
  assert.equal((await pulls.facts(repo)).applies, false, 'the main branch');
  gitIn(repo, 'checkout', '-q', '--detach');
  assert.equal((await pulls.facts(repo)).applies, false, 'no branch');
  assert.equal(calls().length, 0);
});

test('the button says whether something is pushed, and the pull request is of the sessions that run there, else of the last one', () => {
  const page = require('../public/pull-make');
  assert.equal(page.goText({ push: { kind: 'more' } }, true), 'Push and make the draft');
  assert.equal(page.goText({ push: { kind: 'none' } }, false), 'Make the pull request');
  assert.match(page.pushText({ branch: 'x', repo: REPO, push: { kind: 'more', count: 1 } }), /^1 commit of “x” is not on GitHub yet\. It is pushed to acme\/harbor first/);
  globalThis.GitLand = { sessionsIn: (_folder, all) => all };
  const all = ['a', 'b', 'c'].map((sessionId) => ({ sessionId }));
  assert.deepEqual(page.sessionsOf('/w', all, ({ sessionId }) => sessionId !== 'b'), ['a', 'c']);
  assert.deepEqual(page.sessionsOf('/w', all, () => false), ['a']);
  delete globalThis.GitLand;
});

test('a remote on another host, none, or one that pushes elsewhere says why not', async (t) => {
  const { repo, pulls, commit } = setUp(t);
  commit('b.txt', 'Add b');
  configure(repo, { 'remote.origin.pushurl': 'https://github.com/other/harbor.git' });
  assert.match((await pulls.look(repo)).why, /pushed to another place/);
  gitIn(repo, 'config', '--unset', 'remote.origin.pushurl');
  gitIn(repo, 'config', 'remote.origin.url', 'https://me:word@example.com/acme/harbor.git');
  const { why } = await pulls.look(repo);
  assert.equal(why, 'The remote “origin” is not on github.com.');
  gitIn(repo, 'remote', 'remove', 'origin');
  assert.match((await pulls.look(repo)).why, /no remote/);
});

test('the look says what goes and what is pushed, and changes nothing', async (t) => {
  const { repo, pulls, commit, there, calls } = setUp(t, { files: { 'a.txt': '1\n', '.github/PULL_REQUEST_TEMPLATE.md': '## Why\n', 'docs/pull_request_template.md': 'not this one\n' } });
  commit('b.txt', 'Add b\n\nIt was missing.');
  fs.writeFileSync(path.join(repo, 'open.txt'), 'x');
  const seen = await pulls.look(repo);
  assert.deepEqual([seen.into, seen.repo, seen.push.kind, seen.commitCount, seen.commits[0].subject, seen.stops], ['main', REPO, 'new', 1, 'Add b', '']);
  assert.deepEqual([seen.title, seen.body], ['Add b', 'It was missing.\n\n## Why']);
  assert.match(seen.notes.join(), /1 file is not committed, and does not go along/);
  assert.equal(there(), '', 'nothing was pushed');
  assert.deepEqual(calls().map(({ args }) => args.includes('POST')), [false]);
  assert.ok(calls()[0].args.includes(`head=acme:claude/fix-the-login`));
  await assert.rejects(pulls.look(repo, { into: 'gone' }), { stale: true });
});

test('the branch is pushed and the pull request made with title and text by stdin', async (t) => {
  const { repo, commit, there, calls, makeAll } = setUp(t);
  const head = commit('b.txt', 'Add b');
  gitIn(repo, 'tag', '-a', '-m', 'one', 'v1');
  configure(repo, { 'push.followTags': 'true' });
  const answer = await makeAll({ title: ' "Add" $(b)\n now ', body: '--draft\n`x`', draft: true });
  assert.deepEqual([answer.pushed, answer.pull], [true, { number: 42, url: URL_OF(42) }]);
  assert.equal(there(), head);
  assert.equal(gitIn(repo, 'ls-remote', '--tags', 'origin'), '', 'no tag went along');
  assert.equal(gitIn(repo, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'origin/claude/fix-the-login');
  const post = calls().at(-1);
  assert.deepEqual(JSON.parse(post.input), { title: '"Add" $(b) now', body: '--draft\n`x`', head: 'claude/fix-the-login', base: 'main', draft: true });
  assert.ok(!post.args.some((arg) => /Add|draft/.test(arg)));
  assert.notEqual(post.cwd, repo);
});

test('a branch that is there is not pushed, and one with more commits only adds them', async (t) => {
  const { repo, pulls, commit, hook, there, makeAll } = setUp(t);
  commit('b.txt', 'Add b');
  gitIn(repo, 'push', '-q', 'origin', 'HEAD');
  hook('exit 1'); // would refuse
  const seen = await pulls.look(repo);
  assert.equal(seen.push.kind, 'none');
  assert.deepEqual([(await makeAll({}, {}, seen)).pushed], [false]);
  hook('exit 0');
  const head = commit('c.txt', 'Add c');
  const more = await pulls.look(repo);
  assert.deepEqual(more.push, { kind: 'more', count: 1 });
  assert.equal((await makeAll({}, {}, more)).pushed, true);
  assert.equal(there(), head);
});

test('a branch that has other commits at origin is never written over', async (t) => {
  const { repo, origin, pulls, commit, there } = setUp(t);
  commit('b.txt', 'Add b');
  gitIn(repo, 'push', '-q', 'origin', 'HEAD');
  const was = there();
  gitIn(repo, 'commit', '-q', '--amend', '-m', 'Add b again');
  const seen = await pulls.look(repo);
  assert.match(seen.stops, /has commits that are not in this folder/);
  const { pushed, pull, failed } = await pulls.make(repo, { ...seen, draft: false });
  assert.deepEqual([pushed, pull], [false, null]);
  assert.match(failed.why, /^Nothing was pushed, and no pull request was made\. /);
  assert.equal(there(), was);
  commitSame(origin, 'Theirs', { branch: 'claude/fix-the-login' }); // one that this computer does not have
  assert.match((await pulls.look(repo)).stops, /has commits that are not in this folder/);
});

test('all commits are counted, also those that are not read', async (t) => {
  const { repo, pulls } = setUp(t);
  for (let i = 0; i < 201; i += 1) commitSame(repo, `No ${i}`);
  const { commitCount, commits, body } = await pulls.look(repo);
  assert.deepEqual([commitCount, commits.length], [201, 50]);
  assert.match(body, /^- 1 older commit\n- No 1\n/);
  commitSame(repo, `Long\n\n${'x'.repeat(5_000_000)}`); // more than is read of the texts
  assert.equal((await pulls.look(repo)).commitCount, 202);
});

test('each failure says what was done before it', async (t) => {
  const { commit, hook, there, says, makeAll, repo, pulls } = setUp(t);
  const head = commit('b.txt', 'Add b');
  hook('echo "tests: 1 failed"; exit 1');
  const refused = await makeAll();
  assert.match(refused.failed.why, /^Nothing was pushed, and no pull request was made\. This is what Git and the hooks said:$/);
  assert.match(refused.failed.output, /tests: 1 failed/);
  assert.equal(there(), '');

  hook('exit 0');
  says([NONE, { has: ['POST'], code: 1, err: 'gh: Validation Failed (HTTP 422)\nDraft pull requests are not supported' }]);
  const pushedOnly = await makeAll();
  assert.deepEqual([pushedOnly.pushed, pushedOnly.pull], [true, null]);
  assert.equal(pushedOnly.failed.why, '“claude/fix-the-login” was pushed, but no pull request was made. GitHub said:');
  assert.match(pushedOnly.failed.output, /not supported/);
  assert.equal(there(), head);

  says([NONE, { has: ['POST'], code: 4 }]);
  assert.match((await makeAll()).failed.why, /^Nothing had to be pushed, but no pull request was made\. gh is not signed in\. Run “gh auth login”/);
  const seen = await pulls.look(repo);
  says([{ has: ['GET'], code: 1, err: 'connection reset' }, { has: ['POST'], code: 1, err: 'connection reset' }]);
  assert.match((await pulls.make(repo, { ...seen, draft: false })).failed.why, /it is not known whether the pull request was made\. Look at GitHub/);
});

test('one that is there already is found: at the look, and when the answer to making it was lost', async (t) => {
  const { repo, pulls, commit, says, there } = setUp(t);
  commit('b.txt', 'Add b');
  const seen = await pulls.look(repo);
  says([FOUND, { has: ['POST'], code: 1, err: 'EOF' }]);
  assert.deepEqual((await pulls.look(repo)).existing, { number: 41, url: URL_OF(41), into: 'main' });
  assert.equal(there(), '');
  assert.equal((await pulls.make(repo, { ...seen, draft: false })).pull.number, 41);
});

test('commits that came after the look stop it, and so does another branch', async (t) => {
  const { repo, pulls, commit, there } = setUp(t);
  commit('b.txt', 'Add b');
  const seen = { ...await pulls.look(repo), draft: false };
  commit('c.txt', 'Add c');
  await assert.rejects(pulls.make(repo, seen), { stale: true, message: /other commits by now\. Nothing was pushed or made/ });
  gitIn(repo, 'checkout', '-q', '-b', 'other');
  await assert.rejects(pulls.make(repo, seen), { stale: true });
  await assert.rejects(pulls.make(repo, { ...seen, title: '  ' }), /needs a title/);
  assert.equal(there(), '');
});

test('Stop ends the push, and nothing is made', async (t) => {
  const { base, repo, commit, hook, there, makeAll, calls, pulls } = setUp(t);
  commit('b.txt', 'Add b');
  const mark = path.join(base, 'hook runs');
  hook(`touch '${mark.split(path.sep).join('/')}'; sleep 60`);
  const making = makeAll({}, { by: 7 });
  while (!fs.existsSync(mark)) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(pulls.running(), [{ label: 'Pull request for claude/fix-the-login', projectPath: repo }]);
  pulls.stop(8); // another window
  pulls.stop(7);
  const { pushed, failed } = await making;
  assert.equal(pushed, false);
  assert.match(failed.why, /^Nothing was pushed, and no pull request was made\. It was stopped\.$/);
  assert.equal(there(), '');
  assert.ok(!calls().some(({ args }) => args.includes('POST')));
  assert.deepEqual(pulls.running(), []);
  // main.js asks for it before a quit.
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8'), /tasks: \(\) => \[[^\]]*\.\.\.pullMake\.running\(\)/);
});

test('without gh, without a sign-in and without origin the look says what to do, and the log has no names', async (t) => {
  const { repo, origin, pulls, commit, says, log, lines } = setUp(t);
  commit('b.txt', 'Add b');
  await assert.rejects(createPullMake({ log, gh: createGh({ find: () => null }) }).look(repo), /was not found on this computer\. Install it/);
  says([{ has: ['GET'], code: 4 }]);
  await assert.rejects(pulls.look(repo), /not signed in\. Run “gh auth login”/);
  says([NONE]);
  fs.renameSync(origin, `${origin}.away`);
  await assert.rejects(pulls.look(repo), (err) => /could not be read/.test(err.message) && err.output.length > 0);
  assert.doesNotMatch(lines.join('\n'), /harbor|sb pull/);
});

test('the sessions have it at once, between those of their transcripts, and after a restart', () => {
  const kept = JSON.stringify([URL_OF(1), URL_OF(2)]);
  let saved = null;
  const start = () => createPullsMade({ load: () => saved, save: (list) => { saved = JSON.parse(JSON.stringify(list)); }, log: {} });
  const made = start();
  assert.equal(made.within('a', kept), kept);
  assert.equal(made.within('a', undefined), null);
  assert.equal(made.add({ url: URL_OF(3), repo: REPO, branch: 'x' }, ['a', 'b'], (id) => (id === 'a' ? kept : null)), true);
  assert.equal(made.add({ url: URL_OF(3), repo: REPO, branch: 'x' }, ['a']), false, 'known');
  const numbers = (one, id, text) => linksOf(one.within(id, text)).map(({ number }) => number);
  const again = start();
  assert.deepEqual(numbers(again, 'a', kept), [3, 2, 1]);
  assert.deepEqual(numbers(again, 'b', null), [3]);
  assert.deepEqual(numbers(again, 'a', JSON.stringify([URL_OF(1), URL_OF(2), URL_OF(9)])), [9, 3, 2, 1], 'a newer one of the transcript is newer');
  assert.deepEqual(numbers(again, 'a', JSON.stringify([URL_OF(1), URL_OF(2), URL_OF(3)])), [3, 2, 1], 'once');
  assert.deepEqual(again.among('a', linksOf(kept)).map(({ number }) => number), [3, 2, 1]);
  assert.equal(again.ofBranch('Acme/Harbor', 'x'), URL_OF(3));
});

test('main looks the folder up, keeps the pull request for known sessions and tells the other windows', async () => {
  const handlers = {}, asked = [], added = [], told = [];
  let changes = 0;
  registerPullMakeIpc({
    ipcMain: { handle: (name, f) => { handlers[name] = f; } }, log: { info() {} },
    projects: { attachedFolder: () => ({ path: '/w/project' }) },
    cachedFolder: (id) => ({ a: '/w/a', share: '//host/x' })[id], liveFolder: () => null, isSession: (id) => id === 'a' || id === 'b',
    made: { ofBranch: () => null, add: (pull, ids) => { added.push([pull, ids]); return true; } }, keptOf: () => null,
    changed: () => { changes += 1; }, told: (_event, folder) => told.push(folder),
    create: () => ({ running: () => [], facts: async (folder) => { asked.push(folder); return { applies: true }; },
      make: async () => ({ pushed: true, pull: { url: URL_OF(5), number: 5 }, repo: REPO, branch: 'x' }) }),
    createLog: () => ({ read: async () => { throw new Error('no'); } }),
  });
  const event = { sender: { id: 1 } };
  assert.equal((await handlers['pull-make'](event, 'facts', { session: 'a' })).applies, true);
  await handlers['pull-make'](event, 'facts', { projectId: 'p', folderPath: '/w/project' });
  assert.deepEqual(asked, ['/w/a', '/w/project']);
  assert.equal((await handlers['pull-make'](event, 'facts', { session: 'share' })).ok, false, 'a share that only a transcript names');
  assert.equal((await handlers['pull-make'](event, 'toString', { session: 'a' })).error, 'Unknown action');
  await handlers['pull-make'](event, 'make', { session: 'a' }, { sessions: ['b', 'nobody', 3] });
  assert.deepEqual(added, [[{ url: URL_OF(5), repo: REPO, branch: 'x' }, ['a', 'b']]]);
  assert.deepEqual([changes, told], [1, ['/w/a']]);
  assert.deepEqual(await handlers['pull-log'](event, 'x'), { ok: false, error: 'no', output: '', stale: false });
});
