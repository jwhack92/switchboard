'use strict';
// From a project's folders to claude's --add-dir: projects.launchContext, then
// mergeAddDirs, then the harness's buildLaunchArgs, as open-terminal in main.js
// calls them. A folder's name may hold a comma; the text typed in the settings
// is separated by commas.

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('os');
const path = require('path');

const projects = require('../projects');
const { buildLaunchArgs } = require('../harnesses/claude');

const at = (...parts) => path.join(os.tmpdir(), 'sb-no-such-folder', ...parts);
const ROOT = at('Clients', 'Acme, Inc', 'project');
const API = at('Acme, Inc', 'api');

/** The --add-dir values of a new session in `cwd` with `typed` in the settings. */
function addDirsOf(typed, cwd) {
  projects.init({
    db: { getProject: () => ({ id: 'p1', root: ROOT }), listProjectFolders: () => [{ path: API, mode: 'direct' }] },
    log: {},
  });
  const addDirs = projects.mergeAddDirs(typed, projects.launchContext('p1', cwd).addDirs);
  const args = buildLaunchArgs({ sessionId: 's', isNew: true, options: { addDirs } });
  return args.filter((_, i) => args[i - 1] === '--add-dir');
}

test('project-add-dirs: a folder with a comma in its path is one --add-dir, an attached one and the project itself', () => {
  assert.deepEqual(addDirsOf('', at('elsewhere')), [ROOT, API]);
  assert.deepEqual(addDirsOf(undefined, ROOT), [API]);
});

test('project-add-dirs: the typed folders are still split at commas and come first; none is there twice', () => {
  assert.deepEqual(addDirsOf(' /one, ,/two ', at('elsewhere')), ['/one', '/two', ROOT, API]);
  assert.deepEqual(projects.mergeAddDirs('/one,/two', ['/two', '/three']), ['/one', '/two', '/three']);
  assert.deepEqual(projects.mergeAddDirs(['/a, b'], ['/a, b', '/c']), ['/a, b', '/c'], 'a list goes through whole');
});
