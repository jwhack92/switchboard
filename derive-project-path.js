const fs = require('fs');
const path = require('path');
const { scanLineRanges } = require('./jsonl-scan');

// Only so that a transcript that names no directory is not read to its end each
// time: the first record that names one follows a few snapshots at most.
const SEARCH_BYTES = 32 * 1024 * 1024;
const CWD = Buffer.from('"cwd"');

/**
 * The directory a transcript starts in, or null. Reads in chunks and stops at
 * the first record that has one: this runs on the main thread, and a
 * transcript can be hundreds of megabytes.
 */
function firstCwd(filePath) {
  let cwd = null;
  const look = (data, from, to) => {
    const line = data.subarray(from, to);
    if (!line.includes(CWD)) return true;
    try {
      const value = JSON.parse(line.toString('utf8')).cwd;
      if (typeof value === 'string' && value) cwd = value;
    } catch {}
    return cwd === null;
  };
  try {
    scanLineRanges(filePath, 0, look, Math.min(fs.statSync(filePath).size, SEARCH_BYTES));
  } catch {}
  return cwd;
}

function resolveWorktreePath(cwd) {
  if (!cwd) return cwd;
  // Detect worktree paths: <project>/.claude-worktrees/<name>, <project>/.worktrees/<name>, or <project>/.claude/worktrees/<name>
  const worktreeMatch = cwd.match(/^(.+?)\/\.(?:claude\/worktrees|claude-worktrees|worktrees)\/[^/]+\/?$/);
  if (worktreeMatch) {
    const parent = worktreeMatch[1];
    if (fs.existsSync(parent)) return parent;
  }
  return cwd;
}

/** The project a folder belongs to, read out of any transcript it contains. */
function deriveProjectPath(folderPath) {
  try {
    const entries = fs.readdirSync(folderPath, { withFileTypes: true });
    // Check direct .jsonl files first
    for (const e of entries) {
      if (e.isFile() && e.name.endsWith('.jsonl')) {
        const cwd = firstCwd(path.join(folderPath, e.name));
        if (cwd) return cwd;
      }
    }
    // Check session subdirectories (UUID folders with subagent .jsonl files)
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      const subDir = path.join(folderPath, e.name);
      try {
        const subFiles = fs.readdirSync(subDir, { withFileTypes: true });
        for (const sf of subFiles) {
          let jsonlPath;
          if (sf.isFile() && sf.name.endsWith('.jsonl')) {
            jsonlPath = path.join(subDir, sf.name);
          } else if (sf.isDirectory() && sf.name === 'subagents') {
            const agentFiles = fs.readdirSync(path.join(subDir, 'subagents')).filter(f => f.endsWith('.jsonl'));
            if (agentFiles.length > 0) jsonlPath = path.join(subDir, 'subagents', agentFiles[0]);
          }
          if (jsonlPath) {
            const cwd = firstCwd(jsonlPath);
            if (cwd) return cwd;
          }
        }
      } catch {}
    }
  } catch {}
  return null;
}

module.exports = { deriveProjectPath, firstCwd, resolveWorktreePath };
