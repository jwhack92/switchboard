// git-graph-ipc.js: the History view's channels (git-graph-service.js reads
// git, git-graph-watch.js looks for changes).
//
// The page never names a folder of its own. It names a session, whose folder
// main knows, or a project and one of the folders attached to it. Every answer
// is an object: { ok: true, ... } or { ok: false, error }.

const fsp = require('fs/promises');
const folderAccess = require('./folder-access');

function registerGitGraphIpc({
  ipcMain, log, registry, projectFolder, sessionFolders,
  service = require('./git-graph-service').createGitGraphService(),
  watches = require('./git-graph-watch').createGitGraphWatches(),
}) {
  async function folderOf(source) {
    const { sessionId, projectId, folderPath } = source || {};
    if (typeof sessionId === 'string') {
      const folders = sessionFolders(sessionId);
      if (!folders.length) throw new Error('The folder of this session is not known');
      for (const folder of await folderAccess.reachable(folders)) {
        const stat = await fsp.stat(folder).catch(() => null);
        if (stat && stat.isDirectory()) return folder;
      }
      return folders[0];
    }
    if (typeof projectId !== 'string' || typeof folderPath !== 'string') throw new Error('No session or project given');
    return projectFolder(projectId, folderPath);
  }

  const handle = (channel, read) => ipcMain.handle(channel, async (_event, source, ...args) => {
    try {
      return await read(await folderOf(source), ...args);
    } catch (err) {
      log.warn(`[git-history] ${channel}: ${err.message}`);
      return { ok: false, error: err.message };
    }
  });
  handle('git-graph-log', service.log);
  handle('git-graph-commit', service.commit);
  handle('git-graph-compare', service.compare);
  handle('git-graph-file-diff', service.fileDiff);
  handle('git-graph-file-pictures', service.filePictures);

  // viewId is the page's own number for the view, sent back with each change.
  ipcMain.handle('git-graph-watch', async (event, viewId, source) => {
    const win = registry.windowOf(event);
    if (!win || !Number.isInteger(viewId)) return { ok: false, error: 'Nothing to watch for' };
    return { ok: true, stamp: await watches.start(win, viewId, folderOf(source).then(service.repoDirs)) };
  });
  ipcMain.handle('git-graph-unwatch', (event, viewId) => {
    const win = registry.windowOf(event);
    if (win) watches.stop(win.id, viewId);
  });
}

module.exports = { registerGitGraphIpc };
