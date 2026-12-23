// --- Pictures and files pasted or dropped into a terminal ----------------------
//
// xterm pastes text and nothing else. This looks at a paste first: files give
// their paths, text goes on to xterm as always, and a picture alone becomes
// the key Claude Code wants for it, or a file where that key does nothing
// (session-paste.js in the main process decides, and quotes the paths).
//
// The key is not harmless: Alt+V starts with Esc, which dismisses a question.
// So nothing is typed into a session that shows one, and the screen is read in
// the same step as the typing.
//
// Reads when called: openSessions (app.js), showCopyNote (copy-text.js),
// handoffScreenRead (ctx-handoff.js), sessionSignals (signals-client.js), PromptScreen, PromptTyping, TypingTurn.

(function () {
  'use strict';

  // As MAX_PICTURE_BYTES in the main process. Here too, so that it is not sent there first.
  const MAX_PICTURE_BYTES = 50 * 1024 * 1024;
  const MIDDLE_CLICK_MS = 1000;

  const NOTHING = 'Nothing to paste: the clipboard has no text, picture or file, or another program is using it.';
  const NO_TEXT = 'Not pasted: the text in the clipboard is empty, or another program is using the clipboard.';
  const NO_PICTURE = 'Not pasted: the picture cannot be read. Another program is using the clipboard, or the format is unknown.';
  const NO_PLACE = 'Not pasted: this is not a file on the disk. Save it first.';

  function pathOf(file) {
    try { return window.api.getPathForFile(file) || ''; } catch { return ''; }
  }

  /** What a paste brings, read while its event lasts: { kind, paths | picture | why }. Files first: a file manager adds their names as text. */
  function readClipboard(data) {
    const items = [...(data?.items || [])].filter((item) => item.kind === 'file');
    const files = items.map((item) => item.getAsFile());
    const paths = files.map((file) => (file ? pathOf(file) : '')).filter(Boolean);
    if (paths.length) return { kind: 'files', paths };
    if (data?.getData('text/plain')) return { kind: 'text' };
    const at = items.findIndex((item) => item.type.startsWith('image/'));
    if (at >= 0) return files[at]?.size ? { kind: 'picture', picture: files[at] } : { kind: 'none', why: NO_PICTURE };
    return { kind: 'none', why: data?.types.includes('text/plain') ? NO_TEXT : NOTHING };
  }

  /** Why nothing may be typed into this terminal now, or ''. */
  function whyNot(entry) {
    const id = entry.session.sessionId;
    if (entry.closed || openSessions.get(id) !== entry) return 'Not pasted: the session has ended, or another window shows it.';
    // The status file tells of a question before it is drawn (session-signals.js). A plain terminal has none that holds up a paste.
    const isAsked = entry.session.type !== 'terminal' && typeof sessionSignals !== 'undefined' && !!sessionSignals.get(id)?.needsYou;
    if (isAsked || window.PromptScreen.promptScreen(handoffScreenRead(id)).state === 'question') return 'Not pasted: the session is asking you something. Answer it first.';
    return '';
  }

  /** Types with type() once no other part of the app does, and the screen is drawn and shows no question. */
  async function whenFree(entry, type) {
    const turn = await window.TypingTurn.take(entry.session.sessionId);
    let isTyped = false;
    try {
      if (!turn.ok) throw new Refusal(whyNot(entry) || `Not pasted. ${turn.why}`);
      const still = await window.PromptTyping.settled({ id: entry.session.sessionId, entry });
      const why = whyNot(entry) || (turn.isOld() ? 'Not pasted: the window stood still for too long. Try again.' : '') || (still ? '' : 'Not pasted: the session prints too much to see whether it asks something. Try again.');
      if (why) throw new Refusal(why);
      isTyped = true;
      type();
    } finally { turn.give(isTyped); }
  }

  class Refusal extends Error {}

  /** The answer of the main process, or its reason thrown. */
  async function ask(answer) {
    const made = await answer;
    if (made.error) throw new Refusal(made.error);
    return made;
  }

  /** Runs one paste to its end. What stops it is said in a note: the terminal keeps the keyboard. */
  async function run(paste) {
    try {
      const { note } = await paste() || {};
      if (note) showCopyNote(note);
    } catch (err) {
      if (!(err instanceof Refusal)) console.warn('[paste]', err);
      showCopyNote(err instanceof Refusal ? err.message : 'Not pasted: something went wrong. Try again.');
    }
  }

  // xterm's own paste: with the marks of a bracketed paste when the program asked for them.
  const pasteText = (entry, text) => whenFree(entry, () => entry.terminal.paste(text));

  /** Does the cursor stand right behind a word? Not behind "=", "/" or a quote: what follows may belong to that. */
  function isBehindWord({ session }) {
    const { rows, cursorX, cursorY } = handoffScreenRead(session.sessionId) || {};
    return cursorX > 0 && /[\p{L}\p{N}.,:;!?)]/u.test(rows[cursorY]?.[cursorX - 1] || '');
  }

  /** after: words that follow the last path. isApart: a space goes in front when a word stands there. */
  const pastePaths = (entry, paths, after = '', { isApart = false } = {}) => run(async () => {
    const made = await ask(window.api.sessionPastePaths(entry.session.sessionId, paths));
    await whenFree(entry, () => entry.terminal.paste((isApart && isBehindWord(entry) ? ' ' : '') + made.text + after));
    return made;
  });

  const pastePicture = (entry, picture) => run(async () => {
    if (picture.size > MAX_PICTURE_BYTES) {
      throw new Refusal(`Not pasted: the picture is too large (${Math.ceil(picture.size / 1048576)} MB, at most ${MAX_PICTURE_BYTES / 1048576}).`);
    }
    const why = whyNot(entry); // before a file is made for nothing
    if (why) throw new Refusal(why);
    const how = await ask(window.api.sessionPasteHow(entry.session.sessionId));
    if (how.key) {
      await whenFree(entry, () => entry.terminal.input(how.key));
      return null;
    }
    const made = await ask(window.api.sessionPastePicture(entry.session.sessionId, await picture.arrayBuffer()));
    await pasteText(entry, made.text);
    return made;
  });

  /** Files dropped on the terminal. All or none: a missing one would go unnoticed. */
  function dropFiles(entry, files) {
    const paths = [...files].map(pathOf);
    if (paths.includes('')) { showCopyNote(NO_PLACE); return Promise.resolve(); }
    return pastePaths(entry, paths);
  }

  /** Looks at every paste into this terminal before xterm does. The find field beside it is not in terminal.element. */
  function attach(entry) {
    const { element } = entry.terminal;
    let middleAt = -Infinity;
    // On Linux a middle click pastes the selection, which is often empty: no reason to say anything.
    element.addEventListener('mousedown', (e) => { if (e.button === 1) middleAt = e.timeStamp; }, true);
    element.addEventListener('paste', (e) => {
      if (e.timeStamp - middleAt < MIDDLE_CLICK_MS) return;
      const found = readClipboard(e.clipboardData);
      if (found.kind === 'text') return;
      e.preventDefault();
      e.stopPropagation();
      if (found.kind === 'files') pastePaths(entry, found.paths);
      else if (found.kind === 'picture') pastePicture(entry, found.picture);
      else showCopyNote(found.why);
    }, true);
  }

  const api = { attach, dropFiles, readClipboard, pastePaths, pastePicture };
  if (typeof window !== 'undefined') window.SessionPaste = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
