// A session started with --worktree runs in <project>/.claude/worktrees/<name>,
// and Claude Code keeps its transcript in the folder of that path. The name is
// Claude's to choose and a hook can put the worktree elsewhere, so a terminal
// learns its folder only when the transcript is there.
const fs = require('fs');
const path = require('path');

const MARK = '--claude-worktrees-';

/**
 * Whether the folder is a worktree of the project, by its name. The project may
 * be a folder inside the repository, or a worktree itself: the new one is then
 * made at the root of the repository.
 */
function isWorktreeFolderOf(folder, projectFolder, platform = process.platform) {
  const at = folder.lastIndexOf(MARK);
  if (at < 1) return false;
  const [root, project] = [folder.slice(0, at), projectFolder].map((n) => (platform === 'win32' ? n.toLowerCase() : n));
  return project === root || project.startsWith(root + '-');
}

/** The transcripts that a project's worktrees hold already, as file names. None of them is the new session's. */
function worktreeTranscripts(projectsDir, projectFolder) {
  const names = [];
  try {
    for (const folder of fs.readdirSync(projectsDir)) {
      if (!isWorktreeFolderOf(folder, projectFolder)) continue;
      try { names.push(...fs.readdirSync(path.join(projectsDir, folder)).filter((f) => f.endsWith('.jsonl'))); } catch {}
    }
  } catch {}
  return names;
}

/**
 * Whether `folder` is where this terminal's session writes. Asked only until the
 * folder is known. The transcript under the terminal's own id tells it in any
 * folder. Without one, in a worktree of its project, a transcript that is new
 * since the launch does: the fork it was started as, or the conversation after
 * a /clear in this very terminal.
 *   id        the id the terminal has now
 *   files     the transcripts in the folder
 *   signals   file -> { forkedFrom, parentSessionId } of its first records
 *   clearedIn file -> the tag of the terminal in which a /clear started it, or null
 */
function writesHere(session, id, folder, files, { signals, clearedIn }) {
  if (!session.worktreeLaunch || session.exited || session.projectFolder === folder) return false;
  if (files.includes(id + '.jsonl')) return true;
  if (!isWorktreeFolderOf(folder, session.projectFolder)) return false;
  return files.some((file) => {
    if (session.knownJsonlFiles.has(file)) return false;
    if (session.hostToken && clearedIn(file) === session.hostToken) return true;
    if (!session.forkFrom || file === session.forkFrom + '.jsonl') return false;
    const { forkedFrom, parentSessionId } = signals(file);
    return forkedFrom === session.forkFrom || parentSessionId === session.forkFrom;
  });
}

module.exports = { isWorktreeFolderOf, worktreeTranscripts, writesHere };
