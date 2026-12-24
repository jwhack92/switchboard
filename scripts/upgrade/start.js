'use strict';

// Starts one version after the other on the same invented folder. For run.js and real.js.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, waitFor } = require('../smoke/app');
const { smokeEnv } = require('../smoke/folders');
const { makeRunFolder } = require('../smoke/run-folder');
const { writeStandin, pathDirs, proveStandin } = require('../smoke/standin');
const { tables } = require('./look');

const REPO = path.join(__dirname, '..', '..');
const ELECTRON = "process.mainModule.require('electron')";
const LISTED = 'typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && cachedAllProjects.length > 0';

/** One start of a version on the folder. out: where its log goes. */
async function start(run, appDir, { windows = 1, out }) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), appDir, inspect: true });
  const pages = await app.windows(windows);
  await pages[0].waitFor('the list', LISTED, 60000);
  return { app, pages, page: pages[0], main: await app.main() };
}

/** Quits as the menu does, and waits for the end. */
async function quit({ app, main }) {
  await main.value(`void setTimeout(() => ${ELECTRON}.app.quit(), 200)`);
  main.ws.terminate(); // Node does not end while a debugger is connected
  await waitFor('the app to quit', () => app.exit, 20000);
  for (const page of app.pages) page.ws.terminate();
}

/** This version has read the transcripts again, if it wanted to. */
const settled = (run) => waitFor('the sessions to be read again', () => tables(run.data).settings.find((s) => s.key === 'sessionScanWanted')?.value !== true, 60000);

const KEPT = ['home', 'userData'];
/** The folder as it is now, to be put back before each trial. */
function keep(run, name) {
  for (const key of KEPT) execFileSync('cp', ['-a', run[key], path.join(run.root, `${name}-${key}`)]);
}
function putBack(run, name) {
  for (const key of KEPT) {
    fs.rmSync(run[key], { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); // Windows still has files of an app that has just quit
    execFileSync('cp', ['-a', path.join(run.root, `${name}-${key}`), run[key]]);
  }
}

/** The folder of a run. folders: { key: name }, the folders the user works in. */
function makeRun(folders) {
  // From a git worktree this version takes a data folder of its own (worktree-data-dir.js),
  // and everything would look lost.
  if (fs.existsSync(path.join(REPO, '.git')) && fs.statSync(path.join(REPO, '.git')).isFile()) {
    console.error('This folder is a git worktree. Use a clone, or an export with git archive.');
    process.exit(2);
  }
  const run = makeRunFolder('switchboard-upgrade-', (at) => ({
    home: at('home'), data: at('home', '.switchboard'), userData: at('user-data'), bin: at('home', 'smoke-bin'), runDir: at('programs'),
    ...Object.fromEntries(Object.entries(folders).map(([key, name]) => [key, at('work', name)])),
  }));
  run.folders = Object.fromEntries(Object.keys(folders).map((key) => [key, run[key]]));
  run.word = `w${process.pid}`;
  run.env = smokeEnv(process.env, { home: run.home, data: run.data, pathDirs: pathDirs(process.env.PATH, run.bin) });
  delete run.env.SWITCHBOARD_DATA_DIR; // as the user has it: in the home, and Chromium's files elsewhere
  fs.writeFileSync(path.join(run.root, 'agents.json'), '[]');
  writeStandin(run);
  proveStandin(run);
  return run;
}

/** Notes of the app for itself: when it wrote the open sessions down, that a scan is wanted, which folders it ran from, when it made the databases smaller,
 * and when it told of a limit that rose fast: an older version leaves that out, and what rose before a start is never told. */
const unexpected = (list) => list.filter((line) => !/^settings > (sessionScanWanted|sessionRestore > savedAt|programCopies|dataTidied|planUse > (value > )?told > rise)/.test(line));

/** The questions and notices a start puts over or into the page. */
const ASKED = `[...document.querySelectorAll('.app-dialog, .restore-bar, #main-fault-notice, #status-bar-notices > *, #program-notice, .modal-overlay, [role="alertdialog"], [role="dialog"]')].filter((el) => el.offsetParent || getComputedStyle(el).position === 'fixed' && el.offsetHeight).map((el) => el.textContent.trim().replace(/\\s+/g, ' ').slice(0, 200))`;

module.exports = { REPO, ELECTRON, LISTED, ASKED, start, quit, settled, keep, putBack, makeRun, unexpected };
