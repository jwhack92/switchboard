// --- Typing a saved prompt or a command into a session --------------------------------------
//
// The one place that does it. The worst fault here is text in the wrong
// session, or in a question that takes it for the answer. So:
//   - the session is the one that was on screen when the list was opened. It is
//     held by its terminal (the entry in openSessions), not by its id: /clear
//     gives the same terminal a new id, and a session that was moved away or
//     started again has another terminal.
//   - the decision is made on the screen as it is, in the same step as the
//     typing: nothing is awaited between the two.
//   - Enter goes by itself, and only once the box shows this text and nothing
//     else. A half-typed line stays, and is never sent along.
//
// main.js looks at every write again: it takes none from a window that does
// not show the session (terminal-input).
//
// Reads when called: openSessions, isOwnedElsewhere, sessionOnScreen
// (app.js, quick-switcher.js), handoffInputs, handoffScreenRead, typingGate
// (ctx-handoff.js), catchUpTerminal (terminal-manager.js), PromptScreen and
// PromptText.

(function () {
  'use strict';

  // When the box is looked at after the paste. In one write with the text the
  // program takes the Enter as part of the paste.
  const LOOK_MS = [250, 150, 200, 400, 500];
  const SETTLE_TRIES = 5;
  const SETTLE_MS = 400;
  // The time Hand off and Ultracode have for their Enter (ctx-handoff.js).
  const OTHER_LINE_MS = 2000;

  // For a session that has just been started. An end is not always drawn, so it looks by itself as well.
  const READY_MS = 120000;
  const READY_LOOK_MS = 2000;

  const TEXT_THERE = 'There is text at the prompt already.';

  const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

  /** The session on screen, to be typed into later, or null. */
  function targetOnScreen() {
    const id = sessionOnScreen();
    const entry = id ? openSessions.get(id) : null;
    return entry ? { id, entry } : null;
  }

  function liveIdOf(target) {
    for (const [id, entry] of openSessions) if (entry === target.entry) return id;
    return null;
  }

  /**
   * Waits until xterm has drawn all output that arrived, or the screen is
   * older than what the program shows. False when it does not come to rest.
   */
  async function settled(target) {
    for (let i = 0; i < SETTLE_TRIES; i++) {
      const id = liveIdOf(target);
      if (!id) return true; // whyNot says it
      const caughtUp = catchUpTerminal(id);
      const drawn = await Promise.race([
        new Promise((resolve) => target.entry.terminal.write('', () => resolve(true))),
        wait(SETTLE_MS).then(() => false),
      ]);
      if (drawn && caughtUp) return true;
    }
    return false;
  }

  /** Why nothing can be typed into the session now, as a sentence, or ''. */
  function whyNot(target, { onScreen = true, box = boxOf } = {}) {
    const id = liveIdOf(target);
    if (isOwnedElsewhere(id || target.id)) return 'The session is in another window now.';
    if (!id) return 'The session is no longer open in this window.';
    if (onScreen && sessionOnScreen() !== id) return 'Another session is on screen now.';
    if (target.entry.closed) return 'The session has ended.';
    if (target.entry.session.type === 'terminal') return 'This is a plain terminal, not a Claude session.';
    const inputs = handoffInputs(id);
    // A new session is "starting" until its first message. Its prompt on the
    // screen says enough, and that it runs is known before the next poll.
    const gate = typingGate({ ...inputs, pendingRow: false, running: true });
    if (!gate.allowed) return `${gate.reason}.${gate.advice ? ' ' + gate.advice : ''}`;
    const { request } = inputs;
    if (request && request.phase === 'requested' && Date.now() - request.atMs < OTHER_LINE_MS) {
      return 'Switchboard is typing another line into it.';
    }
    if (box(id) === null) return 'The session does not show its prompt.';
    return '';
  }

  const boxOf = (id) => window.PromptScreen.promptBox(handoffScreenRead(id));
  const shellBoxOf = (id) => window.PromptScreen.shellBox(handoffScreenRead(id));

  /** For the list when it opens: why it could not type now, or ''. */
  async function check(target) {
    return await settled(target) ? whyNot(target) : 'The screen of the session does not come to rest.';
  }

  /**
   * Pastes the text at the prompt; what is there stays. wanted(): asked last,
   * whether the user still wants it. onScreen: false for a session that was
   * chosen by its name and need not be the one on screen. atEmpty: only at an
   * empty prompt. → { typed, why, before }
   */
  async function typeText(target, text, { wanted = () => true, onScreen = true, atEmpty = false } = {}) {
    const still = await settled(target);
    if (!wanted()) return { typed: false, why: '' };
    if (!text.trim()) return { typed: false, why: 'The text is empty.' };
    const { text: most } = window.PromptText.LIMITS;
    if (text.length > most) return { typed: false, why: `The text can have ${most} characters. With its values it has ${text.length}.` };
    const why = still ? whyNot(target, { onScreen }) : 'The screen of the session does not come to rest.';
    if (why) return { typed: false, why };
    const id = liveIdOf(target);
    const before = boxOf(id);
    if (atEmpty && before !== '') return { typed: false, why: TEXT_THERE };
    window.api.sendInput(id, window.PromptText.bracketedPaste(text));
    return { typed: true, why: '', before };
  }

  /** Resolves when the terminal has drawn something new, or at the latest after `most`. */
  function drawnAnew({ entry }, most) {
    return new Promise((resolve) => {
      const heard = entry.terminal.onWriteParsed(() => done());
      const timer = setTimeout(() => done(), most);
      function done() { heard.dispose(); clearTimeout(timer); resolve(); }
    });
  }

  /**
   * typeText for a session that has just been started: as soon as it shows its
   * prompt, by the same rules. It may ask something first (whether the folder is
   * trusted), so there is time to answer. Never into a text the user types there
   * meanwhile: the Enter for their own would send this one too. → { typed, why }
   */
  async function typeWhenReady(target, text) {
    const until = Date.now() + READY_MS;
    const whyNotYet = () => whyNot(target, { onScreen: false }) || (boxOf(liveIdOf(target)) === '' ? '' : TEXT_THERE);
    for (;;) {
      const why = await settled(target) ? whyNotYet() : 'The screen of the session does not come to rest.';
      if (!why) {
        const result = await typeText(target, text, { onScreen: false, atEmpty: true });
        // Something came between the two looks: wait on. Else the text itself is at fault.
        if (result.typed || !whyNotYet()) return result;
      }
      if (!liveIdOf(target) || target.entry.closed || Date.now() >= until) return { typed: false, why: why || whyNotYet() };
      await drawnAnew(target, READY_LOOK_MS);
    }
  }

  /**
   * Presses Enter for a text that typeText typed. The session need not be on
   * screen any more: it is this one, whichever the user looks at. False when
   * the box never showed the text alone, or when stop() says so, asked in the
   * same step.
   */
  async function send(target, text, { before, stop = () => '' }) {
    for (const ms of LOOK_MS) {
      await wait(ms);
      if (!await settled(target) || whyNot(target, { onScreen: false })) continue;
      if (stop()) return false;
      const id = liveIdOf(target);
      const box = boxOf(id);
      if (box === before || !window.PromptScreen.boxHolds(box, window.PromptText.cleanPromptText(text))) continue;
      window.api.sendInput(id, '\r');
      return true;
    }
    return false;
  }

  /**
   * Types "!" and pastes the command after it, as by hand: Claude Code takes the
   * "!" for its shell mode when it is typed. Only at an empty prompt, for after
   * other text it would be part of a message. The session need not be the one on
   * screen: it is that of the terminal or the history the command stands in.
   * → { typed, why }
   */
  const typeCommand = (target, command) => typeAtEmpty(target, command, '!');

  /** The same for a command ("/name") or an agent ("@agent-name") of Claude Code: a message like any other, without the "!". */
  const typeSlashCommand = (target, command, how) => typeAtEmpty(target, command, '', how);

  /**
   * how: wanted() and onScreen as for typeText.
   * stop(): asked last, in the same step as the typing: a sentence why it must not be, or ''.
   */
  async function typeAtEmpty(target, command, key, { wanted = () => true, onScreen = false, stop = () => '' } = {}) {
    const still = await settled(target);
    if (!wanted()) return { typed: false, why: '' };
    const why = stop() || (still ? whyNot(target, { onScreen, box: (at) => boxOf(at) ?? shellBoxOf(at) }) : 'The screen of the session does not come to rest.');
    if (why) return { typed: false, why };
    const id = liveIdOf(target);
    if (boxOf(id) !== '') return { typed: false, why: `${TEXT_THERE} Send it or delete it first.` };
    const text = window.PromptText.cleanPromptText(command);
    if (text !== command || !text.trim() || text.includes('\n')) return { typed: false, why: 'This is not one line of text.' };
    window.api.sendInput(id, key + window.PromptText.bracketedPaste(text));
    return { typed: true, why: '' };
  }

  /** Presses Enter for typeCommand, once the box is one for the shell and shows the command itself, whole. */
  async function sendCommand(target, command) {
    for (const ms of LOOK_MS) {
      await wait(ms);
      if (!await settled(target) || whyNot(target, { onScreen: false, box: shellBoxOf })) continue;
      const id = liveIdOf(target);
      if (shellBoxOf(id) !== command.replace(/\s/g, '')) continue;
      window.api.sendInput(id, '\r');
      return true;
    }
    return false;
  }

  const api = { settled, targetOnScreen, whyNot, check, typeText, typeWhenReady, send, typeCommand, typeSlashCommand, sendCommand };
  if (typeof window !== 'undefined') window.PromptTyping = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
