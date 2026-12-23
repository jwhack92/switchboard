'use strict';
// typed-owners.js: what main has to do with text that was typed and not sent (public/typed-drafts.js).
//
// The windows share one store on the disk, and each has its own entries there. Main says which
// windows there are, and gives what a closed one left to one of the others only: two that start at
// the same time both still see it, for each has a copy of the store of its own.
//
// What may not be on the disk, a text with a password in it, is kept here, in the memory of the
// app: also the session storage of a page is a file. So it outlives a reload and its window, and
// goes with the app.

function createTypedOwners({ ipcMain, registry, pid = process.pid, startedAt = Math.round(performance.timeOrigin) }) {
  // Never used again, not after a start either.
  const nameOf = (windowId) => `${pid}-${startedAt}-${windowId}`;
  const names = () => registry.allWindows().map((win) => nameOf(win.id));
  const loose = new Map();   // key → text, as the page writes it
  const given = new Set();   // keys of closed windows that another one has now
  const ownerOf = (key) => key.split('|', 2)[1];

  ipcMain.on('typed-owners', (event) => {
    const [own, open] = [nameOf(registry.windowIdOf(event)), names()];
    event.returnValue = { own, open, loose: [...loose].filter(([key]) => ownerOf(key) === own || !open.includes(ownerOf(key))) };
  });
  ipcMain.on('typed-claim', (event, key) => {
    const isFirst = typeof key === 'string' && !given.has(key);
    if (isFirst) given.add(key);
    event.returnValue = isFirst; // it cannot be read again
  });
  ipcMain.on('typed-loose', (_event, key, text) => {
    if (typeof key !== 'string') return;
    if (typeof text === 'string') loose.set(key, text); else loose.delete(key);
  });
  // Chromium writes the store of a page some seconds later, and after much typing minutes later.
  // The page that goes waits for the answer: what it sent before is here then, for the page after it.
  ipcMain.on('flush-typed', (event) => { event.sender.session.flushStorageData(); event.returnValue = true; });
}

module.exports = { createTypedOwners };
