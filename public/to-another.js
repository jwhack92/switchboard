// to-another.js: from one session to another one that works on the same thing. The one planned and
// another builds, the one wrote and another reviews. Before, one copied each part, looked for the
// other session, pasted it there and typed what it is.
//
//   answerItem(entry)              "Take its last answer to", in the menu of a terminal (terminal-menu.js)
//   reviewItems(sessionId, files)  what "Have it reviewed by" of the changed files opens (session-files.js)
//   fileItem(sessionId, path, span)   "Put at the prompt of", in the menu of a file (file-to-prompt.js)
//
// All go the way of a message that is taken to another session (take-back.js): that one comes on
// screen, in its own window, with the text at its prompt. A new session gets it in the field for one
// (start-box.js). Nothing is sent and nothing starts before the user presses Enter.
//
// Answers, names and paths come from transcripts: they are only ever text at a prompt, and the first
// line there says whose words follow.
//
// Reads when called: TakeBack, StartBox, StopTurn, PromptText, sessionSignals (signals-client.js), sessionMap,
// openSessions, sessionNameOf (app.js), historyPanel (git-graph-panel.js), ignoreHeldKey
// (quick-switcher.js), showCopyNote (copy-text.js).

(function () {
  'use strict';

  const FILES_MAX = 50;    // a reviewer finds the rest with Git
  // The last lines of a turn are written after its title says that it ended (turn-files.js): until then
  // the last words are those before its last tool.
  const WRITTEN_MS = 500;
  const WRITTEN_TRIES = 4;

  const nameOf = (id) => (sessionNameOf(id) || 'New session').replace(/\s+/g, ' ').trim();
  const folderOf = (id) => (sessionMap.get(id) || openSessions.get(id)?.session)?.projectPath;

  /** A new session, then the running ones of all windows. go(id): null for a new one. */
  function whom(from, go) {
    const chosen = (id) => () => {
      ignoreHeldKey();    // the Enter that chose it may still be down, and the prompt is next
      return go(id).catch((err) => { console.warn('[to-another]', err); showCopyNote('Something went wrong. Nothing was sent.'); });
    };
    const others = window.TakeBack.rows(from, (id) => chosen(id)());
    return [{ label: 'New session…', onClick: chosen(null) }, others.length > 0 && { sep: true }, ...others].filter(Boolean);
  }

  async function give(from, to, text, says) {
    if (to) { showCopyNote((await window.TakeBack.deliver(to, text)).said); return; }
    if (text.length > window.PromptText.LIMITS.firstMessage) { showCopyNote('It is too long to begin a session with. It is in the message history.'); return; }
    window.StartBox.openWith({ text, projectPath: folderOf(from), says: `${says} Nothing is sent yet.` });
  }

  async function takeAnswer(from, to) {
    const name = nameOf(from);
    for (let i = 0; i < WRITTEN_TRIES && (await window.api.sessionTurnFiles(from).catch(() => null))?.state === 'open'; i++) {
      await new Promise((resolve) => setTimeout(resolve, WRITTEN_MS));
    }
    // Of its last turn only: after one without a word, an older answer would be taken for the last one.
    const got = await window.api.awayAnswer(from, Date.now()).catch((err) => ({ error: err.message }));
    const no = got?.error ? `Its last answer cannot be read. ${got.error}`
      : !got?.text ? `\u201c${name}\u201d has said nothing in its last turn.`
        : got.isCut ? 'Its last answer is too long to be typed. It is in the message history.' : '';
    if (no) { showCopyNote(no); return; }
    // A new session is to do what stands there. One that is at something has to know whose words they are.
    await give(from, to, to ? `The last answer of another session, \u201c${name}\u201d:\n\n${got.text}\n\n` : got.text, `The last answer of \u201c${name}\u201d.`);
  }

  /** The entry of the menu, or null: while it works, asks or has failed, what it said last is not its answer. */
  function answerItem(entry) {
    const id = entry.session.sessionId;
    const signals = sessionSignals.get(id);
    if (entry.closed || entry.session.type === 'terminal' || !signals?.live || signals.needsYou || signals.failed || window.StopTurn.works(id)) return null;
    return { label: 'Take its last answer to', submenu: whom(id, (to) => takeAnswer(id, to)) };
  }

  /** paths: as the session that reads them has to write them. */
  function reviewText(name, paths, count) {
    return [
      `Review what another session, \u201c${name}\u201d, changed in ${count === 1 ? 'this file' : 'these files'}:`,
      ...paths.map((path) => `- ${path}`),
      count > paths.length && `- and ${count - paths.length} more`,
      '', 'Some of it may be committed already. Say what is wrong, with the file and the line, and change nothing.', '',
    ].filter((line) => line !== false).join('\n');
  }

  async function askReview(from, to, files) {
    let paths = files.slice(0, FILES_MAX);
    if (to) {
      // One in WSL has other names for them.
      const made = await Promise.all(paths.map((path) => window.api.sessionPastePaths(to, [path])));
      const { error } = made.find((one) => one.error) || {};
      if (error) { showCopyNote(error); return; }
      paths = made.map((one) => one.text.trim());
    }
    historyPanel?.close({ focus: false });    // the list of the files lies over the terminal
    await give(from, to, reviewText(nameOf(from), paths, files.length), `What \u201c${nameOf(from)}\u201d changed, for a review.`);
  }

  const reviewItems = (from, files) => whom(from, (to) => askReview(from, to, files));

  /** span: the selected lines in words, or ''. */
  function fileItem(from, path, span) {
    const submenu = window.TakeBack.rows(from, async (to) => {
      ignoreHeldKey();
      const made = await window.api.sessionPastePaths(to, [path]).catch((err) => ({ error: `Nothing was typed. ${err.message}` }));
      // The space keeps it apart from a word that stands there.
      showCopyNote(made.error || (await window.TakeBack.deliver(to, ` ${made.text}${span && `${span} `}`)).said);
    });
    return submenu.length ? { label: 'Put at the prompt of', hint: span, submenu } : null;
  }

  const api = { answerItem, reviewItems, fileItem, reviewText };
  if (typeof window !== 'undefined') window.ToAnother = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
