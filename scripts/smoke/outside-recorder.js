'use strict';

// Loaded into the main process before the app (electron -r), by more.js only.
// Takes the place of the system's notifications, of the recycle bin and of the
// count on the taskbar, and notes when the computer is kept awake: a run has nobody to read them, and most Linux runners cannot show
// any. The folder in SMOKE_OUTSIDE gets one line in `log` for each, and a file
// `click` there is a click on the newest notification, a file `close` one on the
// close button of the window: the debugging port can only close a page, and the
// app is never asked then. A file `copied` holds the paths of files (JSON) that a
// file manager puts on the clipboard.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const electron = require('electron');

const dir = process.env.SMOKE_OUTSIDE;
const note = (what, more) => fs.appendFileSync(path.join(dir, 'log'), JSON.stringify({ what, ...more }) + '\n');
let newest = null;

// Electron's own objects, with the parts that reach the system replaced: the class itself cannot be.
const { Notification } = electron;
Notification.isSupported = () => true;
Notification.prototype.show = function show() {
  newest = this;
  note('shown', { title: this.title, body: this.body });
  setImmediate(() => this.emit('show', {}));
};
Notification.prototype.close = function close() { note('closed', { title: this.title }); };

// The hold on the computer's sleep: whether it is there, not what the system makes of it.
const { start, stop } = electron.powerSaveBlocker;
electron.powerSaveBlocker.start = (type) => { note('awake', { type }); return start.call(electron.powerSaveBlocker, type); };
electron.powerSaveBlocker.stop = (id) => { note('asleep'); return stop.call(electron.powerSaveBlocker, id); };

// The recycle bin: a folder of the run.
electron.shell.trashItem = async (file) => {
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  fs.renameSync(file, path.join(bin, path.basename(file)));
};

// A copy that takes long: while there is a file `hold`, none ends.
const { copyFile } = fs.promises;
fs.promises.copyFile = async (...args) => {
  while (fs.existsSync(path.join(dir, 'hold'))) await new Promise((resolve) => setTimeout(resolve, 50));
  return copyFile(...args);
};

// The browser: a run opens none.
electron.shell.openExternal = async (url) => { note('opened', { url }); };

electron.app.setBadgeCount = (n) => { note('count', { n }); return true; };
electron.BrowserWindow.prototype.setOverlayIcon = (_image, words) => note('count', { n: parseInt(words, 10) || 0 });

const requests = {
  click: () => newest?.emit('click', {}),
  close: () => electron.BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))?.close(),
  copied: (text) => {
    const uris = JSON.parse(text).map((file) => `${pathToFileURL(file)}\r\n`).join('');
    electron.clipboard.writeBuffer('text/uri-list', Buffer.from(uris));
    note('copied');
  },
};
setInterval(() => {
  for (const [name, act] of Object.entries(requests)) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    fs.unlinkSync(file);
    act(text);
  }
}, 100).unref();
