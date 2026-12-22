'use strict';
// A transcript read the plain way: the whole file at once, every line decoded and parsed. What
// readSessionFile (harnesses/claude.js) and firstCwd (derive-project-path.js) answer has to be the
// same, whatever they leave out to be quick. Slow on purpose: do not share code with them.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { belongsToFolder } = require('../encode-project-path');
const { ROW_TAG } = require('../session-row-version');
const { idReported } = require('../public/cloud-link');

const text = (value) => typeof value === 'string' && value !== '';

/** [{ line, end }]: the text of each line, and the offset after its newline. end is null without one. */
function linesOf(bytes) {
  const lines = [];
  let from = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 10) continue;
    lines.push({ line: bytes.toString('utf8', from, i), end: i + 1 });
    from = i + 1;
  }
  if (from < bytes.length) lines.push({ line: bytes.toString('utf8', from), end: null });
  return lines;
}

function parse(line) {
  try { return JSON.parse(line); } catch { return undefined; }
}

/** The addresses of the pull requests kept so far, and that of this record, as the newest of 20. */
function plainPulls(kept, entry, own) {
  const { type, prUrl, sessionId } = entry;
  if (type !== 'pr-link' || typeof prUrl !== 'string' || prUrl.length > 500) return kept;
  if (typeof sessionId === 'string' && sessionId !== own) return kept;
  const [, , , ...parts] = prUrl.replace(/\/$/, '').split('/');
  const known = /^https:\/\/[a-z0-9.-]+(:\d{1,5})?\/[\w.~/-]+$/i.test(prUrl) && !parts.some((part) => ['', '.', '..'].includes(part))
    && parts.length >= 3 && ['pull', 'merge_requests', 'pull-requests'].includes(parts.at(-2)) && /^\d{1,9}$/.test(parts.at(-1));
  return known ? [...(kept || []).filter((url) => url !== prUrl), prUrl].slice(-20) : kept;
}

/** The cloud sessions reported so far, and that of this record, as the newest of 20: public/cloud-link.js reads the text. */
function plainCloud(kept, entry, own) {
  if (typeof entry.sessionId === 'string' && entry.sessionId !== own) return kept;
  const id = idReported(entry);
  return id ? [...(kept || []).filter((one) => one !== id), id].slice(-20) : kept;
}

/** The session this record says its own was forked from, or null. */
function plainSource(entry, own) {
  let source = entry.forkedFrom === null || entry.forkedFrom === undefined ? null : entry.forkedFrom.sessionId;
  if (entry.type === 'derived-from') {
    const listed = entry.sessionId === own && Array.isArray(entry.sessions) ? entry.sessions : [];
    source = listed.filter((one) => one !== null && one.type === 'claude_code_session')[0]?.id;
  }
  return text(source) && source !== own && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(source) ? source : null;
}

/** The row of one transcript, read from its beginning; null when it holds no conversation. */
function plainRow(file, folder) {
  const bytes = fs.readFileSync(file);
  const stat = fs.statSync(file);
  const own = path.basename(file, '.jsonl');
  let pulls = null, cloud = null;
  const row = { summary: '', messageCount: 0, textContent: '', slug: null, customTitle: null, aiTitle: null, first: null, last: null, cwd: null, scripted: null, forkedFrom: null };
  const lines = linesOf(bytes);
  for (const { line } of lines) {
    const entry = parse(line);
    if (entry === null || typeof entry !== 'object') continue;
    const { type, role, timestamp, message } = entry;
    const speaker = type === 'message' ? role : type;
    const spoken = speaker === 'user' || speaker === 'assistant';
    if (text(timestamp)) {
      if (row.first === null || timestamp < row.first) row.first = timestamp;
      if (spoken && !entry.isMeta && !entry.isCompactSummary && (row.last === null || timestamp > row.last)) row.last = timestamp;
    }
    if (row.cwd === null && text(entry.cwd) && belongsToFolder(entry.cwd, folder)) row.cwd = entry.cwd;
    if (text(entry.entrypoint)) row.scripted = row.scripted === 0 || entry.entrypoint.slice(0, 4) !== 'sdk-' ? 0 : 1;
    pulls = plainPulls(pulls, entry, own);
    cloud = plainCloud(cloud, entry, own);
    row.forkedFrom = row.forkedFrom || plainSource(entry, own);
    if (row.slug === null && text(entry.slug)) row.slug = entry.slug;
    if (type === 'custom-title' && text(entry.customTitle)) row.customTitle = entry.customTitle;
    if (type === 'ai-title' && text(entry.aiTitle)) row.aiTitle = entry.aiTitle;

    if (spoken) row.messageCount++;
    let said = message;
    if (message !== null && typeof message === 'object') {
      said = message.content;
      if (said !== null && typeof said === 'object') said = said[0]?.text;
    }
    if (!text(said)) continue;
    const local = ['<bash-input>', '<bash-stdout>', '<local-command-caveat>'].some((mark) => said.includes(mark));
    if (row.summary === '' && speaker === 'user' && !local) {
      const task = /<scheduled-task\s+name="([^"]+)"/.exec(said);
      row.summary = task ? `Scheduled: ${task[1]}` : said.slice(0, 120);
    }
    if (row.textContent.length < 8000) row.textContent += said.slice(0, 500) + '\n';
  }
  if (row.summary === '' || row.messageCount === 0) return null;
  const { first, last, ...rest } = row;
  const unfinished = lines.at(-1).end === null;
  return {
    ...rest, pulls: pulls && JSON.stringify(pulls), cloud: cloud && JSON.stringify(cloud), sessionId: own, folder, projectPath: null, firstPrompt: row.summary,
    created: first || stat.birthtime.toISOString(), modified: last || stat.mtime.toISOString(), fileMtime: stat.mtime.toISOString(),
    firstTimestamp: first, lastTimestamp: last,
    headHash: ROW_TAG + crypto.createHash('sha1').update(`${stat.dev}:${stat.ino}:`).update(bytes.subarray(0, 4096)).digest('hex'),
    indexedBytes: unfinished ? 0 : bytes.length,
  };
}

/** The first directory a transcript names, or null. Only for one of less than 32 MB. */
function plainCwd(file) {
  for (const { line } of linesOf(fs.readFileSync(file))) {
    const cwd = line.includes('"cwd"') ? parse(line)?.cwd : null;
    if (text(cwd)) return cwd;
  }
  return null;
}

module.exports = { plainRow, plainCwd, linesOf };
