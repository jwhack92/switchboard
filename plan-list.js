'use strict';
// plan-list.js: the plans in ~/.claude/plans for the Notes page, newest first, with their search rows.
//
// The page asks each time it is opened. A plan is read only when its file is not the one of the last
// look, and the search rows are written only when a plan came, went or changed.
// main.js loads this file after its reloader line: a change here needs an app restart.

const fs = require('fs');
const path = require('path');

/** The first line with something in it when it is a heading, else the name of the file. */
function titleOf(text, file) {
  const first = text.split('\n').find((line) => line.trim());
  return first?.startsWith('# ') ? first.slice(2).trim() : file.replace(/\.md$/, '');
}

/** sync(rows): the search rows of all plans, in place of those that were there. */
function createPlanList({ dir, sync, log = console }) {
  let known = new Map(); // name of the file → { mtimeMs, size, title }, as it was last read
  let isWritten = false;

  /** [{ filename, path, title, modified }] */
  return function list() {
    let names = [];
    try { names = fs.readdirSync(dir).filter((name) => name.endsWith('.md')); } catch (err) {
      if (err.code !== 'ENOENT') { log.error('[plans] could not be listed:', err.message); return []; }
    }
    const now = new Map();
    const plans = [];
    let isNew = !isWritten;
    for (const filename of names) {
      const file = path.join(dir, filename);
      try {
        const { mtime, mtimeMs, size } = fs.statSync(file);
        const was = known.get(filename);
        const isSame = was && was.mtimeMs === mtimeMs && was.size === size;
        if (!isSame) isNew = true;
        const title = isSame ? was.title : titleOf(fs.readFileSync(file, 'utf8'), filename);
        now.set(filename, { mtimeMs, size, title });
        plans.push({ filename, path: file, title, modified: mtime.toISOString() });
      } catch { /* deleted meanwhile, or locked: the next look tries again */ }
    }
    if (now.size !== known.size) isNew = true;
    known = now;
    if (isNew) {
      try {
        sync(plans.map((plan) => ({ id: plan.filename, type: 'plan', folder: null, title: plan.title, body: fs.readFileSync(plan.path, 'utf8') })));
        isWritten = true;
      } catch (err) {
        isWritten = false;
        log.warn('[plans] the search has not all of them: ' + err.message);
      }
    }
    return plans.sort((a, b) => (a.modified < b.modified ? 1 : a.modified > b.modified ? -1 : 0));
  };
}

module.exports = { createPlanList, titleOf };
