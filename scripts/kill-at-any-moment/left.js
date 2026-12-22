'use strict';

// What a killed app must not leave for good: a half file, a copy, a lock, a program.

const fs = require('fs');
const path = require('path');
const { processesOf, isAlive } = require('./session');

const PASSING = /\.(tmp|part|old|switchboard-part|remove|save|worktree)$|^switchboard-(merge|lfs|discarded)/;
// Chromium's own, and what the run puts there itself.
const NOT_OURS = new Set(['user-data', 'electron', 'trash', 'programs', 'node_modules', 'objects']);

function* below(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; } // it has just gone
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    yield { file, entry };
    if (entry.isDirectory() && !NOT_OURS.has(entry.name) && !PASSING.test(entry.name)) yield* below(file);
  }
}

/** Paths below the folder of the run that are there only while something is done, or belong to an app that is gone. */
function leftovers(run) {
  const found = [];
  for (const { file, entry } of below(run.root)) {
    if (PASSING.test(entry.name)) found.push(file);
    else if (path.basename(path.dirname(file)) === 'ide' && entry.name.endsWith('.lock')) {
      try { if (!isAlive(JSON.parse(fs.readFileSync(file, 'utf8')).pid)) found.push(file); } catch { found.push(file); }
    } else if (entry.isFile() && /\.json$/.test(entry.name) && !file.includes(`${path.sep}programs${path.sep}`)) {
      // Nothing of the app's own is empty or cut short.
      try { JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { if (err.code !== 'ENOENT') found.push(`${file} (cut short)`); }
    }
  }
  return found;
}

/** Locks of a git that was killed. The app never takes them away (git-stage.js says why), and names them. */
const gitLocks = (run) => [...below(path.join(run.harbor, '.git'))].map(({ file }) => file).filter((file) => file.endsWith('.lock'));

module.exports = { leftovers, gitLocks, processesOf };
