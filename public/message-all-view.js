// "Message all sessions": the box where a message is written and its recipients
// ticked, the list of what became of each message, and the words of the
// "waiting" chip. Cmd/Ctrl+Shift+Y and the chip open it.
//
// The list is main's (message-all.js); message-all-delivery.js keeps this
// window's copy in messageAllList. Loaded before app.js; the globals of other
// scripts are looked up only when the box opens or something is drawn.
//
// Reads when called: messageAllList (message-all-delivery.js), sessionSignals
// (signals-client.js), sessionMap, isMac (app.js), cleanDisplayName,
// shortProjectPath (utils.js), holdDialogKeys (dialog-keys.js), ignoreHeldKey,
// QUICK_SWITCH_DIALOGS (quick-switcher.js), closeOpenMenus (open-menus.js).

const MESSAGE_PRESETS = [
  ['Continue without questions', 'Continue without asking me questions: take the recommended option and log what you would have asked.'],
  ['Hand off and stop', 'Find a safe stopping point, write your handoff, and stop.'],
];

const MESSAGE_WAIT_TEXT = {
  question: 'a question is open',
  draft: 'text in its input box',
  typing: 'you are typing in it',
  screen: 'no empty input box on its screen',
  starting: 'it is still starting',
  settling: 'making sure no question opens',
  stopping: 'it is being stopped',
  hidden: 'no window shows it: open it to send',
};
const MESSAGE_DROP_TEXT = {
  ended: 'Not sent: the session ended',
  unsent: 'Typed but not sent: look at its input box',
  stuck: 'Typed, but Enter did not send it: look at its input box',
  lost: 'Typed, but not confirmed: look at the session',
};

/** What the list says about one copy. */
function messageCopyText({ state, reason }) {
  if (state === 'waiting') return MESSAGE_WAIT_TEXT[reason] ? 'Waiting: ' + MESSAGE_WAIT_TEXT[reason] : 'Waiting';
  if (state === 'sending') return 'Typing it now';
  if (state === 'sent') return 'Sent';
  if (state === 'canceled') return 'Canceled';
  return MESSAGE_DROP_TEXT[reason] || 'Not sent';
}

/** Cmd/Ctrl+Shift+Y, by the key's position as the quick switcher does. */
function isMessageAllKey(e, mac) {
  return (mac ? e.metaKey : e.ctrlKey) && e.shiftKey && !e.altKey && e.code === 'KeyY';
}

let messageAllBox = null;      // { close, paint, settle } while the box is on screen
let messageAllDraft = '';      // what was written and not sent, kept while the box is closed
let messageAllSending = false; // of all boxes: one closed and opened again must not send the text twice
let messageAllPainted = '';    // the list as the chip and the box last showed it

function messageSessionName(sessionId) {
  const session = sessionMap.get(sessionId);
  return {
    name: (session && cleanDisplayName(session.name || session.aiTitle || session.summary)) || 'New session',
    folder: session && session.projectPath ? shortProjectPath(session.projectPath) : '',
  };
}

/** Every live Claude session of every window, in the order of their names. */
function messageRecipients() {
  return [...sessionSignals]
    .filter(([, signals]) => signals.live && !signals.isTerminal)
    .map(([id]) => ({ id, ...messageSessionName(id) }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.folder.localeCompare(b.folder));
}

/** True: the key was this shortcut's, and the caller keeps it from the shell. */
function handleMessageAllKey(e) {
  if (!isMessageAllKey(e, isMac)) return false;
  if (e.type === 'keydown') {
    e._handled = true;
    e.preventDefault();
    if (!e.repeat) {
      if (messageAllBox) messageAllBox.close();
      // Not over a dialog: it is asking something, and its keys are its own.
      else if (!document.querySelector(QUICK_SWITCH_DIALOGS + ', .quick-switch-overlay')) {
        ignoreHeldKey();
        closeOpenMenus(); // they lie above every box
        openMessageAll();
      }
    }
  }
  return true;
}

function openMessageAll() {
  if (messageAllBox) return;
  const make = (tag, className, parent, text) => {
    const el = document.createElement(tag);
    el.className = className;
    if (tag === 'button') el.type = 'button';
    if (text !== undefined) el.textContent = text;
    if (parent) parent.append(el);
    return el;
  };

  // modal-overlay: one of the classes by which the app knows a dialog.
  const overlay = make('div', 'modal-overlay message-all-overlay');
  const box = make('div', 'message-all', overlay);
  make('h3', 'message-all-title', box, 'Message all sessions');

  const field = make('textarea', 'message-all-text', box);
  field.rows = 4;
  field.placeholder = 'Sent to every ticked session, exactly as written';
  field.setAttribute('aria-label', 'Message');
  field.value = messageAllDraft;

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

  const error = make('div', 'message-all-error', box);
  error.setAttribute('role', 'alert');
  const actions = make('div', 'message-all-actions', box);
  make('span', 'message-all-hint', actions, (isMac ? 'Cmd' : 'Ctrl') + '+Enter sends');
  make('button', 'message-all-btn message-all-close', actions, 'Close').addEventListener('click', () => close());
  const send = make('button', 'message-all-btn message-all-send', actions, 'Send');
  send.addEventListener('click', submit);
  const list = make('div', 'message-all-list', box);

  function chosen() { return ticks.filter(({ tick }) => tick.checked).map(({ id }) => id); }

  function update() {
    messageAllDraft = field.value;
    const n = chosen().length;
    send.textContent = n === 1 ? 'Send to 1 session' : `Send to ${n} sessions`;
    send.disabled = messageAllSending || n === 0 || !field.value.trim();
    error.textContent = '';
  }

  async function submit() {
    const ids = chosen();
    const text = field.value;
    if (messageAllSending || !ids.length || !text.trim()) return;
    messageAllSending = true;
    update();
    let reply;
    try { reply = await window.api.messageAllCreate(text, ids); } catch { reply = null; }
    messageAllSending = false;
    if (reply && reply.ok && messageAllDraft === text) messageAllDraft = '';
    // The box can have been closed and opened again: the one on screen is told.
    messageAllBox?.settle(text, reply, ids.length);
  }

  /** What main said about a message that was sent from this box or the one before. */
  function settle(text, reply, asked) {
    if (reply && reply.ok && field.value === text) field.value = '';
    update();
    if (!reply) error.textContent = 'Whether the message was taken is not known. Look at the list before you send it again.';
    else if (!reply.ok) error.textContent = reply.error || 'The message was not sent.';
    else if (reply.count < asked) {
      const gone = asked - reply.count;
      error.textContent = gone === 1 ? 'One of the ticked sessions no longer runs.' : `${gone} of the ticked sessions no longer run.`;
    }
  }

  const cancelButton = (parent, text, messageId, copyId) => {
    const button = make('button', 'message-all-btn message-all-cancel', parent, text);
    button.addEventListener('click', () => window.api.messageAllCancel(messageId, copyId));
    return button;
  };

  function paint() {
    list.replaceChildren(...[...messageAllList].reverse().map((message) => {
      const el = make('div', 'message-all-message');
      const head = make('div', 'message-all-message-head', el);
      make('span', 'message-all-message-text', head, message.text).title = message.text;
      const waiting = message.copies.filter((c) => c.state === 'waiting').length;
      if (waiting) cancelButton(head, `Cancel ${waiting} waiting`, message.id, null);
      for (const copy of message.copies) {
        const row = make('div', 'message-all-copy is-' + copy.state, el);
        const { name } = messageSessionName(copy.sessionId);
        make('span', 'message-all-name', row, name);
        make('span', 'message-all-state', row, messageCopyText(copy));
        if (copy.state === 'waiting') cancelButton(row, 'Cancel', message.id, copy.copyId).setAttribute('aria-label', `Cancel the message to ${name}`);
      }
      return el;
    }));
    // The button that had the keyboard may just have been replaced.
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
    if (handleMessageAllKey(e)) return;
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
  paint();
  start();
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
    chip.textContent = `✉ ${n} waiting`;
    chip.title = n === 1 ? '1 message waits to be typed. Click for the list.' : `${n} messages wait to be typed. Click for the list.`;
  }
  messageAllBox?.paint();
}

if (typeof document !== 'undefined') document.getElementById('message-all-chip')?.addEventListener('click', () => openMessageAll());

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { messageCopyText, isMessageAllKey, MESSAGE_PRESETS };
}
