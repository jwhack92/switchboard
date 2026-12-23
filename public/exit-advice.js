// What stands under "session exited" when the reason is claude itself: it is not
// installed, or it is older than the options Switchboard starts it with. The
// program's own line, "error: unknown option '--session-id'", tells a new user nothing.
//
// adviceFor is pure. follow() reads the end of the terminal once all that was
// written to it is there, and adds the line to the banner too: a session that
// goes to another window takes its banner along (app.js).

(function () {
  'use strict';

  const INSTALL_URL = 'https://code.claude.com/docs/en/setup'; // a link in the terminal
  const LAST_ROWS = 40;
  // As claude prints it, at the start of a line: nothing that a session talked about.
  const UNKNOWN_OPTION = /^error: unknown (?:option|argument|command)\b/m;

  /**
   * The advice in lines, or none. text: the last lines on the screen. The lines are short: a
   * terminal whose program is gone does not break them anew when the window gets narrower.
   */
  function adviceFor({ exitCode, cloud = false, text = '' }) {
    const again = cloud ? 'Then try again on the page Cloud sessions.' : 'Then click the session again.';
    if (exitCode === 127) return ['A program was not found. If it is claude, install Claude Code:', INSTALL_URL, again];
    if (exitCode && UNKNOWN_OPTION.test(text)) return ['Claude Code may be too old for Switchboard. To update it:', 'In New terminal (menu beside the +), type: claude update', again];
    return [];
  }

  /** The last lines, each as it was printed: rows that the width broke are one again. */
  function lastLines(buffer) {
    const end = buffer.baseY + buffer.cursorY;
    const lines = [];
    for (let i = Math.max(0, end - LAST_ROWS); i <= end; i++) {
      const row = buffer.getLine(i);
      if (!row) continue;
      if (row.isWrapped && lines.length) lines[lines.length - 1] += row.translateToString(true);
      else lines.push(row.translateToString(true));
    }
    return lines.join('\n');
  }

  function follow(entry, { exitCode, cloud }) {
    entry.terminal.write('', () => {
      const advice = adviceFor({ exitCode, cloud, text: lastLines(entry.terminal.buffer.active) });
      if (!advice.length) return;
      const line = `\x1b[33m${advice.join('\r\n')}\x1b[0m\r\n`;
      entry.exitBanner += line;
      entry.terminal.write(line);
    });
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { adviceFor, lastLines, follow };
  if (typeof window !== 'undefined') window.ExitAdvice = { follow };
})();
