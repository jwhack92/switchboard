'use strict';
// npm run try [-- --new]
//
// Starts this version beside the Switchboard in use, on a copy of its data: to look at
// a branch with one's own sessions in the list before changing to it. The copy is made
// at the first start and with --new. In it no scheduled task is on, nothing is reopened,
// and pinned sessions are not copied again. The transcripts are the real ones, so
// a session that goes on here goes on for good. Delete the folder when done.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync, spawn } = require('child_process');

const APP = path.join(__dirname, '..');
const FROM = path.join(os.homedir(), '.switchboard');
const TO = path.join(os.homedir(), '.switchboard-try');
const FILES = ['switchboard.db', 'token-usage.db'];

/** What must not happen twice while the app in use runs. db: the copy. */
function quieten(db) {
  db.prepare('UPDATE schedules SET enabled = 0').run();
  const row = db.prepare("SELECT value FROM settings WHERE key = 'global'").get();
  const settings = row ? JSON.parse(row.value) : {};
  delete settings.windowLayout;
  // The key and GitHub's answers belong to the app in use; a second icon beside the clock looks the same.
  Object.assign(settings, { restoreOnStartup: 'off', keepCopiesGb: 0, everywhereKey: '', answerKey: '', trayIcon: false, pullChecks: false });
  db.prepare("INSERT INTO settings (key, value) VALUES ('global', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(settings));
}

/** Runs in Electron as Node: the database module is built for it. */
async function copyData() {
  const Database = require('better-sqlite3');
  fs.mkdirSync(TO, { recursive: true });
  for (const file of FILES) {
    if (!fs.existsSync(path.join(FROM, file))) continue;
    const from = new Database(path.join(FROM, file), { readonly: true, fileMustExist: true });
    // A whole one or none: a copy that was cut short would be taken for the real one next time.
    const part = path.join(TO, `${file}.part`);
    try { await from.backup(part); } finally { from.close(); }
    if (file === FILES[0]) {
      const db = new Database(part);
      try { quieten(db); db.pragma('journal_mode = DELETE'); } finally { db.close(); }
    }
    fs.renameSync(part, path.join(TO, file));
  }
}

/** Whether a Switchboard runs on this copy, on Linux and the Mac: Chromium keeps a link to "<computer>-<pid>" there. */
function isInUse(dir) {
  try {
    process.kill(Number(/-(\d+)$/.exec(fs.readlinkSync(path.join(dir, 'electron', 'SingletonLock')))[1]), 0);
    return true;
  } catch (err) { return err.code === 'EPERM'; }
}

/**
 * Takes the copy away, whole or not at all: under the app that uses it, half of its files would be gone.
 * On Windows a folder with an open file in it cannot get another name; elsewhere it could, so that is asked first.
 */
function removeCopy(dir) {
  if (!fs.existsSync(dir)) return;
  if (process.platform !== 'win32' && isInUse(dir)) throw Object.assign(new Error('it is in use'), { code: 'EBUSY' });
  const old = `${dir}.old-${process.pid}`;
  fs.renameSync(dir, old);
  fs.rmSync(old, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

function main() {
  const electron = require('electron');
  const { ELECTRON_RUN_AS_NODE: _asNode, SWITCHBOARD_HOT_RELOAD: _reload, ...env } = process.env;
  if (process.argv.includes('--new')) {
    try { removeCopy(TO); } catch (err) {
      console.error(`${TO} is in use. Quit the Switchboard you started here first. (${err.code})`);
      process.exit(1);
    }
  }
  if (!fs.existsSync(path.join(TO, FILES[0]))) {
    console.log(`Copying the data to ${TO}`);
    const { status } = spawnSync(electron, [__filename, '--copy'], { cwd: APP, stdio: 'inherit', env: { ...env, ELECTRON_RUN_AS_NODE: '1' } });
    if (status !== 0) { console.error('The data could not be copied.'); process.exit(1); }
  }
  console.log('Starting beside the Switchboard in use. Scheduled tasks are off in this one.');
  spawn(electron, ['.'], { cwd: APP, stdio: 'inherit', env: { ...env, SWITCHBOARD_DATA_DIR: TO } })
    .on('exit', (code) => process.exit(code ?? 1));
}

if (require.main === module) {
  if (process.argv.includes('--copy')) copyData().catch((err) => { console.error(err.message); process.exit(1); });
  else main();
}

module.exports = { quieten, removeCopy };
