'use strict';
// claude-retention.js: after how many days Claude Code deletes a transcript, as
// its own settings say. Read only: the app never changes them.
//
// https://code.claude.com/docs/en/settings-reference#cleanupperioddays
// https://code.claude.com/docs/en/claude-directory#cleaned-up-automatically
//   - it deletes files that are older than cleanupPeriodDays, a whole number from 1;
//     30 when it is not set. A session that is used again starts anew: its file is written.
//   - it does so in the background after any session has started, so a transcript
//     goes at the first start after its time, not at its time
//   - with a settings file it cannot read, or a wrong value, it deletes nothing
//   - managed settings come before those of the project, and these before the user's

const fsp = require('fs/promises');
const path = require('path');

const KEY = 'cleanupPeriodDays';
const DEFAULT_DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const FILE_MOST = 4 * 1024 * 1024;

const MANAGED_DIR = {
  darwin: '/Library/Application Support/ClaudeCode',
  win32: 'C:\\Program Files\\ClaudeCode',
};

/** What one settings file says: { days } or { wrong } with the key, {} without it or without the file. */
async function readOne(file) {
  let text;
  try {
    if ((await fsp.stat(file)).size > FILE_MOST) return { wrong: true, file };
    text = (await fsp.readFile(file, 'utf8')).replace(/^\uFEFF/, '');
  } catch (err) {
    return err.code === 'ENOENT' || err.code === 'ENOTDIR' ? {} : { wrong: true, file };
  }
  if (!text.trim()) return {};
  try {
    const days = JSON.parse(text)?.[KEY];
    if (days === undefined) return {};
    return Number.isInteger(days) && days >= 1 ? { days, file } : { wrong: true, file };
  } catch {
    return { wrong: true, file };
  }
}

async function readManaged(claudeDir, managedDir) {
  const remote = await readOne(path.join(claudeDir, 'remote-settings.json')); // the ones from the organization's console
  if (remote.days) return remote;
  let more = [];
  try { more = (await fsp.readdir(path.join(managedDir, 'managed-settings.d'))).filter((name) => name.endsWith('.json')).sort(); } catch {}
  let found = {};
  for (const file of ['managed-settings.json', ...more.map((name) => path.join('managed-settings.d', name))]) {
    const one = await readOne(path.join(managedDir, file));
    if (one.days) found = one; // the later file counts
  }
  return found;
}

/**
 * { days, from, file, paused }. from: 'managed', 'user', 'project' or 'default'. paused: a
 * settings file is broken, so nothing is deleted until it is repaired; file is that one.
 *
 * projectPath: also what that project says, when it is less. When it is more, a session of
 * any other project still deletes after the user's own number of days.
 */
async function readRetention({ claudeDir, projectPath = null, platform = process.platform, managedDir = MANAGED_DIR[platform] || '/etc/claude-code' }) {
  const managed = await readManaged(claudeDir, managedDir);
  if (managed.days) return { days: managed.days, from: 'managed', file: managed.file, paused: false };
  const user = await readOne(path.join(claudeDir, 'settings.json'));
  if (user.wrong) return { days: null, from: 'user', file: user.file, paused: true };
  const base = { days: user.days || DEFAULT_DAYS, from: user.days ? 'user' : 'default', file: user.file || null, paused: false };
  // Not on a network share: only a transcript names it, and asking there tells it who asks.
  if (!projectPath || !path.isAbsolute(projectPath) || /^[\\/]{2}/.test(projectPath)) return base;
  for (const name of ['settings.local.json', 'settings.json']) {
    const own = await readOne(path.join(projectPath, '.claude', name));
    if (own.days) return own.days < base.days ? { days: own.days, from: 'project', file: own.file, paused: false } : base;
  }
  return base;
}

/** When a file last written at mtimeMs is old enough. */
const deletesAt = (mtimeMs, days) => mtimeMs + days * DAY_MS;

module.exports = { readRetention, deletesAt, DEFAULT_DAYS, DAY_MS };
