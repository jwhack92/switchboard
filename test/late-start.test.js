'use strict';
// With a real Git Bash: test/pty-close-off-main.test.js.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createLateStart, NOTE_KEPT_MS } = require('../late-start');
const { shellArgs } = require('../shell-profiles');

const BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';
const quiet = { warn() {} };

function world(t, over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sb late'start-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const started = [];
  const closed = [];
  const pty = { spawn: (file, args) => { started.push(args); return { _agent: {} }; } };
  const notes = path.join(dir, 'notes');
  const late = createLateStart({ pty, closePty: (terminal) => closed.push(terminal), dir: notes, log: quiet, platform: 'win32', ...over });
  return { dir, notes, started, closed, late };
}

test('late start: only the command of a Git Bash gets the look for the note', (t) => {
  const { late, started } = world(t);
  const same = [
    [BASH, ['-l', '-i']],
    ['C:\\claude.exe', '--resume x'],
    ['powershell.exe', '-NoLogo -Command "claude"'],
    ['C:\\Windows\\System32\\wsl.exe', ['--', 'bash', '-l', '-i', '-c', 'claude']],
  ];
  for (const [file, args] of same) late.spawn(file, args, {});
  assert.deepEqual(started, same.map(([, args]) => args));
  const args = shellArgs(BASH, "claude --resume 'x'", []);
  late.spawn(BASH, args, {});
  assert.deepEqual(started.at(-1).slice(0, -1), ['-l', '-i', '-c']);
  assert.match(started.at(-1).at(-1), /^\[ -e '(?:C:)?\/.*' \] && exit; claude --resume 'x'$/);
  assert.equal(args.at(-1), "claude --resume 'x'", 'the plan itself is left alone');
});

test('late start: off Windows nothing is changed', (t) => {
  const { late, started } = world(t, { platform: 'linux' });
  late.spawn('/bin/bash.exe', ['-l', '-i', '-c', 'claude'], {});
  assert.deepEqual(started, [['-l', '-i', '-c', 'claude']]);
});

test('late start: only a close writes a note, one for its own terminal, also through an object around the agent', (t) => {
  const { late, notes, started, closed } = world(t);
  const one = late.spawn(BASH, ['-l', '-i', '-c', 'claude'], {});
  late.spawn(BASH, ['-l', '-i', '-c', 'claude'], {});
  assert.equal(fs.existsSync(notes), false);
  const around = { _agent: one._agent };
  late.closePty(around);
  assert.deepEqual(closed, [around]);
  const [name, ...more] = fs.readdirSync(notes);
  assert.deepEqual(more, []);
  assert.ok(started[0].at(-1).includes(name));
  assert.ok(!started[1].at(-1).includes(name));
});

test('late start: a note that cannot be written is told, and the terminal is closed all the same', (t) => {
  const told = [];
  const { late, dir, notes, closed } = world(t, { log: { warn: (line) => told.push(line) } });
  fs.writeFileSync(notes, 'a file where the folder should be');
  assert.ok(dir);
  late.closePty(late.spawn(BASH, ['-l', '-i', '-c', 'claude'], {}));
  assert.equal(closed.length, 1);
  assert.match(told.join(), /may still start after its stop/);
});

test('late start: tidy takes old notes away and leaves new ones; without a folder it does nothing', async (t) => {
  const { late, notes } = world(t);
  await late.tidy();
  fs.mkdirSync(notes);
  for (const [name, age] of [['old', NOTE_KEPT_MS + 5000], ['new', 1000]]) {
    fs.writeFileSync(path.join(notes, name), '');
    const at = new Date(Date.now() - age);
    fs.utimesSync(path.join(notes, name), at, at);
  }
  await late.tidy();
  assert.deepEqual(fs.readdirSync(notes), ['new']);
});
