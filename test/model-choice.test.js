'use strict';
// The model and the effort of a session in the page (public/model-choice.js): the
// button, the menu, and what is said of a change. Main and the menu are fakes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element } = require('../test-support/fake-page');
const { messageCopyText } = require('../public/message-all-view');

const FILE = path.join(__dirname, '..', 'public', 'model-choice.js');
const USE = { model: 'claude-opus-5-5', set: '', effort: 'high', startedWith: { model: 'opus', effort: '' } };
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise(setImmediate); };

function boot() {
  const controls = new Element();
  controls.prepend = (el) => controls.appendChild(el);
  const h = { controls, reads: [], chosen: [], notes: [], alerts: [], canceled: [], menu: null, use: USE, typed: null, names: ['claude-opus-5-5', 'claude-haiku-4-5', 'claude-opus-5'], reply: { ok: true, id: 1 }, listeners: {} };
  h.signals = new Map([['a', { live: true, busy: false }], ['b', { live: true, busy: false }], ['t', { live: true, isTerminal: true }]]);
  h.document = {
    hidden: false, getElementById: (id) => (id === 'terminal-header-controls' ? controls : null),
    createElement: (tag) => { const el = new Element(tag); el.append = (...all) => all.forEach((one) => el.appendChild(one)); return el; },
    addEventListener: (type, fn) => { h.listeners[type] = fn; },
  };
  h.ctx = vm.createContext({
    console, document: h.document, sessionSignals: h.signals, messageAllList: [], messageCopyText,
    messageSessionName: (id) => ({ name: `Session ${id}` }),
    showContextMenu: (items) => { h.menu = items; }, showCopyNote: (text) => h.notes.push(text),
    showPromptDialog: async () => h.typed, alertDialog: async (text) => { h.alerts.push(text); },
    window: {
      ModelWords: require('../public/model-words'),
      api: {
        onSessionModelChanged: (fn) => { h.changedByHand = fn; },
        sessionModelUse: async (id) => { h.reads.push(id); return h.use; },
        sessionModelNames: async () => h.names,
        sessionModelChoose: async (choice, ids) => { h.chosen.push([choice.what, choice.value, ...ids]); return h.reply; },
        messageAllCancel: (...args) => h.canceled.push(args),
      },
    },
  });
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), h.ctx, { filename: FILE });
  h.choice = h.ctx.window.ModelChoice;
  h.show = async (id) => { h.choice.showInHeader(id); await settle(); };
  h.button = () => controls.children[0];
  h.item = (label) => h.menu.flatMap((one) => [one, ...(one.submenu || [])]).find((one) => one.label === label);
  h.list = (copy, choice = { what: 'model', value: 'haiku' }) => {
    h.ctx.messageAllList = [{ id: 1, choice, copies: [{ copyId: 9, sessionId: 'a', reason: null, ...copy }] }];
    h.choice.listChanged();
  };
  return h;
}

test('the button says what is in use, and nothing for a plain terminal or no session', async () => {
  const h = boot();
  await h.show('a');
  assert.equal(h.button().textContent, 'Opus 5.5 \u00b7 High');
  assert.match(h.button().attributes['aria-label'], /Model and effort of this session: Opus 5\.5/);
  await h.show('t');
  assert.equal(h.button().hidden, true);
  h.use = { ...USE, effort: '', set: 'Sonnet 5.6' };
  await h.show('b');
  assert.deepEqual([h.button().hidden, h.button().textContent], [false, 'Sonnet 5.6']);
  await h.show(null);
  assert.equal(h.button().hidden, true);
});

test('it is read when the session comes on screen and when its turn begins or ends, not at every draw', async () => {
  const h = boot();
  for (let i = 0; i < 5; i++) await h.show('a');
  assert.equal(h.reads.length, 1);
  h.signals.set('a', { live: true, busy: true });
  await h.show('a');
  await h.show('a');
  assert.equal(h.reads.length, 2);
});

test('nothing is read in a hidden window, and it is when the window is seen again', async () => {
  const h = boot();
  h.document.hidden = true;
  await h.show('a');
  assert.equal(h.reads.length, 0);
  h.document.hidden = false;
  h.listeners.visibilitychange();
  await settle();
  assert.deepEqual([h.reads.length, h.button().textContent], [1, 'Opus 5.5 \u00b7 High']);
});

test('an answer for the session before is not shown at the next one', async () => {
  const h = boot();
  const late = [];
  h.ctx.window.api.sessionModelUse = (id) => new Promise((done) => late.push([id, done]));
  h.choice.showInHeader('a');
  h.choice.showInHeader('b');
  late[1][1]({ ...USE, model: 'claude-haiku-4-5' });
  await settle();
  late[0][1](USE);
  await settle();
  assert.equal(h.button().textContent, 'Haiku 4.5 \u00b7 High');
});

test('the menu marks what is in use and what it was started with, and sends the choice', async () => {
  const h = boot();
  await h.choice.open('a', {});
  assert.equal(h.item('Opus 5.5').hint, 'in use \u00b7 started with \u00b7 for hard work');
  assert.deepEqual([h.item('Opus 5.5').checked, h.item('Haiku 4.5').checked, h.item('Opus 5').checked], [true, false, false]);
  assert.equal(h.item('High').hint, 'in use');
  assert.equal(h.item('Low').checked, false);
  h.item('Haiku 4.5').onClick();
  h.item('Opus 5').onClick();
  await settle();
  assert.deepEqual(h.chosen, [['model', 'haiku', 'a'], ['model', 'claude-opus-5', 'a']], 'the newest by its short name, which stays right');
  h.use = null;
  h.menu = null;
  await h.choice.open('a', {});
  assert.equal(h.menu, null);
  assert.match(h.notes.at(-1), /does not run/);
});

test('a version that /model named is marked, an older one too; without known versions the short names stand', async () => {
  const h = boot();
  h.use = { ...USE, set: 'Opus 5' };
  await h.choice.open('a', {});
  assert.equal(h.menu.flatMap((one) => [one, ...(one.submenu || [])]).filter((one) => one.checked).map((one) => one.label).join(), 'Opus 5,High');
  h.names = [];
  h.use = { ...USE, model: '', effort: '' };
  await h.choice.open('a', {});
  assert.equal(h.menu.slice(1, 6).map((one) => one.label).join(), 'Fable,Opus,Sonnet,Haiku,Default');
});

test('another name is looked at before it is sent', async () => {
  const h = boot();
  await h.choice.open('a', {});
  for (const typed of ['two words', null, 'my-model.1']) { h.typed = typed; h.item('Another\u2026').onClick(); await settle(); }
  assert.equal(h.alerts.length, 1);
  assert.deepEqual(h.chosen, [['model', 'my-model.1', 'a']]);
});

test('a change that waits is in the button and the menu, and is taken back there', async () => {
  const h = boot();
  await h.show('a');
  h.list({ state: 'waiting', reason: 'turn' });
  assert.equal(h.button().textContent, 'Opus 5.5 \u00b7 High \u2192 Haiku 4.5');
  assert.match(h.button().title, /until its turn has ended/);
  await h.choice.open('a', {});
  h.item('Take back: Haiku 4.5').onClick();
  assert.deepEqual(h.canceled, [[1, 9]]);
  h.list({ state: 'canceled' });
  await settle();
  assert.equal(h.button().textContent, 'Opus 5.5 \u00b7 High');
});

test('how it ended is said once, only in the window it was chosen in, and it is read again', async () => {
  const end = async (copy, here = true) => {
    const h = boot();
    await h.show('a');
    if (here) { await h.choice.open('a', {}); h.item('Haiku 4.5').onClick(); await settle(); }
    const before = h.reads.length;
    h.list({ state: 'sent' });
    assert.equal(h.notes.length, 0, 'the answer is not known yet');
    h.list(copy);
    h.list(copy);
    await settle();
    assert.equal(h.reads.length, before + 1);
    return h.notes;
  };
  assert.deepEqual(await end({ state: 'sent', took: true, said: 'x' }), ['Haiku 4.5 is set in \u201cSession a\u201d.']);
  assert.match((await end({ state: 'sent', took: false, said: 'Model not found' }))[0], /Not changed: Model not found/);
  assert.match((await end({ state: 'sent', took: null, said: '' }))[0], /did not confirm/);
  assert.match((await end({ state: 'dropped', reason: 'asks' }))[0], /answer in the session/);
  assert.deepEqual(await end({ state: 'sent', took: true, said: 'x' }, false), []);
});

test('the choice for several sessions needs a session and a choice', () => {
  const h = boot();
  const sent = [];
  const { el, update } = h.choice.buildPicker((choice) => sent.push([choice.what, choice.value]));
  const [list, go] = el.children;
  list.value = '';
  update(3);
  assert.deepEqual([go.hidden, go.textContent], [true, 'Change it in 3 sessions']);
  list.value = 'effort high';
  list.emit('change');
  assert.deepEqual([go.hidden, go.disabled], [false, false]);
  go.click();
  assert.deepEqual(sent, [['effort', 'high']]);
  update(0);
  assert.equal(go.disabled, true);
});

test('a model in use whose name cannot be typed is said, and not offered', async () => {
  const h = boot();
  h.use = { ...USE, model: 'anthropic/claude-opus-5:0' };
  await h.show('a');
  assert.match(h.button().textContent, /^anthropic\/claude-opus-5:0/);
  await h.choice.open('a', {});
  assert.equal(h.item('anthropic/claude-opus-5:0'), undefined);
});

test('a change made by hand is read again, for the session on screen only', async () => {
  const h = boot();
  await h.show('a');
  h.use = { ...USE, set: 'Haiku 5.5' };
  h.changedByHand('b');
  await settle();
  assert.equal(h.reads.length, 1);
  h.changedByHand('a');
  await settle();
  assert.equal(h.button().textContent, 'Haiku 5.5 \u00b7 High');
});

test('a copy whose end was seen is forgotten when the list has let go of it: the window stays open for days', async () => {
  const h = boot();
  await h.show('a');
  h.list({ state: 'sent', took: true, said: 'x' });
  await settle();
  const { length } = h.reads;
  h.list({ state: 'sent', took: true, said: 'x' });
  await settle();
  assert.equal(h.reads.length, length, 'its end is seen once');
  h.ctx.messageAllList = [];
  h.choice.listChanged();
  h.list({ state: 'sent', took: true, said: 'x' });
  await settle();
  assert.equal(h.reads.length, length + 1, 'nothing was kept of it');
});
