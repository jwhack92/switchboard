'use strict';
// session-commits-read.js: which session made a commit. git answers a commit with
// "[branch 1a2b3c4] subject", and that is in the transcript of who ran it, as the
// result of a tool call. One that was made quietly (-q), or whose answer was cut off,
// is not known.
//
// Runs in workers/session-files.js, never on the main thread.

const fs = require('fs');
const { scanLineBytes } = require('./jsonl-scan');
const { filesOf } = require('./session-agents');

const RESULT = Buffer.from('"tool_use_id":"');
const MADE = /\[[^[\]]{1,300} ([0-9a-f]{7,40})\] /g;
/** The clock of git and of the transcript are one, but a line is written a little later. */
const SLACK_MS = 5 * 60 * 1000;

/** The commits of `wanted` (hash -> the first 7 characters as bytes) that are made in this transcript. */
function commitsIn(file, wanted) {
  const found = new Set();
  scanLineBytes(file, 0, (line) => {
    if (!line.includes(RESULT)) return;
    const near = [...wanted].filter(([, short]) => line.includes(short));
    if (!near.length) return;
    const named = [...line.toString('utf8').matchAll(MADE)].map((match) => match[1]);
    for (const [hash] of near) if (named.some((name) => hash.startsWith(name))) found.add(hash);
  });
  return found;
}

/**
 * [[hash, session id]] for the commits [{ hash, ms }] that a session made, itself or an agent of it.
 * sessions: [{ id, dir, createdMs, modified }]. Only one that was there at the time of the commit is
 * read, the oldest first: a fork begins with a copy of the conversation it comes from.
 */
async function committedBy(commits, sessions) {
  const left = new Map(commits.map(({ hash, ms }) => [hash, { ms, short: Buffer.from(hash.slice(0, 7)) }]));
  const answer = [];
  for (const { id, dir, createdMs, modified } of [...sessions].sort((a, b) => a.createdMs - b.createdMs)) {
    const wanted = new Map([...left].filter(([, { ms }]) => createdMs <= ms + SLACK_MS && modified >= ms - SLACK_MS).map(([hash, { short }]) => [hash, short]));
    if (!wanted.size) continue;
    for (const file of [`${dir}.jsonl`, ...(await filesOf(dir)).map((agent) => agent.file)]) {
      try {
        if (!wanted.size || fs.statSync(file).mtimeMs < Math.min(...[...wanted.keys()].map((hash) => left.get(hash).ms)) - SLACK_MS) continue;
        for (const hash of commitsIn(file, wanted)) {
          answer.push([hash, id]);
          wanted.delete(hash);
          left.delete(hash);
        }
      } catch { /* taken away, or cut short, while it was read */ }
    }
  }
  return answer;
}

module.exports = { committedBy };
