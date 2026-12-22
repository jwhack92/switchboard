'use strict';
// The keys and buttons of the voice: Space and Escape in a terminal, the button
// in the status bar, the one that mutes a session in its row.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');

test('typing a space does not silence the voice; holding it to talk and Escape do', () => {
  const body = cut('public/terminal-manager.js', 'function setupTerminalKeyBindings(', '  terminal.attachCustomKeyEventHandler((e) => {');
  let silenced = 0;
  const typed = [];
  const ctx = load(body + '\n  return handleKey;\n}', { file: 'public/terminal-manager.js', globals: {
    isMac: false, isSessionNavKey: () => false, handleWindowShortcut: () => false, isWordJumpKey: () => false,
    modifiedEnterSequence: () => null, isLetterKey: () => false, handleQuickSwitchKey: () => false,
    shouldSendSpaceDirectly: (e) => e.key === ' ', window: { speech: { cancel: () => { silenced++; } } },
  } });
  const handleKey = ctx.setupTerminalKeyBindings({ hasSelection: () => false, input: (text) => typed.push(text) }, {});
  const press = (key, more) => handleKey({ key, type: 'keydown', preventDefault() {}, ...more });
  press(' ');
  assert.equal(silenced, 0, 'an alert of another session would never be heard by somebody who types');
  press(' ', { repeat: true });
  assert.equal(silenced, 1);
  press('Escape');
  assert.equal(silenced, 2);
  assert.deepEqual(typed, [' ', ' ']);
});

/** An element as far as these buttons need one. */
function element() {
  const el = {
    attributes: {}, children: [], className: '', listeners: {},
    setAttribute: (name, value) => { el.attributes[name] = String(value); },
    addEventListener: (type, run) => { el.listeners[type] = run; },
    replaceChildren: (...all) => { el.children = all; },
  };
  return el;
}

function statusBar(speech) {
  const place = element();
  const busy = new Map();
  const ctx = load(cut('public/app.js', "const speechEl = document.getElementById('status-bar-speech');", '// --- Terminal notifications (iTerm2 OSC 9'), {
    file: 'public/app.js',
    globals: {
      document: { getElementById: () => place, createElement: element }, sessionBusyState: busy, refreshSidebar() { ctx.refreshed = true; },
      window: { speech, tts: { isAvailable: () => true, loadVoices: async () => [] } },
    },
  });
  return { button: () => place.children[0], busy, ctx };
}

test('the voice button keeps the keyboard when it is pressed, and says whether it is on', () => {
  let on = false;
  const bar = statusBar({ onChanged() {}, isEnabled: () => on, setEnabled: (value) => { on = value; } });
  const button = bar.button();
  assert.equal(button.attributes['aria-pressed'], 'false');
  button.listeners.click();
  assert.equal(bar.button(), button, 'the same button, or the keyboard falls off it');
  assert.equal(bar.ctx.refreshed, undefined, 'a redrawn list gives the keyboard to the terminal');
  assert.deepEqual([button.textContent, button.attributes['aria-pressed']], ['Voice on', 'true']);
});

test('a voice that fails says so on its button, until it speaks again', () => {
  const speech = { isEnabled: () => true, setEnabled() {}, trouble: () => speech.failed, failed: null, onChanged: (draw) => { speech.changed = draw; } };
  const bar = statusBar(speech);
  assert.equal(bar.button().textContent, 'Voice on');
  speech.failed = 'audio-hardware';
  speech.changed('voice');
  assert.equal(bar.button().textContent, 'Voice fails');
  assert.match(bar.button().title, /audio-hardware/);
  speech.failed = null;
  speech.changed('voice');
  assert.equal(bar.button().textContent, 'Voice on');
});

test('a change in another window is drawn here: the switch on the button, a mute in the rows', () => {
  let on = false;
  let changed;
  const noted = [];
  const bar = statusBar({ isEnabled: () => on, onChanged: (draw) => { changed = draw; }, noteTurn: (id) => noted.push(id) });
  bar.busy.set('works', true).set('rests', false);
  on = true;
  changed('voice');
  assert.equal(bar.button().textContent, 'Voice on');
  assert.deepEqual(noted, ['works'], 'the reply of the turn that runs is read as well');
  assert.equal(bar.ctx.refreshed, undefined);
  changed('mutes');
  assert.equal(bar.ctx.refreshed, true);
});

test('a session is muted with the keyboard as well, and the button says which and whether', () => {
  let muted = false;
  const ctx = load(cut('public/sidebar.js', 'function drawMute(', 'function buildSessionItem('), { file: 'public/sidebar.js', globals: {
    window: { speech: { isMuted: () => muted } }, ICONS: { speakerOn: () => 'on', speakerMuted: () => 'off' },
    pressable: (el, { label }) => { el.tabIndex = 0; el.setAttribute('aria-label', label); return el; },
  } });
  const el = element();
  ctx.drawMute(el, 'id', 'Harbor');
  assert.deepEqual([el.tabIndex, el.attributes['aria-label'], el.attributes['aria-pressed']], [0, 'Mute Harbor', 'false']);
  muted = true;
  ctx.drawMute(el, 'id', 'Harbor');
  assert.deepEqual([el.attributes['aria-label'], el.attributes['aria-pressed'], el.className], ['Mute Harbor', 'true', 'session-mute muted']);
});

test('closing a session ends its reply; a move to another window does not', () => {
  const hushed = [];
  const ctx = load(cut('public/terminal-manager.js', 'function teardownSessionView(', '// Did the user end this session'), { file: 'public/terminal-manager.js', globals: {
    openSessions: new Map(['a', 'b'].map((id) => [id, { terminal: { dispose() {} }, element: { remove() {} } }])), terminalWriteBuffers: new Map(), gridCards: new Map(),
    webglPool: null, updateGridCount() {}, clearTimeout() {}, window: { api: { closeTerminal() {} }, speech: { hush: (id) => hushed.push(id) } },
  } });
  ctx.teardownSessionView('a', { notifyMain: true });
  ctx.teardownSessionView('b', { notifyMain: false });
  assert.deepEqual(hushed, ['a']);
});
