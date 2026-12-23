'use strict';
// late-start.js: a session or task that was stopped while its login shell was
// still starting is not started after all.
//
// Git Bash reads the user's profile first, 6 s and more with some of them, and
// only then runs the command. Closing its console does not end it before that:
// what stands in the profile goes on, and then claude is started, in a terminal
// that nobody has any more. The program the app knows is only a small
// bash.exe in front of the real one, so ending it by its pid does not help.
//
// So the command looks for a note first, and a close leaves that note. Only a
// close writes anything: when the note cannot be written or not be found, the
// command runs, as it did without all this.
//
// Not covered: a stop within the moment between the look and the start (the
// program then has the console that closes, and ends with it), and bash in WSL.

const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const { quoteArgForShell } = require('./shell-profiles');

/** No profile takes that long. Older notes are of no use to anybody. */
const NOTE_KEPT_MS = 60 * 60 * 1000;

/** Git Bash and MSYS2, started with a command: shellArgs in shell-profiles.js puts it last, after -c. */
function runsCommand(file, args) {
  return /^(?:bash|zsh|sh)\.exe$/i.test(path.win32.basename(String(file)))
    && Array.isArray(args) && args.includes('-l') && args.at(-2) === '-c';
}

/**
 * createLateStart({ pty, closePty, dir, log })
 *   spawn     pty.spawn, for any program; only the command of a Git Bash is changed
 *   closePty  leaves the note, then closes as the given closePty does
 *   tidy      for the start of the app: takes old notes away
 */
function createLateStart({ pty, closePty, dir, log, platform = process.platform, now = Date.now }) {
  // By node-pty's agent: pty-quit.js closes a terminal through an object of its own around it.
  // A terminal that another process has (terminal-holder-client.js) comes without one, and is closed as itself.
  const notes = new WeakMap();
  const keyOf = (terminal) => terminal._agent || terminal;

  function spawn(file, args, options) {
    if (platform !== 'win32' || !runsCommand(file, args)) return pty.spawn(file, args, options);
    const note = path.join(dir, randomUUID());
    const look = `[ -e ${quoteArgForShell(file, note.replace(/\\/g, '/'))} ] && exit; `;
    const terminal = pty.spawn(file, [...args.slice(0, -1), look + args.at(-1)], options);
    notes.set(keyOf(terminal), note);
    return terminal;
  }

  function close(terminal, ...rest) {
    const note = terminal && notes.get(keyOf(terminal));
    if (note) {
      try {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(note, '');
      } catch (error) {
        log.warn(`[late-start] a command may still start after its stop: ${error.message}`);
      }
    }
    return closePty(terminal, ...rest);
  }

  async function tidy() {
    for (const name of await fs.promises.readdir(dir).catch(() => [])) {
      const file = path.join(dir, name);
      try {
        if (now() - (await fs.promises.stat(file)).mtimeMs > NOTE_KEPT_MS) await fs.promises.unlink(file);
      } catch {} // the next start tries again
    }
  }

  return { spawn, closePty: close, tidy };
}

module.exports = { createLateStart, NOTE_KEPT_MS };
