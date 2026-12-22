const path = require('path');
const fs = require('fs');
const { quoteCmdArg, quoteCmdProgram } = require('./windows-quote');

// --- Cross-platform shell resolution ---
const isWindows = process.platform === 'win32';

function exeExists(p, fsLike = fs) {
  try {
    if (fsLike.existsSync(p)) return true;
    return !!fsLike.lstatSync(p, { throwIfNoEntry: false });
  } catch {
    return false;
  }
}

function pwshCandidates(env) {
  const programFiles = env.ProgramFiles || 'C:\\Program Files';
  const candidates = [
    path.win32.join(programFiles, 'PowerShell', '7', 'pwsh.exe'),
    path.win32.join(programFiles, 'PowerShell', '7-preview', 'pwsh.exe'),
  ];
  if (env.LOCALAPPDATA) candidates.push(path.win32.join(env.LOCALAPPDATA, 'Microsoft', 'WindowsApps', 'pwsh.exe'));
  if (env.USERPROFILE) candidates.push(path.win32.join(env.USERPROFILE, 'AppData', 'Local', 'Microsoft', 'WindowsApps', 'pwsh.exe'));
  return candidates;
}

function findGitBash(env = process.env, fsLike = fs) {
  const candidates = [
    path.win32.join(env.ProgramFiles || 'C:\\Program Files', 'Git', 'bin', 'bash.exe'),
    path.win32.join(env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Git', 'bin', 'bash.exe'),
  ];
  if (env.LOCALAPPDATA) candidates.push(path.win32.join(env.LOCALAPPDATA, 'Programs', 'Git', 'bin', 'bash.exe'));
  for (const bash of candidates) {
    if (exeExists(bash, fsLike)) return { root: path.win32.dirname(path.win32.dirname(bash)), bash };
  }
  return null;
}

function windowsEnvFacts(platform = process.platform, env = process.env, { fs: fsLike = fs, readLocale = require('./launch-locale').readLocale, now = Date.now } = {}) {
  if (platform !== 'win32') return null;
  const start = now();
  const git = findGitBash(env, fsLike);
  const localeSet = Object.keys(env).some((k) => ['LANG', 'LC_ALL', 'LC_CTYPE'].includes(k.toUpperCase()) && env[k]);
  // The program that names the locale; main.js asks it once the app is up. Null: nobody needs to ask.
  const localeExe = git && !localeSet ? path.win32.join(git.root, 'usr', 'bin', 'locale.exe') : null;
  const locale = localeExe ? readLocale(localeExe) : null;
  let intl = null;
  try {
    intl = Intl.DateTimeFormat().resolvedOptions().locale || null;
  } catch {
    intl = null;
  }
  return { git, localeExe, locale, intl, ms: now() - start };
}

// Discover available shell profiles on this system, all but the WSL ones (refreshShellProfiles).
// Returns an array of { id, name, path, args? } objects.
function discoverShellProfiles() {
  const profiles = [];

  if (isWindows) {
    // CMD
    const comspec = process.env.COMSPEC || 'C:\\WINDOWS\\system32\\cmd.exe';
    if (fs.existsSync(comspec)) {
      profiles.push({ id: 'cmd', name: 'Command Prompt', path: comspec });
    }

    // PowerShell 7+ (pwsh)
    for (const p of pwshCandidates(process.env)) {
      if (exeExists(p)) {
        profiles.push({ id: 'pwsh', name: 'PowerShell 7', path: p });
        break;
      }
    }

    // Windows PowerShell 5.x
    const ps5 = path.join(process.env.SystemRoot || 'C:\\WINDOWS', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    if (fs.existsSync(ps5)) {
      profiles.push({ id: 'powershell', name: 'Windows PowerShell', path: ps5 });
    }

    // Git Bash
    const gitBash = findGitBash();
    if (gitBash) {
      profiles.push({ id: 'git-bash', name: 'Git Bash', path: gitBash.bash });
    }

    // MSYS2
    if (fs.existsSync('C:\\msys64\\usr\\bin\\bash.exe')) {
      profiles.push({ id: 'msys2', name: 'MSYS2', path: 'C:\\msys64\\usr\\bin\\bash.exe' });
    }
  } else {
    // macOS / Linux: read /etc/shells for the canonical list
    const seen = new Set();
    const shellNames = {
      'zsh': 'Zsh', 'bash': 'Bash', 'sh': 'POSIX Shell',
      'fish': 'Fish', 'nu': 'Nushell', 'pwsh': 'PowerShell',
      'dash': 'Dash', 'ksh': 'Korn Shell', 'tcsh': 'tcsh', 'csh': 'C Shell',
    };
    try {
      const lines = fs.readFileSync('/etc/shells', 'utf8').split('\n')
        .map(l => l.trim())
        .filter(l => l && !l.startsWith('#'));
      for (const shellPath of lines) {
        if (!fs.existsSync(shellPath)) continue;
        const base = path.basename(shellPath);
        // Deduplicate by basename (e.g. /bin/bash and /usr/bin/bash)
        if (seen.has(base)) continue;
        seen.add(base);
        const name = shellNames[base] || base;
        profiles.push({ id: base, name, path: shellPath });
      }
    } catch {
      // Fallback if /etc/shells is unreadable
      for (const [id, name, p] of [
        ['zsh', 'Zsh', '/bin/zsh'],
        ['bash', 'Bash', '/bin/bash'],
        ['sh', 'POSIX Shell', '/bin/sh'],
      ]) {
        if (fs.existsSync(p)) {
          profiles.push({ id, name, path: p });
        }
      }
    }
  }

  return profiles;
}

const WSL_PREFIX = 'wsl:';
const wslProfile = (distro) => ({ id: WSL_PREFIX + distro, name: 'WSL — ' + distro, path: 'wsl.exe', args: ['-d', distro] });

/** The names in `wsl.exe --list --quiet`, or null when it gives none (no WSL, no answer). It takes over half a second, so never on the main thread. */
async function listWslDistros(exec = require('./exec-off-main').execOffMain) {
  try {
    const raw = String(await exec('wsl.exe', ['--list', '--quiet'], { timeout: 5000 }));
    return raw.replace(/\0/g, '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  } catch {
    return null;
  }
}

// The profiles as last discovered, and the WSL distributions as last listed
// (null: not known). A launch reads them; get-shell-profiles renews them.
const WSL_FRESH_MS = 60000;
let _shellProfiles = null;
let _wslDistros = null;
let _wslListedAt = null; // also set by a listing without an answer
let _wslListing = null;

function getShellProfiles() {
  if (!_shellProfiles) _shellProfiles = discoverShellProfiles();
  return [..._shellProfiles, ...(_wslDistros || []).map(wslProfile)];
}

/**
 * Looks for the shells again and gives the whole list. Only the first call
 * waits for WSL; a later one answers with the distributions it knows and, when
 * those are over a minute old, lists them again for the next call.
 */
async function refreshShellProfiles({ platform = process.platform, listWsl = listWslDistros, now = Date.now } = {}) {
  _shellProfiles = null;
  if (platform === 'win32') {
    if (!_wslListing && (_wslListedAt === null || now() - _wslListedAt > WSL_FRESH_MS)) {
      _wslListing = listWsl().then((distros) => {
        _wslDistros = distros || _wslDistros;
        _wslListedAt = now();
      }).finally(() => { _wslListing = null; });
    }
    if (_wslListedAt === null) await _wslListing;
  }
  return getShellProfiles();
}

function resolveShell(profileId) {
  // If a profile is selected, use it
  if (profileId && profileId !== 'auto') {
    const profiles = getShellProfiles();
    const profile = profiles.find(p => p.id === profileId);
    if (profile && (profile.path === 'wsl.exe' || fs.existsSync(profile.path) || (isWindows && exeExists(profile.path)))) {
      return profile;
    }
    // Not listed yet, or wsl.exe gave no answer: the id says all a launch needs, so nothing waits for wsl.exe.
    if (isWindows && _wslDistros === null && String(profileId).startsWith(WSL_PREFIX)) return wslProfile(profileId.slice(WSL_PREFIX.length));
  }

  // Auto: original detection logic
  if (isWindows) return require('./launch-plan').pickWindowsAuto(getShellProfiles(), process.env);

  // 1. Respect explicit SHELL env (set by Git Bash, MSYS2, WSL, etc.)
  if (process.env.SHELL && fs.existsSync(process.env.SHELL)) {
    return { id: 'auto', name: 'Auto', path: process.env.SHELL };
  }

  // Unix fallback chain
  for (const s of ['/bin/zsh', '/bin/bash', '/bin/sh']) {
    if (fs.existsSync(s)) return { id: 'auto', name: 'Auto', path: s };
  }
  return { id: 'auto', name: 'Auto', path: '/bin/sh' };
}

// Convert a Windows path to a WSL /mnt/ path
function windowsToWslPath(winPath) {
  if (!winPath) return winPath;
  // C:\Users\foo → /mnt/c/Users/foo
  const normalized = winPath.replace(/\\/g, '/');
  const match = normalized.match(/^([A-Za-z]):(\/.*)/);
  if (match) return '/mnt/' + match[1].toLowerCase() + match[2];
  return normalized;
}

function isWslShell(shellPath) {
  const base = path.basename(shellPath).toLowerCase();
  return base === 'wsl.exe' || base === 'wsl';
}

function isCmdShell(shellPath) {
  const base = path.win32.basename(String(shellPath)).toLowerCase();
  return base === 'cmd.exe' || base === 'cmd';
}

// A shell none of the rules names: a Windows one is asked like cmd.exe, any
// other like a POSIX shell. A Windows shell is known by its file name.
function isWindowsShell(base) {
  return base === 'cmd' || base.endsWith('.exe');
}

// Shell-quote one argv token per shell family. batch is for cmd.exe only: the
// program is a .cmd or .bat (see quoteCmdArg).
function quoteArgForShell(shellPath, value, { batch = false } = {}) {
  const s = value == null ? '' : String(value);
  const base = path.basename(shellPath).toLowerCase();
  const isBashLike = base.includes('bash') || base.includes('zsh') || base === 'sh' || base === 'dash' || base === 'ksh' || isWslShell(shellPath);
  const isPowerShell = base.includes('powershell') || base.includes('pwsh');

  if (isBashLike) {
    // POSIX: wrap in single quotes, escape embedded single quotes as '\''
    return "'" + s.replace(/'/g, "'\\''") + "'";
  }
  if (base === 'fish') {
    // fish reads \\ and \' inside single quotes, and nothing else.
    return "'" + s.replace(/[\\']/g, '\\$&') + "'";
  }
  // Nushell has no way to write a ' inside single quotes; without one the last line does.
  if (base === 'nu' && s.includes("'")) return '"' + s.replace(/[\\"]/g, '\\$&') + '"';
  if (isPowerShell) {
    // PowerShell: single-quoted string, each apostrophe doubled. A typographic
    // one ends the string as well.
    return "'" + s.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&') + "'";
  }
  if (base === 'csh' || base === 'tcsh') {
    // The two shells that read ! and a line break inside single quotes too.
    return "'" + s.replace(/'/g, "'\\''").replace(/[!\n]/g, '\\$&') + "'";
  }
  if (isWindowsShell(base)) return quoteCmdArg(s, { batch });
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

function quoteArgvForShell(shellPath, argv, options) {
  return argv.map(a => quoteArgForShell(shellPath, a, options)).join(' ');
}

// The program at the start of a command: as an argument, except in cmd.exe.
function quoteProgramForShell(shellPath, value) {
  return isCmdShell(shellPath) ? quoteCmdProgram(value) : quoteArgForShell(shellPath, value);
}

// Returns spawn args appropriate for the resolved shell
function shellArgs(shellPath, cmd, extraArgs, platform = process.platform) {
  const base = path.basename(shellPath).toLowerCase();
  const isBashLike = base.includes('bash') || base.includes('zsh') || base === 'sh' || base === 'dash' || base === 'ksh';
  const isFish = base === 'fish';
  const isNushell = base === 'nu';

  // WSL: pass command via -- to the distribution shell
  // cwd is handled separately via --cd in the spawn call
  if (isWslShell(shellPath)) {
    if (cmd) return [...(extraArgs || []), '--', 'bash', '-l', '-i', '-c', cmd];
    return [...(extraArgs || []), '--', 'bash', '-l', '-i'];
  }

  if (cmd) {
    if (isBashLike) return ['-l', '-i', '-c', cmd];
    if (isFish) return ['-l', '-c', cmd];
    if (isNushell) return ['-l', '-c', cmd];
    if (base.includes('powershell') || base.includes('pwsh')) return platform === 'win32' ? ['-NoLogo', '-NoProfile', '-Command', cmd] : ['-NoLogo', '-Command', cmd];
    // Not -l for the rest: csh and tcsh take it only as their one switch.
    return [isWindowsShell(base) ? '/C' : '-c', cmd];
  }
  if (isBashLike) return ['-l', '-i'];
  if (isFish) return ['-l', '-i'];
  if (isNushell) return ['-l', '-i'];
  if (base.includes('powershell') || base.includes('pwsh')) return platform === 'win32' ? ['-NoLogo', '-NoProfile', '-NoExit'] : ['-NoLogo', '-NoExit'];
  return [];
}

module.exports = { discoverShellProfiles, getShellProfiles, refreshShellProfiles, listWslDistros, resolveShell, isWindows, isWslShell, windowsToWslPath, shellArgs, quoteArgForShell, quoteArgvForShell, quoteProgramForShell, isCmdShell, exeExists, pwshCandidates, findGitBash, windowsEnvFacts };
