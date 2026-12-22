'use strict';

// Stands in for claude in the comparison (features.js): the stand-in of the
// smoke check, and two typed lines make it work:
//
//   hour <seconds> <minutes>   plays that many minutes of work in so many seconds
//   stream <seconds>           prints without a pause, as a session with much output does
//
// A turn stands for a minute: a question, a file that is edited, an answer. It tells
// its state both ways, by the title and by its status file, so that an app from
// before the status file sees the same. Every tenth turn ends with a question.

const fs = require('fs');
const os = require('os');
const path = require('path');
const { encodeProjectPath } = require('../../encode-project-path');
require('../smoke/claude-standin');

const args = process.argv.slice(4);
const sessionId = args[args.indexOf('--resume') + 1];
const transcript = path.join(os.homedir(), '.claude', 'projects', encodeProjectPath(process.cwd()), `${sessionId}.jsonl`);
const statusFile = path.join(os.homedir(), '.claude', 'sessions', `${process.pid}.json`);
const STREAM_EVERY_MS = 50;
const WORKING = '\u2802';
const IDLE = '\u2733';
let turn = 0;
let line = 0;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const lines = (count) => Array.from({ length: count }, () => `\x1b[3${1 + (++line % 6)}m${String(line).padStart(7)}\x1b[0m the invented boat unloads \x1b[1mcrate ${line % 977}\x1b[0m and leaves again\r\n`).join('');

function tell(sign, status, waitingFor) {
  process.stdout.write(`\x1b]0;${sign} Invented task\x07`);
  fs.writeFileSync(statusFile, JSON.stringify({
    pid: process.pid, sessionId, cwd: process.cwd(), startedAt: Date.now() - Math.round(process.uptime() * 1000), status, statusUpdatedAt: Date.now(), waitingFor,
  }));
}

function write(...messages) {
  fs.appendFileSync(transcript, messages.map(([type, content], i) => JSON.stringify({
    type, sessionId, cwd: process.cwd(), timestamp: new Date().toISOString(), uuid: `${sessionId}-${turn}-${i}-${type}`,
    message: {
      role: type, content,
      ...(type === 'assistant' && { id: `msg_${sessionId}_hour_${turn}_${i}`, model: 'claude-invented-1', usage: { input_tokens: 5, output_tokens: 300, cache_read_input_tokens: 20000, cache_creation_input_tokens: 900 } }),
    },
  }) + '\n').join(''));
}

async function hour(seconds, minutes) {
  const from = Date.now();
  const turnMs = seconds * 1000 / minutes;
  await wait(process.pid % 10 * turnMs / 10); // not all at once
  for (let i = 0; i < minutes && Date.now() - from < seconds * 1000; i++) {
    turn++;
    const began = Date.now();
    const tool = `toolu_${sessionId}_${turn}`;
    tell(WORKING, 'busy');
    write(['user', `Question ${turn} about the harbor`]);
    process.stdout.write(lines(20));
    await wait(turnMs * 0.2);
    write(['assistant', [{ type: 'tool_use', id: tool, name: 'Edit', input: { file_path: path.join(process.cwd(), 'README.md'), old_string: 'a', new_string: 'b' } }]],
      ['user', [{ type: 'tool_result', tool_use_id: tool, content: 'The file has been updated.' }]]);
    process.stdout.write(lines(20));
    await wait(turnMs * 0.2);
    write(['assistant', [{ type: 'text', text: `Answer ${turn}. The invented boat came in and left again. `.repeat(8) }]]);
    process.stdout.write(lines(20));
    if (turn % 10 === 0) { tell(IDLE, 'waiting', 'permission prompt'); await wait(turnMs * 0.2); }
    tell(IDLE, 'idle');
    await wait(Math.max(0, began + turnMs - Date.now()));
  }
  process.stdout.write('worked\r\n> ');
}

function stream(seconds) {
  const until = Date.now() + seconds * 1000;
  let full = false;
  process.stdout.on('drain', () => { full = false; });
  const timer = setInterval(() => {
    if (Date.now() > until) { clearInterval(timer); process.stdout.write('streamed\r\n> '); return; }
    if (!full) full = !process.stdout.write(lines(8));
  }, STREAM_EVERY_MS);
}

let typed = '';
process.stdin.on('data', (chunk) => {
  for (const ch of String(chunk)) {
    if (ch !== '\r') { typed += ch; continue; }
    const [, what, seconds, minutes] = /(hour|stream) (\d+)(?: (\d+))?$/.exec(typed) || [];
    typed = '';
    if (what === 'hour') hour(Number(seconds), Number(minutes));
    if (what === 'stream') stream(Number(seconds));
  }
});
