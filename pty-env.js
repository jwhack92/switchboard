// Environment for PTY children.
// main.js loads this file after its reloader line: a change here needs an app restart.
//
// Four jobs:
//
// 1. Strip Electron internals that cause nested Electron apps (or node-pty
//    inside them) to malfunction.
//
// 2. Strip inherited Claude Code session markers (see CLAUDE_SESSION_VARS).
//
// 3. Guarantee a UTF-8 character encoding. An app launched from Finder or the
//    Dock on macOS inherits no shell environment, so LANG/LC_* are simply
//    absent — launchd does not set them. Locale-sensitive tools then fall back
//    to the "standard C encoding", which on macOS means Mac OS Roman. `pbcopy`
//    is the one users notice: it reads UTF-8 bytes as Mac OS Roman, so an
//    agent response copied out of a session arrives on the clipboard as
//    "‚Ä¶‚Äî‚Üí" instead of "…—→" (issue #89).
//
//    LC_CTYPE alone is deliberate. It fixes character handling and nothing
//    else — collation, dates, and number formatting stay on the system
//    default rather than being forced to some guessed region.
//
// 4. Leave out the editor that a Claude session or an editor has set for its
//    own children (editor-env.js). The user's own setting stays.
//
// Job 2 is ours; upstream's version of this module has only 1 and 3. Keep it:
// dropping it does not fail loudly, it makes sessions silently not exist.

const { isOwnDataDir } = require('./worktree-data-dir');
const { inheritedEditorVars } = require('./editor-env');

// Environment a running Claude Code session stamps onto everything it spawns.
//
// If Switchboard is itself started from inside a Claude Code session — a
// terminal, a task runner, an agent — these are inherited by the Electron
// process and then handed straight to every PTY it opens. The CLI sees
// CLAUDE_CODE_CHILD_SESSION, decides it is a nested child, and prints:
//
//   Transcript saving is off — inherited CLAUDE_CODE_CHILD_SESSION marker
//
// which is self-defeating here: sessions started from Switchboard are never
// written to ~/.claude/projects, so they never appear in Switchboard.
//
// The messaging socket/token and session id are worse than useless downstream —
// they point the new session at the PARENT session's IPC channel.
// Note: Switchboard sets CLAUDECODE=1 itself for PLAIN terminals (see the
// claudeShim in main.js) to explain that sessions start from the + button.
// Stripping it here is still correct — that assignment happens after this
// spread, so the deliberate one survives and only an inherited one is removed.
const CLAUDE_SESSION_VARS = [
  'AI_AGENT',
  'CLAUDECODE',
  'CLAUDE_CODE_CHILD_SESSION',
  'CLAUDE_CODE_ENTRYPOINT',
  'CLAUDE_CODE_EXECPATH',
  'CLAUDE_CODE_MESSAGING_SOCKET',
  'CLAUDE_CODE_MESSAGING_TOKEN',
  'CLAUDE_CODE_SESSION_ID',
  'CLAUDE_CODE_SSE_PORT',
  'CLAUDE_CODE_USE_POWERSHELL_TOOL',
  'CLAUDE_EFFORT',
  'CLAUDE_PID',
  // Not a Claude Code variable: Switchboard's own tag for a Claude terminal
  // (main.js sets a fresh one after this strip). It is in this list because
  // the rule is the same: an inherited one must not reach a child.
  'SWITCHBOARD_TERMINAL_ID',
  // Also Switchboard's own: turns on electron-reloader (main.js). An instance
  // started from a terminal of a hot-reload instance must not inherit it.
  'SWITCHBOARD_HOT_RELOAD',
];

const LOCALE_VARS = ['LC_ALL', 'LC_CTYPE', 'LANG'];

function buildPtyEnv(sourceEnv, platform = process.platform, facts = null) {
  const notTheUsers = new Set(inheritedEditorVars(sourceEnv));
  const env = Object.fromEntries(
    Object.entries(sourceEnv).filter(([k]) =>
      !k.startsWith('ELECTRON_') &&
      !k.startsWith('GOOGLE_API_KEY') &&
      !CLAUDE_SESSION_VARS.includes(k) &&
      !notTheUsers.has(k) &&
      k !== 'NODE_OPTIONS' &&
      k !== 'ORIGINAL_XDG_CURRENT_DESKTOP' &&
      k !== 'WT_SESSION'
    )
  );
  // A copy started from a git worktree has named its own data folder there. One
  // started in a terminal of it would take the same, and only bring this app to the front.
  if (isOwnDataDir(env.SWITCHBOARD_DATA_DIR)) delete env.SWITCHBOARD_DATA_DIR;

  // macOS ONLY, and the narrowness is the point.
  //
  // The problem is launchd-specific: a Finder or Dock launch inherits no shell
  // environment at all. macOS is also the only platform where the bare value
  // "UTF-8" names a real locale, so it is the only one where this is even a
  // valid thing to set.
  //
  // On Windows it is actively harmful, and in exactly the direction this fix
  // exists to prevent. Git Bash is the default shell here (shell-profiles.js)
  // and is spawned as a login shell, so it runs /etc/profile.d/lang.sh, whose
  // autodetect is guarded on this very variable:
  //     test -z "${LC_ALL:-${LC_CTYPE:-$LANG}}" && export LANG=$(locale -uU)
  // A non-empty LC_CTYPE makes that guard false, so LANG is never set — and
  // MSYS's setlocale rejects bare "UTF-8", leaving LC_CTYPE as "C". Measured:
  // without it, LANG=en_US.UTF-8 and `printf '…→' | wc -m` gives 3; with it,
  // LANG empty, LC_CTYPE="C", and wc -m gives 7 — bytes counted as characters.
  // So the injection REMOVES UTF-8 handling on the platform this fork runs on.
  //
  // Do not "generalise" this to C.UTF-8: macOS does not ship that locale.
  //
  // Only when the parent handed us nothing usable — an inherited locale is the
  // user's own setting and must win. An empty value counts as absent, which is
  // what a GUI launch actually produces.
  if (platform === 'darwin' && !LOCALE_VARS.some((k) => env[k])) env.LC_CTYPE = 'UTF-8';

  if (platform === 'win32' && facts) return fillWindowsEnv(env, facts);

  return env;
}

function keyOf(env, name) {
  const upper = name.toUpperCase();
  return Object.keys(env).find((k) => k.toUpperCase() === upper);
}

function fillWhenUnset(env, name, value) {
  const key = keyOf(env, name);
  if (key !== undefined && env[key]) return;
  env[key === undefined ? name : key] = value;
}

function samePathEntry(a, b) {
  const norm = (p) => p.replace(/\\+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

function fillWindowsEnv(env, facts) {
  const pathKeys = Object.keys(env).filter((k) => k.toUpperCase() === 'PATH');
  if (pathKeys.length > 1) {
    const lastKey = pathKeys[pathKeys.length - 1];
    const value = env[lastKey];
    for (const k of pathKeys) delete env[k];
    env[lastKey] = value;
  }

  if (!LOCALE_VARS.some((name) => { const k = keyOf(env, name); return k !== undefined && env[k]; })) {
    const locale = facts.locale;
    const lang = typeof locale === 'string' && (/^[A-Za-z]{2,3}(_[A-Z]{2})?\.UTF-8$/.test(locale) || locale === 'C.UTF-8')
      ? locale
      : (langFromLocaleTag(facts.intl) || 'C.UTF-8');
    fillWhenUnset(env, 'LANG', lang);
  }

  const git = facts.git;
  if (git) {
    const pathKey = keyOf(env, 'PATH');
    if (pathKey !== undefined) {
      const front = [git.root + '\\cmd', git.root + '\\bin'];
      const back = [git.root + '\\mingw64\\bin', git.root + '\\usr\\bin'];
      const entries = String(env[pathKey]).split(';');
      let at = entries.findIndex((e) => /\\system32$/i.test(e.replace(/\\+$/, '')));
      if (at < 0) at = 0;
      const before = entries.slice(0, at);
      const toInsert = front.filter((f) => !before.some((e) => samePathEntry(e, f)));
      const after = entries.slice(at).filter((e) => !front.some((f) => samePathEntry(e, f)));
      const result = [...before, ...toInsert, ...after];
      for (const b of back) {
        if (!result.some((e) => samePathEntry(e, b))) result.push(b);
      }
      env[pathKey] = result.join(';');
    }
    fillWhenUnset(env, 'CLAUDE_CODE_GIT_BASH_PATH', git.root + '\\bin\\bash.exe');
    fillWhenUnset(env, 'MSYSTEM', 'MINGW64');
  }

  const profileKey = keyOf(env, 'USERPROFILE');
  if (profileKey !== undefined && env[profileKey]) fillWhenUnset(env, 'HOME', env[profileKey]);

  return env;
}

function langFromLocaleTag(tag) {
  if (typeof tag !== 'string') return null;
  let t = tag;
  for (const ext of ['-u-', '-x-']) {
    const i = t.indexOf(ext);
    if (i >= 0) t = t.slice(0, i);
  }
  if (t === 'und') return null;
  t = t.replace(/-/g, '_');
  if (!/^[a-z]{2,3}(_[A-Z]{2})?$/.test(t)) return null;
  return t + '.UTF-8';
}

// The values every terminal child is given so that programs draw as in a real
// terminal. Spread AFTER the base at each site, so they win over what the base
// holds.
//
// TERM_PROGRAM=iTerm.app: Claude Code checks this to decide whether to emit
// OSC 9 notifications (e.g. "needs your attention"). Without it, the packaged
// app's minimal Electron environment won't trigger those sequences.
const TERMINAL_IDENTITY_ENV = Object.freeze({
  TERM: 'xterm-256color',
  COLORTERM: 'truecolor',
  TERM_PROGRAM: 'iTerm.app',
  TERM_PROGRAM_VERSION: '3.6.6',
  FORCE_COLOR: '3',
  ITERM_SESSION_ID: '1',
});

// Environment of the hidden `claude "/stats"` run (main.js, refresh-stats).
//
// Git Bash rewrites an argument that starts with a slash into a Windows path,
// so Claude was handed "C:/Program Files/Git/stats" as a prompt in place of
// the command /stats. MSYS2_ARG_CONV_EXCL exempts arguments that START with
// the listed prefixes: this adds /stats and nothing else. Not MSYS_NO_PATHCONV:
// this environment is inherited by the login shell's profile scripts, by
// Claude and by every hook it starts, and the wide switch would stop path
// conversion for all of them. A shell that is not MSYS ignores the variable.
function statsPtyEnv(baseEnv) {
  return {
    ...baseEnv,
    ...TERMINAL_IDENTITY_ENV,
    MSYS2_ARG_CONV_EXCL: exemptAlso(baseEnv, '/stats'),
  };
}

function exemptAlso(env, prefix) {
  const held = env.MSYS2_ARG_CONV_EXCL;
  return typeof held === 'string' && held !== '' ? held + ';' + prefix : prefix;
}

// The same for a text the user wrote, a first prompt or a system prompt, when
// the session is started through Git Bash (launch-plan.js): "/daily-report now"
// reached Claude as "C:/Program Files/Git/daily-report now", and "@/c/x fix" as
// "@C:/x fix". Measured: only a text with a slash in its first word is changed.
//
// The entry is the text itself, up to a ; (which ends an entry), a line
// break or 200 characters, and not its first word alone: Claude's own Bash tool
// inherits it, and for the prompt "/c fix it" the word would stop the
// conversion of every /c/... path there. A lone "/" would stop it for all paths.
function slashTextEnv(baseEnv, text) {
  const start = /^[^;\s]*\/[^;\x00-\x1f]+/.exec(typeof text === 'string' ? text : '');
  if (!start) return baseEnv;
  return { ...baseEnv, MSYS2_ARG_CONV_EXCL: exemptAlso(baseEnv, [...start[0]].slice(0, 200).join('')) };
}

module.exports = { buildPtyEnv, CLAUDE_SESSION_VARS, TERMINAL_IDENTITY_ENV, statsPtyEnv, slashTextEnv, langFromLocaleTag };
