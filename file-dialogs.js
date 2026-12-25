'use strict';
// The system's dialogs for a file (export, import), opened in the folder of the last one.
//
// The system did that by itself up to Electron 42. Since 43 a dialog without a folder of its
// own begins in Downloads each time: "Import settings" no longer opened where "Export
// settings" had just written. So the folder is remembered here, also over a restart. Without
// one that is still there nothing is said, and the dialog begins where Electron puts it.

const fs = require('fs');
const path = require('path');

/**
 * dialog      Electron's
 * lastFolder() / keep(folder)   the folder of the last file, stored by the caller
 * answers(folder)   whether its drive answers: a share that is gone must not hold the dialog up
 */
function fileDialogs({ dialog, lastFolder, keep, answers = async () => true, log }) {
  async function startingIn(options) {
    const wanted = options.defaultPath || '';
    if (path.isAbsolute(wanted)) return options;
    try {
      const folder = lastFolder();
      if (typeof folder !== 'string' || !path.isAbsolute(folder)) return options;
      if (!await answers(folder) || !(await fs.promises.stat(folder)).isDirectory()) return options;
      return { ...options, defaultPath: path.join(folder, wanted) };
    } catch {
      return options; // it is gone
    }
  }

  function chosen(file) {
    if (!file) return;
    // The file is chosen: a database that is busy is no reason to leave it.
    try {
      const folder = path.dirname(file);
      if (folder !== lastFolder()) keep(folder);
    } catch (err) { log.warn('[dialogs] the folder was not kept:', err.message); }
  }

  return {
    async showOpenDialog(win, options) {
      const result = await dialog.showOpenDialog(win, await startingIn(options));
      if (!result.canceled) chosen(result.filePaths?.[0]);
      return result;
    },
    async showSaveDialog(win, options) {
      const result = await dialog.showSaveDialog(win, await startingIn(options));
      if (!result.canceled) chosen(result.filePath);
      return result;
    },
  };
}

module.exports = { fileDialogs };
