'use strict';

// The temporary folder of a run that starts the real app: made, asked about
// the programs in it, and taken away. For the smoke check and the bench.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { waitFor } = require('./app');
const { realFolders, refuseFolders, accountHomes } = require('./folders');

function isAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
}

/**
 * Makes the folder and the ones in it: layout(at) names them. Refuses before it writes anything
 * into it. Answers { root, ...them }.
 */
function makeRunFolder(prefix, layout) {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), prefix));
  const folders = layout((...parts) => path.join(root, ...parts));
  const why = refuseFolders(root, folders, realFolders(process.env, accountHomes()));
  if (why) {
    fs.rmdirSync(root);
    throw new Error(`refused: ${why}`);
  }
  for (const dir of Object.values(folders)) fs.mkdirSync(dir, { recursive: true });
  return { root, ...folders };
}

/** What the stand-in left behind for each start (claude-standin.js). */
const programs = (run) => fs.readdirSync(run.runDir).filter((f) => f.endsWith('.json'))
  .map((f) => JSON.parse(fs.readFileSync(path.join(run.runDir, f), 'utf8')));

/**
 * Those that run now. A pid alone does not tell: Windows gives the
 * one of a program that has ended to the next that starts, of any kind. The
 * stand-in marks its record twice a second.
 */
const running = (run) => programs(run)
  .filter(({ pid, ended }) => !ended && isAlive(pid) && Date.now() - fs.statSync(path.join(run.runDir, `${pid}.json`)).mtimeMs < 10000);

/** The pid of the process that keeps the terminals of this run's app (terminal-holder.js), or null. */
function heldBy(run) {
  // With a data folder of its own Chromium's files are in that, else where a user has them (scripts/upgrade).
  for (const dir of [path.join(run.data, 'electron'), run.userData]) {
    try {
      const { pid } = JSON.parse(fs.readFileSync(path.join(dir, 'terminals', 'holder.json'), 'utf8'));
      if (isAlive(pid)) return pid;
    } catch { /* none was there */ }
  }
  return null;
}

async function cleanUp(run) {
  run.over = true;
  if (run.app) await run.app.kill().catch((err) => console.log(`NOTE ${err.message}`));
  const holder = heldBy(run);
  if (holder) try { process.kill(holder); } catch { /* it has just ended */ }
  // A stand-in that is left ends when its record goes. No kill by pid: Windows gives those out again soon.
  // One that starts just now can write its own while they go: then the loop below takes the rest.
  try { fs.rmSync(run.runDir, { recursive: true, force: true }); } catch { /* see above */ }
  // A program that has just ended can still hold a file (Windows) or write one.
  await waitFor('the temporary folder to be removable', () => {
    fs.rmSync(run.root, { recursive: true, force: true });
    return !fs.existsSync(run.root);
  }).catch((err) => console.log(`NOTE ${err.message}: ${run.root}`));
}

module.exports = { makeRunFolder, isAlive, programs, running, heldBy, cleanUp };
