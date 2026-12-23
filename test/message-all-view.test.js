'use strict';
// The box of "Message all sessions" (public/message-all-view.js), its list and
// the words of its chip. The file runs whole in a small page, with the real
// holding of the keyboard (public/dialog-keys.js). What that cannot show, and
// the app has to: how it looks, and that Chromium moves the focus as the fake
// does.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { cut, load } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');
const { createAppKeys } = require('../public/app-keys');
const { messageCopyText, MESSAGE_PRESETS } = require('../public/message-all-view');

const FILE = path.join(__dirname, '..', 'public', 'message-all-view.js');
const chord = (more = {}) => ({ type: 'keydown', code: 'KeyY', key: 'Y', ctrlKey: true, shiftKey: true, altKey: false, metaKey: false, repeat: false, ...more });
const signals = (more = {}) => ({ live: true, isTerminal: false, ...more });

/** `reply`: what main answers to a message; a function is asked each time. */
function boot({ sessions = { b: 'Beta', a: 'Alpha' }, reply = (text, ids) => ({ ok: true, id: 1, count: ids.length }), mac = false, stored = new Map() } = {}) {
  const page = keyPage();
  const calls = [];
  const terminal = page.make('textarea', { className: 'xterm-helper-textarea' });
  const chip = page.make('button', { id: 'message-all-chip' });
  chip.hidden = true;
  page.document.getElementById = (id) => page.document.body.querySelector('#' + id);
  Object.defineProperty(Object.getPrototypeOf(page.document.body), 'innerHTML', { set() { throw new Error('innerHTML must not be used here'); } });
  const ctx = load(cut('public/dialog-keys.js', '/** What can lie over the page.'), {
    file: 'public/dialog-keys.js',
    globals: {
      ...page.globals,
      console, setTimeout: () => 0,
      sessionStorage: { getItem: (key) => stored.get(key) ?? null, setItem: (key, value) => { stored.set(key, value); }, removeItem: (key) => { stored.delete(key); } },
      isMac: mac,
      AppKeys: createAppKeys({ mac }), KeyTitles: require('../test-support/key-titles').keyTitles({ mac }),
      messageAllList: [],
      sessionSignals: new Map(Object.keys(sessions).map((id) => [id, signals()])),
      sessionMap: new Map(Object.entries(sessions).map(([id, name]) => [id, { sessionId: id, name, projectPath: 'C:\\work\\' + id }])),
      SessionChains: require('../test-support/no-session-chains'),
      shortProjectPath: (p) => p.split('\\').slice(-2).join('/'),
      ignoreHeldKey: () => calls.push(['held key']),
      closeOpenMenus: () => calls.push(['close menus']),
      restoreFocusAfterAppDialog: (previous) => { if (previous.isConnected) previous.focus(); },
    },
  });
  page.window.CompletePaths = { attach: (_field, options) => { page.completes = options; } };
  page.window.FieldFiles = { attach: (_field, options) => { page.files = options; return { isBusy: () => !!page.pasting, done: () => page.pasting }; } };
  page.window.api = {
    messageAllCreate: async (text, ids) => { calls.push(['create', text, [...ids]]); return reply(text, ids); },
    messageAllCancel: async (messageId, copyId) => { calls.push(['cancel', messageId, copyId]); return { ok: true }; },
  };
  // The key comes from the page or from a terminal, through one function of grid-view.js.
  vm.runInContext(cut('public/quick-switcher.js', 'const QUICK_SWITCH_DIALOGS', '// Not isSessionRunning')
    + cut('public/dialogs.js', 'function isDialogOpen(', '/** launch(project, options)')
    + cut('public/grid-view.js', 'const WINDOW_SHORTCUTS = {', '// Returns true if the key combo is a session nav shortcut'), ctx);
  vm.runInContext(ELEMENTS + fs.readFileSync(FILE, 'utf8'), ctx, { filename: FILE });
  terminal.focus();

  const all = (name) => page.document.body.querySelectorAll('.' + name);
  const one = (name) => all(name)[0];
  const field = () => one('message-all-text');
  return {
    ...page, page, ctx, calls, terminal, chip, get completes() { return page.completes; }, all, one, field,
    texts: (name) => all(name).map((el) => el.textContent),
    open: () => ctx.openMessageAll(),
    isOpen: () => !!one('message-all'),
    type: (text) => { field().value = text; page.dispatch(field(), { type: 'input' }); },
    tick: (at, on) => { const box = all('message-all-recipient')[at].children[0]; box.checked = on; page.dispatch(box, { type: 'change' }); },
    send: () => one('message-all-send'),
    sent: () => calls.filter(([what]) => what === 'create'),
    preset: (at) => all('message-all-preset')[at].click(),
    paint: (list) => { ctx.messageAllList = list; ctx.paintMessageAll(); },
    settle: () => new Promise(setImmediate),
  };
}

const copy = (copyId, sessionId, state, reason = null) => ({ copyId, sessionId, state, reason });
const message = (copies, id = 7) => ({ id, text: 'stop and write your notes', atMs: 0, copies });

test('every live Claude session is listed and ticked, in a dialog with the keyboard in the field', () => {
  const h = boot();
  h.ctx.sessionSignals.set('shell', signals({ isTerminal: true }));
  h.ctx.sessionSignals.set('gone', signals({ live: false }));
  h.open();
  assert.deepEqual(h.texts('message-all-name'), ['Alpha', 'Beta']);
  assert.deepEqual(h.texts('message-all-folder'), ['work/a', 'work/b']);
  assert.deepEqual(h.all('message-all-recipient').map((row) => row.children[0].checked), [true, true]);
  assert.equal(h.document.activeElement, h.field());
  assert.ok(h.one('message-all-overlay').classList.contains('modal-overlay'), 'the page counts it as a dialog');
  const box = h.one('message-all');
  assert.equal(box.getAttribute('role'), 'dialog');
  assert.equal(box.getAttribute('aria-modal'), 'true');
  assert.equal(box.getAttribute('aria-labelledby'), h.one('message-all-title').id);
  assert.equal(h.send().disabled, true, 'nothing is written yet');
});

test('with no Claude session it says so and cannot send', () => {
  const h = boot({ sessions: {} });
  h.open();
  assert.deepEqual(h.texts('message-all-none'), ['No Claude session is running.']);
  h.type('carry on');
  assert.equal(h.send().disabled, true);
  h.press('Enter', { ctrlKey: true });
  assert.deepEqual(h.sent(), []);
});

test('the list comes into view when the chip opens the box and when a message was taken, not when the box is opened to write', async () => {
  const h = boot();
  let seen = 0;
  h.open();
  Object.getPrototypeOf(h.one('message-all-list')).scrollIntoView = function () { if (this.className === 'message-all-list') seen++; };
  assert.equal(seen, 0);
  h.type('carry on');
  h.send().click();
  await h.settle();
  assert.equal(seen, 1);
  assert.equal(h.document.activeElement, h.field(), 'the keyboard stays in the field');
  h.press('Escape');
  h.chip.click();
  assert.ok(h.isOpen());
  assert.equal(seen, 2);
});

test('unticked sessions get nothing', async () => {
  const h = boot();
  h.open();
  h.type('carry on');
  assert.equal(h.send().textContent, 'Send to 2 sessions');
  h.tick(1, false);
  assert.equal(h.send().textContent, 'Send to 1 session');
  h.send().click();
  await h.settle();
  assert.deepEqual(h.sent(), [['create', 'carry on', ['a']]]);
  h.type('again');
  h.tick(0, false);
  assert.equal(h.send().disabled, true);
});

test('one tick takes all of them off and puts them back, and says when only some are ticked', () => {
  const app = boot({ sessions: { a: 'Alpha', b: 'Beta', c: 'Gamma', d: 'Delta' } });
  app.open();
  app.type('stop');
  const every = app.one('message-all-every').children[0];
  const press = (on) => { every.checked = on; app.dispatch(every, { type: 'change' }); };
  assert.deepEqual([every.checked, every.indeterminate, app.send().textContent], [true, false, 'Send to 4 sessions']);
  press(false);
  assert.deepEqual([every.checked, every.indeterminate, app.send().disabled], [false, false, true]);
  app.tick(1, true);
  assert.deepEqual([every.checked, every.indeterminate, app.send().textContent], [false, true, 'Send to 1 session']);
  press(true);
  assert.deepEqual([every.checked, every.indeterminate, app.send().textContent], [true, false, 'Send to 4 sessions']);
});

test('for two sessions there is no tick for all', () => {
  const app = boot();
  app.open();
  assert.equal(app.one('message-all-every').hidden, true);
});

test('Ctrl+Enter sends once, Enter does not, nor does a held Ctrl+Enter', async () => {
  for (const more of [{ ctrlKey: true }, { metaKey: true }]) {
    const h = boot();
    h.open();
    h.type('carry on');
    h.press('Enter', more);
    h.press('Enter', more);
    assert.equal(h.send().disabled, true, 'while it is on its way');
    await h.settle();
    h.type('and more');
    h.press('Enter');
    h.press('Enter', { ...more, repeat: true });
    await h.settle();
    assert.equal(h.sent().length, 1);
  }
});

test('a box closed and opened again while a message is on its way does not send it twice', async () => {
  let answer;
  const h = boot({ reply: () => new Promise((resolve) => { answer = resolve; }) });
  h.open();
  h.type('carry on');
  h.press('Enter', { ctrlKey: true });
  h.press('Escape');
  h.open();
  assert.equal(h.field().value, 'carry on');
  h.press('Enter', { ctrlKey: true });
  assert.equal(h.send().disabled, true);
  assert.equal(h.sent().length, 1);
  answer({ ok: true, id: 1, count: 2 });
  await h.settle();
  assert.equal(h.field().value, '', 'the box on screen is told');
  h.press('Escape');
  h.open();
  assert.equal(h.field().value, '');
});

test('a refusal keeps the text, and a call that fails does not claim that nothing was taken', async () => {
  const h = boot({ reply: () => ({ ok: false, error: 'no' }) });
  h.open();
  h.type('carry on');
  h.send().click();
  await h.settle();
  assert.equal(h.one('message-all-error').textContent, 'no');
  assert.equal(h.one('message-all-error').getAttribute('role'), 'alert');
  assert.equal(h.field().value, 'carry on');
  assert.equal(h.send().disabled, false);

  const failed = boot({ reply: () => { throw new Error('gone'); } });
  failed.open();
  failed.type('carry on');
  failed.send().click();
  await failed.settle();
  assert.match(failed.one('message-all-error').textContent, /is not known/);
  assert.equal(failed.field().value, 'carry on');
});

test('files are offered when all ticked sessions work in one folder, and commands never', () => {
  const h = boot();
  h.ctx.sessionMap.get('b').projectPath = 'C:\\work\\a';
  h.open();
  assert.equal(h.completes.commands, false, 'main refuses them');
  assert.equal(h.completes.folder(), 'C:\\work\\a');
  h.ctx.sessionMap.get('b').projectPath = 'C:\\work\\b';
  assert.equal(h.completes.folder(), '');
  assert.match(h.completes.why(), /different folders/);
  h.tick(1, false);
  assert.equal(h.completes.folder(), 'C:\\work\\a');
  h.tick(0, false);
  assert.match(h.completes.why(), /Tick a session/);
});

test('a message waits for a file that is on its way into it', async () => {
  const h = boot();
  h.open();
  h.type('look at');
  let put;
  h.page.pasting = new Promise((resolve) => { put = resolve; });
  h.press('Enter', { ctrlKey: true });
  await h.settle();
  assert.deepEqual(h.sent(), []);
  h.type('look at @a.png ');
  h.page.pasting = put(true);
  await h.settle();
  assert.equal(h.sent()[0][1], 'look at @a.png ');
  h.type('and this');
  h.page.pasting = Promise.resolve(false);
  h.press('Enter', { ctrlKey: true });
  await h.settle();
  assert.equal(h.sent().length, 1, 'not without the file');
});

test('nothing written, nothing sent', () => {
  const h = boot();
  h.open();
  for (const text of ['', ' \n ']) {
    h.type(text);
    h.press('Enter', { ctrlKey: true });
  }
  assert.deepEqual(h.sent(), []);
});

test('a refusal that comes after the box was closed is shown when it opens, once', async () => {
  const h = boot({ reply: () => ({ ok: false, error: 'no' }) });
  const error = () => h.one('message-all-error').textContent;
  h.open();
  h.type('/compact');
  h.press('Enter', { ctrlKey: true });
  h.press('Escape');
  await h.settle();
  h.open();
  assert.deepEqual([h.field().value, error()], ['/compact', 'no']);
  h.type('compact');
  assert.equal(error(), '');
  h.press('Escape');
  h.open();
  assert.equal(error(), '');
});

test('the text outlives a reload of the page, until it is sent', async () => {
  const stored = new Map();
  const first = boot({ stored });
  first.open();
  first.type('half a thought');
  const second = boot({ stored });
  second.open();
  assert.equal(second.field().value, 'half a thought');
  second.send().click();
  await second.settle();
  const third = boot({ stored });
  third.open();
  assert.equal(third.field().value, '');
});

test('without the store of the page the box works all the same', () => {
  const h = boot({ stored: { get() { throw new Error('off'); }, set() { throw new Error('full'); }, delete() { throw new Error('off'); } } });
  h.open();
  h.type('carry on');
  h.press('Escape');
  h.open();
  assert.equal(h.field().value, 'carry on');
});

test('after sending the field is empty, the ticks stay and the list shows the message', async () => {
  const h = boot({ reply: () => ({ ok: true, id: 7, count: 1 }) });
  h.open();
  h.tick(1, false);
  h.type('stop and write your notes');
  h.send().click();
  await h.settle();
  assert.equal(h.field().value, '');
  assert.equal(h.one('message-all-error').textContent, '');
  assert.deepEqual(h.all('message-all-recipient').map((row) => row.children[0].checked), [true, false]);
  h.paint([message([copy(8, 'a', 'waiting')], 6), message([copy(9, 'b', 'sent')], 7)]);
  assert.deepEqual(h.texts('message-all-message-text'), ['stop and write your notes', 'stop and write your notes']);
  assert.deepEqual(h.all('message-all-copy').map((row) => row.children[0].textContent), ['Beta', 'Alpha'], 'the newest message first');
});

test('sessions that ended meanwhile are counted', async () => {
  for (const [count, words] of [[1, 'One of the ticked sessions no longer runs.'], [0, '2 of the ticked sessions no longer run.']]) {
    const h = boot({ reply: () => ({ ok: true, id: 7, count }) });
    h.open();
    h.type('carry on');
    h.send().click();
    await h.settle();
    assert.equal(h.one('message-all-error').textContent, words);
  }
});

test('a preset replaces a preset and goes below text of your own', () => {
  const h = boot();
  h.open();
  const [[, first], [, second]] = MESSAGE_PRESETS;
  h.preset(0);
  assert.equal(h.field().value, first);
  assert.equal(h.send().disabled, false);
  h.preset(1);
  assert.equal(h.field().value, second);
  assert.equal(h.document.activeElement, h.field());
  h.type('mine\n');
  h.preset(1);
  assert.equal(h.field().value, 'mine\n' + second);
});

test('unsent text is kept, however the box is closed, and the keyboard goes back', () => {
  const h = boot();
  const ways = [() => h.press('Escape'), () => h.one('message-all-close').click(), () => h.dispatch(h.one('message-all-overlay'), { type: 'mousedown' })];
  for (const [i, close] of ways.entries()) {
    h.open();
    assert.equal(h.field().value, i ? 'half ' + (i - 1) : '');
    h.type('half ' + i);
    close();
    assert.equal(h.isOpen(), false);
    assert.equal(h.document.activeElement, h.terminal);
  }
});

test('the list says why, and cancels one copy or all that wait', () => {
  const h = boot();
  h.open();
  h.paint([message([copy(8, 'a', 'waiting', 'question'), copy(9, 'b', 'sent')])]);
  assert.deepEqual(h.texts('message-all-state'), ['Waiting: a question is open', 'Sent']);
  const [every, single, ...rest] = h.all('message-all-cancel');
  assert.equal(rest.length, 0, 'a sent copy has no Cancel');
  assert.equal(every.textContent, 'Cancel 1 waiting');
  assert.equal(single.getAttribute('aria-label'), 'Cancel the message to Alpha');
  every.click();
  single.click();
  assert.deepEqual(h.calls.filter(([what]) => what === 'cancel'), [['cancel', 7, null], ['cancel', 7, 8]]);
});

test('a list drawn anew keeps the keyboard in the box', () => {
  const h = boot();
  h.open();
  h.paint([message([copy(8, 'a', 'waiting', 'draft')])]);
  h.all('message-all-cancel')[1].focus();
  h.paint([message([copy(8, 'a', 'canceled')])]);
  assert.equal(h.document.activeElement, h.field());
});

test('a Cancel that is pressed while the list changes is still there for the release', () => {
  const h = boot();
  h.open();
  h.paint([message([copy(8, 'a', 'waiting'), copy(9, 'b', 'waiting')])]);
  const [every, , second] = h.all('message-all-cancel');
  second.focus();
  h.paint([message([copy(8, 'a', 'sending'), copy(9, 'b', 'waiting', 'draft')]), message([copy(11, 'a', 'waiting')], 10)]);
  assert.deepEqual([every.isConnected, second.isConnected], [true, true]);
  assert.equal(h.document.activeElement, second);
  assert.deepEqual(h.texts('message-all-cancel'), ['Cancel 1 waiting', 'Cancel', 'Cancel 1 waiting', 'Cancel'], 'none for the copy that is typed');
  assert.deepEqual(h.texts('message-all-state'), ['Waiting', 'Typing it now', 'Waiting: text in its input box']);
  second.click();
  every.click();
  assert.deepEqual(h.calls.filter(([what]) => what === 'cancel'), [['cancel', 7, 9], ['cancel', 7, null]]);
});

test('the list follows a new id and drops what main has dropped', () => {
  const h = boot({ sessions: { a: 'Alpha', c: 'Gamma' } });
  h.open();
  h.paint([message([copy(8, 'a', 'waiting')]), message([copy(9, 'a', 'sent')], 8)]);
  h.paint([message([copy(9, 'c', 'sent')], 8)]);
  assert.deepEqual(h.all('message-all-copy').map((row) => [row.children[0].textContent, row.className]), [['Gamma', 'message-all-copy is-sent']]);
});

test('an unchanged list is not drawn again', () => {
  const h = boot();
  h.open();
  h.paint([message([copy(8, 'a', 'waiting')])]);
  const row = h.one('message-all-copy');
  h.paint([message([copy(8, 'a', 'waiting')])]);
  assert.equal(h.one('message-all-copy'), row);
});

test('the chip counts the copies that wait, and a click opens the box', () => {
  const h = boot();
  h.paint([message([copy(8, 'a', 'sent'), copy(9, 'b', 'sending')])]);
  assert.equal(h.chip.hidden, true);
  h.paint([message([copy(8, 'a', 'waiting'), copy(9, 'b', 'sent')])]);
  assert.equal(h.chip.hidden, false);
  assert.equal(h.chip.textContent, '✉ 1 waiting');
  assert.equal(h.chip.title, '1 message waits to be typed: show the list (Ctrl+Shift+Y)');
  h.paint([message([copy(8, 'a', 'waiting'), copy(9, 'b', 'waiting')])]);
  assert.equal(h.chip.textContent, '✉ 2 waiting');
  assert.equal(h.chip.title, '2 messages wait to be typed: show the list (Ctrl+Shift+Y)');
  h.chip.click();
  assert.equal(h.isOpen(), true);
  assert.equal(h.all('message-all-copy').length, 2);
});

test('the keyboard stays in the box, and Tab goes round in it', () => {
  const h = boot();
  h.open();
  h.terminal.focus();
  assert.equal(h.document.activeElement, h.field());
  h.press('Tab', { shiftKey: true });
  assert.equal(h.document.activeElement, h.one('message-all-close'), 'Send is off: Close is the last');
  h.press('Tab');
  assert.equal(h.document.activeElement, h.field());
});

test('keys pressed in the box are no shortcuts of the page underneath', () => {
  const h = boot();
  h.open();
  const reached = [];
  h.document.addEventListener('keydown', (e) => reached.push(e.key));
  h.press('g', { ctrlKey: true, shiftKey: true });
  h.press('Escape');
  assert.deepEqual(reached, []);
});

test('the shortcut opens the box from the page and from a terminal, and closes it from inside; a held key does neither', () => {
  const h = boot();
  const press = (more) => { const e = chord(more); e.preventDefault = () => { e.prevented = true; }; return Object.assign(e, { handled: h.ctx.handleWindowShortcut(e) }); };
  const first = press();
  assert.deepEqual([first.handled, first.prevented], [true, true]);
  assert.equal(h.isOpen(), true);
  assert.ok(h.calls.some(([what]) => what === 'close menus'), 'a small menu lies above every box');
  h.press('Y', { code: 'KeyY', ctrlKey: true, shiftKey: true, repeat: true });
  assert.equal(h.isOpen(), true);
  h.press('Y', { code: 'KeyY', ctrlKey: true, shiftKey: true });
  assert.equal(h.isOpen(), false);
  press({ repeat: true });
  press({ type: 'keyup' });
  assert.equal(h.isOpen(), false);
});

test('the shortcut has exactly the key of the platform and Shift', () => {
  const opens = (mac, more) => {
    const h = boot({ mac });
    h.ctx.handleWindowShortcut({ ...chord(more), target: h.terminal, preventDefault() {} });
    return h.isOpen();
  };
  assert.equal(opens(false), true);
  assert.equal(opens(true, { ctrlKey: false, metaKey: true }), true);
  assert.equal(opens(true), false, 'Ctrl on a Mac');
  assert.equal(opens(false, { shiftKey: false }), false, 'Ctrl+Y belongs to the shell');
  assert.equal(opens(false, { altKey: true }), false, 'AltGr');
});

test('not over a dialog', () => {
  const h = boot();
  h.make('div', { className: 'add-project-overlay app-dialog-overlay' });
  h.ctx.handleWindowShortcut({ ...chord(), preventDefault() {} });
  assert.equal(h.isOpen(), false);
});

test('a session that is set aside is listed and ticked like the others: aside is about the user, not about the session', () => {
  const h = boot();
  h.ctx.sessionSignals.set('a', signals({ needsYou: true, aside: { untilMs: null, sooner: true, error: '' } }));
  h.open();
  assert.deepEqual(h.texts('message-all-name'), ['Alpha', 'Beta']);
  assert.deepEqual(h.all('message-all-recipient').map((row) => row.children[0].checked), [true, true]);
});

test('every state and reason of a copy has words', () => {
  const waiting = [null, 'question', 'draft', 'typing', 'screen', 'starting', 'settling', 'stopping', 'hidden', 'silent', 'changing'];
  const dropped = ['ended', 'unsent', 'stuck', 'lost'];
  const words = [
    ...waiting.map((reason) => messageCopyText({ state: 'waiting', reason })),
    ...dropped.map((reason) => messageCopyText({ state: 'dropped', reason })),
    ...['sending', 'sent', 'canceled'].map((state) => messageCopyText({ state, reason: null })),
  ];
  for (const text of words) assert.ok(text && !text.includes('undefined'), text);
  assert.equal(new Set(words).size, words.length, 'no two alike');
  assert.equal(messageCopyText({ state: 'waiting', reason: 'new one' }), 'Waiting');
  assert.equal(messageCopyText({ state: 'dropped', reason: 'new one' }), 'Not sent');
});

test('names and messages are shown as text', () => {
  const h = boot({ sessions: { a: '<b>x</b>' } });
  h.open();
  h.paint([{ ...message([copy(8, 'a', 'waiting')]), text: '<i>y</i>' }]);
  assert.deepEqual(h.texts('message-all-name'), ['<b>x</b>', '<b>x</b>']);
  assert.deepEqual(h.texts('message-all-message-text'), ['<i>y</i>']);
});

test('the page has the style sheet, the scripts in their order, and one hidden chip over the list', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8');
  assert.equal(html.split('href="message-all-view.css"').length, 2);
  assert.equal(html.split('id="message-all-chip"').length, 2);
  assert.match(html, /<div id="message-all-slot"><button id="message-all-chip" type="button" hidden><\/button><\/div>\r?\n {4}<div id="sidebar-content">/);
  const places = ['id="message-all-chip"', 'src="message-all-delivery.js"', 'src="message-all-view.js"', 'src="app.js"'].map((part) => html.indexOf(part));
  assert.ok(places.every((at, i) => at > (places[i - 1] ?? 0)), String(places));
});
