// Which projects of the sidebar are worktrees, and under which project
// each is drawn. No DOM: sidebar.js draws, session-cache.js asks which are hidden.

// Where Claude Code makes them, <project>/.claude/worktrees/<name>, and where this app does when
// that folder is not ignored by git, <project>-worktrees/<name> (git-worktrees.js, plan()).
const WORKTREE_PATH = /^(.*?[^\\/])(?:[\\/]\.claude[\\/]worktrees|[\\/]\.claude-worktrees|-worktrees)[\\/]([^\\/]+)[\\/]?$/;

/** 'fix-1' for <project>/.claude/worktrees/fix-1, else the last part of the path. */
function worktreeName(projectPath) {
  const match = WORKTREE_PATH.exec(projectPath);
  return match ? match[2] : projectPath.split(/[\\/]/).filter(Boolean).pop() || projectPath;
}

// Windows paths come with either slash and in any case, and mean one folder.
function samePathKey(p) {
  return /^(?:[a-z]:|\\\\)/i.test(p) ? p.replace(/\\/g, '/').toLowerCase() : p;
}

/** The folder a worktree was made in, also for a worktree of a worktree; any other folder itself. */
function repositoryOf(projectPath) {
  let path = projectPath;
  for (let at = WORKTREE_PATH.exec(path); at; at = WORKTREE_PATH.exec(path)) path = at[1];
  return path;
}

/**
 * Worktrees to draw inside their project: Map of project -> its worktrees.
 * A worktree is drawn nowhere else, so it is only taken when its project is in
 * the list: `projects` holds those that are really drawn, after the filters.
 * Nothing is nested twice, because only one level is drawn.
 */
function nestWorktrees(projects) {
  const drawnAtTop = new Map(projects
    .filter((p) => !WORKTREE_PATH.test(p.projectPath))
    .map((p) => [samePathKey(p.projectPath), p]));
  const nested = new Map();
  for (const project of projects) {
    const match = WORKTREE_PATH.exec(project.projectPath);
    const parent = match && drawnAtTop.get(samePathKey(match[1]));
    if (!parent) continue;
    if (!nested.has(parent)) nested.set(parent, []);
    nested.get(parent).push(project);
  }
  return nested;
}

/**
 * A function that tells whether a project is hidden: it is in the list itself,
 * or it is a worktree of one that is. A worktree is drawn inside its project, so
 * hiding the project must not bring its worktrees up as projects of their own.
 */
function hiddenTest(hiddenProjects) {
  const hidden = new Set(hiddenProjects || []);
  const keys = new Set([...hidden].map(samePathKey));
  return (projectPath) => {
    if (hidden.has(projectPath) || keys.has(samePathKey(projectPath))) return true;
    // A worktree can have been made in another worktree.
    for (let at = WORKTREE_PATH.exec(projectPath); at; at = WORKTREE_PATH.exec(at[1])) {
      if (keys.has(samePathKey(at[1]))) return true;
    }
    return false;
  };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { nestWorktrees, worktreeName, repositoryOf, hiddenTest, samePathKey, WORKTREE_PATH };
