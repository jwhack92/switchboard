// --- The model and the effort of a session: seen, and changed with a click -----------
//
// The button in the terminal header, the menu it opens (also from the menu of a session,
// on a row and on a card of the grid), the lines of the quick switcher, and the choice in
// "Message all sessions".
//
// Main reads what is in use (session-model.js) and types the line, by the rules of
// "Message all sessions" (message-all.js): only at an empty prompt, only when the turn has
// ended. So what waits, and what became of it, stands in the list of message-all-delivery.js.
// Read is only for the session on screen: when it comes there, when its turn has ended,
// after a change, and when main says that its transcript has one made by hand. Names are untrusted text: they go into the page as text only.
//
// Reads when called: activeSessionId, activePtyIds, openSessions, sessionMap (app.js),
// sessionSignals (signals-client.js), messageAllList (message-all-delivery.js),
// messageCopyText, messageSessionName (message-all-view.js), showContextMenu,
// showPromptDialog (projects-view.js), alertDialog (dialogs.js), showCopyNote (copy-text.js).

(function () {
  'use strict';

  const { MODELS, EFFORTS, isModelName, modelLabel, versionsOf, effortLabel } = window.ModelWords;
  const DEFAULT_NOTE = 'New sessions start with it too';
  const DEFAULT_TITLE = 'Claude Code keeps what is chosen here as the default for new sessions. Max holds for this session only.';
  const TICK = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';

  let names = [];             // exact ones: used before, or known to Claude Code
  let button = null;
  let shown = { id: null, key: '', use: null };
  const mine = new Set();     // the messages chosen in this window, until their end was said
  const finished = new Set(); // the copies whose end was seen

  const read = async (id) => { try { return await window.api.sessionModelUse(id); } catch { return null; } };
  const readNames = async () => { try { names = (await window.api.sessionModelNames()).filter(isModelName); } catch { /* the ones from before */ } };

  /** "Connect again" (link-again.js) is typed in the same way. */
  const isOurs = (choice) => !!choice && choice.what !== 'ide';

  /** The changes of a session that are not typed yet: [{ messageId, copyId, state, reason, choice }]. */
  const waitingFor = (id) => messageAllList.flatMap((message) => (isOurs(message.choice) ? message.copies : [])
    .filter((copy) => copy.sessionId === id && (copy.state === 'waiting' || copy.state === 'sending'))
    .map((copy) => ({ ...copy, messageId: message.id, choice: message.choice })));

  /** 'opus' with the version it stands for now, when that is known: 'Opus 5.6'. */
  const nameOf = (value) => modelLabel(versionsOf(names).newest[value] || value);
  const labelOf = ({ what, value }) => (what === 'model' ? nameOf(value) : `${effortLabel(value)} effort`);

  const modelInUse = (use) => use?.set || (use?.model ? modelLabel(use.model) : '');

  async function choose(choice, id) {
    const reply = await window.api.sessionModelChoose(choice, [id]).catch(() => null);
    if (!reply?.ok) { showCopyNote(`Not changed. ${reply?.error || 'Whether it was taken is not known: look at the session.'}`); return; }
    mine.add(reply.id);
    listChanged(); // the list can be here before the answer
    const copy = messageAllList.find((message) => message.id === reply.id)?.copies[0];
    if (copy?.state === 'waiting' && copy.reason) showCopyNote(`${labelOf(choice)}: ${messageCopyText(copy).toLowerCase()}. The menu takes it back.`);
  }

  async function askName(then) {
    const typed = await showPromptDialog({
      title: 'Another model', label: 'Name', placeholder: 'claude-opus-5-5', confirm: 'Use it',
      help: 'As /model takes it: letters, digits, dots, dashes and brackets.',
    });
    if (typed === null) return;
    if (!isModelName(typed)) { await alertDialog('The name of a model has only letters, digits, dots, dashes and brackets. Nothing was changed.', { title: 'Not a name of a model' }); return; }
    then({ what: 'model', value: typed });
  }

  function menuItems(id, use) {
    const started = use?.startedWith || {};
    const pick = (choice) => () => choose(choice, id);
    const item = (what, value, label, about, inUse) => ({
      label, onClick: pick({ what, value }), icon: inUse ? TICK : '', role: 'menuitemradio', checked: inUse,
      hint: [inUse && 'in use', started[what] === value && 'started with', about].filter(Boolean).join(' \u00b7 '),
      title: `Types ${window.ModelWords.lineOf({ what, value })}`,
    });
    const now = modelInUse(use);
    const { newest, older } = versionsOf([use?.model, started.model, ...names].filter(isModelName));
    const model = (value, label, about) => item('model', value, label, about, label === now);
    const waiting = waitingFor(id);
    return [
      ...waiting.map(({ messageId, copyId, state, reason, choice }) => ({
        label: `${state === 'waiting' ? 'Take back' : 'Being typed'}: ${labelOf(choice)}`, disabled: state !== 'waiting',
        title: messageCopyText({ state, reason }), hint: state === 'waiting' ? messageCopyText({ state, reason }).toLowerCase() : '',
        onClick: () => window.api.messageAllCancel(messageId, copyId),
      })),
      waiting.length > 0 && { sep: true },
      { head: now ? `Model: ${now}` : 'Model' },
      ...MODELS.filter(([value]) => value !== 'opusplan').map(([value, , about]) => model(value, modelLabel(newest[value] || value), about)),
      { label: 'Other versions', submenu: [
        ...older.map((name) => model(name, modelLabel(name), '')),
        ...MODELS.filter(([value]) => value === 'opusplan').map(([value, label, about]) => model(value, label, about)),
        { label: 'Another\u2026', onClick: () => askName((choice) => choose(choice, id)) },
      ] },
      { head: 'Effort' },
      ...EFFORTS.map(([value, label, about]) => item('effort', value, label, about, use?.effort === value)),
      { sep: true },
      { label: DEFAULT_NOTE, title: DEFAULT_TITLE, disabled: true },
    ].filter(Boolean);
  }

  /** The menu for a session, wherever it was asked for. position: as showContextMenu takes it. */
  async function open(id, position) {
    const [use] = await Promise.all([read(id), readNames()]);
    if (!use) { showCopyNote('The session does not run any more.'); return; }
    if (id === shown.id) { shown.use = use; paint(); }
    showContextMenu(menuItems(id, use), position);
  }

  /** For the quick switcher: [{ id, name, also, where, run }]. */
  function actionsFor(id) {
    const line = (what, value, label, about) => ({
      id: `${what}-${value}`, name: `${what === 'model' ? 'Model' : 'Effort'}: ${label}`, also: 'change switch claude',
      where: about, run: () => choose({ what, value }, id),
    });
    return [
      ...MODELS.map(([value, , about]) => line('model', value, nameOf(value), about)),
      ...versionsOf(names).older.map((name) => line('model', name, modelLabel(name), '')),
      { id: 'model-other', name: 'Model: another name\u2026', also: 'change switch claude', run: () => askName((choice) => choose(choice, id)) },
      ...EFFORTS.map(([value, label, about]) => line('effort', value, label, about)),
    ];
  }

  // --- The button in the header ---

  function paint() {
    const { id, use } = shown;
    if (button) button.hidden = !use;
    if (!use) return;
    if (!button) {
      const controls = document.getElementById('terminal-header-controls');
      if (!controls) return;
      button = document.createElement('button');
      button.id = 'model-btn';
      button.type = 'button';
      button.setAttribute('aria-haspopup', 'menu');
      button.addEventListener('click', () => open(shown.id, { anchor: button }));
      controls.prepend(button);
    }
    const waits = waitingFor(id);
    const now = [modelInUse(use), use.effort && effortLabel(use.effort)].filter(Boolean).join(' \u00b7 ') || 'Model';
    const next = waits.map(({ choice }) => labelOf(choice)).join(', ');
    const words = next ? `${now} \u2192 ${next}` : now;
    if (button.textContent !== words) button.textContent = words;
    button.classList.toggle('is-waiting', !!next);
    const known = `Model and effort of this session${now === 'Model' ? '' : `: ${now}`}.`;
    const wait = waits[0] ? ` ${next}: ${messageCopyText(waits[0]).toLowerCase()}.` : '';
    button.title = `${known}${wait} Click to change ${next ? 'it or take it back' : 'them'}.`;
    button.setAttribute('aria-label', button.title);
  }

  /** The session on screen, or null. Called often: it is read only when it is another one, its turn has begun or ended, or a question was answered. */
  async function showInHeader(id, { again = false } = {}) {
    const signals = id ? sessionSignals.get(id) : null;
    const isClaude = !!signals?.live && !signals.isTerminal;
    const key = isClaude ? `${id} ${signals.busy} ${!!signals.needsYou}` : '';
    if (key === shown.key && !again) return;
    if (!isClaude || shown.id !== id) shown = { id, key, use: null };
    shown.key = key;
    paint();
    if (!isClaude) return;
    if (document.hidden) { shown.key = ''; return; } // read when the window is seen again
    if (!names.length) readNames();
    const use = await read(id);
    if (shown.id !== id || shown.key !== key) return;
    shown.use = use;
    paint();
  }

  /** The list of messages is another one now. */
  function listChanged() {
    let again = false;
    // The list keeps the last messages only, and so does this.
    const listed = new Set(messageAllList.flatMap(({ copies }) => copies.map((copy) => copy.copyId)));
    for (const copyId of finished) if (!listed.has(copyId)) finished.delete(copyId);
    for (const { id, choice, copies } of messageAllList) {
      if (!isOurs(choice)) continue;
      for (const copy of copies) {
        // Sent, and what Claude Code said is not known yet.
        if (['waiting', 'sending'].includes(copy.state) || (copy.state === 'sent' && copy.took === undefined)) continue;
        if (!finished.has(copy.copyId)) {
          finished.add(copy.copyId);
          again ||= copy.sessionId === shown.id;
        }
        if (!mine.delete(id) || copy.state === 'canceled') continue;
        const { name } = messageSessionName(copy.sessionId);
        showCopyNote(copy.took === true ? `${labelOf(choice)} is set in \u201c${name}\u201d.` : `${labelOf(choice)} in \u201c${name}\u201d. ${messageCopyText(copy)}`);
      }
    }
    if (again) showInHeader(shown.id, { again });
    else paint();
  }

  // --- In "Message all sessions" ---

  /** A list to choose from and a button, for the ticked sessions. send(choice). → { el, update(count) } */
  function buildPicker(send) {
    const el = document.createElement('div');
    el.className = 'message-all-model';
    const list = document.createElement('select');
    list.setAttribute('aria-label', 'Model or effort for the ticked sessions');
    const option = (value, text, parent) => {
      const one = document.createElement('option');
      one.value = value;
      one.textContent = text;
      parent.append(one);
    };
    const group = (label, entries) => {
      const el = document.createElement('optgroup');
      el.label = label;
      for (const [value, text] of entries) option(value, text, el);
      list.append(el);
    };
    option('', 'Change the model or the effort\u2026', list);
    group('Model', MODELS.map(([value]) => [`model ${value}`, nameOf(value)]));
    const { older } = versionsOf(names);
    if (older.length) group('Other versions', older.map((name) => [`model ${name}`, modelLabel(name)]));
    group('Effort', EFFORTS.map(([value, label]) => [`effort ${value}`, label]));
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'message-all-btn message-all-model-send';
    go.title = `Each one when its turn has ended. ${DEFAULT_TITLE}`;
    let count = 0;
    const update = (n = count) => {
      count = n;
      go.textContent = n === 1 ? 'Change it in 1 session' : `Change it in ${n} sessions`;
      go.disabled = !n;
      go.hidden = !list.value; // nothing is chosen yet
    };
    list.addEventListener('change', () => update());
    go.addEventListener('click', () => {
      const [what, value] = list.value.split(' ');
      list.value = '';
      list.focus(); // the button goes with the choice
      send({ what, value });
    });
    el.append(list, go);
    return { el, update };
  }

  // /model was typed by hand: no turn begins or ends then.
  window.api.onSessionModelChanged((id) => { if (id === shown.id) showInHeader(id, { again: true }); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) showInHeader(shown.id); });

  window.ModelChoice = { open, actionsFor, showInHeader, listChanged, buildPicker, menuItems };
})();
