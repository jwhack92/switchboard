'use strict';

// Loaded into the main process before the app (electron -r), by more.js only.
// Takes the place of the system's notifications and of the count on the
// taskbar: a run has nobody to read them, and most Linux runners cannot show
// any. The folder in SMOKE_OUTSIDE gets one line in `log` for each, and a file
// `click` there is a click on the newest notification.

const fs = require('fs');
const path = require('path');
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

electron.app.setBadgeCount = (n) => { note('count', { n }); return true; };
electron.BrowserWindow.prototype.setOverlayIcon = (_image, words) => note('count', { n: parseInt(words, 10) || 0 });

setInterval(() => {
  const click = path.join(dir, 'click');
  if (!fs.existsSync(click)) return;
  fs.unlinkSync(click);
  newest?.emit('click', {});
}, 100).unref();
