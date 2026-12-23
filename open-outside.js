'use strict';
// open-outside.js: hands a file from the viewer to the system, in its default
// program or in the file manager.
//
// The path comes from the page, and what is at it was written by a session, a
// repository or a download. To "open" a program or a script is to start it. So
// this decides, not the page, and by the real file behind every link:
//
//   - only the types below are opened. They are shown by a program and cannot
//     hold one themselves. Left out for that reason: SVG and HTML (a browser
//     runs their scripts), the old .doc, .xls and .ppt and the .docm kind
//     (macros), and source code: Windows starts a .js or .py that is opened.
//   - a file that begins like a program is not opened, whatever its name says.
//   - nothing on the network, no device, no stream of a file (`a.exe:b.txt`).
//
// Everything else can only be shown in its folder, which starts nothing.

const fs = require('fs');
const path = require('path');
const { isLocalFolder } = require('./terminal-file-links');
const folderAccess = require('./folder-access');

const SHOWN_TYPES = new Set([
  '.txt', '.text', '.log', '.md', '.markdown', '.csv', '.tsv', '.json', '.yaml', '.yml',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.bmp', '.ico', '.avif', '.heic', '.tif', '.tiff',
  '.pdf',
  '.docx', '.xlsx', '.pptx',
]);

// Windows, Linux, macOS (four ways), and a script with its interpreter.
const PROGRAM_STARTS = ['4d5a', '7f454c46', 'feedface', 'feedfacf', 'cefaedfe', 'cffaedfe', 'cafebabe', '2321'];

const NOT_OPENED = 'Switchboard does not open this kind of file, as it could start a program. Use "Show in folder".';

function createOpenOutside({ shell, platform = process.platform, fsp = folderAccess.fsp }) {
  const paths = platform === 'win32' ? path.win32 : path.posix;

  const isLocal = file => isLocalFolder(file, platform) && !(platform === 'win32' && file.slice(2).includes(':'));

  /** The real path of a local file, or null. */
  async function realFile(filePath) {
    if (typeof filePath !== 'string' || !isLocal(filePath)) return null;
    // Before the disk is asked: a link can lead to the network.
    const real = await fsp.realpath(filePath);
    return isLocal(real) ? real : null;
  }

  async function beginsLikeAProgram(file) {
    const handle = await fsp.open(file, 'r');
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(4), 0, 4, 0);
      const start = buffer.toString('hex', 0, bytesRead);
      return PROGRAM_STARTS.some(one => start.startsWith(one));
    } finally { await handle.close(); }
  }

  /** The path that may be opened for `filePath`, or null. */
  async function openable(filePath) {
    try {
      const real = await realFile(filePath);
      if (!real || !SHOWN_TYPES.has(paths.extname(real).toLowerCase())) return null;
      if (!(await fsp.stat(real)).isFile() || await beginsLikeAProgram(real)) return null;
      return real;
    } catch (err) {
      if (err.code === 'NOT_REACHABLE') throw err;
      return null;
    }
  }

  return {
    canOpen: async filePath => !!await openable(filePath).catch(() => null),

    async open(filePath) {
      let real;
      try { real = await openable(filePath); } catch (err) { return { ok: false, error: err.message }; }
      if (!real) return { ok: false, error: NOT_OPENED };
      const error = await shell.openPath(real);
      return error ? { ok: false, error } : { ok: true };
    },

    /** The file itself, not what a link leads to: that is the one with this name. */
    async reveal(filePath) {
      try {
        if (typeof filePath !== 'string' || !isLocal(filePath)) throw new Error('This is not a file on this computer.');
        await fsp.lstat(filePath);
        shell.showItemInFolder(paths.normalize(filePath));
        return { ok: true };
      } catch (err) {
        return { ok: false, error: err.code === 'ENOENT' ? 'The file is no longer there.' : err.message };
      }
    },
  };
}

// To macOS these folders are programs, or parts of one: opening one starts or installs it.
const BUNDLE = /\.(?:app|appex|xpc|service|pkg|mpkg|workflow|action|prefpane|saver|bundle|plugin|qlgenerator|mdimporter|scptd|wdgt)$/i;

/**
 * Opens a folder in the file manager; one that macOS would start is shown in
 * the folder it is in. Answers as shell.openPath: '' or what went wrong.
 */
async function openFolder(folder, { shell, platform = process.platform, fsp = fs.promises }) {
  if (platform === 'darwin') {
    const real = await fsp.realpath(folder);
    const holdsProgram = () => fsp.stat(path.join(real, 'Contents', 'Info.plist')).then(() => true, () => false);
    if (BUNDLE.test(folder) || BUNDLE.test(real) || await holdsProgram()) {
      shell.showItemInFolder(folder);
      return '';
    }
  }
  return shell.openPath(folder);
}

/** The three calls of the page. */
function registerOpenOutside(ipcMain, options) {
  const outside = createOpenOutside(options);
  ipcMain.handle('can-open-in-default-program', (_event, filePath) => outside.canOpen(filePath));
  ipcMain.handle('open-in-default-program', (_event, filePath) => outside.open(filePath));
  ipcMain.handle('show-file-in-folder', (_event, filePath) => outside.reveal(filePath));
}

module.exports = { createOpenOutside, registerOpenOutside, openFolder, SHOWN_TYPES };
