'use strict';
// A start in which cmd.exe or PowerShell reads the arguments on the way: a
// claude that is a .cmd, or a pre-launch program that is one. Every text arrives
// whole, or nothing is started and the user is told what to do. Real shells of a
// Windows computer, with a stand-in for claude that writes down its arguments.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { planLaunch } = require('../launch-plan');
const { npmShim, powerShellProgram, powerShell51Arg } = require('../windows-quote');
const { argvFixture, realShells } = require('../test-support/argv-launch');

const WINDOWS_ONLY = { skip: process.platform !== 'win32' && 'real Windows shells' };

const PLAIN = ['a&b', 'a|b', 'a>b', 'a<b', 'a^b', 'C:\\R&D\\', 'C:\\R&D docs\\', "it's", 'don\u2019t', '!x!', 'two words & more', '100%', ''];
const HARD = ['%PATH%', 'a"b', 'a "b & c" d', 'x\\" y\\\\"', 'one\ntwo'];
const TEXTS = [...PLAIN, ...HARD];

/** The .cmd as npm writes it, for a script that node runs or for a program. */
const npmCmd = (script, options = '') => ['@ECHO off', 'GOTO start', ':find_dp0', 'SET dp0=%~dp0', 'EXIT /b', ':start', 'SETLOCAL', 'CALL :find_dp0', '',
  ...(script.endsWith('.exe') ? [`"%dp0%\\${script}"   %*`] : [
    'IF EXIST "%dp0%\\node.exe" (', '  SET "_prog=%dp0%\\node.exe"', ') ELSE (', '  SET "_prog=node"', '  SET PATHEXT=%PATHEXT:;.JS;=;%', ')', '',
    `endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%" ${options} "%dp0%\\${script}" %*`]), ''].join('\r\n');

test('launch-shim: only a .cmd exactly as npm writes it is read', () => {
  const script = 'node_modules\\tool\\cli.js';
  assert.deepEqual(npmShim(npmCmd(script)), { node: true, options: [], script });
  assert.deepEqual(npmShim(npmCmd(script, '--no-warnings --max-old-space-size=4096')), { node: true, options: ['--no-warnings', '--max-old-space-size=4096'], script });
  assert.deepEqual(npmShim(npmCmd('bin\\tool.exe')), { node: false, options: [], script: 'bin\\tool.exe' });
  assert.deepEqual(npmShim('@ECHO off\r\n"%~dp0bin\\tool.exe" %*\r\n'), { node: false, options: [], script: 'bin\\tool.exe' });
  for (const other of ['', '@echo off', npmCmd(script).replace('SETLOCAL', 'SETLOCAL\r\nset A=1'), npmCmd(script).replace('%*', '--mine %*'),
    npmCmd(script).replace('%*', '%* & echo done'), npmCmd('bin\\tool.bat').replace('"%_prog%"', ''), '"C:\\x\\tool.exe" %*']) assert.equal(npmShim(other), null, other);
});

test('launch-shim: the program a PowerShell pre-launch command ends with', () => {
  for (const [text, program] of [
    ['', ''], ['$env:A=1;', ''], ["$env:A='x; y' ;", ''], ['cd x &&', ''], ['cd x; &', null], ['start-it &', ''],
    ['aws-vault exec p --', 'aws-vault'], ['$env:A=1; npx x --', 'npx'], ["& 'C:\\R&D docs\\x.cmd' run", 'C:\\R&D docs\\x.cmd'],
    ['& "C:\\a b\\x.exe" run', 'C:\\a b\\x.exe'], ['$out = npx x', 'npx'], ['a & b x', 'b'], ['a; . b', 'b'],
    ['& $tool run', null], ['& "$dir\\x.cmd"', null], ['np`x', null],
  ]) assert.equal(powerShellProgram(text), program, text);
});

test('launch-shim: an argument for Windows PowerShell 5.1 gets quotes of its own only where that shell would lose something', () => {
  for (const arg of ['--session-id', 'two words', 'a&b', "it's", 'C:\\dir\\', 'one\ntwo']) assert.equal(powerShell51Arg(arg), arg);
  assert.equal(powerShell51Arg(''), '""');
  assert.equal(powerShell51Arg('a"b'), '"a""b"');
  assert.equal(powerShell51Arg('a\\"b\\'), '"a\\\\""b\\\\"');
  assert.equal(powerShell51Arg('C:\\my dir\\'), '"C:\\my dir\\\\"');
});

/** The fixture of argv-launch.js, and beside it: npm (as npm installs claude), exe (a claude.exe), ps1 (a wrap.ps1 beside wrap.cmd). */
function standIns(t) {
  const fixture = argvFixture();
  t.after(() => fixture.remove());
  const folder = (name) => { const dir = path.join(fixture.root, name); fs.mkdirSync(dir); return dir; };
  const [npm, exe, ps1] = ['npm & co', 'real exe', 'wrap'].map(folder);
  fs.mkdirSync(path.join(npm, 'lib'));
  fs.copyFileSync(fixture.printer, path.join(npm, 'lib', 'cli.js'));
  fs.writeFileSync(path.join(npm, 'claude.cmd'), npmCmd('lib\\cli.js'));
  fs.writeFileSync(path.join(npm, 'claude.ps1'), 'throw "not this one"\n');
  for (const link of [path.join(npm, 'node.exe'), path.join(exe, 'claude.exe')]) {
    try { fs.linkSync(process.execPath, link); } catch { fs.copyFileSync(process.execPath, link); }
  }
  fs.copyFileSync(path.join(fixture.shimDir, 'wrap.cmd'), path.join(ps1, 'wrap.cmd'));
  fs.writeFileSync(path.join(ps1, 'wrap.ps1'), `& '${process.execPath}' '${fixture.printer}' $args\n`);
  const shells = realShells();
  const plan = (name, args, { dirs, pre = '', target = 'child' }) => {
    const env = fixture.env(dirs.join(';'), { PSExecutionPolicyPreference: 'Bypass' });
    return { env, target, ...planLaunch({ platform: 'win32', fs, gitBash: null, binary: 'claude', args, texts: args, preLaunchCmd: pre, profile: shells[name], env, cwd: fixture.root, target }) };
  };
  return { fixture, npm, exe, ps1, shells, plan, shim: fixture.shimDir, here: ['powershell', 'pwsh', 'cmd'].filter((name) => shells[name]) };
}

test('launch-shim: without a pre-launch command every text arrives whole, whichever shell is chosen', WINDOWS_ONLY, async (t) => {
  const s = standIns(t);
  await Promise.all(s.here.flatMap((name) => ['child', 'pty'].map(async (target) => {
    const npm = s.plan(name, TEXTS, { dirs: [s.npm], target });
    assert.deepEqual([npm.how, npm.file], ['direct', path.join(s.npm, 'node.exe')]);
    assert.deepEqual(await s.fixture.run(npm), TEXTS, `${name}, npm, ${target}`);
    // A .cmd of another kind goes through cmd, to which a line break is the end.
    const other = s.plan(name, TEXTS, { dirs: [s.shim], target });
    assert.equal(path.basename(other.file).toLowerCase(), 'cmd.exe');
    assert.deepEqual(await s.fixture.run(other), TEXTS.map((text) => text.replace('\n', ' ')), `${name}, .cmd, ${target}`);
  })));
  // node from PATH, and a claude.cmd in the project folder, which is not the one that was found.
  fs.rmSync(path.join(s.npm, 'node.exe'));
  assert.equal(s.plan('pwsh', TEXTS, { dirs: [s.npm, path.dirname(process.execPath)] }).file.toLowerCase(), process.execPath.toLowerCase());
  fs.writeFileSync(path.join(s.fixture.root, 'claude.cmd'), '@exit /b 1\r\n');
  assert.deepEqual(await s.fixture.run(s.plan('cmd', ['x'], { dirs: [s.shim] })), ['x']);
});

test('launch-shim: behind a PowerShell pre-launch command too, when claude or a program gets the texts', WINDOWS_ONLY, async (t) => {
  const s = standIns(t);
  const run = [
    [['$env:SB_TEST=1;'], [s.npm], TEXTS, []],
    [['$env:SB_TEST=1;'], [s.exe], [s.fixture.printer, ...TEXTS], null],
    [[`& '${process.execPath}' '${s.fixture.printer}' run --`], [s.npm], TEXTS, ['run', '--', 'claude']],
    [['wrap run'], [s.ps1, s.npm], TEXTS, ['run', 'claude']], // its wrap.ps1
  ];
  await Promise.all(['powershell', 'pwsh'].filter((name) => s.shells[name]).flatMap((name) => run.map(async ([[pre], dirs, args, ahead]) => {
    const got = await s.fixture.run(s.plan(name, args, { dirs, pre }));
    assert.deepEqual(got, [...(ahead || []), ...(ahead ? args : TEXTS)], `${name}: ${pre} ${dirs[0]}`);
  })));
});

test('launch-shim: a batch file behind PowerShell gets what it can get whole, and for the rest nothing is started', WINDOWS_ONLY, async (t) => {
  const s = standIns(t);
  const named = `& '${path.join(s.ps1, 'wrap.cmd')}' run --`;
  await Promise.all(['powershell', 'pwsh'].filter((name) => s.shells[name]).flatMap((name) => [
    ['$env:SB_TEST=1;', [s.shim], []], ['wrap run --', [s.shim], ['run', '--', 'claude']], [named, [s.npm], ['run', '--', 'claude']],
  ].map(async ([pre, dirs, ahead]) => {
    assert.deepEqual(await s.fixture.run(s.plan(name, PLAIN, { dirs, pre })), [...ahead, ...PLAIN], `${name}: ${pre}`);
    for (const text of [...HARD, 'x'.repeat(8000)]) {
      const plan = s.plan(name, ['--session-id', 'id', text], { dirs, pre });
      assert.deepEqual([plan.how, plan.file, plan.args], ['none', null, null], `${name}: ${pre} ${text}`);
      assert.match(plan.error, /batch file.*Choose another shell in the settings/);
    }
  })));
  // What it starts is not known: only what no reading changes.
  for (const pre of ['no-such-tool-x7 run --', '& $tool run --']) {
    for (const text of ['a&b', ...HARD]) assert.match(s.plan('pwsh', [text], { dirs: [s.npm], pre }).error, /full path of the program/);
    assert.equal(s.plan('pwsh', ['two words & more', "it's"], { dirs: [s.npm], pre }).how, 'shell');
  }
});

test('launch-shim: in cmd "call" and a second cmd get only what they hand on whole, and a line that is too long is not started', WINDOWS_ONLY, async (t) => {
  const s = standIns(t);
  for (const [pre, texts] of [['call', PLAIN.filter((text) => !text.includes('^'))], ['cmd /c', PLAIN]]) {
    assert.deepEqual(await s.fixture.run(s.plan('cmd', texts, { dirs: [s.shim], pre })), texts, pre);
    for (const text of ['%PATH%', 'a "b & c" d']) assert.match(s.plan('cmd', [text], { dirs: [s.shim], pre }).error, /does not arrive whole/);
  }
  assert.match(s.plan('cmd', ['a^b'], { dirs: [s.shim], pre: 'call' }).error, /Leave "call" out/);
  const long = 'x'.repeat(9000);
  assert.match(s.plan('cmd', [long], { dirs: [s.shim] }).error, /too long for cmd\.exe/);
  assert.deepEqual(await s.fixture.run(s.plan('cmd', [long], { dirs: [s.npm] })), [long], 'no cmd on the way');
});
