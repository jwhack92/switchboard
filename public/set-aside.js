// "Set aside…": a session that can wait calls for nobody until a time, or until it
// does something new. The menu of a row and the quick switcher open the box.
//
// Main keeps which ones are set aside and brings them back (session-aside.js);
// what that means for the counts and alerts is one rule in session-state.js.
//
// Reads when called: stateForSession (signals-client.js), isSessionRunning
// (sidebar.js), responseReadySessions, markUnread, isUserLookingAt, refreshSidebar (app.js),
// cleanDisplayName (utils.js), resolveSnoozePresets, toLocalInputValue
// (snooze.js), holdDialogKeys (dialog-keys.js), alertDialog (dialogs.js),
// SidebarMenu (sidebar-menu.js).

(function () {
  'use strict';

  const HOUR_MS = 60 * 60 * 1000;

  function make(tag, className, parent, text) {
    const el = document.createElement(tag);
    el.className = className;
    if (tag === 'button') el.type = 'button';
    if (text !== undefined) el.textContent = text;
    if (parent) parent.append(el);
    return el;
  }

  /** Main answers { ok, error }; a call that failed is told in the same way. */
  async function ask(call) {
    const { ok, error } = await call().catch((err) => ({ ok: false, error: err.message }));
    if (!ok) await alertDialog(`The session was not changed. ${error}`);
  }

  const setAside = (id, wish) => ask(() => window.api.setSessionAside(id, wish));
  const takeBack = (id) => ask(() => window.api.takeSessionBack(id));

  function open(session) {
    const id = session.sessionId;
    const overlay = make('div', 'modal-overlay sa-overlay');
    const box = make('div', 'sa-box', overlay);
    make('h3', 'sa-title', box, 'Set aside');
    make('div', 'sa-name', box, cleanDisplayName(session.name || session.aiTitle || session.summary) || 'New session');
    make('p', 'sa-text', box, 'Until then it is not counted, and there is no notification or voice for it. It keeps running, and its row stays in the list.');

    const soonerLabel = make('label', 'sa-sooner', box);
    const sooner = make('input', '', soonerLabel);
    sooner.type = 'checkbox';
    sooner.checked = true;
    soonerLabel.append('Come back sooner if it asks something new');

    const choices = make('div', 'sa-choices', box);
    choices.setAttribute('role', 'group');
    choices.setAttribute('aria-label', 'Until when');
    const choose = (wish) => { close(); setAside(id, wish); };
    const addChoice = (label, when, wish) => {
      const button = make('button', 'sa-choice', choices);
      make('span', 'sa-label', button, label);
      make('span', 'sa-when', button, when);
      button.addEventListener('click', () => choose(wish()));
    };
    for (const preset of resolveSnoozePresets(new Date())) {
      addChoice(preset.label, preset.whenLabel, () => ({ untilMs: Date.parse(preset.snoozedUntil), sooner: sooner.checked }));
    }
    addChoice('Until it does something new', 'asks, or ends a turn', () => ({ untilMs: null }));

    const own = make('div', 'sa-own', box);
    const ownLabel = make('label', '', own, 'Until');
    const time = make('input', 'sa-time', own);
    time.type = 'datetime-local';
    time.id = 'set-aside-time';
    ownLabel.htmlFor = time.id;
    const suggested = new Date(Date.now() + 2 * HOUR_MS);
    suggested.setMinutes(0, 0, 0);
    time.value = toLocalInputValue(suggested);
    const ownButton = make('button', 'sa-btn', own, 'Set aside');
    const wrong = make('div', 'sa-wrong', box);
    wrong.setAttribute('role', 'alert');
    function chooseOwn() {
      const untilMs = new Date(time.value).getTime();
      if (!(untilMs > Date.now())) { wrong.textContent = 'Pick a time in the future.'; time.focus(); return; }
      choose({ untilMs, sooner: sooner.checked });
    }
    ownButton.addEventListener('click', chooseOwn);

    const foot = make('div', 'sa-foot', box);
    make('button', 'sa-btn', foot, 'Cancel').addEventListener('click', () => close());

    function close() {
      if (!overlay.isConnected) return;
      overlay.remove();
      keys.release();
    }
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) { e.preventDefault(); close(); } });
    overlay.addEventListener('keydown', (e) => {
      e.stopPropagation(); // nothing pressed here is a shortcut of the page
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'Enter' && e.target === time) { e.preventDefault(); if (!e.repeat) chooseOwn(); }
      else if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); // held since the menu
      else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && e.target.closest('.sa-choice')) {
        e.preventDefault();
        const all = [...choices.children];
        const to = all.indexOf(e.target.closest('.sa-choice')) + (e.key === 'ArrowDown' ? 1 : -1);
        all[Math.max(0, Math.min(all.length - 1, to))].focus();
      }
    });
    document.body.append(overlay);
    const start = () => choices.firstElementChild.focus();
    const keys = holdDialogKeys(overlay, { start });
    start();
  }

  /** What a menu has to know. One that rests among the old ones calls for nobody, so it cannot be set aside. */
  function factsOf(session) {
    const st = stateForSession(session);
    return {
      aside: st.asideText || '',
      canSetAside: isSessionRunning(session.sessionId) || st.alarm || responseReadySessions.has(session.sessionId),
    };
  }

  const actionsOf = (session) => ({ setAside: () => open(session), takeBack: () => takeBack(session.sessionId) });

  /** It came back at its time and asks nothing: marked as not read, or nobody would see it. */
  function returned(id) {
    if (isUserLookingAt(id)) return;
    markUnread(id);
    refreshSidebar({ reason: 'sessions' });
  }

  window.SetAside = {
    open, takeBack, factsOf, actionsOf,
    menuItems: (session) => SidebarMenu.asideItems(factsOf(session), actionsOf(session)),
  };

  window.api.onSessionReturned(returned);
  // Not before app.js, which has the marks.
  document.addEventListener('DOMContentLoaded', async () => {
    const ids = await window.api.returnedSessions().catch(() => []);
    ids.forEach(returned);
  });
})();
