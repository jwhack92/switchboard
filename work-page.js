'use strict';
// work-page.js: main's half of the page "Work of this session"
// (public/work-page.js): what one session left behind, and where.
//
// Read only when the page asks: the transcripts by the thread of session-files.js
// (work-page-facts.js), the repositories by git, off this thread (work-page-git.js).
// The page hears of a change by 'session-work-touched' and asks again itself.
//
// The page names a session, and a repository out of the last answer about it. It
// never gets to say where something is read.
//
// Pure Node: the ipc is wired by registerIpc().

const fsp = require('fs/promises');
const path = require('path');
const { workIn } = require('./work-page-git');
const { withoutFolders } = require('./log-detail');

const LOST_MS = 10 * 60000; // every git in it has a limit of its own: after this one it hangs
const FOLDER_MS = 4000;    // a folder that does not answer in this time is on a share that is gone
const REPOSITORY_MS = 30000;
const READING_MS = 60000;  // the transcripts, with the places of the files they name
const REPOSITORIES_MAX = 20;
const OTHERS_MAX = 20;     // other sessions whose transcripts are read for a commit
const MADE_KEPT = 1000;
const ANSWERS_KEPT = 50;
const FRESH_MS = 2 * 60 * 1000; // so long a transcript may still get the line about a commit
const isShare = (name) => /^[\\/]{2}/.test(name);

/**
 * createWorkPage({ projectsDir, sessionFiles, log, folderOf, cachedPath, livePath, allSessions, runningIds, look })
 *   folderOf(id)    the folder of its transcript, below projectsDir, or null
 *   cachedPath(id)  the folder it worked in, out of its transcript; livePath(id): where its terminal was started
 *   withMade(id, pulls)  the pull requests its transcript names, with those that were made in the app
 *   allSessions()   [{ sessionId, folder, projectPath, created, modified }]
 */
function createWorkPage({ projectsDir, sessionFiles, log, folderOf, cachedPath, livePath, allSessions, runningIds, withMade = (_id, pulls) => pulls, look = workIn, folderMs = FOLDER_MS, repositoryMs = REPOSITORY_MS }) {
  const known = new Map();   // session id -> { roots, spans, commits, dir }, of its last answer
  const asking = new Map();  // question -> the answer on its way: three windows can ask the same
  const stats = new Map();   // folder -> its stat while that is on its way: one that hangs is not asked twice
  const madeBy = new Map();  // commit -> the session git answered with it, or null

  const working = new Map(); // session and repository -> git at work

  const once = (key, start) => {
    if (!asking.has(key)) asking.set(key, start().finally(() => asking.delete(key)));
    return asking.get(key);
  };
  const within = (promise, ms, late) => {
    let timer;
    return Promise.race([promise, new Promise((resolve) => { timer = setTimeout(resolve, ms, late); })]).finally(() => clearTimeout(timer));
  };

  /** A share only when the user has opened the session there: else it is a name in a transcript. */
  function ownFolder(id) {
    const [cached, live] = [cachedPath(id), livePath(id)];
    const usable = (folder) => typeof folder === 'string' && path.isAbsolute(folder);
    if (usable(cached) && (!isShare(cached) || cached === live)) return cached;
    return usable(live) ? live : null;
  }

  /** 'ok', 'gone' or 'silent'. */
  function stateOf(folder) {
    if (!stats.has(folder)) stats.set(folder, fsp.stat(folder).then((stat) => (stat.isDirectory() ? 'ok' : 'gone'), () => 'gone').finally(() => stats.delete(folder)));
    return within(stats.get(folder), folderMs, 'silent');
  }

  /**
   * What is known without git: { folder, folderState, transcript, spans, ownRoot, repos: [root], more,
   * outside, shares, pulls, tasks, agents, copiedFrom, said, named }, or { error }. named: how many commits git told it of.
   */
  async function facts(id) {
    const own = ownFolder(id);
    const folder = own || cachedPath(id) || livePath(id) || null;
    const folderState = own ? await stateOf(own) : folder ? 'share' : 'unknown';
    const at = folderOf(id);
    const usable = folderState === 'ok' ? own : null;
    const dir = path.join(projectsDir, at || 'none', id);
    const late = { error: 'Reading the transcript takes too long. A folder it names may be on a drive that does not answer.' };
    const said = await within(sessionFiles.ask({ type: 'work', id, dir, own: usable, silent: folderState === 'silent' ? own : null }), READING_MS, late);
    if (said.error) throw new Error(said.error);
    const { commits = [], repos = [], ...rest } = said;
    const all = [...new Set([said.ownRoot, ...repos.map((repo) => repo.root)].filter(Boolean))];
    const roots = all.slice(0, REPOSITORIES_MAX);
    known.delete(id);
    if (known.size >= ANSWERS_KEPT) known.delete(known.keys().next().value);
    known.set(id, { roots, spans: said.spans || [], commits, dir });
    return { ok: true, folder, folderState, ...rest, pulls: withMade(id, rest.pulls || []), named: commits.filter((hash) => /[a-f]/.test(hash)).length, repos: roots, more: all.length - roots.length };
  }

  /** Those that ran in one of these folders or below it while this one worked. */
  function othersIn(id, folders, spans) {
    if (!spans.length) return [];
    const spell = (name) => (process.platform === 'win32' ? path.resolve(name).toLowerCase() : path.resolve(name)) + path.sep;
    const tops = folders.map(spell);
    const running = new Set(runningIds());
    return allSessions().flatMap(({ sessionId, folder, projectPath, created, modified }) => {
      if (!sessionId || sessionId === id || !folder || !projectPath) return [];
      const [createdMs, modifiedMs] = [Date.parse(created) || 0, running.has(sessionId) ? Date.now() : Date.parse(modified) || 0];
      if (createdMs > spans.at(-1)[1] || modifiedMs < spans[0][0]) return [];
      const at = spell(projectPath);
      return tops.some((top) => at.startsWith(top)) ? [{ id: sessionId, dir: path.join(projectsDir, folder, sessionId), createdMs, modified: modifiedMs, cwd: projectPath, sure: true }] : [];
    }).sort((a, b) => b.modified - a.modified);
  }

  /** Takes out what another session made, and names those that may have made the rest. */
  async function whose(commits, others) {
    const near = (commit) => others.filter((one) => one.createdMs <= commit.ms && one.modified >= commit.ms);
    const unsure = commits.filter((commit) => !commit.sure && near(commit).length);
    const unknown = unsure.filter(({ hash }) => !madeBy.has(hash)).slice(0, 100);
    if (unknown.length) {
      const found = await sessionFiles.ask({ type: 'committed-by', commits: unknown.map(({ hash, ms }) => ({ hash, ms })), roots: [], sessions: others.slice(0, OTHERS_MAX) });
      if (!found.error) {
        if (madeBy.size >= MADE_KEPT) madeBy.clear();
        const by = new Map(found);
        for (const { hash, ms } of unknown) if (by.has(hash) || Date.now() - ms > FRESH_MS) madeBy.set(hash, by.get(hash) || null);
      }
    }
    return commits.filter((commit) => commit.sure || !madeBy.get(commit.hash))
      .map((commit) => ({ ...commit, maybe: commit.sure ? [] : near(commit).slice(0, 3).map((one) => one.id) }));
  }

  /** work-page-git.js about one repository of the last answer, or { error }. */
  async function repository(id, root) {
    const facts_ = known.get(id);
    if (!facts_?.roots.includes(root)) throw new Error('This repository is not one of this session');
    const state = await stateOf(root);
    if (state !== 'ok') throw new Error(state === 'gone' ? 'This folder is not there any more.' : 'This folder does not answer. It may be on a network drive that is not connected.');
    const { spans, commits, dir } = facts_;
    const changedOf = async (top, files) => {
      const by = await sessionFiles.ask({ type: 'work-changes', id, dir, root: top, files });
      if (by.error) throw new Error(by.error);
      return by;
    };
    const work = async () => {
      const found = await look(root, { spans, named: commits, changedOf });
      const others = othersIn(id, [found.root], spans);
      const own = await whose(found.commits, others);
      return { ok: true, ...found, commits: own, otherCommits: (await whose(found.otherCommits, others)).length };
    };
    // One that is late goes on, and who asks meanwhile gets its answer: a second one beside it would only make both slower.
    const key = `${id}\n${root}`;
    if (!(Date.now() - working.get(key)?.at < LOST_MS)) {
      const run = { at: Date.now(), answer: null };
      run.answer = work().finally(() => { if (working.get(key) === run) working.delete(key); });
      run.answer.catch(() => {}); // when nobody waits for it any more
      working.set(key, run);
    }
    const answer = await within(working.get(key).answer, repositoryMs, null);
    if (!answer) throw Object.assign(new Error('Git is still looking at this folder. It takes longer than usual.'), { late: true });
    return answer;
  }

  function registerIpc(ipcMain) {
    const handle = (channel, answer) => ipcMain.handle(channel, async (_event, id, root) => {
      if (typeof id !== 'string') return { error: 'No session given' };
      try { return await once(`${channel}\n${id}\n${root || ''}`, () => answer(id, root)); } catch (err) {
        log.info(`[work-page] ${channel}: ${withoutFolders(err.message)}`);
        return { error: err.message, ...(err.late ? { late: true } : {}) };
      }
    });
    handle('session-work', facts);
    handle('session-work-repository', repository);
  }

  return { facts, repository, registerIpc };
}

module.exports = { createWorkPage };
