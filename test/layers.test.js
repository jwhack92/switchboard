'use strict';
// Two things that lie over the page at the same time: the one the eye sees on top
// has the keyboard, by one rule (KEY_LAYERS in public/dialog-keys.js, and
// public/layers.css), and no two of them can keep the window busy for ever. In the
// real app: scripts/smoke/two-layers.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const { ROOT, cut, load, peek } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');

const PUBLIC = path.join(ROOT, 'public');
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');
const files = (ending) => fs.readdirSync(PUBLIC).filter((file) => file.endsWith(ending) && !file.endsWith('-bundle.js'));
const withoutComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '');

function boot() {
  const page = keyPage();
  const timers = [];
  const errors = [];
  const app = load([
    cut('public/dialog-keys.js', '/** What can lie over the page.'),
    cut('public/menu-keys.js', 'function holdMenuKeys('),
    'var activeSessionId = null;',
    cut('public/dialogs.js', 'function restoreFocusAfterAppDialog(', '/**\n * What had the keyboard is gone'),
    'function keyboardSomewhere() {}',
  ].join('\n'), {
    file: 'public/dialog-keys.js',
    globals: { ...page.globals, ignoreHeldKey() {}, setTimeout: (cb) => timers.push(cb), console: { error: (...args) => errors.push(args.join(' ')) } },
  });
  const terminal = page.make('textarea', { className: 'xterm-helper-textarea' });
  const search = page.make('input');
  /** A dialog that has the keyboard on its button. */
  function open(className) {
    const overlay = page.make('div', { className });
    const button = page.make('button', { parent: page.make('div', { parent: overlay }) });
    const keys = app.holdDialogKeys(overlay);
    button.focus();
    return { overlay, button, close: (back) => { overlay.remove(); keys.release(back); } };
  }
  const at = () => page.document.activeElement;
  return { ...page, app, terminal, search, open, at, errors, nextTurn: () => timers.splice(0).forEach((cb) => cb()) };
}

/** The classes that a list of selectors names, each by itself. */
const classesOf = (list) => list.split(',').map((one) => one.trim());

test('the eye goes by the same rule as the keyboard: one z-index for all layers, and none of its own on any', () => {
  const { app } = boot();
  const [, selectors, height] = /([^{}]+)\{\s*z-index:\s*(\d+);\s*\}/.exec(withoutComments(read('layers.css')));
  const inPage = ['.quit-question', '.history-panel:not([hidden])']; // one is in the browser's own top layer, one is a part of the message history
  const wanted = [...classesOf(peek(app, 'KEY_LAYERS')).filter((one) => !inPage.includes(one)), peek(app, 'LIGHT_LAYER')];
  assert.deepEqual(classesOf(selectors).sort(), wanted.sort());
  assert.ok(Number(height) > 10030 && Number(height) < 98000, 'over the cards that follow the pointer, under a fault notice and a question');
  // All classes an overlay has: .modal-overlay is dressed by its second one.
  const more = files('.js').flatMap((file) => [...read(file).matchAll(/['"]([\w -]*-overlay[\w -]*)['"]/g)].flatMap(([, names]) => names.split(' ')))
    .filter((name) => name.endsWith('-overlay') && name !== 'app-dialog-overlay').map((name) => `.${name}`);
  for (const file of files('.css').filter((one) => one !== 'layers.css')) {
    for (const [, rule, body] of withoutComments(read(file)).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/z-index/.test(body)) continue;
      for (const one of classesOf(rule)) assert.ok(![...wanted, ...more].includes(one), `${file}: ${one} has a z-index of its own`);
    }
  }
  assert.match(read('index.html'), /<link rel="stylesheet" href="layers\.css">/);
});

test('whatever is an overlay by its name is in the list, by one of its classes', () => {
  const { app } = boot();
  const known = classesOf(peek(app, 'KEY_LAYERS')).map((one) => one.slice(1));
  const made = files('.js').flatMap((file) => [...read(file).matchAll(/(?:className = |(?:make|makeEl|el)\((?:'div', )?)'([\w -]*-overlay[\w -]*)'/g)].map(([, names]) => [file, names]));
  assert.ok(made.length > 20, String(made.length));
  for (const [file, names] of made) assert.ok(names.split(' ').some((name) => known.includes(name)), `${file}: ${names}`);
});

test('a key of the page is only for the layer on top: each dialog that listens on the document asks', () => {
  const asking = files('.js').filter((file) => /holdDialogKeys\(/.test(read(file)) && /document\.addEventListener\('keydown', onKey/.test(read(file)));
  assert.ok(asking.length >= 9, asking.join());
  for (const file of asking) {
    // As many questions as listeners, in the file: a dialog without one closes with the dialog over it.
    const listeners = read(file).match(/document\.addEventListener\('keydown', onKey/g).length;
    const asked = read(file).match(/isTopLayer\(/g)?.length || 0;
    assert.ok(asked >= listeners, `${file}: ${listeners} dialogs listen, ${asked} ask for the layer on top`);
  }
});

test('two layers that both take the keyboard back give up: the window goes on', () => {
  const { document, terminal, open, errors, nextTurn, press, at } = boot();
  const { button } = open('add-project-overlay');
  // Something that knows no rule.
  let taken = 0;
  const greedy = (e) => { if (e.target !== terminal) { assert.ok(++taken < 100, 'for ever'); terminal.focus(); } };
  document.addEventListener('focusin', greedy, true);
  terminal.focus();
  assert.equal(at(), terminal, 'the dialog gave up');
  assert.equal(errors.length, 1, 'and it is told once');
  // The terminal has the keyboard and still gets no key: that was meant for the dialog.
  document.removeEventListener('focusin', greedy, true);
  let heard = 0;
  terminal.addEventListener('keydown', () => { heard += 1; });
  const event = press('a');
  assert.equal(event.defaultPrevented, true);
  assert.equal(heard, 0);
  assert.equal(at(), button);
  nextTurn();
  terminal.focus();
  assert.equal(at(), button, 'the next turn begins to count anew');
});

test('a layer that closes gives the keyboard to the one still open, whichever of them opened first', () => {
  const { terminal, search, open, at } = boot();
  search.focus();
  const first = open('gg-overlay');
  const second = open('new-session-overlay');
  second.close();
  assert.equal(at(), first.button);
  const third = open('modal-overlay');
  first.close();
  assert.equal(at(), third.button, 'the lower one went first');
  third.close();
  assert.equal(at(), search, 'what had it before the first of them');
  assert.notEqual(at(), terminal);
});

test('a dialog that opened under a message has the keyboard once that is answered, also when it never had it', () => {
  const { app, make, terminal, open, at } = boot();
  terminal.focus();
  const message = open('add-project-overlay app-dialog-overlay');
  const late = make('div', { className: 'new-session-overlay' });
  const start = make('button', { parent: make('div', { parent: late }) });
  app.holdDialogKeys(late); // without a focus() of its own
  message.close();
  assert.equal(at(), start);
});

test('the user goes on to a session, and a layer under the dialog is still there: it has the keyboard, not nobody', () => {
  const { open, at } = boot();
  const under = open('process-view-overlay');
  const over = open('new-session-overlay');
  over.close({ focus: false });
  assert.equal(at(), under.button);
});

test('a menu closes when something opens over it, and waits when it opened under a message', () => {
  const { app, make, open, at, press } = boot();
  const openMenu = () => {
    const menu = make('div', { className: 'ctx-menu' });
    const item = make('div', { parent: menu, className: 'item' });
    let closed = 0;
    const keys = app.holdMenuKeys(menu, { items: '.item', close: () => { closed += 1; menu.remove(); keys.release(); } });
    return { menu, item, closed: () => closed };
  };
  const first = openMenu();
  const dialog = open('gg-overlay');
  assert.equal(first.closed(), 1);
  assert.equal(at(), dialog.button);
  dialog.close();

  const message = open('add-project-overlay app-dialog-overlay');
  const second = openMenu(); // its owner has no handle to close it with yet
  assert.equal(at(), message.button);
  assert.equal(second.closed(), 0);
  message.close();
  assert.equal(at(), second.menu);
  press('Escape');
  assert.equal(second.closed(), 1);
});
