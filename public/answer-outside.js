// --- "Needs you" -----------------------------------------------------------
//
// The sessions that wait for an answer, of all windows, the one that waits
// longest first: what each asks as it stands on its screen, and its choices as
// buttons. Ctrl+Shift+A (Cmd on a Mac), the count in the status bar and the
// quick switcher open it.
//
// Which choices there are is read by question-screen.js, and only when there is
// no doubt. A press goes to main (session-answer.js), which has the screen read
// again and types the number only if it is the same question still.
//
// Nothing is chosen by itself:
//   - the keyboard goes to a session and never to a button, so an Enter that is
//     still down, or comes too early, does nothing
//   - a number only brings the keyboard to that choice: Enter sends it
//   - when a question has changed or moved on the screen, a press on it counts
//     only after SETTLE_MS: it was meant for what stood there before
//
// Nothing runs while the list is closed or its window hidden: main says once that
// the list is old, and is asked again only by an open list that can be seen.
//
// This file is also what reads the screen of a session of this window for main,
// and its choices and the way of an answer are those of a card in the grid too
// (grid-answers.js).
//
// Reads when called: openSessions, sessionMap, isMac (app.js), quickSwitchItems,
// goToSession, ignoreHeldKey (quick-switcher.js), myWindowId, handoffScreenRead
// (ctx-handoff.js), holdDialogKeys (dialog-keys.js), shortProjectPath (utils.js),
// PromptTyping, QuestionScreen, SessionState (session-state.js).

(function () {
  'use strict';

  const KEYS = 'Up and Down go through the sessions \u00b7 a number goes to that choice, Enter sends it \u00b7 Esc closes';
  const SETTLE_MS = 600;
  const SENT_MS = 1500; // so long at least "Sent" can be read
  const CLOSED_MS = 700; // so long a key may still be meant for the list

  // --- For main: the screen of a session of this window ---

  async function questionOnScreen(sessionId) {
    const entry = openSessions.get(sessionId);
    if (!entry || entry.closed || !await window.PromptTyping.settled({ entry })) return null;
    // It can have got another id, or have gone to another window.
    if (openSessions.get(sessionId) !== entry || entry.closed) return null;
    const screen = handoffScreenRead(sessionId);
    return screen && window.QuestionScreen.readQuestion({ ...screen, cols: entry.terminal.cols });
  }
  window.api.onReadQuestion(questionOnScreen);

  // --- The count in the status bar ---

  const countButton = document.getElementById('waiting-count-btn');

  function showCount(ids) {
    const count = (ids || []).length;
    countButton.hidden = !count;
    countButton.textContent = SessionState.alarmText('attention', count); // the words of the line above the list
    countButton.title = `${count === 1 ? 'A session waits' : `${count} sessions wait`} for your answer: show the question${count === 1 ? '' : 's'}${AppKeys.inBrackets('answers')}`;
  }
  countButton.addEventListener('click', () => open());
  AppKeys.onChange(() => showCount(idsNeedingYou()));
  showCount(idsNeedingYou()); // signals-client.js, which tells of every change from here on
  const waitingChanged = (ids) => { showCount(ids); refresh(); window.GridAnswers?.refresh(); };

  // --- One question, in the list and in a card of the grid ---

  /** Its choices as buttons. */
  function choicesOf(row, press) {
    const choices = make('div', 'ao-choices');
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', 'Choices');
    for (const choice of row.choices) {
      const button = make('button', 'ao-btn ao-choice', choices);
      button.dataset.n = choice.n;
      make('span', 'ao-number', button, `${choice.n}.`);
      make('span', 'ao-label', button, choice.label);
      button.addEventListener('click', () => press(choice));
    }
    return choices;
  }

  /**
   * Sends a choice. card: { el, busy, sentAt, movedAt }, kept by whoever
   * shows it. → { ok: true, what } or { ok: false, why }, or null when the card has
   * had its answer or is at it.
   */
  async function sendChoice(card, row, choice) {
    if (!card || card.busy || card.sentAt) return null;
    if (Date.now() - card.movedAt < SETTLE_MS) return { ok: false, why: 'It has just changed: look, and press again.', early: true };
    card.busy = true;
    card.el.setAttribute('aria-busy', 'true');
    const { ok, why } = await window.api.answerQuestion({ sessionId: row.sessionId, key: row.key, n: choice.n, asked: row.asked })
      .catch(() => ({ ok: false, why: 'Whether it was sent is not known. Open the session.' }));
    card.busy = false;
    card.el.removeAttribute('aria-busy');
    if (!ok) return { ok, why };
    card.sentAt = Date.now();
    return { ok, what: `Sent: ${choice.n}. ${choice.label.split('\n')[0]}` };
  }

  /** So long "Sent" still has to stand. */
  const sentLeft = (card) => (card.sentAt ? Math.max(0, card.sentAt + SENT_MS - Date.now()) : 0);

  /** Whether the card stays as it is for this row. looks: what it would show. "Sent" stays while main says that the session has not gone on: after that the same box is a new question. */
  const isCurrent = (card, row, looks) => card.busy || (card.sentAt ? row.answered || sentLeft(card) > 0 : card.looks === looks);

  // --- The list ---

  let list = null; // while it is on screen

  const make = (...args) => makeIn(...args); // utils.js

  function open() {
    if (list) return;
    // modal-overlay: one of the classes by which the app knows a dialog.
    const overlay = make('div', 'modal-overlay ao-overlay');
    const box = make('div', 'ao-box', overlay);
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    const head = make('div', 'ao-head', box);
    make('h3', 'ao-title', head, 'Needs you');
    const closeButton = make('button', 'ao-btn', head, 'Close');
    const cardsEl = make('div', 'ao-list', box);
    cardsEl.setAttribute('role', 'list');
    const empty = make('div', 'ao-empty', box, 'Reading the questions\u2026');
    const note = make('div', 'ao-note', box, KEYS);
    note.setAttribute('role', 'status');

    const shown = list = {
      box, cardsEl, empty, note, closeButton, cards: new Map(), reading: false, old: false, answered: false,
      keys: null, timer: 0, close,
    };

    function close(options) {
      if (list !== shown) return;
      list = null;
      clearTimeout(shown.timer);
      document.removeEventListener('visibilitychange', refresh);
      overlay.remove();
      shown.keys.release(options);
    }

    closeButton.addEventListener('click', () => close());
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) { e.preventDefault(); close(); } });
    overlay.addEventListener('keydown', (e) => {
      // Nothing pressed here is a shortcut of the page: the key that closes the list would open it again.
      e.stopPropagation();
      const isKey = AppKeys.actionOf(e) === 'answers';
      if (e.key === 'Escape' || isKey) {
        e.preventDefault();
        if (!e.repeat) close();
      } else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const all = [...cardsEl.children];
        if (!all.length) return;
        e.preventDefault();
        const at = all.indexOf(document.activeElement.closest('.ao-card'));
        const to = at < 0 ? 0 : at + (e.key === 'ArrowDown' ? 1 : -1);
        focusCard(all[Math.max(0, Math.min(all.length - 1, to))]);
      } else if (['1', '2', '3', '4', '5', '6', '7', '8', '9'].includes(e.key) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        focusChoice(e);
      } else if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); // held: one press is one answer
    });

    document.body.append(overlay);
    shown.keys = holdDialogKeys(overlay, { start: () => (cardsEl.firstElementChild ? focusCard(cardsEl.firstElementChild) : closeButton.focus()) });
    document.addEventListener('visibilitychange', refresh);
    closeButton.focus({ preventScroll: true });
    refresh();
  }

  /**
   * The list closed by itself, after the last answer. An Escape that was meant for it would
   * stop the turn of the session behind it, and an Enter would send what stands there. The key
   * of the list would open it again. Letters are for the session.
   */
  function swallowKeys() {
    const swallow = (e) => {
      const isForList = e.key === 'Escape' || e.key === 'Enter' || AppKeys.actionOf(e) === 'answers';
      if (!isForList) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', swallow, true);
    setTimeout(() => window.removeEventListener('keydown', swallow, true), CLOSED_MS);
  }

  function focusCard(card) {
    card.focus({ preventScroll: true });
    card.scrollIntoView?.({ block: 'nearest' });
  }

  /** On the card with the keyboard. Nothing is sent. */
  function focusChoice({ key }) {
    document.activeElement.closest('.ao-card')?.querySelector(`.ao-choice[data-n="${key}"]`)?.focus();
  }

  /** Reads all questions anew, if the list can be seen. One reading at a time. */
  async function refresh() {
    const shown = list;
    if (!shown || document.visibilityState === 'hidden') return;
    if (shown.reading) { shown.old = true; return; }
    shown.reading = true;
    try {
      do {
        shown.old = false;
        const rows = await window.api.getWaitingQuestions();
        if (list !== shown) return;
        draw(shown, rows);
      } while (shown.old);
    } catch (err) {
      console.warn('[answer-outside]', err);
      shown.empty.hidden = shown.cards.size > 0;
      shown.empty.textContent = 'The questions cannot be read now.';
    } finally {
      shown.reading = false;
    }
  }
  window.api.onQuestionsChanged(refresh);

  /** Name and place of a session, whichever list has it. */
  function describe(row, items) {
    const item = items.find(({ session }) => session.sessionId === row.sessionId);
    const place = item ? [item.project, item.folder] : [row.projectPath && shortProjectPath(row.projectPath)];
    const at = row.since ? `Since ${ScheduleRunText.clockTime(new Date(row.since))}` : '';
    const elsewhere = row.windowId != null && row.windowId !== myWindowId ? 'Other window' : '';
    return { name: item?.name || 'New session', where: [...place, at, elsewhere].filter(Boolean).join(' \u00b7 '), tasks: window.TaskList?.lineOf(row.sessionId) || '' };
  }

  function draw(shown, rows) {
    const items = rows.length ? quickSwitchItems() : [];
    const had = document.activeElement;
    const place = [...shown.cardsEl.children].indexOf(had.closest('.ao-card'));
    const wasFirst = !shown.cards.size;
    const at = (card) => card.el.getBoundingClientRect().top;
    const before = new Map([...shown.cards.values()].map((card) => [card, at(card)]));

    const now = new Set(rows.map((row) => row.sessionId));
    for (const [id, card] of shown.cards) {
      if (now.has(id)) continue;
      if (isJustSent(shown, card)) continue;
      card.el.remove();
      shown.cards.delete(id);
    }
    for (const row of rows) {
      const { name, where, tasks } = describe(row, items);
      const looks = JSON.stringify([row, name, where, tasks]);
      const card = shown.cards.get(row.sessionId);
      if (card && isCurrent(card, row, looks)) { isJustSent(shown, card); continue; }
      const el = buildCard(shown, row, name, where, tasks);
      if (card) card.el.replaceWith(el);
      else shown.cardsEl.append(el);
      shown.cards.set(row.sessionId, { el, looks, sentAt: 0, busy: false, movedAt: 0 });
    }
    for (const card of shown.cards.values()) if (before.get(card) !== at(card)) card.movedAt = Date.now();
    if (!shown.cards.size && shown.answered) { shown.close(); swallowKeys(); return; }
    shown.empty.hidden = shown.cards.size > 0;
    shown.empty.textContent = 'No session waits for an answer.';

    // The keyboard was on something that is gone, or nothing was there yet. It gets
    // the session at that place, never one of its buttons.
    if (!had.isConnected || (wasFirst && had === shown.closeButton)) {
      const all = [...shown.cardsEl.children];
      const next = all[place] || all.at(-1);
      if (next) focusCard(wasFirst ? all[0] : next);
      else shown.closeButton.focus({ preventScroll: true });
    }
  }

  /** "Sent" can hardly have been read yet: the card stays, and is looked at again later. */
  function isJustSent(shown, card) {
    const left = sentLeft(card);
    if (!left) return false;
    clearTimeout(shown.timer);
    shown.timer = setTimeout(refresh, left);
    return true;
  }

  function buildCard(shown, row, name, where, tasks) {
    const el = make('div', 'ao-card');
    el.tabIndex = -1;
    el.setAttribute('role', 'listitem');
    // Read out when it gets the keyboard.
    el.setAttribute('aria-label', [name, where, tasks, row.text].filter(Boolean).join('. '));
    const top = make('div', 'ao-top', el);
    const names = make('div', 'ao-names', top);
    make('div', 'ao-name', names, name);
    make('div', 'ao-where', names, where);
    if (tasks) make('div', 'ao-where', names, tasks);
    const openButton = make('button', 'ao-btn ao-open', top, 'Open');
    openButton.setAttribute('aria-label', `Open ${name}`);
    openButton.addEventListener('click', () => {
      // The Enter may still be down, and the session's terminal is next.
      ignoreHeldKey();
      shown.close({ focus: false });
      const session = sessionMap.get(row.sessionId) || { sessionId: row.sessionId, projectPath: row.projectPath };
      goToSession({ session, running: true });
    });
    if (row.text) make('div', 'ao-text', el, row.text);
    if (row.more) make('div', 'ao-hint', el, `${row.more} more line${row.more === 1 ? '' : 's'}`);

    const status = make('div', 'ao-hint ao-status');
    if (row.answered) status.textContent = 'Answered from this list. The session has not gone on yet.';
    else if (row.choices) {
      el.append(choicesOf(row, (choice) => send(shown, row, choice, name)));
      status.textContent = row.rest ? 'Another answer has to be typed: open the session.' : '';
    } else {
      status.textContent = row.text ? 'It cannot be answered here for certain: open the session.'
        : row.windowId == null ? 'No window shows this session: open it to see the question.'
        : 'Its screen cannot be read now: open the session.';
    }
    el.append(status);
    return el;
  }

  async function send(shown, row, choice, name) {
    const card = shown.cards.get(row.sessionId);
    say(shown, '');
    const answer = await sendChoice(card, row, choice);
    if (!answer || list !== shown) return;
    if (answer.early) { say(shown, 'Nothing was sent. The list has just changed: look, and press again.'); return; }
    if (!answer.ok) {
      say(shown, `${name}: nothing was sent. ${answer.why}`);
      card.looks = ''; // it is drawn anew
      refresh();
      return;
    }
    const { what } = answer;
    shown.answered = true;
    const hadKeyboard = card.el.contains(document.activeElement);
    card.el.classList.add('ao-sent');
    card.el.querySelector('.ao-choices').remove();
    card.el.querySelector('.ao-status').textContent = what;
    // The ones under it have moved up.
    for (const other of shown.cards.values()) other.movedAt = Date.now();
    say(shown, `${name}: ${what}`);
    if (hadKeyboard) {
      const all = [...shown.cardsEl.children];
      const isOpen = (el) => !el.classList.contains('ao-sent');
      focusCard(all.slice(all.indexOf(card.el) + 1).find(isOpen) || all.find(isOpen) || card.el);
    }
    refresh();
  }

  function say(shown, text) { shown.note.textContent = text || KEYS; }

  window.AnswerOutside = { open, waitingChanged, choicesOf, sendChoice, sentLeft, isCurrent, close: (options) => list?.close(options) };
})();
