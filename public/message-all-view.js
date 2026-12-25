// "Message all sessions": the box where a message is written and its recipients
// ticked, the list of what became of each message, and the words of the
// "waiting" chip. Its key (grid-view.js WINDOW_SHORTCUTS), the menu
// beside "+" (view-menu.js), the quick switcher and the chip open it.
//
// The list is main's (message-all.js); message-all-delivery.js keeps this
// window's copy in messageAllList. Loaded before app.js; the globals of other
// scripts are looked up only when the box opens or something is drawn.
//
// Reads when called: messageAllList (message-all-delivery.js), ModelChoice
// (model-choice.js), sessionSignals
// (signals-client.js), sessionMap, isMac (app.js), SessionChains (session-chains.js),
// shortProjectPath (utils.js), holdDialogKeys (dialog-keys.js), CompletePaths, FieldFiles.

const MESSAGE_PRESETS = [
  ['Continue without questions', 'Continue without asking me questions: take the recommended option and log what you would have asked.'],
  ['Hand off and stop', 'Find a safe stopping point, write your handoff, and stop.'],
];

const MESSAGE_WAIT_TEXT = {
  question: 'a question is open',
  draft: 'text in its input box',
  typing: 'you are typing in it',
  screen: 'no empty input box on its screen',
  starting: 'it has not said yet that it is ready',
  settling: 'making sure no question opens',
  stopping: 'it is being stopped',
  hidden: 'no window shows it: open it to send',
  silent: 'its window does not answer',
  changing: 'its screen is changing',
  turn: 'until its turn has ended',
  unsure: 'until it is certain that no turn of it runs',
  other: 'something else is being typed into it',
};
const MESSAGE_DROP_TEXT = {
  ended: 'Not sent: the session ended',
  left: 'Not sent: its terminal went on to another session',
  unsent: 'Typed but not sent: look at its input box',
  stuck: 'Typed, but Enter did not send it: look at its input box',
  lost: 'Typed, but not confirmed: look at the session',
  asks: 'Claude Code asks about it: answer in the session',
};

/** What the list says about one copy. */
function messageCopyText({ state, reason, took, said }) {
  if (state === 'waiting') return MESSAGE_WAIT_TEXT[reason] ? 'Waiting: ' + MESSAGE_WAIT_TEXT[reason] : 'Waiting';
  if (state === 'sending') return 'Typing it now';
  if (state === 'sent' && took === true) return 'Changed';
  if (state === 'sent' && took === false) return `Not changed: ${said}`;
  if (state === 'sent' && took === null) return said ? `Claude Code says: ${said}` : 'Sent, but Claude Code did not confirm it: look at the session';
  if (state === 'sent') return 'Sent';
  if (state === 'canceled') return 'Canceled';
  return MESSAGE_DROP_TEXT[reason] || 'Not sent';
}

let messageAllBox = null;      // { close, paint, settle } while the box is on screen
let messageAllDraft = '';      // what was written and not sent, kept while the box is closed
let messageAllError = '';      // what main said about it after the box was closed
let messageAllSending = false; // of all boxes: one closed and opened again must not send the text twice
let messageAllPainted = '';    // the list as the chip and the box last showed it

function keepMessageDraft(text) {
  messageAllDraft = text;
  globalThis.TypedDrafts?.keep('message-all', text); // typed-drafts.js
}

function messageSessionName(sessionId) {
  const session = sessionMap.get(sessionId);
  return {
    name: (session && SessionChains.nameOf(session)) || 'New session',
    folder: session && session.projectPath ? shortProjectPath(session.projectPath) : '',
  };
}

/** Every live Claude session of every window, one that is set aside too, in the order of their names. */
function messageRecipients() {
  return [...sessionSignals]
    .filter(([, signals]) => signals.live && !signals.isTerminal)
    .map(([id]) => ({ id, ...messageSessionName(id) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.folder.localeCompare(b.folder));
}

/** atList: the chip was pressed, which says that it shows the list. */
function openMessageAll({ atList = false } = {}) {
  if (messageAllBox) return;
  const make = (...args) => makeIn(...args); // utils.js

  // modal-overlay: one of the classes by which the app knows a dialog.
  const overlay = make('div', 'modal-overlay message-all-overlay');
  const box = make('div', 'message-all', overlay);
  make('h3', 'message-all-title', box, 'Message all sessions');

  const field = make('textarea', 'message-all-text', box);
  field.rows = 4;
  field.placeholder = 'Sent to every ticked session, exactly as written';
  field.setAttribute('aria-label', 'Message');
  field.value = messageAllDraft ||= globalThis.TypedDrafts?.take('message-all') || '';
  globalThis.KeptText?.mark(field);

  const presets = make('div', 'message-all-presets', box);
  for (const [label, text] of MESSAGE_PRESETS) {
    const preset = make('button', 'message-all-btn message-all-preset', presets, label);
    preset.title = text;
    preset.addEventListener('click', () => {
      // A preset replaces another preset; anything the user wrote stays above it.
      const own = field.value.trim() && !MESSAGE_PRESETS.some(([, other]) => other === field.value.trim());
      field.value = own ? field.value.trimEnd() + '\n' + text : text;
      update();
      field.focus();
    });
  }

  const listed = messageRecipients();
  // For three of fifteen: all off, then those three.
  const everyRow = make('label', 'message-all-every', box);
  const every = make('input', '', everyRow);
  every.type = 'checkbox';
  make('span', '', everyRow, 'All sessions');
  everyRow.hidden = listed.length < 3;
  every.addEventListener('change', () => { for (const { tick } of ticks) tick.checked = every.checked; update(); });
  const recipients = make('div', 'message-all-recipients', box);
  recipients.setAttribute('role', 'group');
  recipients.setAttribute('aria-label', 'Recipients');
  const ticks = listed.map(({ id, name, folder }) => {
    const row = make('label', 'message-all-recipient', recipients);
    const tick = make('input', 'message-all-tick', row);
    tick.type = 'checkbox';
    tick.checked = true;
    tick.addEventListener('change', update);
    make('span', 'message-all-name', row, name);
    make('span', 'message-all-folder', row, folder);
    return { id, tick };
  });
  if (!ticks.length) make('div', 'message-all-none', recipients, 'No Claude session is running.');

  const model = window.ModelChoice?.buildPicker((choice) => submitModel(choice));
  if (model) box.append(model.el);

  const error = make('div', 'message-all-error', box);
  error.setAttribute('role', 'alert');
  const actions = make('div', 'message-all-actions', box);
  make('span', 'message-all-hint', actions, (isMac ? 'Cmd' : 'Ctrl') + '+Enter sends');
  make('button', 'message-all-btn message-all-close', actions, 'Close').addEventListener('click', () => close());
  const send = make('button', 'message-all-btn message-all-send', actions, 'Send');
  KeyTitles.put(send, 'Send it to the ticked sessions', 'message-send');
  send.addEventListener('click', submit);
  const list = make('div', 'message-all-list', box);

  /** The folder all ticked sessions work in, or ''. */
  function itsFolder() {
    const folders = new Set(chosen().map((id) => sessionMap.get(id)?.projectPath || ''));
    return folders.size === 1 ? [...folders][0] : '';
  }
  // No commands: main refuses a message that is one.
  window.CompletePaths.attach(field, { folder: itsFolder, commands: false, why: () => (chosen().length ? 'The ticked sessions work in different folders, so no files are listed.' : 'Tick a session first.') });
  const files = window.FieldFiles.attach(field, { folder: itsFolder, problem: (text) => { error.textContent = text; } });

  function chosen() { return ticks.filter(({ tick }) => tick.checked).map(({ id }) => id); }

  function update() {
    keepMessageDraft(field.value);
    const n = chosen().length;
    every.checked = n === ticks.length;
    every.indeterminate = n > 0 && n < ticks.length;
    send.textContent = n === 1 ? 'Send to 1 session' : `Send to ${n} sessions`;
    send.disabled = messageAllSending || n === 0 || !field.value.trim();
    model?.update(messageAllSending ? 0 : n);
    error.textContent = '';
  }

  async function submit() {
    if (files.isBusy() && (!await files.done() || !overlay.isConnected)) return;
    const ids = chosen();
    const text = field.value;
    if (messageAllSending || !ids.length || !text.trim()) return;
    messageAllSending = true;
    update();
    let reply;
    try { reply = await window.api.messageAllCreate(text, ids); } catch { reply = null; }
    messageAllSending = false;
    if (reply && reply.ok && messageAllDraft === text) keepMessageDraft('');
    // The box can have been closed and opened again: the one on screen is told, or the next one.
    const words = replyText(reply, ids.length);
    if (messageAllBox) messageAllBox.settle(reply && reply.ok ? text : null, words);
    else messageAllError = words;
  }

  /** The model or the effort of the ticked sessions, each once its turn has ended. */
  async function submitModel(choice) {
    const ids = chosen();
    if (messageAllSending || !ids.length) return;
    messageAllSending = true;
    update();
    let reply;
    try { reply = await window.api.sessionModelChoose(choice, ids); } catch { reply = null; }
    messageAllSending = false;
    if (messageAllBox) messageAllBox.settle(null, replyText(reply, ids.length));
    else messageAllError = replyText(reply, ids.length);
  }

  /** What there is to say about main's answer to a message for `asked` sessions, or ''. */
  function replyText(reply, asked) {
    if (!reply) return 'Whether the message was taken is not known. Look at the list before you send it again.';
    if (!reply.ok) return reply.error || 'The message was not sent.';
    const gone = asked - reply.count;
    if (gone <= 0) return '';
    return gone === 1 ? 'One of the ticked sessions no longer runs.' : `${gone} of the ticked sessions no longer run.`;
  }

  /** In a low window the list is below the edge of the box. The keyboard stays in the field. */
  const showList = () => list.scrollIntoView({ block: 'nearest' });

  /** A message sent from this box or the one before has its answer. taken: its text, when main took it. */
  function settle(taken, words) {
    if (taken !== null && field.value === taken) { field.value = ''; globalThis.KeptText?.clear(field); }
    if (taken !== null) showList();
    update();
    error.textContent = words;
  }

  const cancelButton = (parent, text, messageId, copyId) => {
    const button = make('button', 'message-all-btn message-all-cancel', parent, text);
    button.addEventListener('click', () => window.api.messageAllCancel(messageId, copyId));
    return button;
  };

  /** A message of the list: { el, update(message) }. Its copies stay the same ones, in the same order. */
  function drawMessage({ id, text, copies }) {
    const el = make('div', 'message-all-message');
    const head = make('div', 'message-all-message-head', el);
    make('span', 'message-all-message-text', head, text).title = text;
    const cancelAll = cancelButton(head, '', id, null);
    const rows = copies.map(({ copyId }) => {
      const row = make('div', '', el);
      return { row, name: make('span', 'message-all-name', row), state: make('span', 'message-all-state', row), cancel: cancelButton(row, 'Cancel', id, copyId) };
    });
    function update(message) {
      const waiting = message.copies.filter((c) => c.state === 'waiting').length;
      if (waiting) cancelAll.textContent = `Cancel ${waiting} waiting`;
      else cancelAll.remove();
      for (const [i, copy] of message.copies.entries()) {
        const { row, name, state, cancel } = rows[i];
        row.className = 'message-all-copy is-' + (copy.state === 'sent' && copy.took === false ? 'dropped' : copy.state);
        name.textContent = messageSessionName(copy.sessionId).name;
        state.textContent = messageCopyText(copy);
        if (copy.state === 'waiting') cancel.setAttribute('aria-label', `Cancel the message to ${name.textContent}`);
        else cancel.remove(); // it never waits again
      }
    }
    return { el, update };
  }

  // What stays in the list is not made anew or moved: a button that goes between
  // the press of the mouse and its release is not clicked, and right after a
  // message is sent the list changes several times a second.
  const drawn = new Map(); // message id -> drawMessage's
  function paint() {
    const kept = new Set(messageAllList.map(({ id }) => id));
    for (const [id, { el }] of drawn) if (!kept.has(id)) { el.remove(); drawn.delete(id); }
    for (const message of messageAllList) { // oldest first; the newest stands on top
      const known = drawn.get(message.id) || drawMessage(message);
      known.update(message);
      if (drawn.has(message.id)) continue;
      drawn.set(message.id, known);
      list.prepend(known.el);
    }
    // The button that had the keyboard may just have gone.
    if (document.activeElement === document.body) field.focus();
  }

  function close() {
    if (!overlay.isConnected) return;
    overlay.remove();
    messageAllBox = null;
    keys.release();
  }

  field.addEventListener('input', update);
  overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) { e.preventDefault(); close(); } });
  overlay.addEventListener('keydown', (e) => {
    e.stopPropagation(); // nothing pressed here is a shortcut of the page
    if (AppKeys.actionOf(e) === 'message-all') { e.preventDefault(); if (!e.repeat) close(); return; }
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!e.repeat) submit(); }
    else if (e.repeat && (e.key === 'Enter' || e.key === ' ') && e.target.matches('button, input')) e.preventDefault(); // one press, one act
  });

  document.body.append(overlay);
  const start = () => field.focus();
  const keys = holdDialogKeys(overlay, { start });
  messageAllBox = { close, paint, settle };
  update();
  error.textContent = messageAllError;
  messageAllError = '';
  paint();
  start();
  if (atList) showList();
}

/** The chip, and the list of the open box. Called with every list from main; an unchanged one draws nothing. */
function paintMessageAll() {
  const now = JSON.stringify(messageAllList);
  if (now === messageAllPainted) return;
  messageAllPainted = now;
  const chip = document.getElementById('message-all-chip');
  if (chip) {
    const n = messageAllList.flatMap((m) => m.copies).filter((c) => c.state === 'waiting').length;
    chip.hidden = n === 0;
    chip.textContent = `✉ ${n}`;
    // The word is dropped where the sidebar is narrow.
    chip.append(Object.assign(document.createElement('span'), { className: 'chip-word', textContent: ' waiting' }));
    KeyTitles.put(chip, n === 1 ? '1 message waits to be typed: show the list' : `${n} messages wait to be typed: show the list`, 'message-all');
  }
  messageAllBox?.paint();
}

if (typeof document !== 'undefined') document.getElementById('message-all-chip')?.addEventListener('click', () => openMessageAll({ atList: true }));

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { messageCopyText, MESSAGE_PRESETS };
}
