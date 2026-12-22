'use strict';

// What the runs with notes (notes.js, graph.js) share: temporary folders, and
// the setting that names a knowledge folder.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { realFolders, refuseFolders, smokeEnv, accountHomes } = require('./folders');
const { pathDirs } = require('./standin');

const repo = path.join(__dirname, '..', '..');

function setUp() {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'switchboard-notes-'));
  const at = (...parts) => path.join(root, ...parts);
  const folders = { home: at('home'), data: at('data'), userData: at('user-data'), harbor: at('work', 'harbor'), lighthouse: at('work', 'lighthouse'), kb: at('work', 'harbor-book') };
  const why = refuseFolders(root, folders, realFolders(process.env, accountHomes()));
  if (why) {
    fs.rmdirSync(root);
    throw new Error(`refused: ${why}`);
  }
  for (const dir of Object.values(folders)) fs.mkdirSync(dir, { recursive: true });
  // No claude in this run: nothing here starts a session.
  return { root, ...folders, env: smokeEnv(process.env, { home: folders.home, data: folders.data, pathDirs: pathDirs(process.env.PATH, at('no-program')) }) };
}

/** The setting as the folder picker would write it; the picker itself is the system's and cannot be driven. */
function chooseFolders(run, dirs) {
  const code = `const db = require(${JSON.stringify(path.join(repo, 'db.js'))}); db.setSetting('knowledgeFolders', ${JSON.stringify(dirs)}); db.closeDb();`;
  const done = spawnSync(require('electron'), ['-e', code], { cwd: repo, env: { ...run.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' });
  if (done.status !== 0) throw new Error(`the setting could not be written: ${done.stderr}`);
}

module.exports = { setUp, chooseFolders };
