'use strict';

// Loaded into the main process before the app (electron -r), by late-comers.js only: answers
// that come late, as from a slow disk, a slow Git or a slow network, one kind at a time.
//
//   globalThis.smokeLate   { channel: ms }: the answer to a question of a page is held back so long
//   globalThis.smokeAsked  the channels that were asked, since it was last emptied
//
// The work itself is done at once: what is late is only the answer.

const { ipcMain } = require('electron');

globalThis.smokeLate = {};
globalThis.smokeAsked = [];
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, handler) => handle(channel, async (...call) => {
  if (globalThis.smokeAsked.length < 5000) globalThis.smokeAsked.push(channel);
  const ms = globalThis.smokeLate[channel] || 0;
  try { return await handler(...call); } finally {
    if (ms) await new Promise((resolve) => setTimeout(resolve, ms));
  }
});
