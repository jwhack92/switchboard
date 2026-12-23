'use strict';
// While a dialog is open the keyboard is in it, and afterwards it is back
// where it was. public/dialog-keys.js as it ships, in a small page.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

function boot() {
  const page = keyPage();
  const calls = [];
  const app = load(cut('public/dialog-keys.js', '/** What can lie over the page.'), {
    file: 'public/dialog-keys.js',
    globals: {
      ...page.globals, setTimeout: () => 0,
      ignoreHeldKey: () => calls.push('held key'),
      restoreFocusAfterAppDialog: (previous) => { calls.push('restore'); if (previous.isConnected) previous.focus(); },
    },
  });
  const behind = page.make('button', { text: 'behind' });
  const terminal = page.make('textarea', { className: 'xterm-helper-textarea' });
  function dialog(className = 'add-project-overlay', names = ['one', 'two', 'three']) {
    const overlay = page.make('div', { className });
    const box = page.make('div', { parent: overlay });
    page.make('h3', { parent: box, text: 'New track' });
    const parts = names.map((text) => page.make('button', { parent: box, text }));
    return { overlay, box, parts };
  }
  return { ...page, app, calls, behind, terminal, dialog };
}

test('Tab goes round in the dialog, forwards and backwards', () => {
  const { app, dialog, press, document } = boot();
  const { overlay, parts: [one, , three] } = dialog();
  app.holdDialogKeys(overlay);
  three.focus();
  assert.equal(press('Tab').defaultPrevented, true);
  assert.equal(document.activeElement, one);
  assert.equal(press('Tab', { shiftKey: true }).defaultPrevented, true);
  assert.equal(document.activeElement, three);
});

test('between the ends Tab is the browser\'s', () => {
  const { app, dialog, press } = boot();
  const { overlay, parts: [, two] } = dialog();
  app.holdDialogKeys(overlay);
  two.focus();
  assert.equal(press('Tab').defaultPrevented, false);
});

test('a part that is disabled or hidden is no end', () => {
  const { app, dialog, press, document } = boot();
  const { overlay, parts: [one, two, three] } = dialog();
  one.hidden = true;
  three.disabled = true;
  app.holdDialogKeys(overlay);
  two.focus();
  assert.equal(press('Tab').defaultPrevented, true);
  assert.equal(document.activeElement, two);
});

test('after a click on its text, Tab starts at the first part and not behind the dialog', () => {
  const { app, dialog, press, document } = boot();
  const { overlay, parts: [one] } = dialog();
  app.holdDialogKeys(overlay);
  assert.equal(document.activeElement, document.body);
  press('Tab');
  assert.equal(document.activeElement, one);
});

test('a terminal that takes the focus does not keep it', () => {
  const { app, dialog, terminal, document } = boot();
  const { overlay, parts: [one, two] } = dialog();
  app.holdDialogKeys(overlay);
  terminal.focus();
  assert.equal(document.activeElement, one);
  two.focus();
  terminal.focus();
  assert.equal(document.activeElement, two);
});

test('a second dialog over the first has the keyboard until it is gone', () => {
  const { app, dialog, press, document } = boot();
  const first = dialog();
  app.holdDialogKeys(first.overlay);
  first.parts[1].focus();
  const second = dialog('new-session-overlay', ['yes']);
  const keys = app.holdDialogKeys(second.overlay);
  second.parts[0].focus();
  press('Tab');
  assert.equal(document.activeElement, second.parts[0]);
  second.overlay.remove();
  keys.release();
  assert.equal(document.activeElement, first.parts[1]);
  first.parts[2].focus();
  press('Tab');
  assert.equal(document.activeElement, first.parts[0]);
});

test('closed, the keyboard is back and nothing listens any more', () => {
  const { app, dialog, press, behind, terminal, calls, document } = boot();
  behind.focus();
  const { overlay, parts: [one] } = dialog();
  const keys = app.holdDialogKeys(overlay);
  one.focus();
  overlay.remove();
  keys.release();
  keys.release();
  assert.equal(document.activeElement, behind);
  assert.deepEqual(calls, ['held key', 'restore'], 'once');
  assert.equal(press('Tab').defaultPrevented, false);
  terminal.focus();
  assert.equal(document.activeElement, terminal);
});

test('a dialog that starts a session does not hand the keyboard to the one before', () => {
  const { app, dialog, calls } = boot();
  const { overlay } = dialog();
  const keys = app.holdDialogKeys(overlay);
  overlay.remove();
  keys.release({ focus: false });
  assert.deepEqual(calls, ['held key']);
});

test('it is a dialog with its heading as the name, unless it says so itself', () => {
  const { app, dialog } = boot();
  const plain = dialog();
  app.holdDialogKeys(plain.overlay);
  assert.equal(plain.box.getAttribute('role'), 'dialog');
  assert.equal(plain.box.getAttribute('aria-modal'), 'true');
  assert.ok(plain.box.getAttribute('aria-labelledby'));
  assert.equal(plain.box.getAttribute('aria-labelledby'), plain.box.querySelector('h3').id);
  const named = dialog();
  named.box.setAttribute('role', 'alertdialog');
  named.box.setAttribute('aria-labelledby', 'own');
  app.holdDialogKeys(named.overlay);
  assert.equal(named.box.getAttribute('role'), 'alertdialog');
  assert.equal(named.box.getAttribute('aria-labelledby'), 'own');
});

test('a line for what went wrong is read out when it is filled', () => {
  const { app, dialog, make } = boot();
  const { overlay, box } = dialog();
  const line = make('div', { parent: box, className: 'add-project-error' });
  app.holdDialogKeys(overlay);
  assert.equal(line.getAttribute('role'), 'alert');
});

test('the quick switcher over a panel, or a question over a dialog, has the keyboard', () => {
  for (const above of ['quick-switch-overlay', 'quit-question', 'app-dialog-overlay add-project-overlay']) {
    const { app, dialog, document } = boot();
    const panel = dialog('gg-overlay');
    app.holdDialogKeys(panel.overlay);
    panel.parts[1].focus();
    const top = dialog(above);
    top.parts[0].focus();
    assert.equal(document.activeElement, top.parts[0], above);
  }
});

test('a terminal that comes to the screen behind a dialog does not get the keyboard, as after a click on a notification', () => {
  const { app, dialog, terminal, document } = boot();
  const { overlay, parts } = dialog();
  app.holdDialogKeys(overlay);
  terminal.focus();
  assert.equal(document.activeElement, parts[0], 'nothing in it was used yet');
  parts[2].focus();
  terminal.focus();
  assert.equal(document.activeElement, parts[2]);
});

test('leave: a dialog can let go, and start: it says itself where its keyboard begins', () => {
  const { app, dialog, behind, terminal, document } = boot();
  const { overlay, parts } = dialog();
  let keys = null;
  keys = app.holdDialogKeys(overlay, {
    start: () => parts[1].focus(),
    leave: (target) => { if (target !== terminal) return false; overlay.remove(); keys.release({ focus: false }); return true; },
  });
  behind.focus();
  assert.equal(document.activeElement, parts[1]);
  terminal.focus();
  assert.equal(document.activeElement, terminal, 'the user has gone on');
});

test('a small box that closes when it is left keeps Tab inside, and nothing else', () => {
  const { app, dialog, behind, press, document } = boot();
  const { overlay, box, parts } = dialog('history-panel');
  app.holdDialogKeys(overlay, { modal: false });
  assert.equal(box.getAttribute('aria-modal'), null, 'the page beside it can be used');
  parts[2].focus();
  press('Tab');
  assert.equal(document.activeElement, parts[0]);
  behind.focus();
  assert.equal(document.activeElement, behind);
});

test('the quick switcher opened over the history has the keyboard, and neither fights for it', () => {
  const { app, dialog, make, press, document } = boot();
  const { overlay } = dialog('gg-overlay');
  app.holdDialogKeys(overlay);
  overlay.querySelector('button').focus();
  const list = make('div', { className: 'quick-switch-overlay' });
  const input = make('input', { parent: list });
  // As in quick-switcher.js: it takes the focus back too, so with both at it the page ran out of stack.
  document.addEventListener('focusin', (e) => { if (!list.contains(e.target)) input.focus(); }, true);
  input.focus();
  assert.equal(document.activeElement, input);
  assert.equal(press('Tab').defaultPrevented, false, 'Tab is the switcher\'s');
});

test('a click on the text of a dialog leaves the keyboard in it, and a box that closes by itself stays as it is', () => {
  const { app, dialog } = boot();
  const modal = dialog();
  app.holdDialogKeys(modal.overlay);
  assert.equal(modal.box.getAttribute('tabindex'), '-1');
  const small = dialog('history-panel');
  app.holdDialogKeys(small.overlay, { modal: false });
  assert.equal(small.box.getAttribute('tabindex') ?? null, null);
});

test('of two layers only the one on top is on top', () => {
  const { app, dialog } = boot();
  const under = dialog('gg-overlay').overlay;
  assert.equal(app.isTopLayer(under), true);
  const over = dialog('new-session-overlay').overlay;
  assert.equal(app.isTopLayer(under), false);
  assert.equal(app.isTopLayer(over), true);
  over.remove();
  assert.equal(app.isTopLayer(under), true);
});

test('two that both hold the keyboard do not pass it to each other for ever: the upper one has it', () => {
  const { app, dialog, document } = boot();
  const lower = dialog('quick-switch-overlay', ['find']);
  // As the quick switcher and the recent files do it.
  document.addEventListener('focusin', (e) => { if (!lower.overlay.contains(e.target) && app.isTopLayer(lower.overlay)) lower.parts[0].focus(); }, true);
  const upper = dialog('gg-overlay', ['help']);
  app.holdDialogKeys(upper.overlay);
  upper.parts[0].focus();
  assert.equal(document.activeElement, upper.parts[0]);
  lower.parts[0].focus();
  assert.equal(document.activeElement, upper.parts[0]);
});

test('a dialog that opens while a message waits for its answer lies under it, and neither fights for the keyboard', () => {
  const { app, dialog, document, terminal } = boot();
  const message = dialog('add-project-overlay app-dialog-overlay', ['OK']);
  let taken = 0;
  document.addEventListener('focusin', (e) => { // as dialogs.js does
    if (message.overlay.isConnected && !message.overlay.contains(e.target)) { assert.ok(++taken < 10, 'for ever'); message.parts[0].focus(); }
  }, true);
  message.parts[0].focus();
  const later = dialog();
  app.holdDialogKeys(later.overlay);
  assert.deepEqual([message, later].map(({ overlay }) => app.isTopLayer(overlay)), [true, false]);
  later.parts[0].focus();
  assert.equal(document.activeElement, message.parts[0]);
  message.overlay.remove();
  later.parts[1].focus();
  terminal.focus();
  assert.equal(document.activeElement, later.parts[1], 'answered, the dialog has it');
  dialog('quit-question', ['Cancel']);
  assert.equal(app.isTopLayer(later.overlay), false);
});

test('two that are hidden and used again, each opened from the other, are not asked in turn for ever', () => {
  const { app, dialog, behind } = boot();
  const [one, two] = [dialog(), dialog()];
  app.noteLayer(one.overlay, () => {}, behind);
  one.overlay.hidden = two.overlay.hidden = true;
  app.noteLayer(two.overlay, () => {}, one.parts[0]);
  assert.equal(app.placeBefore(two.parts[0]), behind);
  app.noteLayer(one.overlay, () => {}, two.parts[0]);
  assert.ok(app.placeBefore(two.parts[0]));
});
