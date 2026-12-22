// --- A command Claude suggests, at the prompt with one click -------------------
//
// In a terminal a suggested "! command" is a link. A click puts it at the prompt
// of that session and does not send it: the user reads it there and presses
// Enter. Ctrl+click (Cmd on a Mac) sends it too, but only one that stands on one
// row. In the message history a code block of a shell language has a button. The
// quick switcher has the last one of the session on screen, for the keyboard.
//
// What is a command, and which one may not be typed: command-find.js. When the
// session takes one: prompt-typing.js. The text is shown through textContent only.
//
// Reads when called: openSessions, isMac (app.js), historySessionId
// (jsonl-viewer.js), historyCodeText (history-text.js), sessionMap, isOwnedElsewhere,
// openSessionHere (quick-switcher.js), showCopyNote (copy-text.js), PromptTyping.

(function () {
  'use strict';

  const F = window.CommandFind;
  const busy = new WeakSet(); // terminals that a command is on its way into
  // After this the box shows the command, and a second click is refused by that.
  const DOUBLE_CLICK_MS = 1000;

  const refusal = (problem) => `This command cannot be put at the prompt: ${problem}.`;
  const ctrl = () => (isMac ? 'Cmd' : 'Ctrl');

  /** Puts it at the prompt of that terminal, and with `send` presses Enter. What stops it is said. True when it was typed. */
  async function put(target, command, { send = false } = {}) {
    if (busy.has(target.entry)) return false;
    busy.add(target.entry);
    setTimeout(() => busy.delete(target.entry), DOUBLE_CLICK_MS);
    // Again here, whoever calls: nothing that cannot be seen is ever typed.
    const problem = F.problemOf(command);
    if (problem) { showCopyNote(refusal(problem)); return false; }
    try {
      const { typed, why, turn } = await window.PromptTyping.typeCommand(target, command, { keep: send });
      if (!typed) { showCopyNote(`Nothing was typed. ${why}`); return false; }
      if (send && !await window.PromptTyping.sendCommand(target, command, turn)) {
        showCopyNote('Typed but not sent: the input box does not show just this command. Look at it, then press Enter.');
      }
      return true;
    } catch (err) {
      console.warn('[run-command]', err);
      showCopyNote('Something went wrong. Look at the prompt before you press Enter.');
      return false;
    }
  }

  const targetOf = (entry) => ({ id: entry.session.sessionId, entry });
  const same = (a, b) => a.command === b.command && JSON.stringify(a.range) === JSON.stringify(b.range);

  /** An xterm link provider. It is asked for the row under the pointer, and only when that changes. */
  function createProvider(terminal, { getEntry, tooltip }) {
    const commandsIn = (y) => {
      try { return F.commandsAt(terminal, y - 1); } catch (err) { console.warn('[run-command]', err); return []; }
    };
    return {
      provideLinks(y, callback) {
        const found = getEntry().session.type === 'terminal' ? [] : commandsIn(y);
        if (!found.length) { callback(undefined); return; } // an empty list would hold up the other links
        callback(found.map((one) => ({
          text: one.command,
          kind: 'command',
          range: one.range,
          hover: (event) => tooltip.show(event, `! ${visible(one.command)}`, one.problem ? refusal(one.problem)
            : one.sure ? `Click puts it at the prompt \u00b7 ${ctrl()}+click sends it too`
              : 'Click puts it at the prompt. Compare it there before you press Enter.'),
          leave: tooltip.hide,
          dispose: tooltip.hide,
          activate(event) {
            tooltip.hide();
            if (terminal.hasSelection() && !event.fromMenu) return; // dragged over a part of it, to select that
            if (one.problem) { showCopyNote(refusal(one.problem)); return; }
            // What was shown is what is typed: the screen may have changed under the pointer.
            if (!commandsIn(y).some((now) => same(now, one))) { showCopyNote('Nothing was typed. The screen has changed: look again.'); return; }
            const wantsSend = isMac ? event.metaKey : event.ctrlKey;
            put(targetOf(getEntry()), one.command, { send: wantsSend && one.sure }).then((typed) => {
              if (typed && wantsSend && !one.sure) showCopyNote('Typed but not sent: it stands on several rows or has unusual characters. Compare it, then press Enter.');
            });
          },
        })));
      },
    };
  }

  /** A character that cannot be seen is shown by its number. */
  const visible = (text) => text.replace(/[^\p{L}\p{M}\p{N}\p{P}\p{S} ]|[\p{Default_Ignorable_Code_Point}\u2800]/gu,
    (ch) => `<U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`);

  /** The last suggested command of a terminal, for the quick switcher: { command, put }, or null. */
  function lastOf(entry) {
    const last = F.lastCommand(entry.terminal);
    return last && { command: last.command, put: () => put(targetOf(entry), last.command) };
  }

  // --- The message history ---

  const commandOf = (pre) => {
    const lang = /language-(\S+)/.exec(pre.firstElementChild?.className || '')?.[1] || '';
    return F.commandInBlock(historyCodeText(pre.textContent, { lang }), lang);
  };

  /** frame: of a code block (viewer-toolbar.js). The button goes beside its Copy button. */
  function addButton(frame) {
    if (commandOf(frame.querySelector('pre')) === null) return;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'jsonl-run';
    button.textContent = 'Put at the prompt';
    button.title = 'Puts "!" and this command at the prompt of the session, and does not send it';
    frame.querySelector('.code-block-copy').before(button);
  }

  async function putFromHistory(button) {
    const command = commandOf(button.closest('.code-block').querySelector('pre'));
    const id = historySessionId;
    const entry = openSessions.get(id);
    const problem = F.problemOf(command);
    if (problem) { showCopyNote(refusal(problem)); return; }
    if (!entry) {
      showCopyNote(isOwnedElsewhere(id) ? 'Nothing was typed. The session is in another window.' : 'Nothing was typed. The session is not open: click it in the list first.');
      return;
    }
    // Enter is the user's to press, so the session comes on screen, unless the user went on.
    if (await put(targetOf(entry), command) && historySessionId === id && button.offsetParent) openSessionHere(sessionMap.get(id) || entry.session);
  }

  document.getElementById('jsonl-viewer-body')?.addEventListener('click', (e) => {
    const button = e.target.closest('.jsonl-run');
    if (button) putFromHistory(button);
  });

  window.RunCommand = { createProvider, put, lastOf, addButton };
})();
