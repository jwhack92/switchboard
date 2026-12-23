'use strict';
// How a launch's arguments arrive. The first part holds the text rules of
// windows-quote.js; the second runs the plans of launch-plan.js through the
// real shells of a Windows computer, with a program at the end that writes down
// its argv (test-support/argv-launch.js). No claude is started.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');

const { quoteCmdArg, quoteCmdProgram, cmdCommandLine, cmdProgram } = require('../windows-quote');
const { planLaunch } = require('../launch-plan');
const { createTaskManager } = require('../task-manager');
const { argvFixture, realShells } = require('../test-support/argv-launch');

// Most of a launch is waiting for a console and a shell to start and to end, so
// a few of them run side by side. More than that would only slow each other down.
let free = 4;
const queue = [];
async function inTurn(launch) {
  if (free) free -= 1; else await new Promise((resolve) => queue.push(resolve));
  try { return await launch(); } finally { if (queue.length) queue.shift()(); else free += 1; }
}
/** Tries each of them, and waits for all before the test ends and its folder goes. */
async function eachOf(list, check) {
  const failed = (await Promise.allSettled(list.map(check))).find((result) => result.status === 'rejected');
  if (failed) throw failed.reason;
}

// Some forty launches count as one test: 20 s on a free runner, more than the two minutes of test.yml on a very busy one.
const TOGETHER_MS = 10 * 60_000;
const WINDOWS_ONLY = { skip: process.platform !== 'win32' && 'real Windows shells' };

// What a folder, a prompt or a system prompt may hold.
const HARD = [
  '--session-id', 'id-1', 'two words', 'C:\\R&D docs', 'say "hi" & 100% ^x', 'a"b & c', 'C:\\dir end\\', 'C:\\bare\\',
  '%PATH%', '%PATH:~0,3%', 'x^y', '\u00fcml\u00e4ut \u00df', '!x! (a|b) <c>', '', "it's", 'a,b;c=d', 'two\\\\"q', 'tail"\\',
  // To PowerShell each of these four is an apostrophe too.
  'don\u2019t', '\u2018a\u2019; \u201ab\u201b', '\u2019; echo x; echo \u2019', "'\u2019'",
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

test('launch-quoting: the program a cmd command starts with its last words', () => {
  for (const [text, program] of [
    ['npx dotenvx run -- claude', 'npx'],
    ['set A=1 && npx x -- claude', 'npx'],
    ['set "A=x&y" && claude', 'claude'],
    ['set A=x^&y&claude', 'claude'],
    ['cd . || type a | claude', 'claude'],
    ['tool 2>&1 -- claude', 'tool'],
    ['set A=1 && @ claude', 'claude'],
    ['(set A=1) & (claude', 'claude'],
    ['if 1==1 claude', 'claude'],
    ['if /i not "a b" == "%A%" @npx x -- claude', 'npx'],
    ['if exist "a b" if defined A claude', 'claude'],
    ['IF 1 EQU 1 claude', 'claude'],
    ['"C:\\R&D docs\\x.cmd" run', 'C:\\R&D docs\\x.cmd'],
    ['C:\\"a b"\\x.cmd run', 'C:\\a b\\x.cmd'],
    ['np^x x', 'npx'],
    ['iffy.cmd x', 'iffy.cmd'],
    ['claude>out.txt', 'claude'],
    ['set A=1 &&', ''],
    ['', ''],
  ]) assert.equal(cmdProgram(text), program, text);
});

test('launch-quoting: every argument arrives unchanged through the real shells', { ...WINDOWS_ONLY, concurrency: true, timeout: TOGETHER_MS }, async (t) => {
  const fixture = argvFixture();
  t.after(() => fixture.remove());
  const shells = realShells();

  /** Plans and runs one launch; answers what claude got. */
  const more = { SB_WRAP: 'wrap' };
  async function arrive({ profile, gitBash = null, args, texts, pre = '', dir, ahead, target = 'pty' }) {
    const env = fixture.env(dir || (pre ? fixture.exeDir : fixture.shimDir), more);
    const plan = planLaunch({ platform: 'win32', fs, gitBash, binary: 'claude', args, texts, flags: ['--ide'], preLaunchCmd: pre, profile, env, cwd: fixture.root, target });
    assert.equal(plan.how, 'shell');
    const got = await inTurn(() => fixture.run({ ...plan, env: plan.env || env, target }));
    // Behind a pre-launch program the word claude is an argument, after those of its own.
    const own = ahead || (fixture.preLaunch === pre || pre.startsWith('& ') ? ['claude'] : []);
    assert.deepEqual(got.slice(0, own.length), own);
    return got.slice(own.length);
  }

  const parts = [];
  const part = (...args) => { parts.push(t.test(...args)); };
  for (const target of ['pty', 'child']) {
    part(`cmd, claude.cmd without Git Bash (${target})`, async () => {
      assert.deepEqual(await arrive({ profile: shells.cmd, args: HARD, target }), [...HARD, '--ide']);
    });
    part(`cmd, a pre-launch program (${target})`, async () => {
      assert.deepEqual(await arrive({ profile: shells.cmd, args: HARD, pre: fixture.preLaunch, target }), [...HARD, '--ide']);
    });
  }

  part('cmd, a pre-launch "set X=1 &&" before claude.cmd', async () => {
    await eachOf(['set SB_TEST=1 &&', 'set SB_TEST=1 && @', 'if 1==1'], async (pre) => {
      assert.deepEqual(await arrive({ profile: shells.cmd, args: HARD, pre, dir: fixture.shimDir }), [...HARD, '--ide'], pre);
    });
  });

  part('cmd, a pre-launch program that is a .cmd: on PATH, after a "set", by its path, in the project folder', async () => {
    fs.writeFileSync(fixture.root + '\\local.cmd', `@${fixture.preLaunch} %*\r\n`);
    const dir = fixture.exeDir + ';' + fixture.shimDir;
    const ahead = ['run', '--', 'claude'];
    await eachOf(['wrap run --', 'set SB_TEST=1 && wrap run --', `"${fixture.shimDir}\\wrap.cmd" run --`, 'shim\\wrap run --', 'local run --', '%SB_WRAP% run --'], async (pre) => {
      assert.deepEqual(await arrive({ profile: shells.cmd, args: HARD, pre, dir, ahead }), [...HARD, '--ide'], pre);
    });
  });

  part('Git Bash, claude from npm and a pre-launch program', { skip: !shells.gitBash && 'no Git Bash' }, async () => {
    await eachOf(['', fixture.preLaunch], async (pre) => {
      assert.deepEqual(await arrive({ profile: shells.gitBash, gitBash: shells.git, args: HARD, pre }), [...HARD, '--ide'], pre || 'npm');
    });
  });

  part('Git Bash, a first prompt that starts with a slash; a path beside it is still converted', { skip: !shells.gitBash && 'no Git Bash' }, async () => {
    const arriveWith = (prompt, pre) => arrive({ profile: shells.gitBash, gitBash: shells.git, args: ['--add-dir', '/c/Users', prompt], texts: [prompt], pre });
    await eachOf(['/daily-report now', '/daily-report "a;b" & 100% ^x \\', '/c fix it', '//double', '/\u00fcberblick \u00df', '/plan\nsecond /line',
      '@/c/Users/x fix', '(/c/Users)', 'see=/c/Users', '#/c/x', 'src/a.js:/c/x'], async (prompt) => {
      assert.deepEqual(await arriveWith(prompt, ''), ['--add-dir', 'C:/Users', prompt, '--ide'], prompt);
    });
    assert.deepEqual(await arriveWith('/daily-report now', fixture.preLaunch), ['--add-dir', 'C:/Users', '/daily-report now', '--ide']);
  });

  part('Git Bash, an additional system prompt and a first prompt that both start with a slash', { skip: !shells.gitBash && 'no Git Bash' }, async () => {
    const args = ['--add-dir', '/c/Users', '--append-system-prompt', '/caveman always; or not', '/daily now'];
    const got = await arrive({ profile: shells.gitBash, gitBash: shells.git, args, texts: ['/daily now', '/caveman always; or not'] });
    assert.deepEqual(got, ['--add-dir', 'C:/Users', ...args.slice(2), '--ide']);
  });

  // PowerShell gets the same text as before. 5.1 hands a quote, a trailing \
  // after a space and an empty argument on wrongly by itself, so they are left out.
  const SOFT = HARD.filter((arg) => arg !== '' && !arg.includes('"') && arg !== 'C:\\dir end\\');
  for (const name of ['powershell', 'pwsh']) {
    part(`${name}, a pre-launch program`, { skip: !shells[name] && 'not installed' }, async () => {
      assert.deepEqual(await arrive({ profile: shells[name], args: SOFT, pre: '& ' + fixture.preLaunch }), [...SOFT, '--ide']);
    });
  }
  await Promise.all(parts);
});

test('launch-quoting: a task in a cmd profile gets its arguments too, from a program with a space in its path and from a .cmd on PATH', { ...WINDOWS_ONLY, timeout: TOGETHER_MS }, async (t) => {
  const fixture = argvFixture();
  t.after(() => fixture.remove());
  const base = { type: 'process', supported: true, dependsOn: [], isBackground: false, cwd: fixture.root, env: {}, commandLine: 'x', args: HARD };
  const tasks = [
    { ...base, label: 'shim', executable: 'claude.cmd', type: 'npm' },
    { ...base, label: 'path', executable: fixture.shimDir + '\\claude.cmd' },
    { ...base, label: 'exe', executable: process.execPath, args: [fixture.printer, ...HARD] },
    { ...base, label: 'text', type: 'shell', executable: 'claude' },
    { ...base, label: 'text with words', type: 'shell', executable: 'wrap run --', ahead: ['run', '--'] },
    { ...base, label: 'text with a quoted path', type: 'shell', executable: `"${fixture.shimDir}\\claude.cmd"` },
    { ...base, label: 'text in the task folder', type: 'shell', executable: 'shim\\claude' },
  ];
  await eachOf(tasks, async ({ label, ahead = [] }) => {
    let spawned = null;
    const manager = createTaskManager({
      platform: 'win32', fs, baseEnv: fixture.env(fixture.shimDir), send() {},
      log: { info() {}, warn() {}, error() {}, debug() {} },
      loadProjectTasks: () => tasks, getShellProfile: () => realShells().cmd,
      pty: { spawn: (file, args, { env }) => { spawned = { file, args, env }; return { onData() {}, onExit() {}, kill() {}, write() {}, resize() {} }; } },
    });
    manager.startTask(fixture.root, label, { confirmed: true });
    for (let i = 0; i < 3; i++) await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(await inTurn(() => fixture.run(spawned)), [...ahead, ...HARD], label);
  });
});
