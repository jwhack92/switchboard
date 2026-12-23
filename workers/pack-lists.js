'use strict';
// The thread in which switchboard.db is made smaller at a quit (db-pack.js). Neither step can be done
// in parts: the index is made anew in one transaction, and a VACUUM is one call. Here they hold nobody up.

const { parentPort, workerData } = require('worker_threads');
const Database = require('better-sqlite3');
const { packIfDue, noteOf } = require('../db-pack');

const { file, nowMs } = workerData;
const db = new Database(file, { fileMustExist: true });
try {
  db.pragma('synchronous = NORMAL');
  db.pragma('busy_timeout = 200'); // another program that has the file: next month
  parentPort.postMessage({ done: packIfDue(db, { file, nowMs, ...noteOf(db) }) });
} catch (err) {
  // Thrown out of here it would lose its words on the way: a SqliteError arrives without a message.
  parentPort.postMessage({ error: `${err.message} (${err.code || err.name})` });
} finally {
  db.close();
}
