'use strict';

// The stand-in of whole-day.js: `toil <seconds>` works as in many-printer.js, `hour <seconds> <minutes>` makes time
// go by fast as in hour-printer.js, and `ask` and `rest` change the state alone, for many sessions that ask together.

const fs = require('fs');
const os = require('os');
const path = require('path');
require('./many-printer');
require('./hour-printer');

const args = process.argv.slice(4);
const sessionId = args[args.indexOf('--resume') + 1];
let typed = '';
process.stdin.on('data', (chunk) => {
  for (const ch of String(chunk)) {
    if (ch !== '\r') { typed += ch; continue; }
    const asks = /ask$/.test(typed);
    if (asks || /rest$/.test(typed)) {
      fs.writeFileSync(path.join(os.homedir(), '.claude', 'sessions', `${process.pid}.json`), JSON.stringify({
        pid: process.pid, sessionId, cwd: process.cwd(), startedAt: Date.now() - Math.round(process.uptime() * 1000), statusUpdatedAt: Date.now(),
        status: asks ? 'waiting' : 'idle', ...(asks && { waitingFor: 'permission prompt' }),
      }));
    }
    typed = '';
  }
});
