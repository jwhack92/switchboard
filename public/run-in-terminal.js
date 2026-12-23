// run-in-terminal.js: a command that stands in an answer, in a terminal of its own.
// "Put into a new terminal", in the menu of a session's terminal, for the selected text or the
// suggested command under the pointer. It opens a terminal in the folder of the session and
// types the command there. The user reads it and presses Enter: nothing is run from here.
//
// Text of a session is from anywhere, and a shell runs a line as soon as it ends. So only one
// line goes, by the rules of command-find.js: no line break and nothing that cannot be seen.
//
// Reads when called: launchTerminalSession (dialogs.js), openSessions (app.js),
// showCopyNote (copy-text.js), CommandFind, PromptTyping.

(function () {
  'use strict';

  const QUIET_MS = 350;      // the prompt of the shell stands once nothing more is drawn for so long
  const READY_MS = 10000;    // a shell that says nothing keeps what is typed until it reads

  /** The command in a selection, without the sign of a prompt before it, or '' when it may not be typed. */
  function commandIn(text) {
    const command = String(text || '').trim().replace(/^(?:[$!>\u276f]|PS [^>\n]{0,200}>)[ \u00a0]+/, '').replace(/^`([^`]+)`$/, '$1');
    return command && !window.CommandFind.problemOf(command) ? command : '';
  }

  /** Resolves when the terminal has drawn something and then nothing for a moment, or at the latest after READY_MS. */
  function atRest(terminal) {
    return new Promise((resolve) => {
      let quiet = null;
      const drawn = () => { clearTimeout(quiet); quiet = setTimeout(done, QUIET_MS); };
      const heard = terminal.onWriteParsed(drawn);
      const { cursorX, cursorY, baseY } = terminal.buffer.active;
      if (cursorX || cursorY || baseY) drawn(); // a fast shell was there first
      const longest = setTimeout(done, READY_MS);
      function done() { heard.dispose(); clearTimeout(quiet); clearTimeout(longest); resolve(); }
    });
  }

  async function putIntoNew(projectPath, command) {
    const id = await launchTerminalSession({ projectPath });
    const entry = openSessions.get(id);
    if (!entry) return; // the launch says itself why it did not open
    await atRest(entry.terminal);
    if (entry.closed || openSessions.get(id) !== entry) return;
    if (window.PromptTyping.typedAt(entry)) { showCopyNote('The command was not put into the terminal: you were typing there.'); return; }
    window.api.sendInput(id, command);
  }

  window.RunInTerminal = { commandIn, putIntoNew };
})();
