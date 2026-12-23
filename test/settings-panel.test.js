'use strict';
// What the Settings page writes and what it refuses: the real
// public/settings-panel.js against a small page made from its own HTML, and a
// store that merges as db.js mergeSetting does.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { ROOT } = require('../test-support/source-cut');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const DEFAULTS = {
  permissionMode: null, dangerouslySkipPermissions: false, worktree: false, worktreeName: '', chrome: false, preLaunchCmd: '', addDirs: '',
  visibleSessionCount: 10, terminalTheme: 'neutral', terminalFontFamily: '', terminalFontSize: 12, terminalLineHeight: 1, uiScale: 1, projectBaseDir: '',
  mcpEmulation: false, shellProfile: 'auto', restoreOnStartup: 'ask', speakReplies: 'focused', speakAlerts: true, speechVoice: '', speechRate: 1, speechWindowSec: 30,
};

function control(attrs, value) {
  const listeners = {};
  return {
    attrs, value, type: /type="(\w+)"/.exec(attrs)?.[1], placeholder: /placeholder="([^"]*)"/.exec(attrs)?.[1], checked: / checked/.test(attrs), disabled: / disabled/.test(attrs), style: {}, dataset: {}, textContent: '', isConnected: true, validity: {},
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }, fire: (type) => Promise.all((listeners[type] || []).map((fn) => fn())), remove() {}, insertBefore() {},
  };
}

/** The controls in the HTML by id, with the values a browser would show, and the "Use global default" boxes. */
function parse(html) {
  const byId = new Map();
  for (const [, attrs] of html.matchAll(/<(?:input|button|span|div)\b([^>]*\bid="[^"]+"[^>]*)>/g)) {
    byId.set(/\bid="([^"]+)"/.exec(attrs)[1], control(attrs, /value="([^"]*)"/.exec(attrs)?.[1] ?? ''));
  }
  for (const [, attrs, inner] of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
    const options = [...inner.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
    byId.set(/\bid="([^"]+)"/.exec(attrs)[1], control(attrs, (options.find((o) => /selected/.test(o[2])) || options[0])?.[1] ?? ''));
  }
  const boxes = [...html.matchAll(/<input type="checkbox" data-field="(\w+)"([^>]*)>/g)].map(([, field, attrs]) => {
    const box = control(attrs, '');
    box.dataset.field = field;
    return box;
  });
  return { byId, boxes };
}

/** `store`: key -> settings, shared by every page opened on it. */
async function openPanel(store, { project = null, voices = [], api = {}, turn = null } = {}) {
  const patches = [];
  const notes = [];
  const body = {
    set innerHTML(html) { this.html = html; Object.assign(this, parse(html)); }, get innerHTML() { return this.html; },
    querySelector(selector) {
      const box = /data-field="(\w+)"/.exec(selector);
      return (box ? this.boxes.find((b) => b.dataset.field === box[1]) : this.byId.get(selector.slice(1))) || null;
    },
    querySelectorAll() { return this.boxes; }, contains: () => true, focus() {},
  };
  const elements = { 'settings-viewer-body': body };
  const timers = [];
  const window = {
    tts: { loadVoices: async () => voices.map((name) => ({ name })) },
    api: {
      getSetting: async (key) => (store[key] ? structuredClone(store[key]) : null),
      getSettingDefaults: async () => ({ ...DEFAULTS }), getShellProfiles: async () => [], getAppVersion: async () => '0', notifyAllowed: async () => true, everywhereKey: async () => ({ key: '', held: false }), onUpdaterEvent() {},
      mergeSetting: async (key, patch, unset = []) => {
        patches.push({ ...patch });
        store[key] = JSON.parse(JSON.stringify({ ...store[key], ...patch }));
        for (const name of unset) delete store[key][name];
        return { ok: true, value: store[key] };
      },
      ...api,
    },
  };
  const context = vm.createContext({
    ...require('../public/plain-words'), ...(turn && { takeViewTurn: turn }), window, console, setTimeout: (fn) => timers.push(fn), sessionStorage: { getItem: () => null }, nameFields() {}, escapeHtml: (s) => String(s ?? ''), shortProjectPath: String,
    document: { getElementById: (id) => (elements[id] ||= { style: { display: '' }, contains: () => true }), createElement: () => control('', '') },
    isMac: false, restoreFocusAfterAppDialog() {}, PERMISSION_MODES: [{ value: null }, { value: 'plan', label: 'Plan' }],
    TERMINAL_THEMES: { switchboard: { label: 'A' }, neutral: { label: 'B' } },
    showStatusNote: (note) => notes.push(note.text),
    parseLimitK: require('../public/ctx-handoff').parseLimitK,
  });
  for (const file of ['public/view-return.js', 'public/notify-settings.js', 'public/from-anywhere.js', 'public/settings-panel.js']) vm.runInContext(read(file), context, { filename: file });
  // The page parts are not here: what the form tells them is kept.
  let marks = [];
  let leave = null;
  let isEdited = null;
  const asked = [];
  const wrong = [];
  window.SettingsSay = { show() {}, wrong: (at, text) => wrong.push([[...body.byId].find(([, one]) => one === at)?.[0], text]) };
  window.SettingsMarks = { attach: (_form, list) => { marks = list; return { update() {} }; } };
  window.SettingsFind = { attach: (told) => { ({ leave, isEdited } = told); }, clear() {} };
  context.confirmDialog = async (text) => { asked.push(text); return false; };
  await window.openSettingsViewer(project ? 'project' : 'global', project);
  const el = (id) => body.byId?.get(id);
  return {
    el, patches, notes, wrong, box: (field) => body.boxes.find((b) => b.dataset.field === field),
    set: (id, value) => { el(id)[typeof value === 'boolean' ? 'checked' : 'value'] = value; },
    mark: (id) => marks.find((one) => one.id === id), marks: () => marks, leave: () => leave(), isEdited: () => isEdited(), body, asked,
    isShown: () => elements['settings-viewer'].style.display !== 'none',
    save: () => el('sv-save-btn').fire('click'), saved: () => /Saved/.test(el('sv-save-btn').textContent), error: () => el('sv-save-error')?.textContent || '',
  };
}

test('a project setting goes back to the global one', async () => {
  const store = { global: { worktree: false }, 'project:/p': { worktree: true, permissionMode: null, dangerouslySkipPermissions: true, chrome: true } };
  const p = await openPanel(store, { project: '/p' });
  assert.equal(p.box('worktree').checked, false);
  p.box('worktree').checked = true;
  p.box('permissionMode').checked = true;
  await p.save();
  assert.deepEqual(store['project:/p'], { chrome: true });
});

test('a project that asks for no permission mode keeps that choice over the global one', async () => {
  const store = { global: { permissionMode: 'plan' } };
  const first = await openPanel(store, { project: '/p' });
  first.box('permissionMode').checked = false;
  first.set('sv-perm-mode', '');
  await first.save();
  assert.deepEqual(store['project:/p'], { dangerouslySkipPermissions: false, permissionMode: null });
  const again = await openPanel(store, { project: '/p' });
  assert.equal(again.box('permissionMode').checked, false, 'it is not the global default');
  assert.equal(again.el('sv-perm-mode').value, '');
  await again.save();
  assert.equal(store['project:/p'].permissionMode, null);
});

test('Save writes what was edited here, and nothing else', async () => {
  const store = { global: { speechVoice: 'Zira', shellProfile: 'gone', terminalTheme: 'switchboard', uiScale: 1.25, speakAlerts: true } };
  const p = await openPanel(store); // no voices yet, and a shell that is no longer installed
  assert.equal(p.el('sv-speech-voice').value, '');
  store.global = { ...store.global, terminalTheme: 'neutral', speakAlerts: false }; // another window saves meanwhile
  p.set('sv-project-base', '/work');
  await p.save();
  assert.deepEqual(p.patches, [{ projectBaseDir: '/work' }]);
  assert.deepEqual(store.global, { speechVoice: 'Zira', shellProfile: 'gone', terminalTheme: 'neutral', uiScale: 1.25, speakAlerts: false, projectBaseDir: '/work' });

  const untouched = await openPanel(store);
  await untouched.save();
  assert.equal(untouched.saved(), true);
  assert.deepEqual(untouched.patches.filter((patch) => Object.keys(patch).length), []);
});

test('a number out of range is refused in words and nothing is saved; an empty one is the default', async () => {
  for (const [id, value, says] of [
    ['sv-visible-count', '-5', 'Sessions shown for each folder must be a whole number from 1 to 100.'],
    ['sv-max-age', '1.5', 'Days a session is shown must be a whole number from 1 to 365.'],
    ['sv-terminal-font-size', '99', 'Terminal font size must be a whole number from 8 to 32.'],
    ['sv-terminal-line-height', '2', 'Terminal line height must be a number from 1 to 1.6.'],
    ['sv-keep-copies', '0.4', 'Space for copies of sessions must be a number from 0.5 to 50, or 0 for none.'],
    ['sv-reading-size', '20', 'Text size in files and messages must be a whole number from 60 to 250.'],
    ['sv-speech-rate', '9', 'Speech speed must be a number from 0.5 to 3.'],
    ['sv-speech-window', '1', 'Longest spoken reply must be a whole number from 5 to 300.'],
  ]) {
    const store = { global: { visibleSessionCount: 7, sessionMaxAgeDays: 7, terminalFontSize: 14, terminalLineHeight: 1.2, speechRate: 2, speechWindowSec: 60, keepCopiesGb: 5 } };
    const p = await openPanel(store);
    p.set(id, value);
    p.set('sv-project-base', '/work');
    await p.save();
    assert.equal(p.error(), says);
    assert.deepEqual(p.wrong, [[id, says]], 'at the setting too, wherever the page stands');
    assert.equal(p.saved(), false);
    assert.deepEqual(p.patches, []);
    p.set(id, '');
    await p.save();
    assert.equal(p.error(), '');
    const [key, wanted] = { 'sv-visible-count': ['visibleSessionCount', 10], 'sv-max-age': ['sessionMaxAgeDays', 3], 'sv-terminal-font-size': ['terminalFontSize', 12], 'sv-terminal-line-height': ['terminalLineHeight', 1], 'sv-reading-size': ['readingSize', 100],
      'sv-keep-copies': ['keepCopiesGb', 2], 'sv-speech-rate': ['speechRate', 1], 'sv-speech-window': ['speechWindowSec', 30] }[id];
    assert.deepEqual(p.patches, [{ [key]: wanted, projectBaseDir: '/work' }]);
  }
  const typo = await openPanel({});
  typo.set('sv-speech-rate', '');
  typo.el('sv-speech-rate').validity.badInput = true; // "1e": the browser gives no value for it
  await typo.save();
  assert.match(typo.error(), /Speech speed/);
});

test('the page closes after Save, so the status bar says that it was done, and what counts only from now on', async () => {
  const said = async (options, ...sets) => {
    const p = await openPanel({}, options);
    for (const [id, value] of sets) p.set(id, value);
    await p.save();
    return p.notes;
  };
  const later = 'Settings saved. What is new for Claude or the shell counts for sessions started from now on.';
  assert.deepEqual(await said({}), [], 'nothing was changed');
  assert.deepEqual(await said({}, ['sv-project-base', '/work']), ['Settings saved.']);
  assert.deepEqual(await said({}, ['sv-mcp-emulation', true]), [later]);
  assert.deepEqual(await said({}, ['sv-perm-mode', 'plan']), [later]);
  const p = await openPanel({ 'project:/p': { chrome: true } }, { project: '/p' });
  p.box('chrome').checked = true;
  await p.save();
  assert.deepEqual(p.notes, [later], 'the value of the folder was taken away');
});

test('a save that fails says so and leaves the page open', async () => {
  for (const mergeSetting of [async () => { throw new Error('disk full'); }, async () => ({ ok: false, error: 'disk full' })]) {
    const p = await openPanel({}, { api: { mergeSetting } });
    p.set('sv-chrome', true);
    await p.save();
    assert.equal(p.error(), 'Not saved. What you changed is still here. disk full');
    assert.equal(p.saved(), false);
  }
});

test('Save takes the handoff limits along when they were edited, and stays open when they are refused', async () => {
  const reply = (own) => ({ ok: true, own, effective: { limit: 400000, rearm: 150000 }, defaults: { limit: 400000, rearm: 150000 }, code: null });
  const written = [];
  const api = {
    readCtxLimits: async () => reply({ limit: 500000, rearm: null }),
    writeCtxLimits: async (...args) => { written.push(args); return args[1] > 950000 ? { ok: false, error: 'Too much.' } : reply({ limit: args[1], rearm: args[2] }); },
  };
  const p = await openPanel({}, { project: '/p', api });
  await p.save();
  assert.deepEqual(written, [], 'not edited, not written');
  p.set('sv-ctx-limit', '2000');
  await p.save();
  assert.equal(p.el('sv-ctx-limits-note').textContent, 'Not saved. Too much.');
  assert.equal(p.error(), 'The handoff limits were not saved, see above.');
  p.set('sv-ctx-limit', '1e');
  p.el('sv-ctx-limit').validity.badInput = true;
  await p.save();
  assert.deepEqual(p.wrong, [['sv-ctx-limit', 'The handoff limit is not a number of K tokens.']]);
  p.el('sv-ctx-limit').validity.badInput = false;
  p.set('sv-ctx-limit', '600');
  await p.save();
  assert.deepEqual(written.at(-1), ['/p', 600000, null]);
  assert.deepEqual(p.notes, ['Settings saved.']);
  assert.equal(p.saved(), true);
});

test('a setting that differs from its default says so, and put back its key is taken out', async () => {
  const store = { global: { terminalFontSize: 15, speechVoice: 'Zira', worktree: false, dangerouslySkipPermissions: true, permissionMode: null, chrome: true } };
  const unsets = [];
  const p = await openPanel(store, { api: { mergeSetting: async (_key, patch, unset) => { unsets.push([patch, [...unset].sort()]); return { ok: true }; } } });
  const changed = () => [...p.marks()].filter((one) => one.say()).map((one) => one.id).sort();
  assert.deepEqual(changed(), ['sv-chrome', 'sv-perm-mode', 'sv-speech-voice', 'sv-terminal-font-size'], 'Zira too, which the list does not have');
  assert.equal(p.mark('sv-terminal-font-size').say(), 'Changed. Default: 12');
  assert.equal(p.mark('sv-chrome').say(), 'Changed. Default: Off');
  for (const id of ['sv-terminal-font-size', 'sv-speech-voice', 'sv-perm-mode', 'sv-chrome']) p.mark(id).reset();
  assert.deepEqual(changed(), []);
  assert.equal(p.el('sv-terminal-font-size').value, '12');
  // Another choice after that is a value like any other.
  p.set('sv-chrome', true);
  p.el('sv-chrome').fire('change');
  await p.save();
  assert.equal(p.error(), '');
  assert.deepEqual(JSON.parse(JSON.stringify(unsets)), [[{}, ['dangerouslySkipPermissions', 'permissionMode', 'speechVoice', 'terminalFontSize']]]);
});

test('typed and put back before it was ever saved: nothing is written', async () => {
  const p = await openPanel({});
  p.set('sv-visible-count', '4');
  assert.equal(p.mark('sv-visible-count').say(), 'Changed. Default: 10');
  p.mark('sv-visible-count').reset();
  p.set('sv-max-age', '');
  assert.equal(p.mark('sv-max-age').say(), '', 'empty is the default');
  p.set('sv-max-age', '3');
  await p.save();
  assert.deepEqual(p.patches, [{}]);
});

test('in a project it says what does not come from the global settings, and a ticked box shows their value', async () => {
  const store = { global: { preLaunchCmd: 'aws' }, 'project:/p': { preLaunchCmd: 'own', chrome: true } };
  const p = await openPanel(store, { project: '/p' });
  assert.equal(p.mark('sv-pre-launch').say(), 'Set for this folder. Global: aws');
  assert.equal(p.mark('sv-chrome').say(), 'Set for this folder. Global: Off');
  assert.equal(p.mark('sv-worktree').say(), '', 'the ticked box says it');
  const box = p.box('preLaunchCmd');
  box.checked = true;
  box.fire('change');
  assert.deepEqual([p.el('sv-pre-launch').value, p.el('sv-pre-launch').disabled, p.mark('sv-pre-launch').say()], ['aws', true, '']);
  box.checked = false;
  box.fire('change');
  assert.deepEqual([p.el('sv-pre-launch').value, p.el('sv-pre-launch').disabled], ['own', false]);
  await p.save();
  assert.deepEqual(p.patches, [{}], 'as it was');
});

test('Escape closes an untouched form, and asks before it throws away what was typed', async () => {
  const p = await openPanel({});
  p.set('sv-chrome', true);
  await p.leave();
  assert.equal(p.asked.length, 1);
  assert.equal(p.isShown(), true);
  p.set('sv-chrome', false);
  await p.leave();
  assert.equal(p.asked.length, 1);
  assert.equal(p.isShown(), false);
});

test('settings that come after the user has gone on stay behind', async () => {
  let wanted = true;
  const p = await openPanel({}, { turn: () => () => wanted });
  assert.ok(p.el('sv-save-btn'), 'drawn while they are wanted');
  wanted = false;
  const late = await openPanel({}, { turn: () => () => wanted });
  assert.equal(late.el('sv-save-btn'), undefined, 'nothing is drawn');
});

test('the form knows whether something was typed, and says no once another one is on the page', async () => {
  const p = await openPanel({ global: {} });
  assert.equal(p.isEdited(), false);
  p.set('sv-project-base', '/work');
  assert.equal(p.isEdited(), true);
  p.body.byId.clear(); // the next form is written, and has other fields
  assert.equal(p.isEdited(), false);
});
