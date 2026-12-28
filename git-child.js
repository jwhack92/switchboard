'use strict';
// git-child.js: runs one git with a limit on its time and on its output, and
// ends it together with everything it has started.
//
// git runs other programs: a filter the user has set up, a hook of a checkout.
// execFile's own time limit ends git alone, and a filter that hangs runs on for
// good. How the rest is reached:
//
//  - Windows: taskkill goes from parent to child. That is not enough for the
//    shell of Git for Windows: to start one of its own programs it makes a
//    process that starts the program and is gone, so the program has no parent
//    any more. (Measured with 2.33: of "sleep 60; cat" the sleep ran on.) That
//    shell keeps a list of its own, which `ps` beside it prints, and there the
//    program is still in the group of the shell that was ended.
//  - elsewhere: git is made the leader of a process group, and the group ends.

const fs = require('fs');
const path = require('path');
const childProcess = require('child_process');
const { StringDecoder } = require('string_decoder');
const { endTree } = require('./end-tree');

// Only a message is made of it. A program that writes more is not in the way.
const MAX_STDERR = 64 * 1024;
// Ending takes some 0.5 seconds, more on a busy computer. The answer does not wait longer than this.
const END_LIMIT_MS = 5_000;
// What git wrote just before its end is read within this time.
const LAST_OUTPUT_MS = 1_000;
// A git that has ended has written all it will: what of it is still to be read comes within this time, one part after the other.
const QUIET_MS = 2_000;
// A git that was asked to end, and what it runs, have this long; asked once more, this long again.
const ASKED_MS = 5_000;
const ASKED_AGAIN_MS = 2_000;
const GONE_LOOK_MS = 50;

/** The `ps` of the Git for Windows that git belongs to, or null. */
function groupLister(git, exists = fs.existsSync) {
  const file = path.win32.join(path.win32.dirname(git), '..', '..', 'usr', 'bin', 'ps.exe');
  return path.win32.isAbsolute(git) && exists(file) ? file : null;
}

/** The lines of that `ps`, as { pid, group, windowsPid }. */
function parseGroups(text) {
  // "S 1801 1 1801 22708 ? 197609 22:09:34 /usr/bin/sleep". Not every line has the first letter.
  return String(text).split('\n').map(line => /^[A-Z]?\s*(\d+)\s+\d+\s+(\d+)\s+(\d+)\s/.exec(line)).filter(Boolean)
    .map(([, pid, group, windowsPid]) => ({ pid, group, windowsPid }));
}

/** The groups whose first process has been ended. `report` is what taskkill printed: a line per process, its number first. */
function endedGroups(rows, report) {
  const ended = new Set(String(report).split('\n').map(line => (/\d+/.exec(line) || [])[0]));
  return new Set(rows.filter(row => row.pid === row.group && ended.has(row.windowsPid)).map(row => row.group));
}

/** What a program prints, also when it fails or takes too long. */
const printed = (file, args) => new Promise((resolve) => {
  childProcess.execFile(file, args, { windowsHide: true, timeout: END_LIMIT_MS }, (_err, stdout) => resolve(stdout));
});

/** Windows: ends git and all it has started. */
async function endWindowsTree(git, pid) {
  const end = (pids) => new Promise((resolve) => {
    endTree(pids, resolve, { execFile: (file, args, _options, done) => printed(file, args).then((report) => { resolve(report); done(null); }) });
  });
  const lister = groupLister(git);
  if (!lister) { await end(pid); return; }
  // On a busy computer that ps leaves out a process now and then: one list is
  // not enough to know that there is none.
  const list = async (times) => (await Promise.all(Array.from({ length: times }, () => printed(lister, [])))).flatMap(parseGroups);
  const before = await list(3); // a shell that is gone is not in it any more
  const groups = endedGroups(before, await end(pid));
  // More than once: a program can start another one while it is being ended.
  for (let round = 0; groups.size && round < 4; round += 1) {
    const left = (await list(2)).filter(row => groups.has(row.group));
    if (!left.length) return;
    // The oldest first: a shell whose program ends goes on to its next one. All in one
    // call: each taskkill can take two seconds, and the program runs on meanwhile.
    await end([...new Set(left.sort((a, b) => a.pid - b.pid).map(row => row.windowsPid))]);
  }
}

/**
 * Asks git and what it runs to end, as Ctrl+C in a terminal does, and resolves when all are gone or
 * their time is over. git takes its lock files away then, and is gone before its hooks are: one that
 * has put files aside brings them back meanwhile.
 */
async function askToEnd(pid) {
  for (const [signal, ms] of [['SIGINT', ASKED_MS], ['SIGTERM', ASKED_AGAIN_MS]]) {
    try {
      process.kill(-pid, signal);
      for (const until = Date.now() + ms; Date.now() < until;) {
        await new Promise((resolve) => setTimeout(resolve, GONE_LOOK_MS));
        process.kill(-pid, 0);
      }
    } catch { return; } // nobody is left
  }
}

/**
 * vars: added to the environment of this process.
 * encoding: of the output, 'base64' for what is not text.
 * hooks: this git runs programs of the user's, as a commit does. Then the end of
 * what they print is kept and not the beginning, a program one of them has left
 * running is not waited for, and git is asked to end before it is ended (not on
 * Windows, which has no way to ask).
 * alone: git goes on when this program ends, and Ctrl+C in its terminal does not reach it.
 * started(pid): it runs.
 * Answers a function that ends git now, as the time limit does.
 * done(err, stdout, stderr) is called once, with what execFile would give:
 * err.code is the exit code, ENOENT for a program that is not there, or
 * ERR_CHILD_PROCESS_STDIO_MAXBUFFER, with the output up to there. err.killed
 * is true after the time limit, once everything has been ended. A git that has
 * ended by itself by then has not timed out: a program it left running, as a
 * hook of a checkout can, holds its output open. That program is let be, and not
 * waited for. On Windows it need not even be git's own: one that another thread
 * starts in the same moment gets the other end of git's output as well.
 */
function runGit(file, args, { cwd, vars, timeout, maxBuffer, input, encoding = 'utf8', hooks = false, alone = false, started = null }, done) {
  const windows = process.platform === 'win32';
  const child = childProcess.spawn(file, args, { cwd, env: { ...process.env, ...vars }, windowsHide: true, detached: !windows || alone });
  if (child.pid) started?.(child.pid);
  const out = [];
  const errors = [];
  let size = 0;
  let errorSize = 0;
  let settled = false;
  let over = false; // the time limit has the word
  let timer = null;
  let quiet = null;
  let heard = 0; // parts of the output

  const settle = (err) => {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    clearTimeout(quiet);
    // Somebody may still hold the other end.
    child.stdout?.destroy();
    child.stderr?.destroy();
    const whole = Buffer.concat(out);
    // Cut in the middle of a letter: without that letter.
    done(err, err ? new StringDecoder('utf8').write(whole) : whole.toString(encoding), Buffer.concat(errors).toString());
  };
  /** All of it, but on Windows git alone: enough when it has only said too much. */
  const endNow = () => {
    if (!windows) try { process.kill(-child.pid, 'SIGKILL'); } catch {} // gone by itself
    child.kill('SIGKILL');
  };

  child.on('error', settle); // not started: then it may have no pipes either
  const ended = (code, signal) => settle(code === 0 ? null : Object.assign(new Error(''), { code, signal }));
  child.on('close', (code, signal) => { if (!over) ended(code, signal); });
  if (hooks) child.on('exit', (code, signal) => { if (!over) setTimeout(ended, LAST_OUTPUT_MS, code, signal); });
  else {
    // Twice around the loop after the time: this thread may have been held up, and what has come meanwhile is read first.
    const whenQuiet = (code, signal) => {
      const before = heard;
      quiet = setTimeout(() => setImmediate(() => setImmediate(() => {
        if (settled || over) return;
        if (heard === before) ended(code, signal); else whenQuiet(code, signal);
      })), QUIET_MS);
    };
    child.on('exit', (code, signal) => { if (!settled && !over) whenQuiet(code, signal); });
  }
  child.stderr?.on('data', (chunk) => {
    heard += 1;
    if (hooks) {
      errors.push(chunk);
      errorSize += chunk.length;
      while (errorSize - errors[0].length >= MAX_STDERR) errorSize -= errors.shift().length;
      return;
    }
    if (errorSize < MAX_STDERR) errors.push(chunk.subarray(0, MAX_STDERR - errorSize));
    errorSize += chunk.length;
  });
  child.stdout?.on('data', (chunk) => {
    heard += 1;
    if (settled || over) return;
    out.push(chunk.subarray(0, maxBuffer - size));
    size += chunk.length;
    if (size <= maxBuffer) return;
    endNow();
    settle(Object.assign(new Error('too much output'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }));
  });
  child.stdin?.on('error', () => {}); // a child that exits first is not an error here
  child.stdin?.end(input);

  const timeIsUp = () => {
    if (settled || over) return;
    clearTimeout(timer);
    if (child.exitCode !== null) {
      timer = setTimeout(ended, LAST_OUTPUT_MS, child.exitCode, null);
      return;
    }
    over = true;
    const end = () => { endNow(); settle(Object.assign(new Error(''), { code: null, killed: true })); };
    // taskkill goes by number, and only while git runs can nobody else have it.
    if (hooks && !windows && child.pid && child.signalCode === null) {
      askToEnd(child.pid).then(end);
      return;
    }
    if (!windows || child.signalCode !== null) { end(); return; }
    setTimeout(end, END_LIMIT_MS).unref();
    endWindowsTree(file, child.pid).then(end, end);
  };
  timer = setTimeout(timeIsUp, timeout);
  return timeIsUp;
}

module.exports = { runGit, groupLister, parseGroups, endedGroups };
