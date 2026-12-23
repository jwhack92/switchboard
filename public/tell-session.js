// tell-session.js: "Put at the prompt of …" in the menu of a file in the Changes view
// (git-changes-view.js): the file and its lines go to the prompt of the session that changed it, and
// the user writes there what is wrong. Before, one kept the name of the file and the number of the
// line in mind, went to the session and typed both.
//
//   lineSpan(lines)            { first, last, gone } of lines of a diff (git-diff-model.js), or null
//   items(sessions, file, span)   the entries of the menu
//
// The path goes the way of a file that is dropped on the terminal (session-paste.js): quoted for
// whoever reads it there, never into a question, and nothing is sent. A session that does not run
// is started, and gets it when it shows its prompt.
//
// Reads when called: sessionMap, openSessions, activePtyIds (app.js), openSessionHere
// (quick-switcher.js), sessionFilesName (session-files.js), SessionPaste, PromptTyping,
// copyText, showCopyNote (copy-text.js).
(function () {
  'use strict';

  /** By the numbers of the file as it is now. gone: only lines that are not there any more, so it is where they were. */
  function lineSpan(lines) {
    const there = lines.filter((line) => line.new !== null);
    const numbers = (there.length ? there : lines).map((line) => line.at);
    return numbers.length ? { first: Math.min(...numbers), last: Math.max(...numbers), gone: !there.length } : null;
  }

  function spanText(span) {
    if (!span) return '';
    if (span.gone) return `at line ${span.first}, what was removed`;
    return span.first === span.last ? `line ${span.first}` : `lines ${span.first} to ${span.last}`;
  }

  async function put(sessionId, file, said) {
    const runs = activePtyIds.has(sessionId);
    const after = said && `${said}: `;
    let why = '', text = '';
    try {
      await openSessionHere(sessionMap.get(sessionId));
      const target = window.PromptTyping.targetOnScreen();
      if (target?.entry.session.sessionId !== sessionId) return;    // the user went on, or it says itself why it did not start
      // It says itself what stops it.
      if (runs) { await window.SessionPaste.pastePaths(target.entry, [file], after, { isApart: true }); return; }
      const made = await window.api.sessionPastePaths(sessionId, [file]);
      text = made.error ? '' : made.text + after;
      why = made.error || (await window.PromptTyping.typeWhenReady(target, text)).why;
    } catch (err) {
      console.warn('[tell-session]', err);
      why = 'Something went wrong.';
    }
    if (!why) return;
    const isKept = !!text && await copyText(text);
    showCopyNote(`Nothing was typed. ${why}${isKept ? ' The text is in the clipboard instead.' : ''}`);
  }

  /** sessions: ids, the one to ask first at the beginning. file: its whole path. */
  function items(sessions, file, span = null) {
    const said = spanText(span);
    const known = sessions.filter((id) => sessionMap.has(id) && !sessionMap.get(id).onlyCopy);
    const entry = (id, label) => ({
      label, hint: said, title: activePtyIds.has(id) ? 'You write the rest and send it' : 'The session is started for it. You write the rest and send it',
      onClick: () => put(id, file, said),
    });
    if (!known.length) return [];
    if (known.length === 1) return [entry(known[0], `Put at the prompt of “${sessionFilesName(known[0])}”`)];
    return [{ label: 'Put at the prompt of', hint: said, submenu: known.map((id) => ({ ...entry(id, sessionFilesName(id)), hint: '' })) }];
  }

  const api = { items, lineSpan, spanText };
  if (typeof window !== 'undefined') window.TellSession = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
