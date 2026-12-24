'use strict';
// What the app says to a screen reader, where that is behavior and no plain
// attribute, and the part of scripts/smoke/screen-reader.js that needs no app.
// The names of all controls are checked there, in the real page.

const test = require('node:test');
const assert = require('node:assert/strict');
const { load, cut } = require('../test-support/source-cut');
const { keyPage } = require('../test-support/key-page');
const { readTree, treeText } = require('../scripts/smoke/screen-reader');

const value = (one) => ({ value: one });
const node = (nodeId, role, name, more = {}) => ({ nodeId, role: value(role), name: value(name), backendDOMNodeId: nodeId, childIds: [], ...more });

test('the check finds a control without a name, one whose name is a sign, and a stop that says nothing', () => {
  const focusable = { properties: [{ name: 'focusable', value: value(true) }] };
  const found = readTree([
    node(1, 'button', 'Save'), node(2, 'button', ''), node(3, 'button', '×'), node(4, 'menu', ''), node(5, 'button', 'Ä'),
    node(6, 'generic', '', focusable), node(7, 'generic', ''), node(8, 'button', '', { ignored: true }),
  ]);
  assert.deepEqual(found.map(({ id, kind }) => [id, kind]), [
    [2, 'has no name'], [3, 'has only a sign as its name'], [4, 'has no name'], [6, 'takes the keyboard and does not say what it is'],
  ]);
});

test('the tree as text has the order, the depth and the states', () => {
  const nodes = [node(1, 'tree', 'Sessions', { childIds: [2] }), node(2, 'generic', '', { childIds: [3] }),
    node(3, 'treeitem', 'Harbor', { properties: [{ name: 'expanded', value: value(true) }, { name: 'disabled', value: value(false) }] })];
  assert.equal(treeText(nodes), 'tree "Sessions"\n  treeitem "Harbor" [expanded=true]');
});

/** keyboardSomewhere() in a page with the tab that is open and the button of a closed sidebar. */
function somewhere({ sidebar = true, ignoreHeldKey = () => {} } = {}) {
  const page = keyPage();
  const seen = (el, yes) => { el.getClientRects = () => (yes ? [{}] : []); return el; };
  const tab = seen(page.make('button', { cls: 'sidebar-tab active' }), sidebar);
  const expand = seen(page.make('button', { attrs: { id: 'sidebar-expand-btn' } }), !sidebar);
  page.document.querySelector = () => tab;
  page.document.getElementById = () => expand;
  const { keyboardSomewhere, keyboardIsFree } = load(cut('public/dialogs.js', 'function keyboardSomewhere() {', 'function openAppDialog(request, done) {'), {
    file: 'public/dialogs.js', globals: { ...page.globals, ignoreHeldKey },
  });
  return { page, tab, expand, seen, keyboardSomewhere, keyboardIsFree };
}

test('what had the keyboard went out of sight: the tab that is open gets it, or the button that shows the sidebar', () => {
  for (const sidebar of [true, false]) {
    const { page, tab, expand, seen, keyboardSomewhere } = somewhere({ sidebar });
    seen(page.make('button'), false).focus();
    keyboardSomewhere();
    assert.equal(page.document.activeElement, sidebar ? tab : expand);
  }
});

test('the key that closed a dialog may still be down, and does not press the button that got the keyboard', () => {
  const at = [];
  const { page, expand, keyboardSomewhere } = somewhere({ sidebar: false, ignoreHeldKey: () => at.push(page.document.activeElement) });
  keyboardSomewhere();
  assert.deepEqual(at, [page.document.body], 'before it gets it');
  assert.equal(page.document.activeElement, expand);
});

test('the keyboard on that tab is still free for whoever asked, but not when the user went there', () => {
  const { page, tab, seen, keyboardSomewhere, keyboardIsFree } = somewhere();
  assert.equal(keyboardIsFree(), true, 'nobody has it');
  tab.focus();
  assert.equal(keyboardIsFree(), false, 'the user went there');
  seen(page.make('button'), false).focus();
  keyboardSomewhere();
  assert.deepEqual([page.document.activeElement === tab, keyboardIsFree()], [true, true]);
  seen(page.make('input'), true).focus();
  assert.equal(keyboardIsFree(), false);
});

test('Stop goes away while the session ends, and the keyboard is not lost with it', () => {
  for (const isAsked of [false, true]) {
    const { page, tab, seen, keyboardSomewhere } = somewhere();
    const stop = seen(page.make('button'), true), question = seen(page.make('button'), true);
    let press = null;
    stop.addEventListener = (_type, run) => { press = run; };
    load(cut('public/app.js', "terminalStopBtn.addEventListener('click'", '// --- Poll for active PTY sessions ---'), {
      file: 'public/app.js', globals: { window: { keyboardSomewhere }, terminalStopBtn: stop, activeSessionId: 'a', confirmAndStopSession: () => { if (isAsked) question.focus(); else seen(stop, false); } },
    });
    stop.focus();
    press();
    assert.equal(page.document.activeElement, isAsked ? question : tab);
  }
});

test('nobody loses the keyboard who has it', () => {
  const { page, seen, keyboardSomewhere } = somewhere({ ignoreHeldKey: () => assert.fail('nothing moved') });
  const field = seen(page.make('input'), true);
  field.focus();
  keyboardSomewhere();
  assert.equal(page.document.activeElement, field);
});

test('a button that says "Saved" for a moment is called so, pressed twice too, and has its own name back', () => {
  const timers = new Map();
  let made = 0;
  const { flashButtonText } = load(cut('public/viewer-toolbar.js', 'function flashButtonText(', "/**\n * A file's Markdown as safe HTML."), {
    file: 'public/viewer-toolbar.js',
    globals: { setTimeout: (run) => { timers.set(++made, run); return made; }, clearTimeout: (id) => timers.delete(id) },
  });
  const button = { classList: { contains: () => true }, style: {}, ariaLabel: 'Save' };
  const timeIsUp = () => { for (const [id, run] of [...timers]) { timers.delete(id); run(); } };
  flashButtonText(button, 'Saved');
  flashButtonText(button, '✓');
  assert.equal(button.ariaLabel, 'Copied', 'a sign is no name');
  timeIsUp();
  assert.equal(button.ariaLabel, 'Save');
  button.ariaLabel = null;
  flashButtonText(button, 'Saved');
  timeIsUp();
  assert.equal(button.ariaLabel, null, 'the title is its name again');
});
