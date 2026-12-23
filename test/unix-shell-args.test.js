'use strict';
// The less common login shells of Linux and macOS: which switches they are
// started with and how an argument is quoted for them. dash, ksh, tcsh and csh
// were given cmd.exe's /C and took it for the name of a script.

const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { findGitBash, quoteArgForShell, shellArgs } = require('../shell-profiles');
const { planLaunch } = require('../launch-plan');

test('unix-shell-args: dash and ksh are login shells like sh; tcsh, csh and a shell without a rule get a plain -c', () => {
  for (const platform of ['linux', 'darwin']) {
    for (const shell of ['/bin/dash', '/bin/ksh']) {
      assert.deepEqual(shellArgs(shell, 'claude', [], platform), ['-l', '-i', '-c', 'claude'], shell);
      assert.deepEqual(shellArgs(shell, undefined, [], platform), ['-l', '-i'], shell);
    }
    for (const shell of ['/bin/tcsh', '/bin/csh', '/usr/bin/elvish', '/usr/bin/mksh']) {
      assert.deepEqual(shellArgs(shell, 'claude', [], platform), ['-c', 'claude'], shell);
      assert.deepEqual(shellArgs(shell, undefined, [], platform), [], shell);
    }
  }
});

test('unix-shell-args: every one of them gets single quotes; csh and tcsh also a \\ before ! and before a line break', () => {
  for (const shell of ['/bin/dash', '/bin/ksh', '/usr/bin/mksh']) {
    assert.equal(quoteArgForShell(shell, "it's 100% & \"x\"!"), "'it'\\''s 100% & \"x\"!'", shell);
  }
  for (const shell of ['/bin/tcsh', '/bin/csh']) {
    assert.equal(quoteArgForShell(shell, "it's & so!\nnext"), "'it'\\''s & so\\!\\\nnext'", shell);
  }
});

/** What fish makes of a '...': only \\ and \' are read as one character. */
function readAsFish(text) {
  assert.match(text, /^'(?:[^'\\]|\\[^])*'$/, 'one string from end to end');
  return text.slice(1, -1).replace(/\\([\\'])/g, '$1');
}

/** What Nushell makes of a string: '...' has no escapes and no ' in it, "..." has them. */
function readAsNu(text) {
  assert.match(text, /^(?:'[^']*'|"(?:[^"\\]|\\["\\])*")$/, 'one string from end to end');
  return text[0] === "'" ? text.slice(1, -1) : text.slice(1, -1).replace(/\\(.)/g, '$1');
}

// Neither is on every computer, so this goes by what their manuals say of quotes.
test('unix-shell-args: fish and Nushell get one string by their own rules', () => {
  assert.equal(quoteArgForShell('/usr/bin/fish', "it's"), "'it\\'s'");
  assert.equal(quoteArgForShell('/usr/bin/fish', 'a\\b'), "'a\\\\b'");
  assert.equal(quoteArgForShell('/usr/bin/nu', 'a\\b "c"'), "'a\\b \"c\"'");
  assert.equal(quoteArgForShell('/usr/bin/nu', "it's"), '"it\'s"');
  for (const text of ['two words', "it's", "\\'; echo x; '", '\\', "\\\\'", "'\\", '\\"; echo x; "\'', '$HOME `x` (id) "q"', "don't $x (y)\nnext", '\\n', '']) {
    assert.equal(readAsFish(quoteArgForShell('/usr/bin/fish', text)), text);
    assert.equal(readAsNu(quoteArgForShell('/usr/bin/nu', text)), text);
  }
});

test('unix-shell-args: PowerShell gets every apostrophe twice, the typographic ones too', () => {
  for (const shell of ['/usr/bin/pwsh', 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']) {
    assert.equal(quoteArgForShell(shell, "it's"), "'it''s'", shell);
    assert.equal(quoteArgForShell(shell, 'a\u2018b\u2019c\u201ad\u201be'), "'a\u2018\u2018b\u2019\u2019c\u201a\u201ad\u201b\u201be'", shell);
    assert.equal(quoteArgForShell(shell, '\u201cx\u201d'), "'\u201cx\u201d'", shell);
  }
  for (const shell of ['/bin/bash', '/usr/bin/fish', '/usr/bin/nu']) assert.equal(quoteArgForShell(shell, 'don\u2019t'), "'don\u2019t'", shell);
});

// Off Windows: whichever of the shells this computer has. On Windows: the dash that Git brings.
function shellsHere() {
  if (process.platform !== 'win32') {
    return ['dash', 'ksh', 'tcsh', 'csh'].map((name) => ({ name: '/bin/' + name, file: '/bin/' + name })).filter(({ file }) => fs.existsSync(file));
  }
  const git = findGitBash();
  const dash = git && path.win32.join(git.root, 'usr', 'bin', 'dash.exe');
  return dash && fs.existsSync(dash) ? [{ name: '/bin/dash', file: dash }] : [];
}

test('unix-shell-args: through the real shell the arguments arrive unchanged', { skip: !shellsHere().length && 'none of these shells here' }, (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-shell-args-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const slashed = (p) => p.replace(/\\/g, '/');
  const out = path.join(dir, 'argv.json');
  const printer = path.join(dir, 'print-argv.js');
  fs.writeFileSync(printer, "require('fs').writeFileSync(process.env.ARGV_OUT, JSON.stringify(process.argv.slice(2)));\n");
  const args = ['--session-id', 'two words', "it's", 'say "hi" & $HOME `x`', 'wow! !x', 'a\\', '', 'line 1\nline 2', '\u00fc'];
  for (const { name, file } of shellsHere()) {
    const plan = planLaunch({
      platform: 'linux', fs, gitBash: null, binary: `"${slashed(process.execPath)}" "${slashed(printer)}"`, args,
      flags: ['--ide'], profile: { id: 'x', path: name, args: [] }, env: {}, target: 'child',
    });
    fs.rmSync(out, { force: true });
    const run = childProcess.spawnSync(file, plan.args, { cwd: dir, env: { ...process.env, ARGV_OUT: out }, encoding: 'utf8', timeout: 110000 });
    assert.ok(fs.existsSync(out), `${name} ran the program: ${run.stderr}`);
    assert.deepEqual(JSON.parse(fs.readFileSync(out, 'utf8')), [...args, '--ide'], name);
  }
});
