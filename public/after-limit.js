// after-limit.js: what a window shows when a limit of the plan is over: one notice
// with "Continue all" and "Choose…", the list behind it, the entry in the menu of a
// session that stopped, and the click on its mark that takes "goes on" back.
//
// Main knows which sessions stopped, sends one first and the others when that one
// works, and has the same notice for every window (plan-use.js, go-on-queue.js).
// Nothing here types or runs on a clock.
//
// Names, folders and what a session said come from outside: only ever set as text.
//
// Reads when called: sessionSignals (signals-client.js), sessionMap (app.js),
// SessionState, snoozeWakeDescription (snooze.js), holdDialogKeys (dialog-keys.js),
// showStatusNote (status-note.js), restoreFocusAfterAppDialog (dialogs.js), makeEl, cleanDisplayName, shortProjectPath (utils.js).

(function () {
  'use strict';

  const MINUTE = 60 * 1000;
  const sessions = (n) => (n === 1 ? '1 session' : `${n} sessions`);
  const timeOf = (ms, nowMs = Date.now()) => {
    const { snoozeWakeDescription: words } = typeof require === 'function' ? require('./snooze') : window;
    return words(new Date(Math.round(ms / MINUTE) * MINUTE).toISOString(), new Date(nowMs)); // the service says 13:59:59.9 for 14:00
  };

  function noticeText({ kind, count, untilMs, goOn }, nowMs) {
    if (kind === 'over') return `The usage limit is over. ${sessions(count)} ${count === 1 ? 'was' : 'were'} stopped by it.`;
    const until = untilMs === null ? 'A limit was met again. It was not said until when.' : `A limit was met again, until ${timeOf(untilMs, nowMs)}.`;
    if (!count) return until;
    return `${until} ${sessions(count)} did not get the message${goOn === count ? `, and ${count === 1 ? 'goes' : 'go'} on after that` : ''}.`;
  }

  /** The entry of the menu: { label, does: 'wait' | 'stay' | 'now' }, or null. signals: of session-signals.js. */
  function choiceFor(signals, isAside, nowMs = Date.now()) {
    const limit = signals?.live && (!signals.busy || signals.turnOverMs) && !isAside ? signals.limit : null;
    if (!limit) return null;
    const after = limit.untilMs > nowMs ? ` after ${timeOf(limit.untilMs, nowMs)}` : '';
    if (limit.goOn) return { label: `Do not go on${after}`, does: 'stay' };
    return after ? { label: `Go on${after}`, does: 'wait' } : { label: 'Continue now', does: 'now' };
  }

  /** What the list says beside a session, and whether it can be ticked and is. */
  function rowState({ untilMs, isOver, isAside, isWaiting }, nowMs) {
    if (isAside) return { text: 'set aside', can: false, ticked: false };
    if (isWaiting) return { text: 'goes on by itself', can: false, ticked: false };
    if (isOver) return { text: '', can: true, ticked: true };
    return { text: untilMs === null ? 'nobody has said until when' : `limit until ${timeOf(untilMs, nowMs)}`, can: true, ticked: false };
  }

  if (typeof module !== 'undefined' && module.exports) module.exports = { noticeText, choiceFor, rowState };
  if (typeof document === 'undefined') return;

  const el = makeEl;
  const problem = (text) => showStatusNote({ key: 'after-limit', error: true, text });
  /** Main answers { ok, error }; a call that failed is told in the same way. */
  async function ask(call) {
    const { ok, error } = await call().catch((err) => ({ ok: false, error: err.message }));
    if (!ok) problem(error);
    return ok;
  }

  // --- The notice ---

  // There from the start: a screen reader only reads out what is put into a region it knows.
  const region = el('div');
  region.id = 'after-limit-notice';
  region.className = 'bar-notice';
  const words = el('span', 'bar-notice-text');
  words.setAttribute('role', 'status');
  region.append(words);
  region.hidden = true;
  document.getElementById('bar-notices').append(region); // bar-notices.css

  // Where the keyboard was before a button here took it. Back from another window it came from nowhere.
  let before = null;
  region.addEventListener('focusin', (e) => { if (e.relatedTarget && !region.contains(e.relatedTarget)) before = e.relatedTarget; });

  const button = (label, className, onClick) => {
    const one = el('button', className, label);
    one.addEventListener('click', onClick);
    return one;
  };
  const buttons = {
    all: button('Continue all', 'bar-notice-main', () => ask(() => window.api.afterLimitContinue(null))),
    choose: button('Choose…', '', () => choose()),
    dismiss: button('Dismiss', '', () => window.api.afterLimitDismiss()),
  };
  region.append(...Object.values(buttons));

  function show(notice) {
    const had = region.contains(document.activeElement);
    region.hidden = !notice;
    if (!notice) {
      words.textContent = '';
      if (had && before?.isConnected) before.focus();
      else if (had) restoreFocusAfterAppDialog(null);
      return;
    }
    const text = noticeText(notice);
    if (words.textContent !== text) words.textContent = words.title = text;
    buttons.all.textContent = notice.count === 1 ? 'Continue' : 'Continue all';
    buttons.all.hidden = buttons.choose.hidden = notice.kind !== 'over';
    if (had && document.activeElement?.hidden) buttons.dismiss.focus();
    globalThis.logShown?.('notice of a limit');
  }

  // --- The list ---

  let isOpen = false;

  async function choose() {
    if (isOpen) return;
    isOpen = true;
    let list;
    try { list = await window.api.afterLimitList(); } catch (err) { isOpen = false; problem(err.message); return; }
    if (!list.length) { isOpen = false; problem('No session waits for a limit any more.'); return; }

    const overlay = el('div', 'modal-overlay al-overlay');
    const box = el('div', 'al-box');
    overlay.append(box);
    box.append(el('h3', 'al-title', 'Continue after the limit'),
      el('p', 'al-text', 'One session gets the message first. The others follow when it works. One with text at its prompt, or with a question on its screen, gets none.'));
    const rows = el('div', 'al-list');
    rows.setAttribute('role', 'group');
    rows.setAttribute('aria-label', 'Sessions');
    const ticks = list.map((one) => ({ one, name: window.PlanUse.nameOf(one), state: rowState(one) }))
      .sort((a, b) => b.state.ticked - a.state.ticked || b.state.can - a.state.can || a.name.localeCompare(b.name))
      .map(({ one, name, state }) => {
        const row = el('label', `al-row${state.can ? '' : ' is-off'}`);
        const tick = el('input');
        tick.type = 'checkbox';
        tick.checked = state.ticked;
        tick.disabled = !state.can;
        tick.addEventListener('change', count);
        const head = el('span', 'al-head');
        head.append(el('span', 'al-name', name), el('span', 'al-folder', one.projectPath ? shortProjectPath(one.projectPath) : ''));
        const what = el('span', 'al-what');
        what.append(head);
        if (state.text) what.append(el('span', 'al-state', state.text));
        if (one.doing) what.append(el('span', 'al-doing', one.doing));
        row.append(tick, what);
        rows.append(row);
        return { id: one.sessionId, tick };
      });
    const foot = el('div', 'al-foot');
    const go = button('', 'al-main', send);
    foot.append(button('Cancel', '', () => close()), go);
    box.append(rows, foot);

    const chosen = () => ticks.filter(({ tick }) => tick.checked).map(({ id }) => id);
    function count() {
      const n = chosen().length;
      go.textContent = `Continue ${sessions(n)}`;
      go.disabled = !n;
    }
    function send() {
      const ids = chosen();
      if (!ids.length) return;
      close();
      ask(() => window.api.afterLimitContinue(ids));
    }
    function close() {
      if (!overlay.isConnected) return;
      overlay.remove();
      isOpen = false;
      keys.release();
    }
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) { e.preventDefault(); close(); } });
    overlay.addEventListener('keydown', (e) => {
      e.stopPropagation(); // nothing pressed here is a shortcut of the page
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.repeat && (e.key === 'Enter' || e.key === ' ')) e.preventDefault(); // held since the button before
      else if (e.key === 'Enter' && e.target.matches('input')) { e.preventDefault(); send(); }
    });
    count();
    document.body.append(overlay);
    const start = () => (go.disabled ? ticks.find(({ tick }) => !tick.disabled)?.tick || foot.firstChild : go).focus();
    const keys = holdDialogKeys(overlay, { start });
    start();
  }

  // --- One session ---

  function act(id, does) {
    if (does === 'now') ask(() => window.api.afterLimitContinue([id]));
    else ask(() => window.api.planUseGoOn(id, does === 'wait'));
  }

  const choiceOf = (id) => choiceFor(sessionSignals.get(id), SessionState.isSetAside(sessionSignals.get(id)));

  // Before the row, which opens the session.
  document.addEventListener('click', (e) => {
    const pill = e.target.closest?.('.session-item .session-pill.goes-on');
    if (!pill) return;
    e.preventDefault();
    e.stopPropagation();
    act(pill.closest('.session-item').dataset.sessionId, 'stay');
  }, true);

  window.AfterLimit = {
    choose,
    /** For the menu of a session (sidebar-menu.js): its entry, or null. */
    menuItem(id) {
      const choice = choiceOf(id);
      return choice && { label: choice.label, onClick: () => act(id, choice.does) };
    },
    /** Whether there is anything to choose from. */
    any: () => [...sessionSignals.values()].some((signals) => signals.live && signals.limit),
  };

  window.api.onAfterLimit(show);
  window.api.afterLimit().then(show).catch(() => {}); // the page was loaded again, or the window is new
})();
