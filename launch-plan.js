// main.js loads this file after its reloader line: a change here needs an app restart.
const path = require('path');
const { exeExists, isCmdShell, quoteArgForShell, quoteArgvForShell, quoteProgramForShell, shellArgs } = require('./shell-profiles');
const { windowsCommandLine, cmdCommandLine, cmdProgram, quoteCmdProgram, powerShellProgram, powerShell51Arg, npmShim } = require('./windows-quote');
const { slashTextEnv } = require('./pty-env');

const DIRECT_EXTS = ['.com', '.exe'];
const SEARCH_EXTS = ['.com', '.exe', '.bat', '.cmd'];

function envValue(env, name) {
  const wanted = name.toLowerCase();
  let value;
  for (const key of Object.keys(env || {})) {
    if (key.toLowerCase() === wanted) value = env[key];
  }
  return value;
}

function isAbsoluteWindowsPath(p) {
  return /^(?:[A-Za-z]:[\\/]|[\\/]{2})/.test(p);
}

function findExecutable(name, env, fs, { cwd } = {}) {
  const pathExt = envValue(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD';
  const exts = pathExt.split(';')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => SEARCH_EXTS.includes(e));
  const nameExt = path.win32.extname(name).toLowerCase();
  const givenHasExt = SEARCH_EXTS.includes(nameExt);

  const tryIn = (base) => {
    if (givenHasExt && exeExists(base, fs)) {
      return { path: base, ext: nameExt, direct: DIRECT_EXTS.includes(nameExt) };
    }
    for (const ext of exts) {
      const candidate = base + ext;
      if (exeExists(candidate, fs)) {
        return { path: candidate, ext, direct: DIRECT_EXTS.includes(ext) };
      }
    }
    return null;
  };

  if (/[\\/]/.test(name)) {
    if (isAbsoluteWindowsPath(name)) return tryIn(name);
    if (!cwd) return null;
    return tryIn(path.win32.join(cwd, name));
  }

  const entries = String(envValue(env, 'PATH') || '').split(';');
  for (let entry of entries) {
    entry = entry.trim();
    if (entry.length >= 2 && entry.startsWith('"') && entry.endsWith('"')) entry = entry.slice(1, -1);
    if (!entry || !isAbsoluteWindowsPath(entry)) continue;
    const found = tryIn(path.win32.join(entry, name));
    if (found) return found;
  }
  return null;
}

/**
 * Does cmd.exe start a .cmd or .bat with the arguments behind this text? It
 * reads those a second time (quoteCmdArg). Looked for as cmd does: %NAME%
 * filled in first, a bare name in cwd before PATH.
 */
function cmdStartsBatch(text, env, fs, { cwd } = {}) {
  const name = cmdProgram(text.replace(/%([^%]+)%/g, (whole, key) => envValue(env, key) ?? whole));
  if (!name) return false;
  const found = (!/[\\/]/.test(name) && findExecutable('.\\' + name, env, fs, { cwd })) || findExecutable(name, env, fs, { cwd });
  return !!found && !found.direct;
}

/**
 * The start of a .cmd that npm wrote, without cmd: { file, args } with the
 * arguments that go before ours, or null for any other. Nothing reads the
 * arguments a second time then, and a line break stays one.
 */
function behindShim(found, env, fs) {
  let shim = null;
  try { shim = npmShim(fs.readFileSync(found.path, 'utf8')); } catch {}
  if (!shim) return null;
  const dir = path.win32.dirname(found.path);
  const script = path.win32.join(dir, shim.script);
  if (!exeExists(script, fs)) return null;
  if (!shim.node) return { file: script, args: [] };
  const own = path.win32.join(dir, 'node.exe');
  const node = exeExists(own, fs) ? { path: own, direct: true } : findExecutable('node', env, fs);
  return node?.direct ? { file: node.path, args: [...shim.options, script] } : null;
}

/**
 * What PowerShell starts for a pre-launch command: 'claude' when that is over
 * before the word claude, 'batch' for what cmd.exe reads, 'program', or 'unknown'.
 */
function powerShellStarts(text, found, env, fs, { cwd } = {}) {
  const name = powerShellProgram(text);
  const program = name === '' ? found : name && findExecutable(name, env, fs, { cwd });
  if (!program) return 'unknown';
  // PowerShell takes the .ps1 beside a .cmd, and that one hands the arguments on whole.
  const script = !/[.\\/]/.test(name) && exeExists(program.path.slice(0, -program.ext.length) + '.ps1', fs);
  if (!program.direct && !script || isCmdShell(program.path)) return 'batch'; // cmd.exe itself reads as much
  return name === '' ? 'claude' : 'program';
}

// The longest command cmd.exe reads.
const CMD_LIMIT = 8191;
const ANOTHER_SHELL = 'Choose another shell in the settings (Git Bash takes every text), or change the pre-launch command.';

/** A start that would hand on only a part of a text, or run a part of it, is none. */
function unsafe(error) {
  return { how: 'none', reason: 'unsafe-text', file: null, args: null, shell: null, error };
}

const EXIT_SUFFIX = '$ok=$?; $c=$LASTEXITCODE; exit $(if ($c) {$c} elseif ($ok) {0} else {1})';

function withExitSuffix(command, { raw = false } = {}) {
  return command + (raw ? '\n' : '; ') + EXIT_SUFFIX;
}

function isPowerShell(shellPath) {
  const base = path.win32.basename(String(shellPath)).toLowerCase();
  return base.includes('powershell') || base.includes('pwsh');
}

/** Git Bash and MSYS2: they may rewrite an argument with a slash in its first word. */
function isMsysShell(shellPath) {
  return /^(?:bash|zsh|sh)\.exe$/i.test(path.win32.basename(String(shellPath)));
}

function commandForShell(shellPath, executable, args, { afterPreLaunch = false } = {}) {
  const quotedArgs = args.length ? ` ${quoteArgvForShell(shellPath, args)}` : '';
  if (isPowerShell(shellPath)) {
    if (afterPreLaunch) return `${executable}${quotedArgs}`;
    return `& ${quoteArgForShell(shellPath, executable)}${quotedArgs}`;
  }
  return `${quoteProgramForShell(shellPath, executable)}${quotedArgs}`;
}

const WINDOWS_AUTO_ORDER = ['pwsh', 'powershell', 'git-bash'];

function pickWindowsAuto(profiles, env) {
  for (const id of WINDOWS_AUTO_ORDER) {
    const profile = (profiles || []).find((p) => p.id === id);
    if (profile) return { id: 'auto', name: 'Auto', path: profile.path, args: [], picked: id };
  }
  return { id: 'auto', name: 'Auto', path: envValue(env, 'COMSPEC') || 'cmd.exe', args: [], picked: null };
}

function markAutoPick(profiles, platform, env) {
  if (platform !== 'win32') return profiles;
  const { picked } = pickWindowsAuto(profiles, env);
  return profiles.map((p) => (picked && p.id === picked ? { ...p, autoPick: true } : { ...p }));
}

const POWERSHELL_TERMINAL_ARGS = ['-NoLogo', '-NoProfile', '-NoExit', '-Command', "function global:claude { Write-Host 'To start a Claude session, use the + button in the sidebar.' -ForegroundColor Yellow; $global:LASTEXITCODE = 1 }"];

function launchLogLine({ kind, id, name, plan }, fs) {
  let line = `[launch] kind=${kind}`;
  if (id) line += ` id=${id}`;
  else if (name) line += ` name=${name}`;
  line += ` how=${plan.how}`;
  if (plan.how === 'none') return `${line} reason=${plan.reason}`;
  line += ` file=${plan.file}`;
  if (plan.how === 'shell') line += ` shell=${plan.shell} reason=${plan.reason}`;
  try {
    if (fs.lstatSync(plan.file).isSymbolicLink()) {
      const real = fs.readlinkSync(plan.file);
      if (real && real !== plan.file) line += ` real=${real}`;
    }
  } catch {}
  return line;
}

/**
 * The harness ends its arguments with '--', prompt when the prompt starts with
 * '-'. A flag added after that '--' would be read as text, so the flags go in
 * front of it; every other argument list is left alone.
 */
function placeFlags(args, flags) {
  const at = args.length - 2;
  if (!flags.length || at < 0 || args[at] !== '--') return { args, flags };
  return { args: [...args.slice(0, at), ...flags, ...args.slice(at)], flags: [] };
}

/**
 * texts: what the user wrote (first prompt, system prompt), when args may hold
 * it. A plan that needs a changed environment to pass it on whole carries that
 * as env; without one, env is as given.
 * cwd: the folder it will run in, where cmd finds a pre-launch program too.
 */
function planLaunch({ platform, fs, gitBash, binary, args: givenArgs, flags: givenFlags = [], preLaunchCmd = '', profile, env, target = 'pty', shellCommand, texts = [], cwd }) {
  const { args, flags } = placeFlags(givenArgs, givenFlags);
  const flagText = flags.map((f) => ' ' + f).join('');
  const todayCommand = (shellPath, { batch = false } = {}) => shellCommand
    || (preLaunchCmd ? preLaunchCmd + ' ' : '') + binary + ' ' + quoteArgvForShell(shellPath, args, { batch }) + flagText;
  const throughShell = (shellPath, extraArgs, command, reason) => {
    if (platform === 'win32' && isCmdShell(shellPath)) {
      if (command.length > CMD_LIMIT) return unsafe(`The texts of this session are too long for cmd.exe, which would start it (${command.length} characters, ${CMD_LIMIT} at most). Shorten the first prompt, or choose another shell in the settings.`);
      const line = cmdCommandLine(command);
      const plan = { how: 'shell', reason, file: shellPath, args: line, shell: shellPath, error: null };
      // child_process wants an array; verbatim tells the caller to have it passed on unquoted.
      return target === 'pty' ? plan : { ...plan, args: [line], verbatim: true };
    }
    const argv = shellArgs(shellPath, command, extraArgs, platform);
    const asString = platform === 'win32' && target === 'pty' && isPowerShell(shellPath);
    const plan = { how: 'shell', reason, file: shellPath, args: asString ? windowsCommandLine(argv) : argv, shell: shellPath, error: null };
    if (platform !== 'win32' || !isMsysShell(shellPath)) return plan;
    const textEnv = texts.filter((text) => args.includes(text)).reduce(slashTextEnv, env);
    return textEnv === env ? plan : { ...plan, env: textEnv };
  };
  const profileArgs = profile.args || [];

  if (platform !== 'win32') return throughShell(profile.path, profileArgs, todayCommand(profile.path), 'not-windows');

  const found = findExecutable(binary, env, fs);
  if (!found) {
    return {
      how: 'none', reason: 'not-found', file: null, args: null, shell: null,
      error: `the program ${binary} was not found. Install Claude Code, then restart Switchboard. (It is looked for in the PATH of the app, not in one that only a shell profile sets.)`,
    };
  }
  const gitBashLogin = (reason) => throughShell(gitBash.bash, [], todayCommand(gitBash.bash), reason);
  const shim = found.direct ? null : behindShim(found, env, fs);
  const direct = ({ file, args: before }) => {
    const argv = [...before, ...args, ...flags];
    return { how: 'direct', reason: null, file, args: target === 'pty' ? windowsCommandLine(argv) : argv, shell: null, error: null };
  };
  const powerShellPreLaunch = (reason) => {
    const v51 = !path.win32.basename(String(profile.path)).toLowerCase().includes('pwsh');
    const forProgram = (list) => (v51 ? list.map((arg) => powerShell51Arg(String(arg))) : list);
    const through = (command) => throughShell(profile.path, profileArgs, withExitSuffix(preLaunchCmd + ' ' + command + flagText), reason);
    const asWritten = (list) => through(commandForShell(profile.path, binary, list, { afterPreLaunch: true }));
    if (shim && powerShellProgram(preLaunchCmd) === '') return through(commandForShell(profile.path, shim.file, forProgram([...shim.args, ...args])));
    const starts = powerShellStarts(preLaunchCmd, found, env, fs, { cwd });
    if (starts === 'claude' || starts === 'program') return asWritten(forProgram(args));
    // cmd.exe may read the line once more. Inside "..." it leaves all but these
    // three alone, and PowerShell has no way to get them past it.
    const text = args.join(' ');
    const lost = [[/"/, 'a double quote'], [/%[^]*%/, 'two percent signs'], [/[\r\n]/, 'a line break']].find(([sign]) => sign.test(text));
    const bare = args.some((arg) => /[&|<>^]/.test(arg) && !/\s/.test(arg));
    if (starts === 'unknown') {
      if (lost || bare) return unsafe(`The pre-launch command starts something Switchboard does not find on PATH, so it cannot tell whether a text with ${lost ? lost[1] : 'one of & | < > ^'} in it arrives whole. Write the full path of the program in the pre-launch command, or choose Git Bash in the settings.`);
      return asWritten(args);
    }
    if (lost) return unsafe(`The pre-launch command starts a batch file, and PowerShell cannot hand it a text with ${lost[1]} in it whole. ${ANOTHER_SHELL}`);
    if (text.length > CMD_LIMIT - 1000) return unsafe(`The pre-launch command starts a batch file, and the texts of this session are too long for one. ${ANOTHER_SHELL}`);
    return asWritten(args.map((arg) => (/^[\w.:\\/-]+$/.test(arg) ? arg : windowsCommandLine([arg]))));
  };

  if (preLaunchCmd) {
    if ((profile.id === 'auto' || profile.id === 'git-bash') && gitBash) return gitBashLogin('pre-launch');
    const base = path.win32.basename(String(profile.path)).toLowerCase();
    if (base.includes('pwsh')) return powerShellPreLaunch('pre-launch');
    if (base.includes('powershell')) return gitBash ? gitBashLogin('ps51') : powerShellPreLaunch(profile.id === 'auto' ? 'pre-launch' : 'ps51');
    // Behind "npx x --" that is npx.cmd, behind "set X=1 &&" claude itself. A
    // program such as aws-vault passes the arguments on in its own way.
    const batch = isCmdShell(profile.path) && cmdStartsBatch(preLaunchCmd + ' ' + binary, env, fs, { cwd });
    // These two read the line once more, each in a way of its own.
    const again = isCmdShell(profile.path) && /^(?:call|(?:.*\\)?cmd(?:\.exe)?)$/i.exec(cmdProgram(preLaunchCmd + ' ' + binary));
    if (again && (/"|%[^]*%/.test(args.join(' ')) || (/^call$/i.test(again[0]) && args.some((arg) => arg.includes('^'))))) {
      return unsafe(`The pre-launch command starts with "${again[0]}", and behind it a text with a double quote, two percent signs or a ^ does not arrive whole. Leave "${again[0]}" out of it, or choose Git Bash in the settings.`);
    }
    return throughShell(profile.path, profileArgs, todayCommand(profile.path, { batch }), 'pre-launch');
  }
  if (!found.direct) {
    if (gitBash) return gitBashLogin('cmd-shim');
    if (isPowerShell(profile.path) || isCmdShell(profile.path)) {
      if (shim) return direct(shim);
      // From PowerShell cmd would read the line without any quoting for it. By its
      // path: cmd looks for a bare name in the project folder first.
      const cmd = isCmdShell(profile.path) ? profile.path : envValue(env, 'COMSPEC') || 'cmd.exe';
      return throughShell(cmd, [], quoteCmdProgram(found.path) + ' ' + quoteArgvForShell(cmd, args, { batch: true }) + flagText, 'cmd-shim');
    }
    return throughShell(profile.path, profileArgs, todayCommand(profile.path, { batch: true }), 'cmd-shim');
  }
  return direct({ file: found.path, args: [] });
}

function planTerminal({ platform, profile }) {
  const extra = profile.args || [];
  if (platform === 'win32') {
    if (isPowerShell(profile.path)) {
      return { file: profile.path, args: windowsCommandLine(POWERSHELL_TERMINAL_ARGS), typeShim: false };
    }
    const base = path.win32.basename(String(profile.path)).toLowerCase();
    if (base === 'cmd.exe' || base === 'cmd') {
      return { file: profile.path, args: shellArgs(profile.path, undefined, extra, platform), typeShim: false };
    }
  }
  return { file: profile.path, args: shellArgs(profile.path, undefined, extra, platform), typeShim: true };
}

module.exports = {
  isPowerShell,
  findExecutable,
  isMsysShell,
  cmdStartsBatch,
  windowsCommandLine,
  EXIT_SUFFIX,
  withExitSuffix,
  commandForShell,
  pickWindowsAuto,
  markAutoPick,
  POWERSHELL_TERMINAL_ARGS,
  launchLogLine,
  planLaunch,
  planTerminal,
};
