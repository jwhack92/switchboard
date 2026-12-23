// One question of a session: its choices as buttons, and the way of an answer to
// main (session-answer.js), which looks at the screen again before it types. For
// the list "Needs you" (answer-outside.js), a card of the grid (grid-answers.js)
// and the small window (answer-box.js).
//
// Reads when called: makeIn (utils.js), window.api.answerQuestion.

(function () {
  'use strict';

  const SETTLE_MS = 600; // a press sooner after a change was meant for what stood there before
  const SENT_MS = 1500; // so long at least "Sent" can be read

  const make = (...args) => makeIn(...args); // utils.js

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

  /** Why a question has no buttons, as a sentence. */
  const whyNoChoices = (row) => (row.text ? 'It cannot be answered here for certain: open the session.'
    : row.windowId == null ? 'No window shows this session: open it to see the question.'
    : 'Its screen cannot be read now: open the session.');

  /**
   * Sends a choice. card: { el, busy, sentAt, movedAt }, kept by whoever
   * shows it. → { ok: true, what } or { ok: false, why, unsure }, or null when the card has
   * had its answer or is at it.
   */
  async function sendChoice(card, row, choice) {
    if (!card || card.busy || card.sentAt) return null;
    if (Date.now() - card.movedAt < SETTLE_MS) return { ok: false, why: 'It has just changed: look, and press again.', early: true };
    card.busy = true;
    card.el.setAttribute('aria-busy', 'true');
    const { ok, why, unsure } = await window.api.answerQuestion({ sessionId: row.sessionId, key: row.key, n: choice.n, asked: row.asked })
      .catch(() => ({ ok: false, unsure: true, why: 'Whether it was sent is not known. Open the session.' }));
    card.busy = false;
    card.el.removeAttribute('aria-busy');
    if (!ok) return { ok, why, unsure };
    card.sentAt = Date.now();
    return { ok, what: `Sent: ${choice.n}. ${choice.label.split('\n')[0]}` };
  }

  /** So long "Sent" still has to stand. */
  const sentLeft = (card) => (card.sentAt ? Math.max(0, card.sentAt + SENT_MS - Date.now()) : 0);

  /** Whether the card stays as it is for this row. looks: what it would show. "Sent" stays while main says that the session has not gone on: after that the same box is a new question. */
  const isCurrent = (card, row, looks) => card.busy || (card.sentAt ? row.answered || sentLeft(card) > 0 : card.looks === looks);

  window.QuestionCard = { choicesOf, whyNoChoices, sendChoice, sentLeft, isCurrent };
})();
