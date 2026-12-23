// tell-session.js: "Put at the prompt of …" in the menu of a file in the Changes view
// (git-changes-view.js): the file and its lines go to the prompt of the session that changed it, and
// the user writes there what is wrong. Before, one kept the name of the file and the number of the
// line in mind, went to the session and typed both.
//
//   lineSpan(lines)            { first, last, gone } of lines of a diff (git-diff-model.js), or null
//   items(sessions, file, span, spanNow)   the entries of the menu. spanNow(): a promise of the span as it is
//                              when the entry is chosen, or null when that is not known any more
//   movedSpan(lines, now)      lineSpan of the same lines in a diff that was read later, or null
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

  /** By how far they moved: every line has to be there with the same text, all as far from where they were, and only one way fits. */
  function movedSpan(lines, now) {
    let shifts = null;
    for (const line of lines) {
      const mine = new Set(now.filter((one) => one.kind === line.kind && one.text === line.text).map((one) => one.at - line.at));
      shifts = shifts ? new Set([...shifts].filter((by) => mine.has(by))) : mine;
    }
    if (shifts?.size !== 1) return null;
    const [by] = shifts;
    const { first, last, gone } = lineSpan(lines);
    return { first: first + by, last: last + by, gone };
  }

  function spanText(span) {
    if (!span) return '';
    if (span.gone) return `at line ${span.first}, what was removed`;
    return span.first === span.last ? `line ${span.first}` : `lines ${span.first} to ${span.last}`;
  }

  async function put(sessionId, file, span, spanNow) {
    const runs = activePtyIds.has(sessionId);
    // The file can have changed since its diff was drawn: the old number would send the session to another line.
    const asked = span && spanNow ? spanNow().catch(() => null) : Promise.resolve(span);
    let why = '', text = '';
    try {
      await openSessionHere(sessionMap.get(sessionId));
      const target = window.PromptTyping.targetOnScreen();
      if (target?.entry.session.sessionId !== sessionId) return;    // the user went on, or it says itself why it did not start
      const now = await asked;
      const after = now ? `${spanText(now)}: ` : '';
      if (span && !now) showCopyNote('The file has changed since. Write yourself which line you mean.');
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
  function items(sessions, file, span = null, spanNow = null) {
    const said = spanText(span);
    const known = sessions.filter((id) => sessionMap.has(id) && !sessionMap.get(id).onlyCopy);
    const entry = (id, label) => ({
      label, hint: said, title: activePtyIds.has(id) ? 'You write the rest and send it' : 'The session is started for it. You write the rest and send it',
      onClick: () => put(id, file, span, spanNow),
    });
    if (!known.length) return [];
    if (known.length === 1) return [entry(known[0], `Put at the prompt of “${sessionFilesName(known[0])}”`)];
    return [{ label: 'Put at the prompt of', hint: said, submenu: known.map((id, i) => ({ ...entry(id, sessionFilesName(id)), hint: i ? '' : 'changed it last' })) }];
  }

  const api = { items, lineSpan, movedSpan, spanText };
  if (typeof window !== 'undefined') window.TellSession = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
