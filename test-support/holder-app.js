'use strict';
// test-support/holder-app.js: a process that plays the app for
// test/terminal-holder-real.test.js, to be ended by it:
//   node holder-app.js <folder> <JSON: { file, script, version }> <program> <arguments...>
// It runs the program in a held terminal, and says with one line of JSON on its
// output when the program has printed "ready". Then it stays until it is ended.

const { createHolderClient } = require('../terminal-holder-client');

const [dir, place, file, ...args] = process.argv.slice(2);
const log = { info() {}, warn: console.error, error: console.error };
const client = createHolderClient({ dir, place: { prepare: async () => JSON.parse(place) }, log });
const term = client.spawn(file, args, { cols: 100, rows: 30, cwd: dir }, { note: { of: process.pid } });
let text = '';
term.onData((data) => {
  text += data;
  if (!text.includes('ready')) return;
  text = '';
  console.log(JSON.stringify({ key: term.key, pid: term.pid }));
});
setInterval(() => {}, 1000);
