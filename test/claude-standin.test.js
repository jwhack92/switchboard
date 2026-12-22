'use strict';
// The stand-in for claude (scripts/smoke/claude-standin.js) shows what it was sent as text:
// a key in it that is no letter must not reach the terminal as it came, for xterm reports that
// as an error of the app.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

test('the box says a Backspace that was sent by its number', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-standin-'));
  const home = path.join(root, 'home'), runDir = path.join(root, 'programs');
  for (const dir of [home, runDir]) fs.mkdirSync(dir);
  const env = { ...process.env, HOME: home, USERPROFILE: home, SMOKE_HEARD: '', SMOKE_LIVE: '' };
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'scripts', 'smoke', 'claude-standin.js'), runDir, 'word', '--session-id', 's1'], { cwd: root, env });
  const gone = new Promise((resolve) => child.on('exit', resolve));
  t.after(async () => { child.kill(); await gone; fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
  let printed = '';
  child.stdout.setEncoding('utf8');
  const shows = (text) => new Promise((resolve) => {
    const look = () => { if (printed.includes(text)) resolve(); };
    child.stdout.on('data', look);
    look();
  });
  child.stdout.on('data', (chunk) => { printed += chunk; });
  child.stdin.write('box\r');
  await shows('status');
  child.stdin.write('ab\x7f\x9bc\r');
  await shows('heard: "ab\\u007f\\u009bc"');
  assert.ok(!printed.includes('\x7f') && !printed.includes('\x9b'));
});
