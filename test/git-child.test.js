// How one git is run (git-child.js): the time limit ends git and everything it
// started, and the output has a limit.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const git = require('../git');
const { groupLister, parseGroups, endedGroups } = require('../git-child');

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };

function tmp(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-child-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return dir;
}

const until = async (check, ms) => {
  for (const end = Date.now() + ms; Date.now() < end;) {
    if (check()) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return false;
};

test('the time limit ends what git has started as well', needsGit, async (t) => {
  // Each program adds to a file again and again, for as long as it runs. perl
  // comes with Git for Windows and is one of the programs of its shell.
  const beat = 'perl beat.pl';
  const script = 'while (1) { open F, ">>", "beat"; print F "x"; close F; select undef, undef, undef, 0.1 }';
  const kinds = {
    'one program': `!${beat}`,
    'a program of another shell': `!sh -c "${beat}; true"; true`,
    'a chain of programs': `!echo a | ${beat} | cat`,
    'a program from elsewhere': `!'${process.execPath.replace(/\\/g, '/')}' -e 'setInterval(() => require("fs").appendFileSync("beat", "x"), 100)'; true`,
  };
  await Promise.all(Object.entries(kinds).map(async ([kind, command]) => {
    const dir = tmp(t);
    fs.writeFileSync(path.join(dir, 'beat.pl'), script);
    const file = path.join(dir, 'beat');
    const size = () => (fs.existsSync(file) ? fs.statSync(file).size : 0);
    const running = git.run(['-c', `alias.hang=${command}`, 'hang'], dir, { timeout: 6_000 });
    running.catch(() => {});
    assert.equal(await until(() => size() > 1, 5_900), true, `${kind} has started`);
    await assert.rejects(running, { timedOut: true, message: 'git hang timed out after 6000ms' });
    // On a busy computer the answer does not wait for the end of all of them, which then comes a little later.
    let last = -1;
    const stands = async () => { const before = last; last = size(); return before === last; };
    for (let i = 0; i < 10 && !(await stands()); i += 1) await new Promise(resolve => setTimeout(resolve, 1_000));
    assert.equal(await stands(), true, `${kind} runs on`);
  }));
});

test('a git that has ended by itself has not timed out, and what it left running stays', needsGit, async (t) => {
  // As a hook of "worktree add" that starts a watcher: it holds git's output open.
  const dir = tmp(t);
  fs.writeFileSync(path.join(dir, 'beat.pl'), 'for (1..80) { open F, ">>", "beat"; print F "x"; close F; select undef, undef, undef, 0.1 }');
  const size = () => fs.statSync(path.join(dir, 'beat')).size;
  const leave = (code) => git.run(['-c', `alias.leave=!perl beat.pl & echo done; echo why >&2; exit ${code}`, 'leave'], dir, { timeout: 3_000 });
  assert.equal(await leave(0), 'done');
  const before = size();
  assert.equal(await until(() => size() > before, 2_000), true, 'it was ended');
  await assert.rejects(leave(3), { code: 3, message: 'why' });
});

test('output, exit code and messages come as before; what is written to git arrives', needsGit, async (t) => {
  const dir = tmp(t);
  const read = (args, options) => git.runBounded(args, dir, options);
  assert.deepEqual(await read(['stripspace'], { input: 'größe  \n\n\nb\n' }), { stdout: 'größe\n\nb\n', truncated: false });
  assert.deepEqual(await read(['stripspace']), { stdout: '', truncated: false }, 'without it git reads an end at once');
  // "ö" is two bytes: the limit goes through the second one.
  assert.deepEqual(await read(['stripspace'], { input: 'grööße\n', maxBytes: 5 }), { stdout: 'grö', truncated: true });
  assert.deepEqual(await read(['stripspace'], { input: 'abc', maxBytes: 4 }), { stdout: 'abc\n', truncated: false }, 'as much as the limit is not too much');
  await assert.rejects(read(['config', 'no.such']), { code: 1, message: 'git config failed' });
  assert.deepEqual(await read(['config', 'no.such'], { allowExitCodes: [1] }), { stdout: '', truncated: false });
  await assert.rejects(read(['rev-parse', 'HEAD']), { code: 128, message: /^fatal: not a git repository/ });
  // A program that says a lot on its other output is no reason to stop.
  const loud = await read(['-c', 'alias.loud=!i=0; while [ $i -lt 3000 ]; do i=$((i+1)); echo "a line of forty letters or so, number $i" >&2; done; echo done', 'loud']);
  assert.deepEqual(loud, { stdout: 'done\n', truncated: false });
});

test('the groups of the shell of Git for Windows', () => {
  const list = [
    '      PID    PPID    PGID     WINPID   TTY         UID    STIME COMMAND',
    '     1801    1799    1799      22708  ?         197609 22:09:34 /usr/bin/sleep',
    '     1799       1    1799       4172  ?         197609 22:09:34 /usr/bin/sh',
    'S    1700       1    1700        960  pty0      197609 21:00:00 /usr/bin/bash',
    'I    1702    1700    1702       1111  pty0      197609 21:00:00 /usr/bin/vim',
  ].join('\n');
  const rows = parseGroups(list);
  assert.deepEqual(rows.map(row => [row.pid, row.group, row.windowsPid]), [['1801', '1799', '22708'], ['1799', '1799', '4172'], ['1700', '1700', '960'], ['1702', '1702', '1111']]);
  // The second number of a line is the parent: here 960, which nobody ended.
  assert.deepEqual([...endedGroups(rows, 'SUCCESS: The process with PID 4172 (child process of PID 8664) has been terminated.\r\nERFOLG: PID 8664 (PID 960) beendet.\r\n')], ['1799']);
  assert.deepEqual([...endedGroups(rows, '')], []);
  assert.deepEqual(parseGroups(undefined), []);
  assert.equal(groupLister('C:\\Git\\mingw64\\bin\\git.exe', () => true), 'C:\\Git\\usr\\bin\\ps.exe');
  assert.equal(groupLister('C:\\Git\\mingw64\\bin\\git.exe', () => false), null);
  assert.equal(groupLister('git', () => true), null);
});
