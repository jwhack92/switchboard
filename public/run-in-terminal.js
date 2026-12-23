// run-in-terminal.js: a command that stands in an answer, in a terminal of its own.
// "Put into a new terminal", in the menu of a session's terminal, for the selected text or the
// suggested command under the pointer. It opens a terminal in the folder of the session and
// types the command there. The user reads it and presses Enter: nothing is run from here.
//
// Text of a session is from anywhere, and a shell runs a line as soon as it ends. So only one
// line goes, by the rules of command-find.js: no line break and nothing that cannot be seen.
// A profile can ask something before the prompt, and there one key can be an answer without
// Enter: then nothing is typed.
//
// Reads when called: launchTerminalSession (dialogs.js), openSessions (app.js),
// showCopyNote (copy-text.js), CommandFind, PromptTyping.

(function () {
  'use strict';

  const QUIET_MS = 350;      // the prompt of the shell stands once nothing more is drawn for so long
  const READY_MS = 10000;    // a shell that says nothing keeps what is typed until it reads

  // \u276f and the like, PowerShell, cmd, bash. In "C:\tools\run.exe > out.txt" the path is the command.
  const PROMPT = /^(?:[$!>\u276f][ \u00a0]+|PS [^>\n]{0,200}>[ \u00a0]+|[A-Za-z]:\\(?:[^>\n."]{0,200}[^>\n." ])?(?<! \d)>[ \u00a0]*|(?:\([\w.-]{1,60}\) )?(?:[\w.-]{1,60}@[\w.-]{1,60}[: ][^$#\n]{0,200})?\$[ \u00a0]+)/;

  const QUESTION = /[?:]\s*$/;
  const ONE_KEY = /[[(]\s*y(?:es)?\s*[/|]\s*no?\s*[\])]\s*[?:]?\s*$|\b(?:press|hit) (?:any|a) key\b/i;

  /** The command in a selection, without the sign of a prompt before it, or '' when it may not be typed. */
  function commandIn(text) {
    const command = String(text || '').trim().replace(PROMPT, '').replace(/^`([^`]+)`$/, '$1');
    return command && !window.CommandFind.problemOf(command) ? command : '';
  }

  /** Whether the last words on the screen are a question and not the prompt of a shell. */
  function asksSomething({ active }) {
    let y = active.baseY + active.cursorY;
    const words = (to) => active.getLine(y)?.translateToString(true, 0, to) || '';
    const atCursor = words(active.cursorX);
    if (atCursor.trim()) return QUESTION.test(atCursor) || ONE_KEY.test(atCursor);
    while (y > 0 && !words().trim()) y--;
    return ONE_KEY.test(words());
  }

  /**
   * Resolves when the terminal has drawn something and then nothing for a moment, or at the latest after
   * READY_MS. With the cursor at the beginning of a row that was a greeting, and the prompt is still to come.
   */
  function atRest(terminal) {
    return new Promise((resolve) => {
      let quiet = null;
      const drawn = () => { clearTimeout(quiet); quiet = setTimeout(() => { if (terminal.buffer.active.cursorX) done(); }, QUIET_MS); };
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
    if (asksSomething(entry.terminal.buffer)) { showCopyNote('The command was not put into the terminal: it asks something first.'); return; }
    window.api.sendInput(id, command);
  }

  window.RunInTerminal = { commandIn, putIntoNew };
})();
