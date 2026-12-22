// --- How far a session is with its own list of tasks ------------------------------
//
// Claude Code can keep a list of tasks for a long job. Main reads it out of the
// transcript (session-tasks.js) and puts it on the signals of the session:
// { done, total, doing, turnsSince, before, list: [{ text, state }], more }. Here are the
// words for it, "4/9" in the terminal header with the panel behind it, and the line
// on a card of the grid. The details card, "Waiting for you" and "Since you were
// away" ask for their line.
//
// A list is only what the session said last. "now" is claimed while it works, and a
// list that a whole turn has left alone is said to be old.
//
// The texts come from a transcript: only ever set as text.
//
// Reads when called: sessionSignals (signals-client.js), SessionState
// (session-state.js), activeSessionId, gridCards (app.js, grid-view.js),
// restoreFocusAfterAppDialog (dialogs.js), ignoreHeldKey (quick-switcher.js).

(function () {
  'use strict';

  const IN_CARD = 10;      // lines of tasks: more, and a full details card is higher than a small window
  const CARD_TEXT = 60;
  const STATE_WORD = { completed: 'Done', in_progress: 'In work', pending: 'Open' };
  const SIGN = { completed: '\u2713', in_progress: '\u25b8', pending: '\u25cb' };

  // --- Words ---

  /** { works, isOld } of a list. The session works while its turn is open, also at a question, and while its agents go on. */
  function standOf(tasks, signals, turnOf) {
    const inTurn = turnOf(signals).running || !!signals.needsYou;
    return { works: inTurn || signals.work?.agents > 0, isOld: tasks.turnsSince >= 2 || (tasks.turnsSince === 1 && !inTurn) };
  }

  /** "4 of 9, now: Writing the tests" */
  function lineText({ done, total, doing }, { works, isOld }) {
    if (done === total) return total === 1 ? '1 of 1, done' : `${done} of ${total}, all done`;
    const count = `${done} of ${total}`;
    if (isOld) return `${count}, not touched in the last turn`;
    if (!doing) return count;
    return `${count}, ${works ? 'now' : 'stopped at'}: ${doing}`;
  }

  const cut = (text) => (text.length > CARD_TEXT ? text.slice(0, CARD_TEXT - 1) + '\u2026' : text);

  /** The tasks a card has room for: those around the first that is not done. */
  function cardLines({ before = 0, list, more }, most = IN_CARD) {
    const isLong = list.length > most;
    const next = list.findIndex((task) => task.state !== 'completed');
    const from = isLong ? Math.max(0, Math.min((next < 0 ? list.length : next) - 2, list.length - most)) : 0;
    const shown = list.slice(from, from + most);
    const after = list.length - from - shown.length + more;
    return [
      before + from ? `${before + from} before these` : '',
      ...shown.map(({ text, state }) => `${SIGN[state]} ${cut(text)}`),
      after ? `${after} after these` : '',
    ].filter(Boolean);
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { standOf, lineText, cardLines, IN_CARD };
  if (typeof document === 'undefined') return;

  /** The tasks of a session and how they stand, or null without a list. */
  function read(id) {
    const signals = id ? sessionSignals.get(id) : null;
    const tasks = signals?.tasks;
    return tasks ? { tasks, stand: standOf(tasks, signals, SessionState.turnOf) } : null;
  }

  const textOf = ({ tasks, stand }) => lineText(tasks, stand);

  /** For a list of sessions. One that is old says nothing about what happened there. */
  function lineOf(id) {
    const now = read(id);
    return now && !now.stand.isOld ? `Tasks: ${textOf(now)}` : '';
  }

  function cardText(id) {
    const now = read(id);
    return now ? [textOf(now), ...cardLines(now.tasks)].join('\n') : '';
  }

  // --- The grid ---

  function showOnCard(card, id) {
    const now = read(id);
    let line = card.querySelector('.grid-card-tasks');
    if (!now) { line?.remove(); return; }
    if (!line) {
      line = document.createElement('span');
      line.className = 'grid-card-tasks';
      card.querySelector('.grid-card-footer').lastElementChild.before(line);
    }
    const text = textOf(now);
    if (line.textContent === text) return;
    line.textContent = text;
    line.title = `Tasks: ${text}`;
  }

  // --- The header ---

  let button = null;

  /** id null: no session is on screen. */
  function showInHeader(id) {
    const now = read(id);
    if (!button) {
      // Beside the name, not with the buttons: those go to another line when one more has no room.
      const info = now && document.getElementById('terminal-header-info');
      if (!info) return;
      button = document.createElement('button');
      button.id = 'task-list-btn';
      button.type = 'button';
      button.setAttribute('aria-haspopup', 'dialog');
      button.setAttribute('aria-expanded', 'false');
      button.addEventListener('click', () => { if (!close()) open(); });
      info.firstElementChild.after(button);
    }
    const hadKeyboard = !now && document.activeElement === button;
    button.hidden = !now;
    if (now) {
      const text = textOf(now);
      button.textContent = `${now.tasks.done}/${now.tasks.total}`;
      button.title = `Tasks: ${text}`;
      button.setAttribute('aria-label', `Tasks: ${text}`);
      button.classList.toggle('at-rest', now.stand.isOld || now.tasks.done === now.tasks.total);
    }
    if (panel) panel.draw(id, now);
    if (hadKeyboard && id) restoreFocusAfterAppDialog(null);
  }

  // --- The panel ---

  let panel = null; // { draw, close } while it is open

  function make(tag, className, parent, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (text !== undefined) el.textContent = text;
    parent.append(el);
    return el;
  }

  /** Over the session on screen, below its header. */
  function open() {
    if (panel || !read(activeSessionId)) return;
    showInHeader(activeSessionId);
    const previous = document.activeElement;
    const box = make('div', '', document.body);
    box.id = 'task-list-panel';
    box.tabIndex = -1;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', 'Tasks of this session');
    const head = make('div', 'tl-head', box);
    head.setAttribute('role', 'status');
    const before = make('div', 'tl-rest', box);
    const list = make('ul', 'tl-list', box);
    list.tabIndex = 0;    // so that a long one is scrolled with the keys
    list.setAttribute('aria-label', 'Tasks');
    const rest = make('div', 'tl-rest', box);
    let drawn = '';

    function place() {
      // A narrow header has no room for the button, and the quick switcher opens the panel all the same.
      let at = button.getBoundingClientRect();
      if (!at.width) at = document.getElementById('terminal-header').getBoundingClientRect();
      if (!at.width) { closeThis(); return; } // something else has the place of the terminal
      box.style.top = `${at.bottom + 6}px`;
      box.style.maxHeight = `${Math.max(120, window.innerHeight - at.bottom - 18)}px`;
      box.style.left = `${Math.max(8, Math.min(at.left, window.innerWidth - box.offsetWidth - 8))}px`;
    }

    function draw(now) {
      const key = JSON.stringify(now);
      if (key === drawn) return;
      const isFirst = !drawn;
      drawn = key;
      const text = textOf(now);
      if (head.textContent !== text) head.textContent = text;
      const { scrollTop } = list;
      list.replaceChildren(...now.tasks.list.map((task) => {
        const item = document.createElement('li');
        item.className = `tl-task is-${task.state}`;
        const sign = make('span', 'tl-sign', item, SIGN[task.state]);
        sign.setAttribute('role', 'img');
        sign.setAttribute('aria-label', STATE_WORD[task.state]);
        sign.title = STATE_WORD[task.state];
        make('span', 'tl-text', item, task.text);
        return item;
      }));
      before.textContent = now.tasks.before ? `${now.tasks.before} before these` : '';
      rest.textContent = now.tasks.more ? `${now.tasks.more} after these` : '';
      list.scrollTop = scrollTop;
      place();
      if (isFirst) list.querySelector('.is-in_progress')?.scrollIntoView({ block: 'nearest' });
    }

    function closeThis({ focus = true } = {}) {
      if (panel?.box !== box) return;
      // The button too: a second press on it closes the panel.
      const hadKeyboard = box.contains(document.activeElement) || document.activeElement === button;
      panel = null;
      document.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('focusin', onFocus, true);
      box.remove();
      button.setAttribute('aria-expanded', 'false');
      if (!focus || !hadKeyboard) return;
      ignoreHeldKey(); // the key that closed it may still be down, and the terminal is next
      restoreFocusAfterAppDialog(previous);
    }

    // A press on the button closes it there.
    function onPointer(e) { if (!box.contains(e.target) && !button.contains(e.target)) closeThis({ focus: false }); }
    // To another place of the page, also past its end with Tab. Another window that gets the keyboard leaves it open.
    function onFocus(e) { if (!box.contains(e.target) && !button.contains(e.target)) closeThis({ focus: false }); }

    box.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape' || e.isComposing) return;
      e.preventDefault();
      e.stopPropagation();
      closeThis();
    });
    document.addEventListener('focusin', onFocus, true);
    document.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('resize', place);
    button.setAttribute('aria-expanded', 'true');

    const shownId = activeSessionId;
    let id = shownId;
    panel = {
      box, close: closeThis,
      /** The session on screen goes on, under another id too, or it is another one: then this panel is over. */
      draw(nowId, now) {
        const isSame = nowId === id || sessionSignals.get(nowId)?.priorIds?.includes(id);
        if (!now || !isSame) { closeThis({ focus: isSame }); return; }
        id = nowId;
        draw(now);
      },
    };
    panel.draw(id, read(id));
    if (panel) list.focus({ preventScroll: true });
  }

  /** Whether there is a list, not open yet, and a header to put it under. */
  const canOpen = () => !panel && !!read(activeSessionId) && document.getElementById('terminal-header').getClientRects().length > 0;

  /** For whatever takes its place. False when it was not open. */
  function close(options) {
    if (!panel) return false;
    panel.close(options);
    return true;
  }

  /** Main says something new about a session, or about all. */
  function signalled(id) {
    if (typeof gridCards !== 'undefined') for (const [cardId, card] of gridCards) if (id === undefined || cardId === id) showOnCard(card, cardId);
    if (typeof activeSessionId !== 'undefined' && (id === undefined || id === activeSessionId)) showInHeader(activeSessionId);
  }

  window.TaskList = { lineOf, cardText, showOnCard, showInHeader, signalled, canOpen, open, close };
})();
