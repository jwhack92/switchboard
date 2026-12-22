'use strict';
// editor-env.js: which inherited variables that name an editor are not the user's.
//
// Switchboard is often started from inside something: a Claude session, the
// terminal of an editor. Those set variables for what THEY start, and Switchboard
// would hand them on to every session it opens:
//
//   - Claude Code runs its commands with GIT_EDITOR=true, so that git never waits
//     for a text. In a new session "git commit" then takes any message unasked, and
//     "git rebase -i" does nothing.
//   - VS Code (Cursor, Windsurf) and Neovim name a script or a socket of the window
//     they run in. Once that window is closed, git cannot ask for anything.
//
// The same variables are also what a user sets for good, so none goes by its name
// alone: only by a value that nobody but such a program writes.

const EDITORS = new Set(['GIT_EDITOR', 'GIT_SEQUENCE_EDITOR', 'VISUAL', 'EDITOR']);
const ASKERS = new Set(['GIT_ASKPASS', 'SSH_ASKPASS']);

/** A program that does nothing: "true" or ":", with or without a path. */
const NOTHING = /^(?:"?(?:[^"]*[\\/])?true(?:\.exe)?"?|:)$/i;
/** A script inside the git extension of VS Code and what is made from it. */
const VSCODE_SCRIPT = /[\\/]extensions[\\/]git[\\/]dist[\\/](?:git-editor|askpass|ssh-askpass)[\w-]*\.(?:sh|js|bat|cmd)/i;

/** env by name, whatever the case: on Windows it is one variable however it is written. */
const read = (env, name) => env[name] ?? env[Object.keys(env).find((key) => key.toUpperCase() === name)];

/** The names in env that are to be left out. env is not changed. */
function inheritedEditorVars(env) {
  const byClaude = !!(read(env, 'CLAUDECODE') || read(env, 'CLAUDE_CODE_SESSION_ID') || read(env, 'CLAUDE_CODE_CHILD_SESSION'));
  // The address of the Neovim whose terminal this is. A user's own setting does not know it.
  const nvim = read(env, 'NVIM') || read(env, 'NVIM_LISTEN_ADDRESS');
  return Object.keys(env).filter((key) => {
    const name = key.toUpperCase();
    // What VS Code's scripts are told: of no use without them.
    if (/^VSCODE_GIT_(?:ASKPASS|EDITOR|IPC)_/.test(name)) return true;
    const value = String(env[key] ?? '').trim();
    if (EDITORS.has(name)) {
      return (byClaude && NOTHING.test(value)) || VSCODE_SCRIPT.test(value) || (!!nvim && (value.includes(nvim) || value.includes('$NVIM')));
    }
    return ASKERS.has(name) && VSCODE_SCRIPT.test(value);
  });
}

module.exports = { inheritedEditorVars };
