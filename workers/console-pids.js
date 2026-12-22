'use strict';
// console-pids.js: a program of its own (terminal-pids.js starts it). Prints the pids of
// all processes in the console of the one it is given, as JSON. Windows only.
//
// It leaves its own console for the other one, so it cannot be a part of the app.

const path = require('path');

const { loadNativeModule } = require(path.join(path.dirname(require.resolve('node-pty')), 'utils'));

const pids = loadNativeModule('conpty_console_list').module.getConsoleProcessList(Number(process.argv[2]));
process.stdout.write(JSON.stringify(pids.filter((pid) => pid !== process.pid)));
