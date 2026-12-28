'use strict';
// "Make a pull request…" (pull-make.js), against throwaway repositories, a bare one on
// the disk for origin, and stand-ins for gh and for ssh. git may use no other way here
// (GIT_ALLOW_PROTOCOL, GIT_SSH_COMMAND), so nothing can reach a server.

process.env.GIT_ALLOW_PROTOCOL = 'file:ssh';
// "exec", as no shell is between git and the real ssh. One that is there waits for the server when the push is ended.
process.env.GIT_SSH_COMMAND = `exec sh '${require('node:path').join(__dirname, '..', 'test-support', 'ssh-standin.sh').replace(/\\/g, '/')}'`;
process.env.GIT_SSH_VARIANT = 'simple';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require('../test-support/patient-git'); // before git.js
// This one too: `late` names the git commands that get no answer in time. They are not started.
const starter = require('../git-off-main');
const { runGit } = starter;
let late = [];
let broken = []; // and these fail, as every git does with a config that it cannot read
starter.runGit = (file, args, options, done, ...rest) => {
  if (broken.some((arg) => args.includes(arg))) { setImmediate(done, Object.assign(new Error(''), { code: 128 }), '', 'fatal: bad config line 3 in file .git/config'); return () => {}; }
  if (!late.some((verb) => args.includes(verb))) return runGit(file, args, options, done, ...rest);
  setImmediate(done, Object.assign(new Error(''), { code: null, killed: true }), '', '');
  return () => {};
};
const { createPullMake, wordsFor, titleOfBranch } = require('../pull-make');
const { createGh } = require('../gh-run');
const { withoutContent } = require('../log-detail');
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
  // Not in one go: a look that failed can still read in there, and on Windows its folder stays until that is over.
  t.after(() => { late = []; broken = []; return fs.promises.rm(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  const repo = repoWith(files, path.join(base, 'repo'));
  const origin = bareOf(repo, path.join(base, 'acme-harbor.git'));
  const other = bareOf(repo, path.join(base, 'other-harbor.git')); // git@github.com:other/harbor.git
  process.env.SSH_STANDIN_DIR = base.split(path.sep).join('/');
  const lines = [];
  const log = { info: (text) => lines.push(text), warn: (text) => lines.push(text) };
  // As after "remote add", "fetch", "remote set-head" and "checkout -b", without starting them for each test.
  configure(repo, { 'remote.origin.url': url, 'remote.origin.fetch': '+refs/heads/*:refs/remotes/origin/*', 'url.git@github.com:acme/.insteadOf': 'https://github.com/acme/' }); // the last as many have it
  setRef(repo, 'refs/remotes/origin/main', hashOf(repo));
  fs.writeFileSync(path.join(repo, '.git/refs/remotes/origin/HEAD'), 'ref: refs/remotes/origin/main\n');
  if (branch) checkoutNew(repo, branch);
  const { gh, says, calls } = ghStandin(path.join(base, 'gh'));
  says([NONE, MADE]);
  const pulls = createPullMake({ log, gh });
  const commit = (name, message, text = name) => { fs.writeFileSync(path.join(repo, name), text); return commitAll(repo, message); };
  const hook = (script) => { const file = path.join(repo, '.git/hooks/pre-push'); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, `#!/bin/sh\n${script}\n`, { mode: 0o755 }); };
  const there = (name = 'claude/fix-the-login', at = origin) => { try { return hashOf(at, `refs/heads/${name}`); } catch { return ''; } };
  const makeAll = async (more, options, seen) => { seen ||= await pulls.look(repo); assert.equal(seen.stops, ''); return pulls.make(repo, { ...seen, draft: false, ...more }, options); };
  return { base, repo, origin, other, pulls, commit, hook, there, says, calls, makeAll, lines, log, gh };
}

/** Waits for a file that a hook of this push makes. Not longer than the push: when that has failed, the file never comes. */
async function untilThere(file, making) {
  let isOver = false;
  making.catch(() => {}).then(() => { isOver = true; });
  while (!isOver && !fs.existsSync(file)) await new Promise((resolve) => setTimeout(resolve, 20));
  if (isOver) await making; // throws why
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

  // A git without an answer in time says neither that there is nothing open nor that there is no template.
  const openUnknown = 'Git could not say whether files are not committed. Such files do not go along.';
  const templateUnknown = 'Git could not read the template for pull requests, if there is one. It is not in the text.';
  late = ['status', 'cat-file'];
  const unsure = await pulls.look(repo);
  assert.deepEqual([unsure.notes, unsure.body, unsure.stops], [[openUnknown, templateUnknown], 'It was missing.', '']);
  late = ['ls-tree'];
  assert.deepEqual((await pulls.look(repo)).notes, ['1 file is not committed, and does not go along.', templateUnknown]);
  for (const verb of ['rev-parse', 'remote', 'for-each-ref', 'log']) {
    late = [verb];
    await assert.rejects(pulls.look(repo), { timedOut: true }, `${verb}: the window says that it failed`);
  }
});

test('a git that fails is not taken for a folder without a repository, nor for commits that are missing here', async (t) => {
  const { base, repo, pulls, commit } = setUp(t);
  commit('b.txt', 'Add b');
  gitIn(repo, 'push', '-q', path.join(base, 'acme-harbor.git'), 'HEAD');
  commit('c.txt', 'Add c');
  assert.deepEqual((await pulls.look(repo)).push, { kind: 'more', count: 1 });
  for (const arg of ['rev-parse', '--left-right']) {
    broken = [arg];
    await assert.rejects(pulls.look(repo), /bad config line 3/, arg);
  }
  broken = ['remote'];
  await assert.rejects(pulls.facts(repo), /bad config line 3/);
  broken = [];
  fs.mkdirSync(path.join(base, 'none'));
  assert.deepEqual([await pulls.look(path.join(base, 'none')), await pulls.facts(path.join(base, 'none'))], [{ why: 'This folder is in no Git repository.' }, { applies: false }]);
});

test('a tag with the name of the branch is not in the way', async (t) => {
  const { repo, pulls, commit } = setUp(t);
  const head = commit('b.txt', 'Add b');
  gitIn(repo, 'tag', 'claude/fix-the-login', 'HEAD~1');
  const seen = await pulls.look(repo);
  assert.deepEqual([seen.branch, seen.head, seen.commitCount], ['claude/fix-the-login', head, 1]);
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

test('right before the push the folder is asked for once more: when it is another checkout, nothing is pushed or made', async (t) => {
  const { repo, commit, there, calls, pulls } = setUp(t);
  commit('b.txt', 'Add b');
  const seen = await pulls.look(repo);
  let asked = 0;
  const own = async () => { asked += 1; throw new Error('This is another checkout.'); };
  const { failed, pushed, pull } = await pulls.make(repo, { ...seen, draft: false }, { own });
  assert.deepEqual([asked, pushed, pull, failed.why], [1, false, null, 'Nothing was pushed, and no pull request was made. This is another checkout.']);
  assert.equal(there(), '');
  assert.ok(!calls().some(({ args }) => args.includes('POST')));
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
  const again = async (...answers) => { says(answers); return (await pulls.make(repo, { ...seen, draft: false })).failed.why; };
  const reset = (word) => ({ has: [word], code: 1, err: 'connection reset' });
  assert.match(await again({ ...NONE, times: 1 }, reset('GET'), reset('POST')), /it is not known whether the pull request was made\. Look at GitHub/);
  assert.match(await again(NONE, { has: ['POST'], code: 1, err: 'gh: Bad Gateway (HTTP 502)' }), /it is not known whether/, 'GitHub may have made it, and list it later');
  assert.match(await again(NONE, { has: ['POST'], code: 1, err: 'error connecting to api.github.com' }), /but no pull request was made/);
  assert.match(await again(reset('GET'), MADE), /^Nothing was pushed, and no pull request was made\. GitHub could not be asked/);
});

test('nothing goes to another repository than the one that was shown, whatever the config makes of the address', async (t) => {
  const { repo, pulls, commit, there, other, calls } = setUp(t);
  commit('b.txt', 'Add b');
  const seen = { ...await pulls.look(repo), draft: false };
  const nowhere = () => { assert.equal(there() + there(undefined, other), ''); assert.ok(!calls().some(({ args }) => args.includes('POST'))); };
  for (const [key, value] of [['url.git@github.com:other/.pushInsteadOf', 'https://github.com/acme/'], ['url.https://mirror.example/.insteadOf', 'https://github.com/acme/harbor']]) {
    configure(repo, { [key]: value });
    assert.match((await pulls.look(repo)).why, /pushed to another place|not on github\.com/, key);
    await assert.rejects(pulls.make(repo, seen), /pushed to another place|not on github\.com/);
    gitIn(repo, 'config', '--unset', key);
  }
  // Both ways lead to the other one: then that is what the dialog names, and what was seen before does not count.
  configure(repo, { 'url.git@github.com:other/harbor.insteadOf': 'https://github.com/acme/harbor' });
  assert.equal((await pulls.look(repo)).repo, 'other/harbor');
  await assert.rejects(pulls.make(repo, seen), { stale: true });
  gitIn(repo, 'config', '--unset', 'url.git@github.com:other/harbor.insteadOf');
  gitIn(repo, 'config', '--add', 'remote.origin.url', 'https://github.com/other/harbor.git');
  assert.match((await pulls.look(repo)).why, /pushed to another place/, 'a push goes to both');
  gitIn(repo, 'config', '--unset', 'remote.origin.url', 'other');
  nowhere();

  // A session gives origin another address between the look and the button.
  gitIn(repo, 'remote', 'set-url', 'origin', 'git@github.com:other/harbor.git');
  await assert.rejects(pulls.make(repo, seen), { stale: true, message: /“origin” is other\/harbor now, and not acme\/harbor any more\. Nothing was pushed or made/ });
  nowhere();
});

test('origin gets another address while the other side is asked: nothing is pushed', async (t) => {
  const { repo, pulls, commit, there, other, log, gh } = setUp(t);
  commit('b.txt', 'Add b');
  const seen = { ...await pulls.look(repo), draft: false };
  const late = createPullMake({ log, gh: async (...args) => { const answer = await gh(...args); gitIn(repo, 'remote', 'set-url', 'origin', 'git@github.com:other/harbor.git'); return answer; } });
  const { pushed, failed } = await late.make(repo, seen);
  assert.equal(pushed, false);
  assert.match(failed.why, /^Nothing was pushed.*“origin” is other\/harbor now/);
  assert.equal(there() + there(undefined, other), '');
});

test('one that was made since the look is shown, and no second one is made into another branch', async (t) => {
  const { repo, pulls, commit, says, there, calls } = setUp(t);
  commit('b.txt', 'Add b');
  const seen = { ...await pulls.look(repo), draft: false };
  says([{ ...FOUND, out: [{ ...FOUND.out[0], into: 'dev' }] }, MADE]);
  const answer = await pulls.make(repo, seen);
  assert.deepEqual([answer.existing, answer.pushed, answer.pull], [{ number: 41, url: URL_OF(41), into: 'dev' }, false, null]);
  assert.equal(there(), '');
  assert.ok(!calls().some(({ args }) => args.includes('POST')));
});

test('a push that was stopped when the server had it already is not said to be none', { skip: process.platform !== 'linux' && 'setsid is of Linux' }, async (t) => {
  const { base, repo, origin, commit, there, makeAll, pulls } = setUp(t);
  const head = commit('b.txt', 'Add b');
  const mark = path.join(base, 'server has it');
  fs.writeFileSync(path.join(base, 'slow'), '');
  fs.mkdirSync(path.join(origin, 'hooks'), { recursive: true });
  fs.writeFileSync(path.join(origin, 'hooks', 'pre-receive'), `#!/bin/sh\ntouch '${mark}'\nfor i in $(seq 200); do [ -e '${base}/go' ] && exit 0; sleep 0.1; done\n`, { mode: 0o755 });
  const making = makeAll({}, { by: 7 });
  await untilThere(mark, making);
  pulls.stop(7);
  const { pushed, failed } = await making;
  assert.equal(pushed, false);
  assert.match(failed.why, /^It is not known whether “claude\/fix-the-login” was pushed, and no pull request was made\. It was stopped\.$/);
  fs.writeFileSync(path.join(base, 'go'), '');
  for (let i = 0; i < 200 && !there(); i += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(there(), head, 'which it was');
});

test('one that is there already is found: at the look, and when the answer to making it was lost', async (t) => {
  const { repo, pulls, commit, says, there } = setUp(t);
  commit('b.txt', 'Add b');
  const seen = await pulls.look(repo);
  says([FOUND]);
  assert.deepEqual((await pulls.look(repo)).existing, { number: 41, url: URL_OF(41), into: 'main' });
  assert.equal(there(), '');
  says([{ ...NONE, times: 1 }, FOUND, { has: ['POST'], code: 1, err: 'EOF' }]);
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
  await untilThere(mark, making);
  assert.deepEqual(pulls.running(), [{ label: 'Pull request for claude/fix-the-login', projectPath: repo }]);
  pulls.stop(8); // another window
  pulls.stop(7);
  const { pushed, failed } = await making;
  assert.equal(pushed, false);
  assert.match(failed.why, /^Nothing was pushed, and no pull request was made\. It was stopped\.$/);
  assert.equal(there(), '');
  assert.ok(!calls().some(({ args }) => args.includes('POST')));
  assert.deepEqual(pulls.running(), []);

  // Pressed in the same moment, before anything was looked up; and not that of another branch.
  hook('exit 0');
  const early = pulls.make(repo, { ...await pulls.look(repo), draft: false }, { by: 7 });
  pulls.stop(7, { repo: REPO, branch: 'another' });
  pulls.stop(7, { repo: REPO, branch: 'claude/fix-the-login' });
  assert.match((await early).failed.why, /^Nothing was pushed, and no pull request was made\. It was stopped\.$/);
  assert.equal(there(), '');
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
  // On Windows a git of the look before may still be in there for a moment.
  for (let tries = 50; fs.existsSync(origin); tries--) {
    try { fs.renameSync(origin, `${origin}.away`); } catch (err) { if (!tries) throw err; await new Promise((resolve) => setTimeout(resolve, 100)); }
  }
  await assert.rejects(pulls.look(repo), (err) => /could not be read/.test(err.message) && err.output.length > 0);
  assert.doesNotMatch(lines.join('\n'), /harbor|sb pull/);
});

test('no password of an address is shown or logged, also one with a quotation mark', async (t) => {
  const { base, repo, pulls, commit, lines } = setUp(t);
  commit('b.txt', 'Add b');
  const script = path.join(base, 'ssh-says.sh');
  fs.writeFileSync(script, `echo "fatal: could not read Password for 'https://ghp_SECRET@github.com'" >&2; echo "fatal: unable to access 'https://me:it'sSECRET@github.com/acme/harbor.git/'" >&2; echo "fatal: unable to access 'https://me:a/b@SECRET@github.com/acme/quay.git/'" >&2; exit 128`);
  const was = process.env.GIT_SSH_COMMAND;
  t.after(() => { process.env.GIT_SSH_COMMAND = was; });
  process.env.GIT_SSH_COMMAND = `sh '${script.split(path.sep).join('/')}'`;
  const err = await pulls.look(repo).then(() => null, (one) => one);
  assert.match(err.output, /https:\/\/github\.com\/acme/);
  assert.match(err.output, /https:\/\/github\.com\/acme\/quay/);
  assert.doesNotMatch(err.output + lines.join('\n') + withoutContent("at 'https://me:it'sSECRET@github.com/'"), /SECRET/);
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
  const handlers = {}, asked = [], added = [], told = [], stopped = [];
  let changes = 0;
  registerPullMakeIpc({
    ipcMain: { handle: (name, f) => { handlers[name] = f; } }, log: { info() {} },
    projects: { attachedFolder: () => ({ path: '/w/project' }), ...require('../test-support/held-checkout') },
    cachedFolder: (id) => ({ a: '/w/a', share: '//host/x' })[id], liveFolder: () => null, isSession: (id) => id === 'a' || id === 'b',
    made: { ofBranch: () => null, add: (pull, ids) => { added.push([pull, ids]); return true; } }, keptOf: () => null,
    changed: () => { changes += 1; }, told: (_event, folder) => told.push(folder),
    create: () => ({ running: () => [], stop: (...args) => stopped.push(args), facts: async (folder) => { asked.push(folder); return { applies: true }; },
      make: async () => ({ pushed: true, pull: { url: URL_OF(5), number: 5 }, repo: REPO, branch: 'x' }) }),
    createLog: () => ({ read: async () => { throw new Error('no'); } }),
  });
  const gone = [];
  const event = { sender: { id: 1, once: (name, run) => gone.push([name, run]), removeListener: (name, run) => gone.push(['no more', run]) } };
  assert.equal((await handlers['pull-make'](event, 'facts', { session: 'a' })).applies, true);
  await handlers['pull-make'](event, 'facts', { projectId: 'p', folderPath: '/w/project' });
  assert.deepEqual(asked, ['/w/a', '/w/project']);
  assert.equal((await handlers['pull-make'](event, 'facts', { session: 'share' })).ok, false, 'a share that only a transcript names');
  assert.equal((await handlers['pull-make'](event, 'toString', { session: 'a' })).error, 'Unknown action');
  await handlers['pull-make'](event, 'make', { session: 'a' }, { sessions: ['b', 'nobody', 3] });
  assert.deepEqual(added, [[{ url: URL_OF(5), repo: REPO, branch: 'x' }, ['a', 'b']]]);
  assert.deepEqual([changes, told], [1, ['/w/a']]);
  const [[name, end], [over, same]] = gone;
  assert.deepEqual([name, over, end === same], ['destroyed', 'no more', true]);
  end(); // its window was closed: nobody could stop it or hear how it ends
  await handlers['pull-make'](event, 'stop', { session: 'a' }, { repo: REPO, branch: 'x' });
  assert.deepEqual(stopped, [[1], [1, { repo: REPO, branch: 'x' }]]);
  assert.deepEqual(await handlers['pull-log'](event, 'x'), { ok: false, error: 'no', output: '', stale: false });
});
