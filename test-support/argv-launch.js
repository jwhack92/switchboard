'use strict';
// Runs a launch for real: the shells of this computer, node-pty or
// child_process, and at the end a small program that writes down the arguments
// it was given. What a quoting rule is worth is only seen at that end.
//
// Windows only. It lives in test-support/, outside test/, and asserts nothing.

const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { findGitBash, pwshCandidates, exeExists } = require('../shell-profiles');

const SYSTEM32 = path.win32.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
const slashed = (p) => p.replace(/\\/g, '/');

/** The shells to try, as the profiles main.js hands on. A missing one is null. */
function realShells() {
  const pwsh = pwshCandidates(process.env).find((p) => exeExists(p));
  const git = findGitBash();
  return {
    git,
    cmd: { id: 'cmd', name: 'Command Prompt', path: path.win32.join(SYSTEM32, 'cmd.exe') },
    powershell: { id: 'powershell', name: 'Windows PowerShell', path: path.win32.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe') },
    pwsh: pwsh ? { id: 'pwsh', name: 'PowerShell 7', path: pwsh } : null,
    gitBash: git ? { id: 'git-bash', name: 'Git Bash', path: git.bash } : null,
  };
}

/**
 * A folder, with a space in its name, that holds a stand-in for claude:
 *   shimDir   claude.cmd and the sh script beside it, as npm installs them, and
 *             wrap.cmd, a pre-launch program that is a batch file too, as npx is
 *   exeDir    an empty claude.exe: found on PATH, never started
 *   printer   the program itself; its path is what a pre-launch command runs
 */
function argvFixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb argv-'));
  const shimDir = path.join(root, 'shim');
  const exeDir = path.join(root, 'exe');
  fs.mkdirSync(shimDir);
  fs.mkdirSync(exeDir);
  const printer = path.join(root, 'print-argv.js');
  fs.writeFileSync(printer, "require('fs').writeFileSync(process.env.ARGV_OUT, JSON.stringify(process.argv.slice(2)));\n");
  for (const name of ['claude.cmd', 'wrap.cmd']) fs.writeFileSync(path.join(shimDir, name), `@ECHO off\r\nSETLOCAL\r\n"${process.execPath}" "%~dp0..\\print-argv.js" %*\r\n`);
  fs.writeFileSync(path.join(shimDir, 'claude'), `#!/bin/sh\nexec "${slashed(process.execPath)}" "${slashed(printer)}" "$@"\n`);
  fs.writeFileSync(path.join(exeDir, 'claude.exe'), '');

  // Set by whoever runs the tests, these change what is found or how it arrives.
  const OWN = ['PATH', 'MSYS2_ARG_CONV_EXCL', 'NODEFAULTCURRENTDIRECTORYINEXEPATH'];

  /** The environment of the launch, with claude found in dir. */
  function env(dir, more = {}) {
    const base = Object.fromEntries(Object.entries(process.env).filter(([key]) => !OWN.includes(key.toUpperCase())));
    return { ...base, Path: [dir, SYSTEM32].join(';'), ...more };
  }

  /**
   * Starts file with args and answers the argv the program got. When it never
   * ran, the error says how the shell ended and what it printed: the argv alone
   * would only say that there is none.
   */
  let runs = 0;
  async function run({ file, args, verbatim, env: planned, target = 'pty' }) {
    // A file of its own for each, so that several can run at the same time.
    const out = path.join(root, `argv-${runs += 1}.json`);
    const childEnv = { ...planned, ARGV_OUT: out };
    const child = target === 'child'
      ? childProcess.spawn(file, args, { cwd: root, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsVerbatimArguments: !!verbatim })
      : childProcess.spawn(process.execPath, [__filename], { stdio: 'pipe' });
    let said = '';
    for (const stream of [child.stdout, child.stderr]) stream.setEncoding('utf8').on('data', (text) => { said += text; });
    if (target !== 'child') child.stdin.end(JSON.stringify({ file, args, options: { name: 'xterm-256color', cols: 120, rows: 30, cwd: root, env: childEnv } }));
    const code = await new Promise((resolve, reject) => { child.on('error', reject); child.on('close', resolve); });
    if (!fs.existsSync(out)) throw new Error(`${file} did not run the program. It ended with ${code} and printed ${JSON.stringify(said.slice(-2000))}`);
    return JSON.parse(fs.readFileSync(out, 'utf8'));
  }

  return {
    root, shimDir, exeDir, printer, env, run,
    /** The printer as a pre-launch command of cmd or Git Bash; what follows it is its argv. */
    preLaunch: `"${slashed(process.execPath)}" "${slashed(printer)}"`,
    remove: () => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }),
  };
}

/**
 * This file as a program: one node-pty terminal, then the end. Outside
 * Electron node-pty keeps the process that used it alive, so the test itself
 * never holds a terminal. It prints what the terminal printed.
 */
function runTerminal() {
  const { file, args, options } = JSON.parse(fs.readFileSync(0, 'utf8'));
  const term = require('node-pty').spawn(file, args, options);
  let said = '';
  term.onData((text) => { said += text; });
  term.onExit(({ exitCode }) => {
    const ended = Date.now();
    // The end of this process takes the terminal along, and what may still run in it.
    const look = () => {
      if (!fs.existsSync(options.env.ARGV_OUT) && Date.now() - ended < 10_000) { setTimeout(look, 50); return; }
      process.stdout.write(`${said}\n[the shell ended with ${exitCode}, looked ${Date.now() - ended} ms more]`, () => process.exit(0));
    };
    look();
  });
}

module.exports = { argvFixture, realShells };
if (require.main === module) runTerminal();
