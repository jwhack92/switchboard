'use strict';
// Starting a session again whose first start failed (public/relaunch-options.js
// has what it was started with). As long as it has no conversation this is its
// first start once more. Once it has one, it is resumed and nothing is done twice.

const fs = require('fs');
const path = require('path');
const { encodeProjectPath } = require('./encode-project-path');
const { isLocalFolder } = require('./terminal-file-links');

const before = new Map(); // session id -> the worktrees that were there before its first start
const NOTED_MOST = 50; // a start is tried again soon or never, and each note names every worktree of its project
const given = new Map();  // path of a worktree -> the id of the session that was sent back into it

// What Claude Code calls the worktrees it makes for its own work: subagents,
// workflows, remote control, jobs. Such a one is never what --worktree has left,
// and the transcript of a subagent, in the folder of its session, does not show
// that somebody works there.
const NOT_A_SESSION = /^(agent|wf|bridge|job)[-_]/;

/** The root of the repository, where Claude Code makes its worktrees, also for a folder in it or a worktree of it. */
function repositoryRoot(projectPath) {
  for (let dir = projectPath; ; dir = path.dirname(dir)) {
    try {
      const git = path.join(dir, '.git');
      if (fs.statSync(git).isDirectory()) return dir;
      const linked = /^gitdir:\s*(.+?)[\\/]\.git[\\/]worktrees[\\/]/.exec(fs.readFileSync(git, 'utf8'));
      const root = linked ? path.resolve(dir, linked[1]) : dir;
      // Somebody else may have written the link: another computer is not asked, except the one the project is on.
      const share = (folder) => path.parse(folder).root.toLowerCase();
      return isLocalFolder(root) || share(root) === share(dir) ? root : dir;
    } catch {}
    if (path.dirname(dir) === dir) return projectPath;
  }
}

function worktreesOf(projectPath) {
  const dir = path.join(repositoryRoot(projectPath), '.claude', 'worktrees');
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && !NOT_A_SESSION.test(e.name)).map((e) => path.join(dir, e.name));
  } catch { return []; }
}

/** A session is about to be started with --worktree. */
function noteWorktrees(sessionId, projectPath) {
  if (before.has(sessionId)) return;
  before.set(sessionId, new Set(worktreesOf(projectPath)));
  if (before.size > NOTED_MOST) before.delete(before.keys().next().value);
}

/**
 * The name of the worktree the failed start has left, or null. Claude Code goes
 * into a worktree of that name that is there already. Two that are new since
 * then, or one with a conversation in it, may be somebody else's: rather one
 * worktree too many than two sessions in one.
 */
function worktreeLeft(sessionId, projectPath, projectsDir) {
  const known = before.get(sessionId);
  if (!known) return null;
  const left = worktreesOf(projectPath).filter((dir) => !known.has(dir) && (given.get(dir) || sessionId) === sessionId
    && !fs.existsSync(path.join(projectsDir, encodeProjectPath(dir))));
  if (left.length !== 1) return null;
  given.set(left[0], sessionId);
  return path.basename(left[0]);
}

/** Whether a transcript of this id is in any folder: that of a worktree is not in the project's. */
function hasTranscript(sessionId, projectsDir) {
  try {
    return fs.readdirSync(projectsDir).some((folder) => fs.existsSync(path.join(projectsDir, folder, sessionId + '.jsonl')));
  } catch { return false; }
}

/**
 * What open-terminal goes on with: { isNew, sessionOptions }.
 *   othersStart   another session may be making a worktree here right now
 *   filedIn       { projectId, trackId } it has now: the user may have moved the row
 */
function relaunch({ sessionId, projectPath, projectsDir, sessionOptions, othersStart, filedIn }) {
  const options = { ...sessionOptions };
  if (filedIn?.projectId) {
    // The todo it was started from is in the plan of the first project.
    if (options.projectId !== filedIn.projectId) delete options.planItem;
    Object.assign(options, { projectId: filedIn.projectId, trackId: filedIn.trackId || null });
  }
  if (options.hasTranscript || hasTranscript(sessionId, projectsDir)) {
    for (const key of ['forkFrom', 'initialPrompt', 'worktree', 'worktreeName']) delete options[key];
    return { isNew: false, sessionOptions: { ...options, hasTranscript: true } };
  }
  if (options.worktree && !options.worktreeName && !othersStart) {
    const name = worktreeLeft(sessionId, projectPath, projectsDir);
    if (name) options.worktreeName = name;
  }
  return { isNew: true, sessionOptions: options };
}

module.exports = { relaunch, noteWorktrees, hasTranscript };
