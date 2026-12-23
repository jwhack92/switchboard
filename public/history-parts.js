// history-parts.js: work that went on in a new session, in the message history.
//
// At the beginning of a part stands a line that says which session it goes on
// from. "Show" puts the messages of that one above it, and the line stays as
// the border between the two. That goes on to the first part.
//
// Depends on globals: sessionMap (app.js), cleanDisplayName (utils.js),
// SessionChains (session-chains.js), historySay (history-read.js)

const historyParts = {
  /** The part before this session that can be shown: { session, gap }, or null. */
  before(session) {
    const from = session?.goesOn && sessionMap.get(session.goesOn.id);
    return from ? { session: from, gap: !!session.goesOn.gap } : null;
  },

  /**
   * The line above the first message. show() puts the earlier part above it, and
   * answers what kept it from doing so, or nothing.
   */
  line({ session, gap }, show) {
    const line = document.createElement('div');
    line.className = 'jsonl-part';
    line.tabIndex = -1;
    const text = document.createElement('span');
    text.className = 'jsonl-part-text';
    const name = cleanDisplayName(session.name || session.aiTitle || session.summary) || 'an earlier session';
    const when = window.SessionChains.whenText(session);
    text.textContent = `Goes on from \u201c${name}\u201d${when ? `, ${when}` : ''}${gap ? ' (a part in between is not listed)' : ''}`;
    line.role = 'group';
    line.ariaLabel = text.textContent; // for when it has the keyboard, below
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'jsonl-earlier-start';
    button.textContent = 'Show';
    button.addEventListener('click', async () => {
      button.disabled = true;
      button.textContent = 'Loading\u2026';
      const failed = await show();
      if (failed === undefined) {
        // The keyboard stays at this place, now that the button is gone.
        line.focus({ preventScroll: true });
        button.remove();
        historySay('The earlier part is above');
        return;
      }
      button.disabled = false;
      button.textContent = 'Try again';
      historySay(`The earlier part could not be loaded: ${failed}`);
    });
    line.append(text, button);
    return line;
  },
};
