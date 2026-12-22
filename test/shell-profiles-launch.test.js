const test = require('node:test');
const assert = require('node:assert/strict');

const shellProfiles = require('../shell-profiles');

// A fake fs: `files` exist for existsSync, `links` only for lstatSync (as the Store alias does, D8).
function fakeFs(files = [], links = []) {
  const fileSet = new Set(files);
  const linkSet = new Set(links);
  return {
    existsSync: (p) => fileSet.has(p),
    lstatSync: (p) => (fileSet.has(p) || linkSet.has(p) ? { isSymbolicLink: () => linkSet.has(p) } : undefined),
  };
}

test('shell-profiles: exeExists is true for a file existsSync sees, and for a link only lstat sees', () => {
  const { exeExists } = shellProfiles;
  assert.equal(exeExists('C:\\a\\pwsh.exe', fakeFs(['C:\\a\\pwsh.exe'])), true);
  const storeAlias = 'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe';
  assert.equal(exeExists(storeAlias, fakeFs([], [storeAlias])), true, 'existsSync false, lstat a stat');
  assert.equal(exeExists('C:\\none\\pwsh.exe', fakeFs()), false, 'both missing');
  const throwing = {
    existsSync: () => false,
    lstatSync: () => { throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); },
  };
  assert.equal(exeExists(storeAlias, throwing), false, 'lstat throwing');
});

test('shell-profiles: pwshCandidates lists Program Files 7, 7-preview, then both Store entries', () => {
  const env = { ProgramFiles: 'C:\\PF', LOCALAPPDATA: 'C:\\Local', USERPROFILE: 'C:\\Users\\u' };
  assert.deepEqual(shellProfiles.pwshCandidates(env), [
    'C:\\PF\\PowerShell\\7\\pwsh.exe',
    'C:\\PF\\PowerShell\\7-preview\\pwsh.exe',
    'C:\\Local\\Microsoft\\WindowsApps\\pwsh.exe',
    'C:\\Users\\u\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe',
  ]);
});

test('shell-profiles: findGitBash finds Git under each of the three roots, root two levels above bin\\bash.exe, and null without one', () => {
  const { findGitBash } = shellProfiles;
  const env = { ProgramFiles: 'C:\\PF', 'ProgramFiles(x86)': 'C:\\PF86', LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' };
  assert.deepEqual(findGitBash(env, fakeFs(['C:\\PF\\Git\\bin\\bash.exe'])),
    { root: 'C:\\PF\\Git', bash: 'C:\\PF\\Git\\bin\\bash.exe' });
  assert.deepEqual(findGitBash(env, fakeFs(['C:\\PF86\\Git\\bin\\bash.exe'])),
    { root: 'C:\\PF86\\Git', bash: 'C:\\PF86\\Git\\bin\\bash.exe' });
  assert.deepEqual(findGitBash(env, fakeFs(['C:\\Users\\u\\AppData\\Local\\Programs\\Git\\bin\\bash.exe'])),
    { root: 'C:\\Users\\u\\AppData\\Local\\Programs\\Git', bash: 'C:\\Users\\u\\AppData\\Local\\Programs\\Git\\bin\\bash.exe' });
  assert.deepEqual(findGitBash(env, fakeFs(['C:\\PF86\\Git\\bin\\bash.exe', 'C:\\PF\\Git\\bin\\bash.exe'])),
    { root: 'C:\\PF\\Git', bash: 'C:\\PF\\Git\\bin\\bash.exe' }, 'Program Files first');
  assert.equal(findGitBash(env, fakeFs()), null);
});

test('shell-profiles: shellArgs on win32 puts -NoProfile right after -NoLogo for pwsh.exe and powershell.exe', () => {
  const { shellArgs } = shellProfiles;
  for (const ps of ['C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe']) {
    assert.deepEqual(shellArgs(ps, 'claude', [], 'win32'), ['-NoLogo', '-NoProfile', '-Command', 'claude'], ps);
    assert.deepEqual(shellArgs(ps, undefined, [], 'win32'), ['-NoLogo', '-NoProfile', '-NoExit'], ps);
  }
});

test('shell-profiles: shellArgs on darwin and linux gives pwsh exactly today\'s arrays', () => {
  const { shellArgs } = shellProfiles;
  for (const platform of ['darwin', 'linux']) {
    assert.deepEqual(shellArgs('/usr/local/bin/pwsh', 'claude', [], platform), ['-NoLogo', '-Command', 'claude'], platform);
    assert.deepEqual(shellArgs('/usr/local/bin/pwsh', undefined, [], platform), ['-NoLogo', '-NoExit'], platform);
  }
});

test('shell-profiles: shellArgs for bash, zsh, sh, fish, nu, cmd and WSL is unchanged on win32, darwin and linux', () => {
  const { shellArgs } = shellProfiles;
  const rows = [
    ['/bin/bash', [], ['-l', '-i', '-c', 'claude'], ['-l', '-i']],
    ['C:\\Program Files\\Git\\bin\\bash.exe', [], ['-l', '-i', '-c', 'claude'], ['-l', '-i']],
    ['/bin/zsh', [], ['-l', '-i', '-c', 'claude'], ['-l', '-i']],
    ['/bin/sh', [], ['-l', '-i', '-c', 'claude'], ['-l', '-i']],
    ['/usr/bin/fish', [], ['-l', '-c', 'claude'], ['-l', '-i']],
    ['/usr/bin/nu', [], ['-l', '-c', 'claude'], ['-l', '-i']],
    ['C:\\WINDOWS\\system32\\cmd.exe', [], ['/C', 'claude'], []],
    ['wsl.exe', ['-d', 'Ubuntu'], ['-d', 'Ubuntu', '--', 'bash', '-l', '-i', '-c', 'claude'], ['-d', 'Ubuntu', '--', 'bash', '-l', '-i']],
  ];
  for (const platform of ['win32', 'darwin', 'linux']) {
    for (const [shell, extra, withCmd, withoutCmd] of rows) {
      assert.deepEqual(shellArgs(shell, 'claude', extra, platform), withCmd, `${shell} on ${platform}, with a command`);
      assert.deepEqual(shellArgs(shell, undefined, extra, platform), withoutCmd, `${shell} on ${platform}, without`);
    }
  }
});

test('shell-profiles: windowsEnvFacts is null off Windows', () => {
  const { windowsEnvFacts } = shellProfiles;
  assert.equal(windowsEnvFacts('linux'), null);
  assert.equal(windowsEnvFacts('darwin', { ProgramFiles: 'C:\\PF' }), null);
});

function factsFakes({ kept = 'en_US.UTF-8', git = true } = {}) {
  const asked = [];
  const times = [1000, 1040];
  return {
    asked,
    fakes: {
      fs: fakeFs(git ? ['C:\\PF\\Git\\bin\\bash.exe'] : []),
      readLocale: (exe) => { asked.push(exe); return kept; },
      now: () => (times.length ? times.shift() : 2000),
    },
  };
}

test('shell-profiles: windowsEnvFacts on win32 finds Git and takes the kept locale of its locale.exe, or null, and starts no program', (t) => {
  const { windowsEnvFacts } = shellProfiles;
  const childProcess = require('child_process');
  for (const name of ['execFileSync', 'execSync', 'spawnSync', 'spawn']) t.mock.method(childProcess, name, () => assert.fail(name + ' was called'));
  for (const kept of ['en_US.UTF-8', null]) {
    const { asked, fakes } = factsFakes({ kept });
    const facts = windowsEnvFacts('win32', { ProgramFiles: 'C:\\PF' }, fakes);
    assert.deepEqual(asked, ['C:\\PF\\Git\\usr\\bin\\locale.exe']);
    assert.equal(facts.localeExe, 'C:\\PF\\Git\\usr\\bin\\locale.exe');
    assert.deepEqual(facts.git, { root: 'C:\\PF\\Git', bash: 'C:\\PF\\Git\\bin\\bash.exe' });
    assert.equal(facts.locale, kept);
    assert.equal(facts.intl, Intl.DateTimeFormat().resolvedOptions().locale);
    assert.equal(facts.ms, 40);
  }
});

test('shell-profiles: windowsEnvFacts names no locale.exe when a locale variable is set, in any case, or when Git is missing', () => {
  const { windowsEnvFacts } = shellProfiles;
  for (const set of [{ LANG: 'de_DE.UTF-8' }, { LC_ALL: 'C.UTF-8' }, { LC_CTYPE: 'UTF-8' }, { lang: 'en_GB.UTF-8' }]) {
    const { asked, fakes } = factsFakes();
    const facts = windowsEnvFacts('win32', { ProgramFiles: 'C:\\PF', ...set }, fakes);
    assert.equal(asked.length, 0, JSON.stringify(set));
    assert.equal(facts.localeExe, null, JSON.stringify(set));
    assert.equal(facts.locale, null, JSON.stringify(set));
    assert.deepEqual(facts.git, { root: 'C:\\PF\\Git', bash: 'C:\\PF\\Git\\bin\\bash.exe' });
  }
  const { asked, fakes } = factsFakes({ git: false });
  const facts = windowsEnvFacts('win32', { ProgramFiles: 'C:\\PF' }, fakes);
  assert.equal(asked.length, 0, 'no Git');
  assert.equal(facts.git, null);
  assert.equal(facts.localeExe, null);
  assert.equal(facts.locale, null);
});

/** shell-profiles.js with its own, empty lists. */
function freshShellProfiles() {
  const file = require.resolve('../shell-profiles');
  const kept = require.cache[file];
  delete require.cache[file];
  try { return require('../shell-profiles'); } finally { require.cache[file] = kept; }
}

/** A listing the test ends itself. */
function listing() {
  const calls = [];
  return { calls, listWsl: () => new Promise((resolve) => { calls.push(resolve); }) };
}
const wslIds = (profiles) => profiles.filter((p) => p.id.startsWith('wsl:')).map((p) => p.id);
const tick = () => new Promise((resolve) => { setImmediate(resolve); });

test('shell-profiles: listWslDistros reads the names out of the UTF-16 answer, and gives null when wsl.exe fails', async () => {
  const { listWslDistros } = shellProfiles;
  const calls = [];
  const answer = Buffer.from('Ubuntu\r\nDebian\r\n\r\n', 'utf16le');
  assert.deepEqual(await listWslDistros(async (...args) => { calls.push(args); return answer; }), ['Ubuntu', 'Debian']);
  assert.deepEqual(calls, [['wsl.exe', ['--list', '--quiet'], { timeout: 5000 }]]);
  assert.equal(await listWslDistros(async () => { throw new Error('not installed'); }), null);
});

test('shell-profiles: getShellProfiles never asks wsl.exe; refreshShellProfiles waits for it once, two callers share the one listing, and a list over a minute old is renewed behind an answer', async () => {
  const sp = freshShellProfiles();
  assert.deepEqual(wslIds(sp.getShellProfiles()), []);
  let time = 1000;
  const { calls, listWsl } = listing();
  const refresh = () => sp.refreshShellProfiles({ platform: 'win32', listWsl, now: () => time });

  const both = Promise.all([refresh(), refresh()]);
  await tick();
  assert.equal(calls.length, 1, 'one listing for two callers');
  calls[0](['Ubuntu']);
  for (const list of await both) assert.deepEqual(wslIds(list), ['wsl:Ubuntu']);
  assert.deepEqual(sp.getShellProfiles().find((p) => p.id === 'wsl:Ubuntu'), { id: 'wsl:Ubuntu', name: 'WSL — Ubuntu', path: 'wsl.exe', args: ['-d', 'Ubuntu'] });

  time += 60000;
  await refresh();
  assert.equal(calls.length, 1, 'still fresh');
  time += 1;
  assert.deepEqual(wslIds(await refresh()), ['wsl:Ubuntu'], 'answered while the listing runs');
  assert.equal(calls.length, 2);
  calls[1](['Ubuntu', 'Debian']);
  await tick();
  assert.deepEqual(wslIds(sp.getShellProfiles()), ['wsl:Ubuntu', 'wsl:Debian']);

  time += 60001;
  await refresh();
  calls[2](null);
  await tick();
  assert.deepEqual(wslIds(sp.getShellProfiles()), ['wsl:Ubuntu', 'wsl:Debian'], 'a listing that failed forgets nothing');
});

test('shell-profiles: after a first WSL listing that fails nobody waits again and none is listed, but a picked one still starts, and off Windows there is no listing', async () => {
  const sp = freshShellProfiles();
  const list = await sp.refreshShellProfiles({ platform: 'win32', listWsl: async () => null });
  assert.deepEqual(wslIds(list), []);
  await sp.refreshShellProfiles({ platform: 'win32', listWsl: () => assert.fail('asked again within the minute') });
  if (process.platform === 'win32') assert.equal(sp.resolveShell('wsl:Ubuntu').id, 'wsl:Ubuntu', 'no answer is not the answer "none"');
  await freshShellProfiles().refreshShellProfiles({ platform: 'linux', listWsl: () => assert.fail('asked') });
});

test('shell-profiles: refreshShellProfiles looks at the disk again, so a shell installed while the app runs shows up', async (t) => {
  const sp = freshShellProfiles();
  const before = sp.getShellProfiles();
  assert.ok(before.length > 0);
  const { existsSync, lstatSync, readFileSync } = require('fs');
  let gone = true;
  t.mock.method(require('fs'), 'existsSync', (p) => !gone && existsSync(p));
  t.mock.method(require('fs'), 'lstatSync', (p, o) => (gone ? undefined : lstatSync(p, o)));
  t.mock.method(require('fs'), 'readFileSync', (p, o) => (gone ? '' : readFileSync(p, o)));
  const refresh = () => sp.refreshShellProfiles({ platform: 'linux' });
  assert.deepEqual(await refresh(), []);
  gone = false;
  assert.deepEqual(sp.getShellProfiles(), [], 'a launch reads the list as last discovered');
  assert.deepEqual(await refresh(), before);
});

test('shell-profiles: resolveShell takes a WSL profile from its id while the distributions are not listed, and Auto once they are and it is not among them', { skip: process.platform !== 'win32' }, async () => {
  const sp = freshShellProfiles();
  assert.deepEqual(sp.resolveShell('wsl:Ubuntu'), { id: 'wsl:Ubuntu', name: 'WSL — Ubuntu', path: 'wsl.exe', args: ['-d', 'Ubuntu'] });
  await sp.refreshShellProfiles({ platform: 'win32', listWsl: async () => ['Debian'] });
  assert.equal(sp.resolveShell('wsl:Debian').id, 'wsl:Debian');
  assert.equal(sp.resolveShell('wsl:Ubuntu').id, 'auto');
});

test('shell-profiles: on Windows a picked profile that only lstat sees (the Store pwsh) is used as picked, not replaced by Auto (Windows with such a profile only, otherwise skipped)', { skip: process.platform !== 'win32' }, (t) => {
  const fs = require('fs');
  const p = shellProfiles.getShellProfiles().find((x) => x.path !== 'wsl.exe' && !fs.existsSync(x.path) && shellProfiles.exeExists(x.path));
  if (!p) { t.skip('no profile that only lstat sees'); return; }
  assert.equal(shellProfiles.resolveShell(p.id).id, p.id);
});
