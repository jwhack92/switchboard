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
// (quick-switcher.js), copyText, showCopyNote (copy-text.js), pendingSessions (app.js).

(function () {
  'use strict';

  // Letters of the list of files. It fits into the first message of a session (LIMITS in prompt-text.js) and names some hundred.
  const LIST_MAX = 25000;
  const NAME_MAX = 80;
  // The last lines of a turn are written after its title says that it ended (turn-files.js): until then
  // the last words are those before its last tool.
  const WRITTEN_MS = 500;
  const WRITTEN_TRIES = 4;
  const UNFINISHED = {
    stopped: 'Its turn was stopped, so they may break off.',
    failed: 'Its turn failed, so they may break off.',
    open: 'Its turn did not come to an end, so they may break off.',
  };
  const FAR_FILES = 'The file is on this computer, and that session runs on another one.';

  /** A title can be anything: it must not end the quotation marks around it. */
  function nameOf(id) {
    const name = (sessionNameOf(id) || 'New session').replace(/\s+/g, ' ').replace(/[\u201c\u201d]/g, '"').trim();
    return name.length > NAME_MAX ? `${name.slice(0, NAME_MAX).trimEnd()}\u2026` : name;
  }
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

  /** note: what else is to be known of it. It is said where the user looks then, which can be another window. */
  async function give(from, to, text, { says, note = '' }) {
    if (to) {
      const { ok, said, isFar } = await window.TakeBack.deliver(to, text);
      const all = [said, ok && note].filter(Boolean).join(' ');
      if (!isFar || !await window.api.passNote(to, all).catch(() => false)) showCopyNote(all, { isKept: ok });
      return;
    }
    if (text.length > window.PromptText.LIMITS.firstMessage) {
      showCopyNote(['It is too long to begin a session with.', await copyText(text) && 'It is in the clipboard instead.'].filter(Boolean).join(' '));
      return;
    }
    window.StartBox.openWith({ text, projectPath: folderOf(from), says: [says, note, 'Nothing is sent yet.'].filter(Boolean).join(' ') });
  }

  /** As the session that reads it has to write them: one in WSL has other names for them. to: null for a new one. */
  const pathsFor = (from, to, paths) => window.api.sessionPastePaths(to || { projectPath: folderOf(from) }, paths);

  /** ', which works in /w', or '': it is told where, since a new session, or one of another worktree, takes "src/a.js" for its own. */
  async function placeOf(from, to) {
    const folder = folderOf(from);
    if (!folder) return '';
    const made = await pathsFor(from, to, [folder]).catch(() => null);
    return `, which works in ${made?.text?.trim() || folder}`;
  }

  /** Whose words they are, and that they are no request of the user, who writes that below them. */
  function answerText({ text, how, name, place }) {
    const what = UNFINISHED[how] ? 'The last words' : 'The last answer';
    return [`${what} of another session, \u201c${name}\u201d${place}. ${UNFINISHED[how] ? `${UNFINISHED[how]} ` : ''}Claude wrote this, not I. What I want stands below it.`,
      '', text, '', `End of what \u201c${name}\u201d said.`, '', ''].join('\n');
  }

  async function takeAnswer(from, to) {
    const name = nameOf(from);
    const read = () => window.api.sessionLastAnswer(from).catch((err) => ({ error: err.message }));
    let got = await read();
    for (let i = 0; i < WRITTEN_TRIES && got?.how === 'open'; i++) {
      await new Promise((resolve) => setTimeout(resolve, WRITTEN_MS));
      got = await read();
    }
    const no = got?.error ? `Its last answer cannot be read. ${got.error}`
      : got?.how === 'open' && window.StopTurn.works(from) ? `\u201c${name}\u201d works again. Take its answer when it is done.`
        : got?.isTooLong ? 'Its last answer is too long to be typed. It is in the message history.'
          : !got?.text ? `\u201c${name}\u201d has said nothing in its last turn.` : '';
    if (no) { showCopyNote(no); return; }
    const note = UNFINISHED[got.how] ? `These are its last words. ${UNFINISHED[got.how]}` : '';
    await give(from, to, answerText({ ...got, name, place: await placeOf(from, to) }), { says: `The last answer of \u201c${name}\u201d.`, note });
  }

  /** The entry of the menu, or null: while it works, asks or has failed, what it said last is not its answer. A new one has none. */
  function answerItem(entry) {
    const id = entry.session.sessionId;
    const signals = sessionSignals.get(id);
    if (entry.closed || entry.session.type === 'terminal' || !signals?.live || signals.needsYou || signals.failed || pendingSessions.has(id) || window.StopTurn.works(id)) return null;
    return { label: 'Take its last answer to', submenu: whom(id, (to) => takeAnswer(id, to)) };
  }

  /** paths: as the session that reads them has to write them. place: of placeOf(). */
  function reviewText(name, place, paths) {
    let left = LIST_MAX;
    const lines = paths.map((path) => `- ${path}`);
    const listed = lines.filter((line) => (left -= line.length + 1) >= 0);
    const rest = lines.length - listed.length;
    return [
      `Review what another session, \u201c${name}\u201d${place}, changed in ${lines.length === 1 ? 'this file' : 'these files'}:`,
      ...listed,
      rest > 0 && `- and ${rest} more. Git shows them in its folder.`,
      '', 'Some of it may be committed already, and a file that is not there any more was deleted or moved. Say what is wrong, with the file and the line, and change nothing.', '',
    ].filter((line) => line !== false).join('\n');
  }

  async function askReview(from, to, files) {
    // One by one: together they come as one text.
    const made = await Promise.all(files.map((path) => pathsFor(from, to, [path])));
    const { error } = made.find((one) => one.error) || {};
    if (error) { showCopyNote(error); return; }
    const text = reviewText(nameOf(from), await placeOf(from, to), made.map((one) => one.text.trim()));
    historyPanel?.close({ focus: false });    // the list of the files lies over the terminal
    await give(from, to, text, { says: `What \u201c${nameOf(from)}\u201d changed, for a review.`, note: made.some((one) => one.note) ? FAR_FILES : '' });
  }

  const reviewItems = (from, files) => whom(from, (to) => askReview(from, to, files));

  /** span: the selected lines in words, or ''. */
  function fileItem(from, path, span) {
    const submenu = window.TakeBack.rows(from, async (to) => {
      ignoreHeldKey();
      const made = await window.api.sessionPastePaths(to, [path]).catch((err) => ({ error: `Nothing was typed. ${err.message}` }));
      // The space keeps it apart from a word that stands there.
      if (made.error) { showCopyNote(made.error); return; }
      await give(from, to, ` ${made.text}${span && `${span} `}`, { note: made.note ? FAR_FILES : '' });
    });
    return submenu.length ? { label: 'Put at the prompt of', hint: span, submenu } : null;
  }

  const api = { answerItem, reviewItems, fileItem, reviewText };
  if (typeof window !== 'undefined') window.ToAnother = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
