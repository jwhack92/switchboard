'use strict';

// Loaded into the main process before the app (electron -r), by late-ends.js only: the order of a quit
// on Windows, where node-pty can tell the end of a terminal after its program has ended and the wait of
// quit-wait.js is over. pty-quit.js hears of each end at once. Main hears of those of the quit only when
// the databases are closed, and the app then stays for a moment, for all else that comes late: on
// Windows node-pty itself tells an end a second after it, so none may be there to hold back yet.
//
// The file in SMOKE_LATE gets one line (JSON) for each:
//   { told }            so many ends main heard of after the databases were closed
//   { used, sql }       a closed database was asked for something, and where from

const fs = require('fs');
const { app } = require('electron');
const nodePty = require('node-pty');
const Database = require('better-sqlite3');

const STAY_MS = Number(process.env.SMOKE_LATE_STAY) || 2500;
const note = (what) => fs.appendFileSync(process.env.SMOKE_LATE, JSON.stringify(what) + '\n');
let quits = false;
let isClosed = false;
let told = 0;
const held = [];

const { spawn } = nodePty;
nodePty.spawn = (...args) => {
  const terminal = spawn(...args);
  const { onExit } = terminal;
  let listeners = 0;
  Object.defineProperty(terminal, 'onExit', { value: (listener) => {
    const isFirst = listeners++ === 0; // that of pty-quit.js
    return onExit.call(terminal, (end) => {
      if (isFirst || !quits) { listener(end); return; }
      const tell = () => { told++; listener(end); };
      if (isClosed) tell(); else held.push(tell);
    });
  } });
  return terminal;
};

const { prepare } = Database.prototype;
let isWatched = false;
Database.prototype.prepare = function (...args) {
  const statement = prepare.apply(this, args);
  if (isWatched) return statement;
  isWatched = true;
  const all = Object.getPrototypeOf(statement);
  for (const name of ['run', 'get', 'all', 'iterate']) {
    const real = all[name];
    all[name] = function (...values) {
      if (!this.database.open) note({ used: new Error().stack.split('\n').slice(2, 9).map((line) => line.trim()), sql: this.source.slice(0, 80) });
      return real.apply(this, values);
    };
  }
  return statement;
};

app.on('before-quit', () => { quits = true; });
// After those of main.js, one of which closes the databases.
app.whenReady().then(() => app.on('will-quit', (event) => {
  if (event.defaultPrevented || isClosed) return;
  isClosed = true;
  event.preventDefault();
  setImmediate(() => { for (const tell of held.splice(0)) tell(); });
  setTimeout(() => { note({ told }); app.quit(); }, STAY_MS);
}));
