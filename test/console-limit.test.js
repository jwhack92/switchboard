'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { consoleLimitReason } = require('../console-limit');

const ended = (...outputBuffer) => ({ outputBuffer, outputBufferSize: outputBuffer.join('').length });
// As it came through the console of Windows 10 at 160 columns.
const SAID = ['\x1b[?25l\x1b[2J\x1b[m\x1b[H\x1b]0;C:\\Program Files\\Git\\bin\\bash.exe\x07\x1b[?25h',
  '      0 [main] bash 19312 C:\\Program Files\\Git\\bin\\..\\usr\\bin\\bash.exe: *** fatal error - console device allocation failure - too many consoles in use, max cons\r\noles is 32\r\n'];

test('a bash that got no console any more: the reason in plain words', () => {
  assert.match(consoleLimitReason(ended(...SAID), 256), /^Git Bash allows only a certain number of terminals at a time on one computer/);
});

test('any other end keeps what it printed', () => {
  assert.equal(consoleLimitReason(ended(...SAID), 0), null);
  assert.equal(consoleLimitReason(ended('claude: command not found\r\n'), 127), null);
  assert.equal(consoleLimitReason(ended(), 1), null);
  assert.equal(consoleLimitReason(ended('x'.repeat(5000), ...SAID), 1), null, 'a long session that only talked about it');
});

test('main.js looks before it tells the windows of the end', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const looked = main.indexOf('session.startError ||= consoleLimitReason(session, exitCode);');
  assert.ok(looked > 0 && looked < main.indexOf("registry.broadcast('process-exited', realId, exitCode"));
});
