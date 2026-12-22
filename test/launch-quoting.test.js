'use strict';
// How a launch's arguments arrive. The first part holds the text rules of
// windows-quote.js; the second runs the plans of launch-plan.js through the
// real shells of a Windows computer, with a program at the end that writes down
// its argv (test-support/argv-launch.js). No claude is started.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { quoteCmdArg, quoteCmdProgram, cmdCommandLine } = require('../windows-quote');
const { planLaunch } = require('../launch-plan');
const { createTaskManager } = require('../task-manager');
const { argvFixture, realShells } = require('../test-support/argv-launch');

const WINDOWS_ONLY = { skip: process.platform !== 'win32' && 'real Windows shells' };

// What a folder, a prompt or a system prompt may hold.
const HARD = [
  '--session-id', 'id-1', 'two words', 'C:\\R&D docs', 'say "hi" & 100% ^x', 'a"b & c', 'C:\\dir end\\', 'C:\\bare\\',
  '%PATH%', '%PATH:~0,3%', 'x^y', '\u00fcml\u00e4ut \u00df', '!x! (a|b) <c>', '', "it's", 'a,b;c=d', 'two\\\\"q', 'tail"\\',
];

test('launch-quoting: an argument for cmd has a ^ before every quote and sign, and before what follows a %', () => {
  assert.equal(quoteCmdArg('id-1'), '^"id-1^"');
  assert.equal(quoteCmdArg('C:\\R&D docs'), '^"C:\\R^&D docs^"');
  assert.equal(quoteCmdArg('C:\\dir end\\'), '^"C:\\dir end\\\\^"');
  assert.equal(quoteCmdArg('%PATH%'), '^"^%^PATH^%^"');
  assert.equal(quoteCmdArg('a"b'), '^"a\\^"b^"');
});

test('launch-quoting: for a .cmd or .bat only an argument with a quote in it gets the second layer', () => {
  assert.equal(quoteCmdArg('C:\\R&D docs', { batch: true }), quoteCmdArg('C:\\R&D docs'));
  assert.equal(quoteCmdArg('a"b', { batch: true }), '^^^"a\\^^^"b^^^"');
});

test('launch-quoting: a line break becomes a space for cmd, which would end the command there', () => {
  assert.equal(quoteCmdArg('one\r\ntwo\nthree'), '^"one two three^"');
});

test('launch-quoting: the program of a cmd command is bare when it can be, else in real quotes; the command stands between two outer ones', () => {
  assert.equal(quoteCmdProgram('npm.cmd'), 'npm.cmd');
  assert.equal(quoteCmdProgram('C:\\tools\\x.exe'), 'C:\\tools\\x.exe');
  assert.equal(quoteCmdProgram('C:\\R&D docs\\x.exe'), '"C:\\R&D docs\\x.exe"');
  assert.equal(quoteCmdProgram('tools/x.exe'), '"tools/x.exe"');
  assert.equal(cmdCommandLine('claude ^"a^"'), '/s /c "claude ^"a^""');
});

test('launch-quoting: every argument arrives unchanged through the real shells', WINDOWS_ONLY, async (t) => {
  const fixture = argvFixture();
  t.after(() => fixture.remove());
  const shells = realShells();

  /** Plans and runs one launch; answers what claude got. */
  async function arrive({ profile, gitBash = null, args, prompt, pre = '', dir, target = 'pty' }) {
    const env = fixture.env(dir || (pre ? fixture.exeDir : fixture.shimDir));
    const plan = planLaunch({ platform: 'win32', fs, gitBash, binary: 'claude', args, prompt, flags: ['--ide'], preLaunchCmd: pre, profile, env, target });
    assert.equal(plan.how, 'shell');
    const got = await fixture.run({ ...plan, env: plan.env || env, target });
    assert.ok(got, `${plan.file} ran the program`);
    // Behind a pre-launch the word claude is the program's first argument.
    return fixture.preLaunch === pre || pre.startsWith('& ') ? got.slice(1) : got;
  }

  for (const target of ['pty', 'child']) {
    await t.test(`cmd, claude.cmd without Git Bash (${target})`, async () => {
      assert.deepEqual(await arrive({ profile: shells.cmd, args: HARD, target }), [...HARD, '--ide']);
    });
    await t.test(`cmd, a pre-launch program (${target})`, async () => {
      assert.deepEqual(await arrive({ profile: shells.cmd, args: HARD, pre: fixture.preLaunch, target }), [...HARD, '--ide']);
    });
  }

  await t.test('cmd, a pre-launch "set X=1 &&" before claude.cmd', async () => {
    const pre = 'set SB_TEST=1 &&';
    assert.deepEqual(await arrive({ profile: shells.cmd, args: HARD, pre, dir: fixture.shimDir }), [...HARD, '--ide']);
  });

  await t.test('Git Bash, claude from npm and a pre-launch program', { skip: !shells.gitBash && 'no Git Bash' }, async () => {
    for (const pre of ['', fixture.preLaunch]) {
      assert.deepEqual(await arrive({ profile: shells.gitBash, gitBash: shells.git, args: HARD, pre }), [...HARD, '--ide'], pre || 'npm');
    }
  });

  await t.test('Git Bash, a first prompt that starts with a slash; a path beside it is still converted', { skip: !shells.gitBash && 'no Git Bash' }, async () => {
    const arriveWith = (prompt, pre) => arrive({ profile: shells.gitBash, gitBash: shells.git, args: ['--add-dir', '/c/Users', prompt], prompt, pre });
    for (const prompt of ['/daily-report now', '/daily-report "a;b" & 100% ^x \\', '/c fix it', '//double', '/\u00fcberblick \u00df', '/plan\nsecond /line']) {
      assert.deepEqual(await arriveWith(prompt, ''), ['--add-dir', 'C:/Users', prompt, '--ide'], prompt);
    }
    assert.deepEqual(await arriveWith('/daily-report now', fixture.preLaunch), ['--add-dir', 'C:/Users', '/daily-report now', '--ide']);
  });

  // PowerShell gets the same text as before. 5.1 hands a quote, a trailing \
  // after a space and an empty argument on wrongly by itself, so they are left out.
  const SOFT = HARD.filter((arg) => arg !== '' && !arg.includes('"') && arg !== 'C:\\dir end\\');
  for (const name of ['powershell', 'pwsh']) {
    await t.test(`${name}, a pre-launch program`, { skip: !shells[name] && 'not installed' }, async () => {
      assert.deepEqual(await arrive({ profile: shells[name], args: SOFT, pre: '& ' + fixture.preLaunch }), [...SOFT, '--ide']);
    });
  }
});

test('launch-quoting: a task in a cmd profile gets its arguments too, from a program with a space in its path and from a .cmd on PATH', WINDOWS_ONLY, async (t) => {
  const fixture = argvFixture();
  t.after(() => fixture.remove());
  const base = { type: 'process', supported: true, dependsOn: [], isBackground: false, cwd: fixture.root, env: {}, commandLine: 'x', args: HARD };
  const tasks = [
    { ...base, label: 'shim', executable: 'claude.cmd', type: 'npm' },
    { ...base, label: 'path', executable: fixture.shimDir + '\\claude.cmd' },
    { ...base, label: 'exe', executable: process.execPath, args: [fixture.printer, ...HARD] },
    { ...base, label: 'text', type: 'shell', executable: 'claude' },
  ];
  for (const { label } of tasks) {
    let spawned = null;
    const manager = createTaskManager({
      platform: 'win32', fs, baseEnv: fixture.env(fixture.shimDir), send() {},
      log: { info() {}, warn() {}, error() {}, debug() {} },
      loadProjectTasks: () => tasks, getShellProfile: () => realShells().cmd,
      pty: { spawn: (file, args, { env }) => { spawned = { file, args, env }; return { onData() {}, onExit() {}, kill() {}, write() {}, resize() {} }; } },
    });
    manager.startTask(fixture.root, label, { confirmed: true });
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(await fixture.run(spawned), HARD, label);
  }
});
