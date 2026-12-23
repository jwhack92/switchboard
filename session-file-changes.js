'use strict';
// session-file-changes.js: which sessions changed one file, whenever that was, for its menu
// (public/file-sessions.js). session-changed-by.js answers that for what git lists as changed
// now; this also for what was committed long ago.
//
// Only the lines that lead to it, by any name, are read as JSON, so that some hundred conversations take a
// moment. Nothing is kept. Runs in workers/session-files.js, never on the main thread.

const path = require('path');
const { createFileCalls } = require('./session-files-read');
const { filesOf } = require('./session-agents');
const { within } = require('./session-changed-by');

const MOST_MS = 3000;      // others wait for this thread meanwhile: then the older ones are only counted

// A file in a worktree, as WORKTREE_PATH of public/worktree-groups.js has their folders. It may be gone from git's list by now.
const IN_WORKTREE = /^(.*?[^\\/])(?:[\\/]\.claude[\\/]worktrees|[\\/]\.claude-worktrees|-worktrees)[\\/]([^\\/]+)(?=[\\/]|$)/;

/** The same place in the folder the worktree was made in: { key, tree }, tree: the name of the worktree, or ''. */
function outOfWorktree(key) {
  let tree = '';
  for (let at = IN_WORKTREE.exec(key); at; at = IN_WORKTREE.exec(key)) {
    tree = at[2];
    key = at[1] + key.slice(at[0].length);
  }
  return { key, tree };
}

/**
 * { sessions, left, elsewhere, unread }. sessions: [{ sessionId, ms, event, tree }], the last change first.
 *   event  { id, agentKey } of that change, to go to it in the message history
 *   tree   the name of the other worktree it was made in, or ''
 *   left   how many older ones were not looked at, elsewhere: how many that ran in other folders were not
 *   unread how many could not be read, or not to their end
 * file: its full path. roots: every worktree of its repository, or none.
 * sessions: [{ id, dir, cwd, modified, running }]. Those that ran near the file are read, and those that run.
 * isWanted(): whether somebody still waits for the answer.
 */
async function changesOfFile({ file, roots, sessions, keyOf, now = Date.now, mostMs = MOST_MS, isWanted = () => true }) {
  const until = now() + mostMs;
  const wantedKey = keyOf(file);
  const tops = roots.map(keyOf).sort((a, b) => b.length - a.length);
  const own = tops.find((top) => within(wantedKey, top));
  const inOwn = own ? wantedKey.slice(own.length) : '';
  const places = new Map(own ? tops.map((top) => [top + inOwn, top === own ? '' : path.basename(top)]) : []);
  places.set(wantedKey, '');
  const mainKey = outOfWorktree(wantedKey).key;
  /** The name of the worktree, '' for the file itself, or null for another file. */
  const treeOf = (key) => {
    if (places.has(key)) return places.get(key);
    const { key: main, tree } = outOfWorktree(key);
    return tree && main === mainKey ? tree : null;
  };
  const isNear = ({ cwd, running }) => {
    if (running) return true;
    if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) return false;
    const key = keyOf(cwd);
    return within(wantedKey, key) || [key, outOfWorktree(key).key].some((one) => tops.some((top) => within(one, top)) || within(mainKey, one));
  };

  const near = sessions.filter(isNear).sort((a, b) => b.modified - a.modified);
  const only = (full) => treeOf(keyOf(full)) !== null;
  const calls = new Map(); // id of a call -> its session. A fork begins with a copy of the calls it comes from: they are the older one's
  let done = 0, unread = 0;
  for (const { id, dir } of near) {
    if (done && (now() > until || !isWanted())) break;
    done++;
    let isWhole = true;
    let birthMs = Infinity;
    for (const { file: transcript, key: agentKey } of [{ file: `${dir}.jsonl`, key: null }, ...await filesOf(dir)]) {
      const reader = createFileCalls(transcript, { agentKey, keyOf, only });
      try { reader.read(); } catch { isWhole = false; continue; } // taken away, or cut short, while it was read
      if (agentKey === null) birthMs = reader.birthMs;
      for (const call of reader.calls) {
        const tree = call.kind === 'read' ? null : treeOf(call.key);
        if (tree === null || calls.get(call.id)?.birthMs <= birthMs) continue;
        calls.set(call.id, { sessionId: id, birthMs, ms: call.ms, event: { id: call.id, agentKey: call.agentKey }, tree });
      }
    }
    if (!isWhole) unread++;
  }
  const last = new Map();
  for (const { birthMs, ...one } of calls.values()) if (!(last.get(one.sessionId)?.ms > one.ms)) last.set(one.sessionId, one);
  return { sessions: [...last.values()].sort((a, b) => b.ms - a.ms), left: near.length - done, elsewhere: sessions.length - near.length, unread };
}

module.exports = { changesOfFile, outOfWorktree };
