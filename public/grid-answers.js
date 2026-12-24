// grid-answers.js: a card of the grid whose session asks something has the
// answers as buttons, in its header. The question itself is on the terminal of
// the card. Choices, buttons and the way of an answer are those of "Waiting for
// you" (answer-outside.js); main looks at the screen again before it types.
//
// The buttons take the place of the folder there, so the terminal keeps its size: a
// smaller one would draw the question anew, perhaps without room for all of it.
//
// Nothing runs while no card on the page waits, another page covers the grid, or the window is hidden: main
// tells once that the questions are old, and signals-client.js which sessions wait.
//
// Reads when called: gridViewActive (app.js), gridCards (grid-view.js),
// sessionNeedsYou, isSessionSetAside (signals-client.js), AnswerOutside,
// showStatusNote, clearStatusNote (status-note.js)
(function () {
  'use strict';

  const SHORT = 12;

  const grid = document.getElementById('terminals');
  const bars = new Map(); // the card's element → { el, looks, busy, sentAt, movedAt }
  let reading = false;
  let old = false;
  let timer = 0;

  function drop(cardEl) {
    bars.get(cardEl)?.el.remove();
    bars.delete(cardEl);
  }

  const waits = (id) => sessionNeedsYou(id) && !isSessionSetAside(id);

  /** Reads the questions anew, when one can be seen. One reading at a time. */
  async function refresh() {
    for (const cardEl of bars.keys()) if (!cardEl.isConnected) drop(cardEl);
    if (reading) { old = true; return; }
    reading = true;
    try {
      do {
        old = false;
        await null; // the grid opens with all of its cards
        if (typeof gridViewActive === 'undefined') return; // app.js still loads: it opens the grid itself
        if (!gridViewActive || document.hidden || !grid.clientHeight) return;
        const asks = [...gridCards.keys()].some(waits);
        if (!asks && !bars.size) return;
        draw(asks ? await window.api.getWaitingQuestions() : []);
      } while (old);
    } catch (err) {
      console.warn('[grid-answers]', err);
    } finally {
      reading = false;
    }
  }

  function draw(rows) {
    const byId = new Map(rows.map((row) => [row.sessionId, row]));
    for (const [id, cardEl] of gridCards) {
      const row = byId.get(id);
      const bar = bars.get(cardEl);
      if (bar && AnswerOutside.sentLeft(bar)) {
        clearTimeout(timer);
        timer = setTimeout(refresh, AnswerOutside.sentLeft(bar));
        continue;
      }
      const asks = !!row?.choices && waits(id);
      const looks = asks && JSON.stringify([row.key, row.answered]);
      if (asks && bar && AnswerOutside.isCurrent(bar, row, looks)) continue;
      const hadKeyboard = !!bar?.el.contains(document.activeElement);
      drop(cardEl);
      if (asks) bars.set(cardEl, build(cardEl, row, looks));
      // Not to a button, nor to the terminal: an Enter would answer what nobody has read.
      if (hadKeyboard) keyboardTo(bars.get(cardEl)?.el || cardEl);
    }
  }

  function keyboardTo(el) {
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
  }

  function build(cardEl, row, looks) {
    const el = document.createElement('div');
    el.className = 'grid-answers';
    // It can have the keyboard itself (keyboardTo).
    el.setAttribute('role', row.answered ? 'status' : 'group');
    if (!row.answered) el.setAttribute('aria-label', 'Answers');
    const bar = { el, looks, busy: false, sentAt: 0, movedAt: Date.now() };
    if (row.answered) el.textContent = 'Answered. The session has not gone on yet.';
    else {
      const choices = AnswerOutside.choicesOf(row, (choice) => send(bar, row, choice));
      choices.setAttribute('aria-label', row.text ? `Answer: ${row.text}` : 'Answer');
      // A long one is cut off here: whole in the terminal above, and in these two.
      for (const [i, button] of [...choices.children].entries()) {
        const { n, label } = row.choices[i];
        button.title = `${n}. ${label}`;
        button.setAttribute('aria-label', button.title);
        // "Yes" and "No" stay whole as long as there is room; the long ones give way first.
        if (label.length > SHORT) button.classList.add('long');
      }
      el.append(choices);
    }
    // The keyboard stays where it is, and a held Enter is one answer.
    el.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });
    el.addEventListener('keydown', (e) => { if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); });
    const menu = cardEl.querySelector('.grid-card-menu-btn');
    menu.parentElement.insertBefore(el, menu);
    return bar;
  }

  async function send(bar, row, choice) {
    const answer = await AnswerOutside.sendChoice(bar, row, choice);
    if (!answer) return;
    if (answer.ok) {
      clearStatusNote('grid-answer'); // "Nothing was sent", of the press before
      const hadKeyboard = bar.el.contains(document.activeElement);
      bar.el.classList.add('sent');
      bar.el.setAttribute('role', 'status');
      bar.el.removeAttribute('aria-label');
      bar.el.textContent = answer.what;
      if (hadKeyboard) keyboardTo(bar.el);
    } else {
      showStatusNote({ key: 'grid-answer', text: `Nothing was sent. ${answer.why}`, error: true });
      if (!answer.early) bar.looks = ''; // it is drawn anew
    }
    refresh();
  }

  /** The buttons can be under the pointer in another place, or be those of another session. */
  function moved() {
    for (const bar of bars.values()) bar.movedAt = Date.now();
  }
  new MutationObserver(moved).observe(grid, { childList: true }); // a card came or went

  // Other columns, or another page lay over it and went.
  let isShown = false;
  new ResizeObserver(() => {
    moved();
    const now = grid.clientHeight > 0;
    if (now && !isShown) refresh();
    isShown = now;
  }).observe(grid);
  window.api.onQuestionsChanged(refresh);
  document.addEventListener('visibilitychange', refresh);
  window.GridAnswers = { refresh };
})();
