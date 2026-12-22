'use strict';

// Stands in for the claude program in a smoke run. It is started by the
// `claude` starters that standin.js writes, never by hand:
//   node claude-standin.js <run folder> <word of this run> <Claude's arguments>
// Every start leaves <run folder>/<pid>.json, so the run knows what was started
// and can see that it is gone again.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');

const [runDir, word, ...args] = process.argv.slice(2);
if (args[0] === '--smoke-proof') {
  console.log(`stand-in ${word}`);
  process.exit(0);
}

const after = (flag) => (args.includes(flag) ? args[args.indexOf(flag) + 1] : null);
const isStats = args.includes('/stats');
const sessionId = after('--resume') || after('--session-id');
// Written whole or not at all: the run may read it at any moment.
const record = path.join(runDir, `${process.pid}.json`);
fs.writeFileSync(record + '.part', JSON.stringify({ pid: process.pid, word, sessionId, isStats, args }));
fs.renameSync(record + '.part', record);

if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.resume(); // stays until it is stopped, or until the run has cleaned up
setInterval(() => { if (!fs.existsSync(record)) process.exit(0); }, 500).unref();

if (isStats) {
  // What the app waits for: the cache file, then the word "streak" on screen.
  const day = (back) => new Date(Date.now() - back * 86400000).toISOString().slice(0, 10);
  fs.writeFileSync(path.join(os.homedir(), '.claude', 'stats-cache.json'), JSON.stringify({
    version: 1, lastComputedDate: day(1), totalSessions: 3, totalMessages: 90,
    dailyActivity: [1, 2, 3].map((n) => ({ date: day(n), messageCount: n * 15, sessionCount: 1, toolCallCount: n })),
    dailyModelTokens: [], modelUsage: {}, hourCounts: {},
  }));
  process.stdout.write('Current streak: 3 days\r\n');
} else {
  process.stdout.write(`\x1b]0;\u2733 Stand-in\x07stand-in ready ${word}\r\n> `);
  let typed = '';
  process.stdin.on('data', (chunk) => {
    for (const ch of String(chunk)) {
      if (ch !== '\r') { typed += ch; process.stdout.write(ch); continue; }
      process.stdout.write(`\r\nheard: ${typed}\r\n> `);
      remember(typed);
      // Like a program that will not go: then the app has to end it, not only close its terminal.
      if (typed === 'stay') { process.on('SIGHUP', () => {}); process.stdin.on('error', () => {}); setInterval(() => {}, 1000); }
      typed = '';
    }
  });
}

/** Claude Code writes the transcript as it goes, and only a session with one is offered again. */
function remember(text) {
  const dir = path.join(os.homedir(), '.claude', 'projects', encodeProjectPath(process.cwd()));
  fs.mkdirSync(dir, { recursive: true });
  const line = (type, content) => JSON.stringify({
    type, sessionId, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role: type, content },
  }) + '\n';
  fs.appendFileSync(path.join(dir, `${sessionId}.jsonl`),
    line('user', text) + line('assistant', [{ type: 'text', text: `heard: ${text}` }]));
}
