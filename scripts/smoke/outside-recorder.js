'use strict';

// Loaded into the main process before the app (electron -r), by more.js only.
// Takes the place of the system's notifications, of the recycle bin and of the
// count on the taskbar, and notes when the computer is kept awake: a run has nobody to read them, and most Linux runners cannot show
// any. The folder in SMOKE_OUTSIDE gets one line in `log` for each, and a file
// `click` there is a click on the newest notification, a file `close` one on the
// close button of the window: the debugging port can only close a page, and the
// app is never asked then. A file `copied` holds the paths of files (JSON) that a
// file manager puts on the clipboard, a file `memory` what the status bar shows.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const electron = require('electron');

const dir = process.env.SMOKE_OUTSIDE;
const note = (what, more) => fs.appendFileSync(path.join(dir, 'log'), JSON.stringify({ what, at: Date.now(), ...more }) + '\n');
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

// A copy that takes long: while there is a file `hold`, none ends. Also one of which nothing is
// copied, because the name is taken or the file is gone: its first look at a file beside this folder waits.
const { copyFile, realpath } = fs.promises;
const letGo = async () => { while (fs.existsSync(path.join(dir, 'hold'))) await new Promise((resolve) => setTimeout(resolve, 50)); };
fs.promises.copyFile = async (...args) => { await letGo(); return copyFile(...args); };
fs.promises.realpath = async (file, ...more) => {
  if (path.dirname(String(file)) === path.dirname(dir)) await letGo();
  return realpath(file, ...more);
};

// The browser: a run opens none.
electron.shell.openExternal = async (url) => { note('opened', { url }); };
// Nor the program for a file or a folder.
electron.shell.openPath = async (file) => { note('opened path', { file }); return ''; };
electron.shell.showItemInFolder = (file) => { note('shown in folder', { file }); };

// The keys that work everywhere: a run takes none from the system, and a file `key`
// is a press of the one it names, or of the one there is. One key is another program's.
const everywhere = new Map();
electron.globalShortcut.register = (key, run) => {
  if (key === 'Ctrl+Alt+F9') return false;
  everywhere.set(key, run);
  note('key', { key });
  return true;
};
electron.globalShortcut.unregister = (key) => { everywhere.delete(key); note('key-gone', { key }); };
electron.BrowserWindow.prototype.blur = function blur() { note('back'); };
electron.BrowserWindow.prototype.isFocused = function isFocused() { return this === front; };
let front = null; // without a desktop no window is reliably in front: the one that was asked to be
const { focus } = electron.BrowserWindow.prototype;
electron.BrowserWindow.prototype.focus = function focusIt() { front = this; note('front', { id: this.id }); return focus.call(this); };

// The small window for answers: when it comes and goes.
// By its title until its page is there: a slow computer shows it before, and it has no address then.
const isBox = (win) => win.webContents.getURL().endsWith('/answer-box.html') || (!win.webContents.getURL() && win.getTitle() === 'Answer a session');
const { show, hide } = electron.BrowserWindow.prototype;
electron.BrowserWindow.prototype.show = function showIt() { show.call(this); if (isBox(this)) note('box-shown', this.getBounds()); };
electron.BrowserWindow.prototype.hide = function hideIt() { hide.call(this); if (isBox(this)) note('box-hidden'); };

// The icon in the notification area: `tray` is a click on it, `tray-menu` one on the
// line of its menu that begins with the text in the file.
let tray = null;
let trayMenu = null;
const { setToolTip, destroy } = electron.Tray.prototype;
Object.assign(electron.Tray.prototype, {
  setToolTip(text) { tray = this; note('tray', { text }); return setToolTip.call(this, text); },
  setContextMenu(menu) { trayMenu = menu; },
  popUpContextMenu(menu) { trayMenu = menu; },
  destroy() { tray = null; note('tray-gone'); return destroy.call(this); },
});
// The folder that is chosen is the one in the file `folder`.
electron.dialog.showOpenDialog = async (_win, options) => {
  note('open dialog', { title: options.title, defaultPath: options.defaultPath });
  const file = path.join(dir, 'folder');
  return fs.existsSync(file) ? { canceled: false, filePaths: [fs.readFileSync(file, 'utf8')] } : { canceled: true, filePaths: [] };
};
// And a file is saved where the file `save` says.
electron.dialog.showSaveDialog = async (_win, options) => {
  note('save dialog', { title: options.title, defaultPath: options.defaultPath });
  const file = path.join(dir, 'save');
  return fs.existsSync(file) ? { canceled: false, filePath: fs.readFileSync(file, 'utf8') } : { canceled: true };
};
// The recycle bin: a folder of the run. Runners have none, and a user's own is not for this.
electron.shell.trashItem = async (file) => {
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const name = path.basename(file);
  const there = fs.readdirSync(bin);
  fs.renameSync(file, path.join(bin, there.includes(name) ? `${there.length}-${name}` : name));
  note('binned', { file });
};

electron.app.setBadgeCount = (n) => { note('count', { n }); return true; };
electron.BrowserWindow.prototype.setOverlayIcon = (_image, words) => note('count', { n: parseInt(words, 10) || 0 });

const requests = {
  click: () => newest?.emit('click', {}),
  key: (name) => { note('pressed'); (everywhere.get(name) || [...everywhere.values()][0])?.(); },
  away: () => { front = null; },
  tray: () => tray?.emit('click', {}),
  'tray-menu': (text) => {
    tray?.emit('right-click', {});
    note('menu', { labels: trayMenu.items.map((item) => item.label) });
    trayMenu.items.find((item) => item.label.startsWith(text))?.click();
  },
  close: () => electron.BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))?.close(),
  copied: async (text) => {
    const uris = JSON.parse(text).map((file) => `${pathToFileURL(file)}\r\n`).join('');
    const { clipboard, ClipboardItem } = electron;
    if (ClipboardItem) await clipboard.write([new ClipboardItem({ 'text/uri-list': uris })]); // since Electron 44
    else clipboard.writeBuffer('text/uri-list', Buffer.from(uris));
    note('copied');
  },
  // What the status bar is told, for a computer that is short of memory or space.
  memory: (text) => { for (const win of electron.BrowserWindow.getAllWindows()) win.webContents.send('session-memory', JSON.parse(text)); },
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
