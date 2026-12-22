'use strict';

// Stands in for the claude program in a smoke run. It is started by the
// `claude` starters that standin.js writes, never by hand:
//   node claude-standin.js <run folder> <word of this run> <Claude's arguments>
// Every start leaves <run folder>/<pid>.json, so the run knows what was started
// and can see that it is gone again.
//
// It answers a typed line with "heard: <line>". Some words make it do more:
//   stay    the end of its terminal no longer ends it
//   ask, work, rest   its status file says that it waits, is busy, or is idle
//   run, halt         prints numbered lines, and stops
//   full    goes full screen with the mouse and the paste marks on, and prints more than the app keeps
//   fail    prints a reason and ends by itself with code 3
// With SMOKE_LIVE set it works on its own instead (claude-live.js).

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
fs.writeFileSync(record + '.part', JSON.stringify({ pid: process.pid, word, sessionId, isStats, args, cwd: process.cwd() }));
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
} else if (process.env.SMOKE_LIVE) {
  require('./claude-live').live({ word, sessionId, remember, tellStatus });
} else {
  process.stdout.write(`\x1b]0;\u2733 Stand-in\x07stand-in ready ${word}\r\n> `);
  // A prompt it was started with is a turn, and the transcript begins with it.
  const prompt = args.length > 1 && !args.at(-1).startsWith('-') && !args.at(-2).startsWith('--') ? args.at(-1) : null;
  if (prompt) { process.stdout.write(`${prompt}\r\nheard: ${prompt}\r\n> `); remember(prompt); }
  let typed = '';
  let asked = false;
  let running = null;
  let lines = 0;
  process.stdin.on('data', (chunk) => {
    for (const ch of String(chunk)) {
      if (ch !== '\r') { typed += ch; process.stdout.write(ch); continue; }
      process.stdout.write(`\r\nheard: ${typed}\r\n> `);
      remember(typed);
      // Like a program that will not go: then the app has to end it, not only close its terminal.
      if (typed === 'stay') { process.on('SIGHUP', () => {}); process.stdin.on('error', () => {}); setInterval(() => {}, 1000); }
      if (typed === 'work' || typed === 'rest') tellStatus(typed === 'work' ? 'busy' : 'idle');
      if (typed === 'ask') tellStatus('waiting', 'permission prompt');
      else if (asked) tellStatus('idle'); // whatever was typed is the answer
      asked = typed === 'ask';
      if (typed === 'run') running = setInterval(() => process.stdout.write(`line ${++lines} of the run\r\n`), 2);
      if (typed === 'halt') { clearInterval(running); process.stdout.write(`the run ended after ${lines} lines\r\n`); }
      if (typed === 'full') process.stdout.write(`\x1b[?1049h\x1b[?1002;1006;2004h${`\x1b[H\x1b[2J${'the tide comes in '.repeat(100)}`.repeat(400)}\x1b[H\x1b[2Jfull screen\r\n`);
      if (typed === 'fail') { process.stdout.write('the harbor is closed\r\n', () => process.exit(3)); }
      typed = '';
    }
  });
}

/** Claude Code writes the transcript as it goes, and only a session with one is offered again. */
function remember(text, id = sessionId) {
  const dir = path.join(os.homedir(), '.claude', 'projects', encodeProjectPath(process.cwd()));
  fs.mkdirSync(dir, { recursive: true });
  const usage = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 3000, cache_creation_input_tokens: 40 };
  const line = (type, content, more) => JSON.stringify({
    type, sessionId: id, cwd: process.cwd(), timestamp: new Date().toISOString(), message: { role: type, content, ...more },
  }) + '\n';
  fs.appendFileSync(path.join(dir, `${id}.jsonl`),
    line('user', text) + line('assistant', [{ type: 'text', text: `heard: ${text}` }], { id: `msg_${process.pid}_${Date.now()}`, model: 'claude-smoke', usage }));
}

/** The file the real program keeps about itself, as cli-status.js reads it. The folder is there when a run wants it. Null takes it away. */
function tellStatus(status, waitingFor, id = sessionId) {
  const file = path.join(os.homedir(), '.claude', 'sessions', `${process.pid}.json`);
  if (!status) { fs.rmSync(file, { force: true }); return; }
  fs.writeFileSync(file, JSON.stringify({
    pid: process.pid, sessionId: id, cwd: process.cwd(), startedAt: Date.now() - Math.round(process.uptime() * 1000),
    status, statusUpdatedAt: Date.now(), waitingFor,
  }));
}
