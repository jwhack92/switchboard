'use strict';
// pull-make.js: a pull request on GitHub for the branch a folder is on.
//
//   facts(folder)                    whether there is one to make, from this computer alone
//   look(folder, { into })           what would go, what has to be pushed, whether there is one already
//   make(folder, request, { by })    pushes the branch when it must be, then makes it
//   stop(by, { repo, branch }), running()
//
//  - facts() asks nobody. look() asks the remote "origin" for its branches (git
//    ls-remote) and GitHub, through the user's own gh, for a pull request of this
//    branch. Both change nothing.
//  - make() is the user's own order. It pushes one commit, the one the user has
//    seen, to the branch of the same name at "origin": never with force, no tags. The
//    hooks of the repository run as in a terminal.
//  - "origin" has to be the repository the user has seen, by the address git really
//    pushes to (pushurl, insteadOf, pushInsteadOf). A session can change it at any
//    time: it is read again right before the push.
//  - Only into the repository "origin" is on, also when that is a fork: gh would
//    choose the one it was forked from, which other people read.
//  - Title and text go to gh by stdin, as JSON. gh runs in the home folder.
//  - Each failure says what was done before it. Where nobody can know (no answer in
//    time), the other side is asked again.

const git = require('./git');
const { NO_TERMINAL, asText: plain } = require('./git-commit');
const { withoutFolders } = require('./log-detail');
const { repoWebUrl } = require('./repo-web-url');
const { askable } = require('./pull-checks-read');
const { createGh } = require('./gh-run');
const { configStamp, configWritten } = require('./git-place');
const { headOf, branchesOf } = require('./git-refs');
const { createCounted } = require('./git-counted');

const PUSH_TIMEOUT_MS = 30 * 60_000; // hooks can run all tests of a project
const NET_TIMEOUT_MS = 30_000;
const MAKE_TIMEOUT_MS = 60_000;
const ORIGIN_KEPT_MS = 10 * 60_000;
const ORIGINS_KEPT = 200;
const COMMITS_TOLD = 50;
const COMMITS_READ = 200;
const TITLE_MAX = 256;   // GitHub's own
const BODY_MAX = 65536;  // too
const TEMPLATE_BYTES = 64 * 1024;
const TEMPLATE = /^(?:\.github\/|docs\/)?pull_request_template(?:\.(?:md|txt))?$/i;

/**
 * What git and gh printed, to be shown: an address in it can hold a password. Also one with a "/" in
 * it, which git takes for a part of the path and does not hide, and a token behind the "?".
 */
const asText = (output) => plain(output).replace(/\b([a-z][a-z0-9+.-]{0,20}:\/\/)(?:[^\s/?#'"<>]+@|[^\s/?#'"<>:]*:[^\s<>]*?@)(?:[^\s/?#'"<>]*@)*/gi, '$1')
  .replace(/\b([a-z][a-z0-9+.-]{0,20}:\/\/[^\s?'"<>]*)\?[^\s'"<>]+/gi, '$1');
/** What git asks the other side with. Nobody can type anything here. */
const netEnv = () => ({ ...NO_TERMINAL, SSH_ASKPASS: process.env.SSH_ASKPASS || 'false' });
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const sentence = (text) => (/[.!?:]$/.test(text) ? text : `${text}.`);
const isSame = (one, other) => one.toLowerCase() === other.toLowerCase(); // names of repositories
const stale = (text) => Object.assign(new Error(text), { stale: true });
const ORIGIN = 'refs/remotes/origin/';
const NOT_HERE = /bad object|bad revision|Invalid symmetric difference/i;
// What "git push --progress" says when it sends: from the last one on the other side can have all of it.
const PROGRESS = /^(?:(?:Enumerating|Counting|Compressing|Writing) objects:|Delta compression using|Total \d+ \(delta)/;
const isSent = ({ stderr, stdout }) => /^Total \d+ \(delta/m.test(stderr) && !/^!\t/m.test(stdout); // "!": it was refused

/** "claude/fix-the-login" → "Fix the login" */
function titleOfBranch(branch) {
  const words = branch.split('/').at(-1).replace(/[-_]+/g, ' ').trim() || branch;
  return words[0].toUpperCase() + words.slice(1);
}

/** Title and text out of the commits, the newest first, and the template of the repository. */
function wordsFor(branch, commits, total, template) {
  let title, text;
  if (total === 1) {
    title = commits[0].subject;
    text = commits[0].body;
  } else {
    title = titleOfBranch(branch);
    text = commits.map(({ subject }) => `- ${subject}`).reverse().join('\n');
    if (total > commits.length) text = `- ${count(total - commits.length, 'older commit', 'older commits')}\n${text}`;
  }
  const letters = [...title];
  if (letters.length > TITLE_MAX) {
    title = `${letters.slice(0, TITLE_MAX - 1).join('')}…`;
    text = `…${letters.slice(TITLE_MAX - 1).join('')}\n\n${text}`;
  }
  return { title, body: [text.trim(), template.trim()].filter(Boolean).join('\n\n').slice(0, BODY_MAX) };
}

/** madeFor(repo, branch): the address of the one that was made here, or null. */
function createPullMake({ log, gh = createGh(), madeFor = () => null }) {
  const read = async (args, cwd, more) => (await git.read(args, cwd, more)).stdout;
  const linesOf = (text) => text.split(/\r?\n/).filter(Boolean);

  // --- What this computer knows ---

  /** { repo: "owner/name" } on github.com, or { why }. The addresses as git uses them. They can hold a password and go nowhere. */
  async function repositoryOf(folder) {
    const ways = linesOf(await read(['remote', '-v'], folder)).map((line) => /^origin\t(.*) \((fetch|push)\)(?: \[[^\]]*\])?$/.exec(line)).filter(Boolean);
    if (!ways.length) return { why: 'This repository has no remote “origin”.' };
    const at = (url) => { const page = repoWebUrl(url); return page?.startsWith('https://github.com/') ? page.slice('https://github.com/'.length) : ''; };
    const repos = ways.map(([, url]) => at(url));
    if (!repos.some(Boolean)) return { why: 'The remote “origin” is not on github.com.' };
    const [repo] = repos;
    if (ways.length !== 2 || !isSame(repos[1], repo)) return { why: 'The remote “origin” is pushed to another place than it is read from. Make the pull request in a terminal, with “gh pr create”.' };
    return { repo };
  }

  /**
   * { branch, head, repo, main, remotes: name → commit, hasUpstream } or { why }. main: what origin/HEAD
   * names, else main or master; '' when origin has none that is known here.
   */
  async function local(folder) {
    const at = await git.folderBranch(folder, { fresh: true });
    if (!at) {
      // Git failed, and that can have another reason: a config it cannot read, or a folder of somebody else.
      const reason = await read(['rev-parse', '--git-dir'], folder).then(() => 'Git could not say which branch this folder is on.', (err) => err.message);
      if (!git.NO_REPOSITORY.test(reason)) throw new Error(reason);
      return { why: 'This folder is in no Git repository.' };
    }
    if (!at.branch) return { why: at.detached ? 'This folder is on no branch. Make a branch in it first.' : 'There is no commit yet.' };
    const { branch } = at;
    const { repo, why } = await repositoryOf(folder);
    if (why) return { why, branch };
    const refs = linesOf(await read(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)%00%(upstream)', `refs/heads/${branch}`, 'refs/remotes/origin'], folder, { maxBytes: 16 * 1024 * 1024 })).map((line) => line.split('\0'));
    const own = refs.find(([ref]) => ref === `refs/heads/${branch}`);
    if (!own) return { why: 'There is no commit yet.', branch };
    const remotes = new Map(refs.filter(([ref, , symref]) => ref.startsWith(ORIGIN) && !symref).map(([ref, id]) => [ref.slice(ORIGIN.length), id]));
    const named = refs.find(([ref]) => ref === `${ORIGIN}HEAD`)?.[2].slice(ORIGIN.length);
    const main = [named, 'main', 'master'].find((name) => name && remotes.has(name)) || '';
    return { branch, head: own[1], hasUpstream: !!own[3], repo, main, remotes };
  }

  const countOf = async (folder, head, base) => Number(await read(['rev-list', '--count', head, '--not', base, '--'], folder));
  const mainWhy = (branch) => `“${branch}” is the main branch of the repository. A pull request needs a branch of its own.`;

  const origins = new Map(); // git folder → { stamp, at, repository }
  const asking = new Map();  // git folder and stamp → repositoryOf() on its way
  /** repositoryOf(), but not again while the config is the same. For facts() only: look() and make() read it anew. */
  async function originSeen(folder, place) {
    const from = Date.now();
    const at = performance.now();
    const stamp = await configStamp(place);
    const known = origins.get(place.gitDir);
    // Not for good: a file that the config includes can change too.
    if (known?.stamp === stamp && at - known.at < ORIGIN_KEPT_MS) return known.repository;
    const key = `${place.gitDir}\n${stamp}`;
    if (!asking.has(key)) asking.set(key, repositoryOf(folder).finally(() => asking.delete(key))); // two that ask at the same time wait for one git
    const repository = await asking.get(key);
    if (!await configWritten(place, from)) {
      if (origins.size >= ORIGINS_KEPT) origins.clear();
      origins.set(place.gitDir, { stamp, at, repository });
    }
    return repository;
  }

  const counted = createCounted();
  /** facts() out of the files of the repository, and what does not change. Null when git has to say it. */
  async function seenIn(folder) {
    const place = await git.placeOf(folder).catch(() => null);
    const [own, refs] = place ? await Promise.all([headOf(place), branchesOf(place)]) : [];
    if (!own || !refs) return null;
    const { branch, head } = own;
    const remotes = new Map([...refs.ids].filter(([ref]) => ref.startsWith(ORIGIN)).map(([ref, id]) => [ref.slice(ORIGIN.length), id]));
    const main = [refs.symrefs.get(`${ORIGIN}HEAD`)?.slice(ORIGIN.length), 'main', 'master'].find((name) => name && remotes.has(name));
    if (!branch || !main || branch === main) return { applies: false };
    const base = remotes.get(main);
    // Beside each other: neither needs the other one.
    const [{ repo, why }, counts] = await Promise.all([
      originSeen(folder, place),
      counted(refs.isPlain ? place : null, base, [head], async () => [[head, await countOf(folder, head, base)]]),
    ]);
    if (why) return { applies: false };
    const commitCount = counts.get(head);
    return { applies: commitCount > 0, branch, head, repo, commitCount, made: madeFor(repo, branch) };
  }

  /** { applies, branch, repo, commitCount, made }. made: the address of the one that was made here for this branch. */
  async function facts(folder) {
    const seen = await seenIn(folder);
    if (seen) return seen;
    const { why, branch, head, repo, main, remotes } = await local(folder);
    if (why || !main || branch === main) return { applies: false };
    const commitCount = await countOf(folder, head, remotes.get(main));
    return { applies: commitCount > 0, branch, head, repo, commitCount, made: madeFor(repo, branch) };
  }

  // --- What the other side knows ---

  /** { main, heads: name → commit } of these branches at origin. */
  async function remoteOf(folder, names) {
    const { stdout } = await git.runBounded(['ls-remote', '--symref', 'origin', 'HEAD', ...names.map((name) => `refs/heads/${name}`)], folder, { env: netEnv(), timeout: NET_TIMEOUT_MS, maxBytes: 16 * 1024 * 1024 });
    const heads = new Map();
    let main = '';
    for (const line of linesOf(stdout)) {
      const [id, ref] = line.split('\t');
      if (id.startsWith('ref: refs/heads/') && ref === 'HEAD') main = id.slice('ref: refs/heads/'.length);
      else if (ref?.startsWith('refs/heads/')) heads.set(ref.slice('refs/heads/'.length), id);
    }
    return { main, heads };
  }

  /** The open pull request of this branch: { number, url, into }, or null. */
  async function openOne(repo, branch) {
    const { stdout } = await gh(['api', '--hostname', 'github.com', '--method', 'GET', `repos/${repo}/pulls`,
      '-f', `head=${repo.split('/')[0]}:${branch}`, '-f', 'state=open', '--jq', '[.[]|{number,url:.html_url,into:.base.ref,head:.head.ref}]']);
    const one = JSON.parse(stdout).find(({ url, head }) => askable(url) && head === branch);
    return one ? { number: askable(one.url).number, url: one.url, into: String(one.into) } : null;
  }

  /** The same. Without an answer it throws what the user can do about it. */
  const existingOne = (repo, branch) => openOne(repo, branch).catch((err) => {
    log.info(`[pull-make] no answer about ${err.kind || err.name}`); // not what gh wrote: it names repositories
    throw Object.assign(new Error(err.kind && err.kind !== 'failed' ? err.message : err.timedOut || !err.said ? 'GitHub gave no answer. Look at the connection, then try again.' : 'GitHub could not be asked. gh said:'), { output: err.kind === 'failed' ? asText(err.said) : '' });
  });

  /** What has to be pushed: { kind: 'none' | 'new' | 'more', count }, or { why }. */
  async function pushOf(folder, { branch, head }, there) {
    if (!there) return { kind: 'new', count: 0 };
    if (there === head) return { kind: 'none', count: 0 };
    // What only one of the two has, in one git. It fails for a commit that this computer does not have.
    const counts = await read(['rev-list', '--count', '--left-right', `${there}...${head}`, '--'], folder)
      .catch((err) => { if (err.code === 128 && NOT_HERE.test(err.message)) return ''; throw err; });
    const [, behind, ahead] = /^(\d+)\t(\d+)\s*$/.exec(counts) || [];
    if (behind !== '0') return { why: `“${branch}” at origin has commits that are not in this folder. Get them first, with “git pull” in a terminal.` };
    return { kind: 'more', count: Number(ahead) };
  }

  // --- The look ---

  async function commitsOf(folder, head, base) {
    const { stdout: out, truncated } = await git.read(['log', '-z', `--max-count=${COMMITS_READ}`, '--no-color', '--no-notes', '--format=tformat:%h%x00%ct%x00%s%x00%b', head, '--not', base, '--'], folder);
    const fields = out.split('\0');
    const commits = [];
    for (let i = 0; i + 3 < fields.length; i += 4) commits.push({ short: fields[i], at: Number(fields[i + 1]) * 1000, subject: fields[i + 2], body: fields[i + 3].trim() });
    // Fewer than were asked for are all there are, unless their text was too long.
    return { commits, commitCount: commits.length < COMMITS_READ && !truncated ? commits.length : await countOf(folder, head, base) };
  }

  /** What is not committed. Nothing is changed after it, so the filters need not be asked for afresh as in changedFiles(). */
  const openFiles = (folder) => git.changesIn(folder);

  /** The template of the branch it goes into, as GitHub takes it. '' without one. Rejects when git could not read it: too slow, or a partial clone does not have it here. */
  async function templateOf(folder, base) {
    const namesIn = (...names) => read(['ls-tree', '-z', '--full-tree', base, '--', ...names], folder, { maxBytes: 16 * 1024 * 1024 }).then((out) => out.split('\0'));
    const top = await namesIn();
    const isBelow = top.some((line) => /^040000 tree [0-9a-f]+\t(?:\.github|docs)$/.test(line));
    const list = [...top, ...isBelow ? await namesIn('.github/', 'docs/') : []]
      .map((line) => /^100\d{3} blob ([0-9a-f]+)\t([^]*)$/.exec(line)).filter((found) => found && TEMPLATE.test(found[2]));
    const order = (name) => (name.startsWith('.github/') ? 0 : name.includes('/') ? 2 : 1);
    const first = list.sort((a, b) => order(a[2]) - order(b[2]))[0];
    if (!first) return '';
    return (await read(['cat-file', 'blob', first[1]], folder, { maxBytes: TEMPLATE_BYTES })).replace(/\r\n/g, '\n');
  }

  /**
   * { why } when there is none to make, { existing } when there is one, else
   * { branch, head, repo, into, targets, push, commits, commitCount, title, body, notes }.
   */
  async function look(folder, { into = '' } = {}) {
    const here = await local(folder);
    if (here.why) return { why: here.why };
    const { branch, head, repo, remotes } = here;
    if (into && !remotes.has(into)) throw stale(`The branch “${into}” is not at origin any more.`);
    const [there, existing] = await Promise.all([
      remoteOf(folder, [branch, ...new Set([into, here.main].filter(Boolean))]).catch((err) => {
        log.info(`[pull-make] ls-remote ${err.timedOut ? 'gave no answer' : `ended with ${err.code}`}`); // not what git wrote: it names the address
        throw Object.assign(new Error(err.timedOut ? 'The remote “origin” gave no answer. Look at the connection, then try again.' : 'The remote “origin” could not be read. Git said:'), { output: err.timedOut ? '' : asText(err.stderr) });
      }),
      existingOne(repo, branch),
    ]);
    if (existing) return { existing, branch, repo };
    const main = there.main || here.main;
    if (branch === main) return { why: mainWhy(branch) };
    const target = into || main;
    if (!target || !remotes.has(target)) return { why: `This computer does not have “${target || 'main'}” of origin. Get it first, with “git fetch” in a terminal.` };
    const base = remotes.get(target);
    // null: git gave no answer, which is not the same as none.
    const [push, { commits, commitCount }, template, changes] = await Promise.all([
      pushOf(folder, here, there.heads.get(branch)), commitsOf(folder, head, base), templateOf(folder, base).catch(() => null), openFiles(folder).catch(() => null),
    ]);
    const targets = [target, ...[main, ...remotes.keys()].filter((name) => name !== target && name !== branch && remotes.has(name))];
    const notes = [];
    if (!changes) notes.push('Git could not say whether files are not committed. Such files do not go along.');
    else if (changes.length) notes.push(`${count(changes.length, 'file is', 'files are')} not committed, and ${changes.length === 1 ? 'does' : 'do'} not go along.`);
    if (template === null) notes.push('Git could not read the template for pull requests, if there is one. It is not in the text.');
    if (there.heads.has(target) && there.heads.get(target) !== base) notes.push(`“${target}” has moved at origin since the last “git fetch”. Some of these commits may be in it already.`);
    const stops = !commitCount ? `All commits of “${branch}” are in “${target}” already.` : push.why || '';
    return {
      branch, head, repo, into: target, targets: [...new Set(targets)], push, stops, notes, commitCount,
      commits: commits.slice(0, COMMITS_TOLD).map(({ short, at, subject }) => ({ short, at, subject })),
      ...(commits.length ? wordsFor(branch, commits, commitCount, template || '') : { title: '', body: template || '' }),
    };
  }

  // --- Making it ---

  const runs = new Set(); // { by, folder, repo, branch, stopped, end }

  function checked(request) {
    const { repo, branch, head, into, title, body, draft } = request || {};
    if (![repo, branch, head, into, title, body].every((one) => typeof one === 'string')) throw new Error('This is not a pull request');
    const line = title.replace(/\s+/g, ' ').trim();
    if (!line) throw new Error('A pull request needs a title.');
    if ([...line].length > TITLE_MAX) throw new Error(`The title can have ${TITLE_MAX} characters.`);
    if (body.length > BODY_MAX) throw new Error(`The text can have ${BODY_MAX} characters.`);
    return { repo, branch, head, into, title: line, body, draft: draft === true };
  }

  /** Pushes this commit. Answers null, or { why, output, pushed }. pushed: null when nobody can say. */
  async function push(folder, { branch, head, hasUpstream }, run, top) {
    let error = null;
    await git.runBounded(['-c', 'core.fsmonitor=', 'push', '--porcelain', '--progress', '--no-follow-tags', '--recurse-submodules=check', 'origin', `${head}:refs/heads/${branch}`], folder, {
      env: netEnv(), timeout: PUSH_TIMEOUT_MS, hooks: true, top,
      onStart: (stop) => { run.end = stop; if (run.stopped) stop(); },
    }).catch((err) => { error = err; });
    run.end = () => {};
    if (!error) {
      // For "ahead" and "behind" in the Git tab, and the next "git push" in a terminal.
      if (!hasUpstream) await git.run(['branch', `--set-upstream-to=origin/${branch}`, branch], folder, { top }).catch((err) => log.info(`[pull-make] upstream: ${withoutFolders(err.message)}`));
      return null;
    }
    // Not there, but sent: the server can be at it still.
    const pushed = await remoteOf(folder, [branch]).then(({ heads }) => heads.get(branch) === head || (isSent(error) ? null : false), () => null);
    if (error.timedOut) return { pushed, why: run.stopped ? 'It was stopped.' : 'The push took longer than 30 minutes and was ended.', output: '' };
    const output = asText([error.stderr, error.stdout].filter(Boolean).join('\n')).split('\n').filter((line) => !PROGRESS.test(line)).join('\n');
    if (/\[(?:remote )?rejected\].*(?:non-fast-forward|fetch first)/.test(output)) return { pushed, why: `“${branch}” at origin has commits that are not in this folder. Get them first, with “git pull” in a terminal.`, output: '' };
    return { pushed, why: 'This is what Git and the hooks said:', output };
  }

  /** Answers { pull } or { why, output, unknown }. unknown: it may be there all the same. */
  async function create({ repo, branch, into, title, body, draft }) {
    let error;
    try {
      const { stdout } = await gh(['api', '--hostname', 'github.com', '--method', 'POST', `repos/${repo}/pulls`, '--input', '-', '--jq', '{url:.html_url}'],
        { input: JSON.stringify({ title, body, head: branch, base: into, draft }), timeout: MAKE_TIMEOUT_MS });
      const link = askable(JSON.parse(stdout).url);
      if (link) return { pull: { number: link.number, url: link.url } };
      error = Object.assign(new Error('not an address'), { kind: 'failed', said: '' });
    } catch (err) { error = err; }
    const { kind = 'failed', said = '' } = error;
    log.info(`[pull-make] not made (${kind})`);
    if (kind !== 'failed') return { why: error.message, output: kind === 'gone' ? asText(said) : '' };
    // Made after all, or meanwhile by somebody else?
    const found = await openOne(repo, branch).catch(() => null);
    if (found) return { pull: { number: found.number, url: found.url } };
    if (/HTTP 4\d\d/.test(said)) return { why: 'GitHub said:', output: asText(said) };
    if (/error connecting to|connection refused|no such host/i.test(said)) return { why: 'gh said:', output: asText(said) };
    // It can have come to GitHub, and be in its list a moment later.
    return { why: said ? 'gh said:' : 'GitHub gave no answer.', output: asText(said), unknown: true };
  }

  /**
   * request: { repo, branch, head, into, title, body, draft }, the first three as the look had them.
   * Answers { pushed, pull } or { pushed, pull: null, failed: { why, output } }. pushed: whether this did it.
   * { existing }, as from look(), when there is one by now: then nothing was done.
   * own: rejects when Git does not answer for the checkout of this folder any more. Asked right before the push.
   */
  async function make(folder, request, { by = null, own = async () => {} } = {}) {
    const wanted = checked(request);
    const { repo, branch } = wanted;
    if ([...runs].some((one) => isSame(one.repo, repo) && one.branch === branch)) throw new Error('A pull request for this branch is being made already.');
    const run = { by, folder, repo, branch, stopped: false, end: () => {} };
    runs.add(run); // before anything is awaited: Stop has to find it
    try { return await makeIt(folder, wanted, run, own); } finally { runs.delete(run); }
  }

  const moved = (repo, now) => `“origin” is ${now} now, and not ${repo} any more.`;

  async function makeIt(folder, wanted, run, own) {
    const { repo, branch, head, into } = wanted;
    const nothing = (why, output = '') => ({ pushed: false, pull: null, failed: { why: `Nothing was pushed, and no pull request was made. ${sentence(why)}`, output } });
    const here = await local(folder);
    if (here.why) throw new Error(here.why);
    const { remotes } = here;
    if (!isSame(here.repo, repo)) throw stale(`${moved(repo, here.repo)} Nothing was pushed or made.`);
    if (here.branch !== branch) throw stale(`The folder is on “${here.branch}” now. Nothing was pushed or made.`);
    if (here.head !== head) throw stale(`“${branch}” has other commits by now. Nothing was pushed or made. Look at them, then press the button again.`);
    if (!remotes.has(into) || into === branch) throw stale(`The branch “${into}” is not at origin any more. Nothing was pushed or made.`);
    const stopped = () => nothing('It was stopped.');
    if (run.stopped) return stopped();
    let wants, top;
    try {
      // GitHub takes a second one of the same branch when it goes into another one.
      const [there, existing] = await Promise.all([
        remoteOf(folder, [branch]).catch((err) => { throw Object.assign(new Error('The remote “origin” could not be read. Git said:'), { output: asText(err.stderr) }); }),
        existingOne(repo, branch),
      ]);
      if (existing) return { pushed: false, pull: null, existing, repo, branch };
      wants = await pushOf(folder, here, there.heads.get(branch));
      if (wants.why) return nothing(wants.why);
      const now = await repositoryOf(folder);
      if (now.why) return nothing(now.why);
      if (!isSame(now.repo, repo)) return nothing(moved(repo, now.repo));
      top = (await git.placeOf(folder)).root || folder;
      if (!run.stopped) await own();
    } catch (err) { return nothing(asText(err.message), err.output); }
    if (run.stopped) return stopped();
    const pushes = wants.kind !== 'none';
    if (pushes) {
      const failed = await push(folder, here, run, top);
      if (failed) {
        const { pushed, why, output } = failed;
        if (pushed === false) return nothing(why, output);
        return { pushed: pushed === true, pull: null, failed: { why: `${pushed ? `“${branch}” was pushed` : `It is not known whether “${branch}” was pushed`}, and no pull request was made. ${why}`, output } };
      }
    }
    const before = pushes ? `“${branch}” was pushed` : 'Nothing had to be pushed';
    if (run.stopped) return { pushed: pushes, pull: null, failed: { why: `${before}, and no pull request was made. It was stopped.`, output: '' } };
    const { pull, why, output, unknown } = await create(wanted);
    if (pull) {
      log.info(`[pull-make] made${pushes ? ', after a push' : ''}`);
      return { pushed: pushes, pull, repo, branch };
    }
    return { pushed: pushes, pull: null, failed: { why: `${before}, ${unknown ? 'and it is not known whether the pull request was made. Look at GitHub before you try again.' : 'but no pull request was made.'} ${why}`, output } };
  }

  /** Ends the push of this window for this branch, without one all of them. A pull request that GitHub was asked for cannot be taken back. */
  function stop(by, only) {
    for (const run of runs) if (run.by === by && (!only || (run.repo === only.repo && run.branch === only.branch))) { run.stopped = true; run.end(); }
  }

  const running = () => [...runs].map(({ folder, branch }) => ({ label: `Pull request for ${branch}`, projectPath: folder }));

  return { facts, look, make, stop, running };
}

module.exports = { createPullMake, wordsFor, titleOfBranch, asText, netEnv }; // the last two for branch-behind.js
