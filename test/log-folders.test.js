'use strict';
// What git and the disk say names whole paths, and the log has the last name of each only
// (withoutFolders in log-detail.js). The page still gets the whole message.

const test = require('node:test');
const assert = require('node:assert/strict');

const PLACE = process.platform === 'win32' ? 'C:\\Users\\me\\private\\harbor' : '/home/me/private/harbor';
const MESSAGE = `fatal: '${PLACE}' is locked`;

function rig() {
  const lines = [];
  const handlers = new Map();
  const line = (...parts) => lines.push(parts.join(' '));
  return { lines, handlers, log: { info: line, warn: line, error: line }, ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } };
}

test('Merge into…: what git says is logged without its folders', async () => {
  const { lines, handlers, log, ipcMain } = rig();
  require('../git-land-ipc').registerGitLandIpc({
    ipcMain, log, projects: { attachedFolder: () => ({ path: PLACE }), ...require('../test-support/held-checkout') }, sessionFolders: () => [], worktrees: {},
    create: () => ({ merges: async () => { throw new Error(MESSAGE); } }),
  });
  const answer = await handlers.get('git-land')({ sender: { id: 1 } }, 'merges', { projectId: 'p', folderPath: PLACE });
  assert.deepEqual([answer.ok, answer.error], [false, MESSAGE]);
  assert.deepEqual(lines, ["[merge] merges: fatal: 'harbor' is locked"]);
});

test('Work of this session: what the reading says is logged without its folders', async () => {
  const { lines, handlers, log, ipcMain } = rig();
  require('../work-page').createWorkPage({
    projectsDir: PLACE, log, folderOf: () => null, sessionFiles: { ask: async () => ({ error: MESSAGE }) },
    cachedPath: () => null, livePath: () => null,
  }).registerIpc(ipcMain);
  assert.deepEqual(await handlers.get('session-work')({}, 's'), { error: MESSAGE });
  assert.deepEqual(lines, ["[work-page] session-work: fatal: 'harbor' is locked"]);
});
