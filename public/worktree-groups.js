// Which projects of the sidebar are Claude worktrees, and under which project
// each is drawn. No DOM: sidebar.js draws, node --test runs this file.

const WORKTREE_PATH = /^(.+?)[\\/]\.claude[\\/]worktrees[\\/]([^\\/]+)[\\/]?$/;

/** 'fix-1' for <project>/.claude/worktrees/fix-1, else the last part of the path. */
function worktreeName(projectPath) {
  const match = WORKTREE_PATH.exec(projectPath);
  return match ? match[2] : projectPath.split(/[\\/]/).filter(Boolean).pop() || projectPath;
}

// Windows paths come with either slash and in any case, and mean one folder.
function samePathKey(p) {
  return /^(?:[a-z]:|\\\\)/i.test(p) ? p.replace(/\\/g, '/').toLowerCase() : p;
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

if (typeof module !== 'undefined' && module.exports) module.exports = { nestWorktrees, worktreeName };
