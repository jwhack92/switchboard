'use strict';
// What the Settings page writes, when, and what it refuses: the real page and its saving
// (public/settings-panel.js, settings-save.js, settings-rows.js) against a small page made
// from its own HTML, and a store that merges as db.js mergeSetting does.

const test = require('node:test');
require('../test-support/quick-timers').restingHere(1000); // for an answer that has come
const assert = require('node:assert/strict');
const vm = require('vm');

const { runSettings } = require('../test-support/settings-files');

const DEFAULTS = {
  permissionMode: null, dangerouslySkipPermissions: false, worktree: false, worktreeName: '', chrome: false, preLaunchCmd: '', addDirs: '',
  visibleSessionCount: 10, terminalTheme: 'neutral', terminalFontFamily: '', terminalFontSize: 12, terminalLineHeight: 1, readingSize: 100, keepCopiesGb: 2, sessionMaxAgeDays: 3, uiScale: 1, projectBaseDir: '',
  mcpEmulation: false, shellProfile: 'auto', restoreOnStartup: 'ask', speakReplies: 'focused', speakAlerts: true, speechVoice: '', speechRate: 1, speechWindowSec: 30, updateAtStart: true,
};

function control(attrs, value) {
  const listeners = {};
  return {
    attrs, value, type: /type="(\w+)"/.exec(attrs)?.[1], placeholder: /placeholder="([^"]*)"/.exec(attrs)?.[1], checked: / checked/.test(attrs), disabled: / disabled/.test(attrs), style: {}, dataset: {}, textContent: '', isConnected: true, validity: {},
    addEventListener: (type, fn) => { (listeners[type] ||= []).push(fn); }, fire: (type, e = {}) => Promise.all((listeners[type] || []).map((fn) => fn(e))), getBoundingClientRect: () => ({ top: 0 }),
  };
}

/** The controls in the HTML by id, with the values a browser would show. */
function parse(html) {
  const byId = new Map();
  for (const [, attrs] of html.matchAll(/<(?:input|button|span|div)\b([^>]*\bid="[^"]+"[^>]*)>/g)) {
    byId.set(/\bid="([^"]+)"/.exec(attrs)[1], control(attrs, /value="([^"]*)"/.exec(attrs)?.[1] ?? ''));
  }
  for (const [, attrs, inner] of html.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/g)) {
    const options = [...inner.matchAll(/<option value="([^"]*)"([^>]*)>/g)];
    byId.set(/\bid="([^"]+)"/.exec(attrs)[1], control(attrs, (options.find((o) => /selected/.test(o[2])) || options[0])?.[1] ?? ''));
  }
  return { byId };
}

const settle = () => new Promise((resolve) => { setImmediate(resolve); });

/** `store`: key -> settings, shared by every page opened on it. `session`: the sessionStorage, which outlives a reload. */
async function openPanel(store, { project = null, voices = [], api = {}, turn = null, session = new Map(), yes = false, scratch = false, source = false } = {}) {
  const patches = [];
  const notes = [];
  const body = {
    set innerHTML(html) { this.html = html; Object.assign(this, parse(html)); }, get innerHTML() { return this.html; },
    querySelector(selector) { return this.byId.get(selector.slice(1)) || null; }, querySelectorAll: () => [], contains: () => true, focus() {},
  };
  const elements = { 'settings-viewer-body': body };
  let heard = null;
  let heardFolder = null;
  const window = {
    tts: { loadVoices: async () => voices.map((name) => ({ name })) },
    OwnUse: require('../public/own-use'),
    SessionKeep: { sizeText: (bytes) => `${bytes / 1e9} GB`, showOverview() {} },
    api: {
      getSetting: async (key) => (store[key] ? structuredClone(store[key]) : null),
      getSettingDefaults: async () => ({ ...DEFAULTS }), getShellProfiles: async () => [], getAppVersion: async () => '0', onUpdaterEvent() {}, onSettingsChanged: (fn) => { heard = fn; }, onFolderSettingsChanged: (fn) => { heardFolder = fn; },
      mergeSetting: async (key, patch, unset = []) => {
        patches.push([JSON.parse(JSON.stringify(patch)), [...unset]]);
        store[key] = JSON.parse(JSON.stringify({ ...store[key], ...patch }));
        for (const name of unset) delete store[key][name];
        return { ok: true, value: store[key] };
      },
      ...api,
    },
  };
  const asked = [];
  const context = vm.createContext({
    ...require('../public/plain-words'), ...require('../test-support/no-notify-settings'), ...(turn && { takeViewTurn: turn }), window, console,
    sessionStorage: { getItem: (key) => session.get(key) ?? null, setItem: (key, value) => session.set(key, value), removeItem: (key) => session.delete(key) },
    nameFields() {}, escapeHtml: (s) => String(s ?? ''), shortProjectPath: String, devicePixelRatio: 1,
    setTimeout, document: { hasFocus: () => true, activeElement: null, getElementById: (id) => (elements[id] ||= { style: { display: '' }, contains: () => true, textContent: '' }) },
    restoreFocusAfterAppDialog() {}, PERMISSION_MODES: [{ value: null, label: 'Default' }, { value: 'plan', label: 'Plan' }],
    TERMINAL_THEMES: { switchboard: { label: 'A' }, neutral: { label: 'B' } },
    isScratchFolder: () => scratch, showStatusNote: (note) => notes.push(note.text),
    confirmDialog: async (text) => { asked.push(text); return yes; },
  });
  // The page parts are not here: what the form tells them is kept.
  let marks = [];
  let told = {};
  const wrong = [];
  const shown = [];
  window.SettingsSay = { show() {}, told() {}, wrong: (at, text) => wrong.push([[...body.byId].find(([, one]) => one === at)?.[0], text]) };
  window.SettingsMarks = { attach: (_form, list) => { marks = list; return { update() {} }; } };
  window.SettingsFind = { attach: (given) => { told = given; }, reveal: (id) => shown.push(id) };
  runSettings(context, { before: ['view-return.js'] });
  window.SettingsList.updatesAtStart = source;
  await window.openSettingsViewer(project ? 'project' : 'global', project);
  await settle();
  const el = (id) => body.byId?.get(id);
  return {
    el, patches, notes, wrong, body, asked, shown, window, session,
    /** As the user does it: typed or chosen, and the field left or Enter pressed. */
    async set(id, value) { this.type(id, value); el(id).fire('change'); await settle(); },
    type(id, value) { el(id)[typeof value === 'boolean' ? 'checked' : 'value'] = value; el(id).fire('input'); },
    async leaveField(id) { el(id).fire('focusout'); await settle(); },
    mark: (id) => marks.find((one) => one.id === id), marks: () => marks,
    leave: async () => { await told.leave(); }, isEdited: () => told.isEdited(),
    isShown: () => elements['settings-viewer'].style.display !== 'none',
    said: () => elements['settings-said'].textContent, canUndo: () => elements['settings-undo'].style.visibility === 'visible',
    undo: async () => { elements['settings-undo'].onclick(); await settle(); },
    hear: (patch) => heard(patch), hearFolder: (...args) => heardFolder(...args), document: context.document,
  };
}

test('a switch is saved when it is turned, alone, and nothing is written by opening or closing', async () => {
  const store = { global: { speechVoice: 'Zira', shellProfile: 'gone', terminalTheme: 'switchboard', uiScale: 1.25, speakAlerts: true } };
  const p = await openPanel(store); // no voices, and a shell that is no longer installed
  assert.deepEqual([p.el('sv-speech-voice').value, p.el('sv-shell-profile').value, p.el('sv-ui-scale').value], ['Zira', 'gone', '1.25'], 'shown all the same');
  store.global = { ...store.global, terminalTheme: 'neutral', speakAlerts: false }; // another window saves meanwhile
  await p.set('sv-chrome', true);
  assert.deepEqual(p.patches, [[{ chrome: true }, []]]);
  assert.deepEqual(store.global, { speechVoice: 'Zira', shellProfile: 'gone', terminalTheme: 'neutral', uiScale: 1.25, speakAlerts: false, chrome: true });
  assert.equal(p.said(), 'Saved');
  await p.leave();
  assert.equal(p.isShown(), false);
  assert.equal(p.patches.length, 1);
});

test('"Not saved" goes when the number is right again, also when it is the one from before', async () => {
  const p = await openPanel({});
  await p.set('sv-visible-count', '0');
  assert.equal(p.said(), 'Not saved');
  await p.set('sv-visible-count', '10');
  assert.deepEqual([p.said(), p.patches], ['', []]);
});

test('typed text is saved when the field is left, with "change" or without, and when the page closes', async () => {
  const p = await openPanel({});
  p.type('sv-project-base', '/work');
  assert.deepEqual(p.patches, [], 'not at every letter');
  await p.leaveField('sv-project-base');
  assert.deepEqual(p.patches, [[{ projectBaseDir: '/work' }, []]]);
  p.el('sv-project-base').fire('change');
  await settle();
  assert.equal(p.patches.length, 1, 'once');
  p.type('sv-add-dirs', '/lib');
  await p.leave(); // Escape
  assert.deepEqual(p.patches.at(-1), [{ addDirs: '/lib' }, []]);
  assert.deepEqual([p.isShown(), p.asked], [false, []], 'and nothing was asked');
  const other = await openPanel({});
  other.type('sv-add-dirs', '/lib');
  other.window.closeSettingsViewer();
  assert.deepEqual(other.patches, [[{ addDirs: '/lib' }, []]], 'sent before the page goes');
});

test('a number out of range is refused in words at its field, and kept there; an empty one is the default', async () => {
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
    const store = { global: { visibleSessionCount: 7, sessionMaxAgeDays: 7, terminalFontSize: 14, terminalLineHeight: 1.2, speechRate: 2, speechWindowSec: 60, keepCopiesGb: 1, readingSize: 120 } };
    const p = await openPanel(store);
    await p.set(id, value);
    assert.deepEqual(p.wrong, [[id, says]]);
    assert.deepEqual([p.patches, p.el(id).value, p.said()], [[], value, 'Not saved']);
    await p.set(id, '');
    assert.equal(p.patches.length, 1);
    assert.deepEqual(p.patches[0][0], {}, 'the key goes out, and follows the default');
    assert.equal(p.patches[0][1].length, 1);
    assert.equal(p.el(id).value, String(DEFAULTS[p.patches[0][1][0]]), 'and the default stands in the field');
    assert.deepEqual(p.wrong.at(-1), [id, '']);
  }
  const plain = await openPanel({}); // nothing to write: it was the default before
  await plain.set('sv-terminal-font-size', '99');
  await plain.set('sv-max-age', '900');
  await plain.set('sv-terminal-font-size', '');
  assert.equal(plain.said(), 'Not saved', 'one is wrong still');
  await plain.set('sv-max-age', '');
  assert.deepEqual([plain.patches, plain.said()], [[], ''], 'and nothing says "Not saved" when all of it is right');
  const typo = await openPanel({});
  typo.el('sv-speech-rate').validity.badInput = true; // "1e": the browser gives no value for it
  await typo.set('sv-speech-rate', '');
  assert.match(typo.wrong[0][1], /Speech speed/);
});

test('Escape shows once what cannot be saved, the next one closes, and it is there again, also after a reload', async () => {
  const session = new Map();
  const p = await openPanel({}, { session });
  p.type('sv-terminal-font-size', '99');
  await p.leave();
  assert.equal(p.isShown(), true);
  assert.deepEqual(p.shown, ['sv-terminal-font-size']);
  await p.leave();
  assert.equal(p.isShown(), false);
  const again = await openPanel({}, { session });
  assert.equal(again.el('sv-terminal-font-size').value, '99');
  assert.match(again.wrong[0][1], /from 8 to 32/);
  await again.set('sv-terminal-font-size', '14');
  assert.equal(session.size, 0);
  assert.equal((await openPanel({}, { session })).wrong.length, 0);
});

test('text that was typed when the page was loaded again is saved then', async () => {
  const session = new Map();
  const p = await openPanel({}, { session, api: { mergeSetting: () => new Promise(() => {}) } }); // main never heard of it
  p.type('sv-add-dirs', '/lib');
  const store = {};
  const next = await openPanel(store, { session });
  assert.deepEqual(store.global, { addDirs: '/lib' });
  assert.equal(next.el('sv-add-dirs').value, '/lib');
});

test('a save that fails says so: a field keeps what was typed, a switch shows what counts', async () => {
  for (const mergeSetting of [async () => { throw new Error('disk full'); }, async () => ({ ok: false, error: 'disk full' })]) {
    const p = await openPanel({}, { api: { mergeSetting } });
    await p.set('sv-chrome', true);
    assert.deepEqual(p.wrong, [['sv-chrome', 'Not saved. disk full']]);
    assert.equal(p.el('sv-chrome').checked, false);
    await p.set('sv-add-dirs', '/lib');
    assert.equal(p.el('sv-add-dirs').value, '/lib');
    assert.equal(p.isEdited(), true);
    assert.equal(p.said(), 'Not saved');
  }
});

test('what cannot be saved after the user has gone on is said in the status bar', async () => {
  const p = await openPanel({});
  p.type('sv-terminal-font-size', '99');
  p.window.closeSettingsViewer({ isKept: true });
  await p.leaveField('sv-terminal-font-size');
  p.type('sv-terminal-font-size', '98');
  await p.leaveField('sv-terminal-font-size');
  assert.match(p.notes.at(-1), /^Terminal font size: .*from 8 to 32/);
});

test('Undo takes the last change back, with what was stored before it', async () => {
  const store = { global: { permissionMode: 'plan' } };
  const p = await openPanel(store, { yes: true });
  assert.equal(p.canUndo(), false);
  await p.set('sv-perm-mode', '__dangerous_skip__');
  assert.deepEqual(store.global, { permissionMode: null, dangerouslySkipPermissions: true });
  assert.equal(p.canUndo(), true);
  await p.undo();
  assert.deepEqual(store.global, { permissionMode: 'plan' });
  assert.deepEqual([p.el('sv-perm-mode').value, p.said(), p.canUndo()], ['plan', 'Undone', false]);
  await p.set('sv-chrome', true);
  await p.undo();
  assert.deepEqual(store.global, { permissionMode: 'plan' }, 'one that was never set is not set after it');
  assert.equal(p.el('sv-chrome').checked, false);
});

test('a setting that differs from its default says so, and put back its key is taken out', async () => {
  const store = { global: { terminalFontSize: 15, speechVoice: 'Zira', worktree: false, dangerouslySkipPermissions: true, permissionMode: null, chrome: true } };
  const p = await openPanel(store);
  const changed = () => [...p.marks()].filter((one) => one.say()).map((one) => one.id).sort();
  assert.deepEqual(changed(), ['sv-chrome', 'sv-perm-mode', 'sv-speech-voice', 'sv-terminal-font-size']);
  assert.equal(p.mark('sv-terminal-font-size').say(), 'Changed. Default: 12 px');
  assert.equal(p.mark('sv-chrome').say(), 'Changed. Default: Off');
  for (const id of ['sv-terminal-font-size', 'sv-speech-voice', 'sv-perm-mode', 'sv-chrome']) p.mark(id).reset();
  await settle();
  assert.deepEqual(changed(), []);
  assert.equal(p.el('sv-terminal-font-size').value, '12');
  assert.deepEqual(store.global, { worktree: false });
});

test('a setting of a folder shows the global value until it is changed here, and Reset gives it back', async () => {
  const store = { global: { preLaunchCmd: 'aws', permissionMode: 'plan', worktree: true }, 'project:/p': { preLaunchCmd: 'own', chrome: true } };
  const p = await openPanel(store, { project: '/p' });
  assert.deepEqual([p.el('sv-worktree').checked, p.el('sv-perm-mode').value, p.el('sv-pre-launch').value], [true, 'plan', 'own']);
  assert.equal(p.mark('sv-pre-launch').say(), 'Set for this folder. Global: aws');
  assert.equal(p.mark('sv-chrome').say(), 'Set for this folder. Global: Off');
  assert.equal(p.mark('sv-worktree').say(), '');
  p.mark('sv-pre-launch').reset();
  p.mark('sv-chrome').reset();
  await settle();
  assert.deepEqual(store['project:/p'], {});
  assert.deepEqual([p.el('sv-pre-launch').value, p.el('sv-chrome').checked], ['aws', false]);
  // "Default" is a choice of its own over the global one, and the same value as the global one can be one too.
  await p.set('sv-perm-mode', '');
  assert.deepEqual(store['project:/p'], { permissionMode: null, dangerouslySkipPermissions: false });
  assert.equal(p.mark('sv-perm-mode').say(), 'Set for this folder. Global: ' + (p.el('sv-perm-mode').options ? 'Plan' : 'plan'));
  await p.set('sv-worktree', false);
  await p.set('sv-worktree', true);
  assert.equal(store['project:/p'].worktree, true);
  const again = await openPanel(store, { project: '/p' });
  assert.equal(again.el('sv-perm-mode').value, '', 'not the global one');
});

test('the handoff limits are saved like the others, in their own file, and a refusal is said at the field', async () => {
  const reply = (own) => ({ ok: true, own, effective: { limit: 400000, rearm: 150000 }, defaults: { limit: 400000, rearm: 150000 }, code: null });
  const written = [];
  let refuses = false;
  const api = {
    readCtxLimits: async () => reply({ limit: 500000, rearm: null }),
    writeCtxLimits: async (...args) => { written.push(args); return refuses ? { ok: false, error: 'Not saved. Too much.' } : reply({ limit: args[1], rearm: args[2] }); },
  };
  const p = await openPanel({}, { project: '/p', api });
  assert.deepEqual([p.el('sv-ctx-limit').value, p.el('sv-ctx-rearm').value], ['500', '150']);
  assert.equal(p.mark('sv-ctx-limit').say(), 'Changed. Default: 400 thousand tokens');
  await p.set('sv-ctx-limit', '2000');
  assert.deepEqual(p.wrong, [['sv-ctx-limit', 'The handoff limit must be a number from 100 to 950.']]);
  await p.set('sv-ctx-limit', '600');
  assert.deepEqual(written, [['/p', 600000, undefined]], 'the other one is left as the file has it');
  refuses = true;
  await p.set('sv-ctx-rearm', '200');
  assert.deepEqual(p.wrong.at(-1), ['sv-ctx-rearm', 'Not saved. Too much.']);
  refuses = false;
  p.mark('sv-ctx-limit').reset();
  await settle();
  assert.deepEqual(written.at(-1), ['/p', null, undefined]);
  assert.deepEqual(p.patches, [], 'and nothing in the settings of the folder');
});

test('less space for copies than they use is asked about first, for that deletes some; more is not', async () => {
  const api = { sessionKeepOverview: async () => ({ bytes: 3e9 }) };
  const store = { global: { keepCopiesGb: 5 } };
  const no = await openPanel(store, { api });
  await no.set('sv-keep-copies', '1');
  assert.deepEqual(no.asked, ['The copies use 3 GB now. The oldest over 1 GB are deleted.']);
  assert.deepEqual([store.global.keepCopiesGb, no.el('sv-keep-copies').value], [5, '5']);
  await no.set('sv-keep-copies', '4');
  await no.set('sv-keep-copies', '8');
  await no.set('sv-keep-copies', '0'); // no new ones; those there are stay
  assert.equal(no.asked.length, 1);
  assert.equal(store.global.keepCopiesGb, 0);
  const yes = await openPanel(store, { api, yes: true });
  await yes.set('sv-keep-copies', '1');
  assert.equal(store.global.keepCopiesGb, 1);
});

test('what another window saves is shown, but not over what is typed, and an own echo undoes nothing', async () => {
  const answers = [];
  const p = await openPanel({}, { api: { mergeSetting: () => new Promise((resolve) => { answers.push(resolve); }) } });
  p.hear({ terminalFontSize: 16, chrome: true });
  assert.deepEqual([p.el('sv-terminal-font-size').value, p.el('sv-chrome').checked], ['16', true]);
  p.type('sv-terminal-font-size', '1');
  p.hear({ terminalFontSize: 17 });
  assert.equal(p.el('sv-terminal-font-size').value, '1');
  // Two quick turns: the echo of the first comes when the second is on its way.
  p.set('sv-worktree', true);
  p.set('sv-worktree', false);
  p.hear({ worktree: true });
  assert.equal(p.el('sv-worktree').checked, false);
});

test('typed back to what stood there, a field is saved when another window has changed it meanwhile', async () => {
  const p = await openPanel({ global: { terminalFontSize: 14 } });
  p.type('sv-terminal-font-size', '1');
  p.hear({ terminalFontSize: 17 });
  p.type('sv-terminal-font-size', '14');
  await p.leaveField('sv-terminal-font-size');
  assert.deepEqual(p.patches, [[{ terminalFontSize: 14 }, []]], 'the field says 14, and so it is');

  // In a folder that follows the app.
  const folder = await openPanel({ global: { addDirs: '/a' } }, { project: '/w' });
  folder.type('sv-add-dirs', '/');
  folder.hear({ addDirs: '/b' });
  folder.type('sv-add-dirs', '/a');
  await folder.leaveField('sv-add-dirs');
  assert.deepEqual(folder.patches, [[{ addDirs: '/a' }, []]]);
});

test('settings that come after the user has gone on stay behind', async () => {
  let wanted = true;
  const p = await openPanel({}, { turn: () => () => wanted });
  assert.ok(p.el('sv-chrome'), 'drawn while they are wanted');
  wanted = false;
  const late = await openPanel({}, { turn: () => () => wanted });
  assert.equal(late.el('sv-chrome'), undefined, 'nothing is drawn');
});

test('a list that is open while its values come is filled when it is closed, and not when the page goes', async () => {
  for (const goes of [false, true]) {
    let come;
    const p = await openPanel({}, { api: { getShellProfiles: () => new Promise((resolve) => { come = resolve; }) } });
    const list = p.document.activeElement = p.el('sv-shell-profile');
    come([{ id: 'pwsh', name: 'PowerShell 7' }]);
    await settle();
    assert.doesNotMatch(String(list.innerHTML), /PowerShell 7/, 'not under the pointer');
    p.document.activeElement = null;
    if (goes) p.body.byId.delete('sv-shell-profile');
    await list.fire('blur');
    assert.equal(/PowerShell 7/.test(list.innerHTML), !goes);
  }
});

test('a quit is told of what could not be saved only', async () => {
  const p = await openPanel({});
  p.type('sv-project-base', '/work');
  assert.equal(p.window.settingsUnsaved(), false);
  assert.deepEqual(p.patches, [[{ projectBaseDir: '/work' }, []]]);
  p.type('sv-terminal-font-size', '99');
  assert.equal(p.window.settingsUnsaved(), true);
});

test('what a file holds and no field takes is neither changed nor complained of by opening and closing', async () => {
  const odd = {
    visibleSessionCount: 500, terminalFontSize: 'large', speechRate: '1e9', sessionMaxAgeDays: 2.5, keepCopiesGb: -1, addDirs: ' /a , /b ', preLaunchCmd: 'env  ', projectBaseDir: ['/x '],
    look: 'pink', uiScale: 7, shellProfile: 'gone', permissionMode: 'of-tomorrow', worktree: 'yes', unknown: { deep: [1] },
  };
  for (const project of [null, '/p']) {
    const store = { [project ? 'project:/p' : 'global']: structuredClone(odd) };
    const p = await openPanel(store, { project });
    for (const id of p.body.byId.keys()) await p.leaveField(id); // Tab through all of it
    assert.equal(p.window.settingsUnsaved(), false);
    await p.leave();
    assert.deepEqual([p.patches, p.wrong, p.isShown(), Object.values(store)[0]], [[], [], false, odd]);
  }
});

test('a window that is left keeps what is half typed, and it counts only when the field is left', async () => {
  const p = await openPanel({});
  p.type('sv-pre-launch', 'aws-va');
  Object.assign(p.document, { activeElement: p.el('sv-pre-launch'), hasFocus: () => false });
  p.el('sv-pre-launch').fire('change'); // as Chromium does it, with the keyboard still in the field
  await p.leaveField('sv-pre-launch');
  assert.deepEqual(p.patches, []);
  Object.assign(p.document, { activeElement: null, hasFocus: () => true });
  p.type('sv-pre-launch', 'aws-vault exec me --');
  await p.leaveField('sv-pre-launch');
  assert.deepEqual(p.patches, [[{ preLaunchCmd: 'aws-vault exec me --' }, []]]);
});

test('two refusals in a row leave a switch as main has it, and so does one after a change elsewhere', async () => {
  const refuse = [];
  const p = await openPanel({}, { api: { mergeSetting: () => new Promise((_, reject) => { refuse.push(reject); }) } });
  p.set('sv-chrome', true);
  p.set('sv-chrome', false);
  for (const no of refuse.splice(0)) no(new Error('disk full'));
  await settle();
  assert.equal(p.el('sv-chrome').checked, false);
  p.set('sv-restore-startup', 'off');
  p.hear({ restoreOnStartup: 'auto' });
  refuse.pop()(new Error('disk full'));
  await settle();
  assert.equal(p.el('sv-restore-startup').value, 'auto');
});

test('a refusal is said in plain words', async () => {
  const p = await openPanel({}, { api: { mergeSetting: async () => { throw new Error("Error invoking remote method 'merge-setting': SqliteError: database is locked"); } } });
  await p.set('sv-chrome', true);
  assert.deepEqual(p.wrong, [['sv-chrome', 'Not saved. The data of Switchboard is in use by another program, such as a backup. Try again in a moment.']]);
});

test('Undo as another window saves the same: main refuses it, and what counts now is shown', async () => {
  const asked = [];
  const p = await openPanel({ global: { terminalFontSize: 14 } }, { api: { mergeSetting: async (_key, patch, _unset, was) => {
    asked.push(was && { ...was });
    return was ? { ok: false, now: { terminalFontSize: 20 }, error: 'Not undone: another window has changed it since.' } : { ok: true, value: patch };
  } } });
  await p.set('sv-terminal-font-size', '16');
  await p.undo();
  assert.deepEqual(asked, [null, { terminalFontSize: 16 }]);
  assert.deepEqual([p.el('sv-terminal-font-size').value, p.said(), p.canUndo(), p.isEdited()], ['20', 'Not undone: another window has changed it since.', false, false]);
  assert.deepEqual(p.wrong.filter(([, text]) => text), [], 'nothing is wrong with the value');
});

test('Undo is not offered over what another window has saved since, nor for copies that are deleted', async () => {
  const p = await openPanel({ global: { terminalFontSize: 14, keepCopiesGb: 5 } }, { yes: true, api: { sessionKeepOverview: async () => ({ bytes: 3e9 }) } });
  await p.set('sv-terminal-font-size', '16');
  p.hear({ chrome: true });
  p.hear({ terminalFontSize: 16 });
  assert.equal(p.canUndo(), true, 'another setting, and the same value');
  p.hear({ terminalFontSize: 20 });
  assert.equal(p.canUndo(), false);
  await p.undo();
  assert.equal(p.patches.length, 1);
  await p.set('sv-keep-copies', '1');
  assert.deepEqual([p.said(), p.canUndo()], ['Saved', false]);
  await p.set('sv-keep-copies', '9');
  assert.equal(p.canUndo(), true, 'more deletes nothing');
});

test('when it is not known how much the copies use, it is asked too', async () => {
  for (const sessionKeepOverview of [async () => ({ ok: false, error: 'no' }), async () => { throw new Error('no'); }]) {
    const p = await openPanel({ global: { keepCopiesGb: 5 } }, { api: { sessionKeepOverview } });
    await p.set('sv-keep-copies', '1');
    assert.deepEqual([p.asked.length, p.patches], [1, []]);
    assert.match(p.asked[0], /could not be read/);
  }
});

test('to let Claude do everything without asking is a question first, once, and in a folder too', async () => {
  for (const mode of ['__dangerous_skip__', 'bypassPermissions']) {
    const no = await openPanel({}, { project: '/p' });
    await no.set('sv-perm-mode', mode);
    assert.deepEqual([no.asked.length, no.patches, no.el('sv-perm-mode').value], [1, [], '']);
    const yes = await openPanel({}, { yes: true });
    await yes.set('sv-perm-mode', mode);
    await yes.set('sv-perm-mode', 'plan');
    await yes.undo(); // it was there a moment ago
    assert.deepEqual([yes.asked.length, yes.patches.length], [1, 3]);
  }
});

test('the permission mode is shown as it counts, also when a file has only one of its two names', async () => {
  const skips = await openPanel({ global: { dangerouslySkipPermissions: true }, 'project:/p': { permissionMode: 'plan' } }, { project: '/p' });
  assert.equal(skips.el('sv-perm-mode').value, '__dangerous_skip__');
  const plans = await openPanel({ global: { permissionMode: 'plan' }, 'project:/p': { dangerouslySkipPermissions: false } }, { project: '/p' });
  assert.equal(plans.el('sv-perm-mode').value, 'plan');
  plans.hear({ permissionMode: 'auto' });
  assert.equal(plans.el('sv-perm-mode').value, 'auto', 'also when that changes elsewhere');
});

test('the settings of a folder follow another window, those of the app under them, and the limits in their file', async () => {
  const limits = { ok: true, own: { limit: null, rearm: null }, defaults: { limit: 400000, rearm: 150000 } };
  const p = await openPanel({ global: { preLaunchCmd: 'aws' } }, { project: '/p', api: { readCtxLimits: async () => limits } });
  p.hearFolder('project:/other', { chrome: true }, []);
  assert.equal(p.el('sv-chrome').checked, false);
  p.hearFolder('project:/p', { chrome: true }, []);
  p.hear({ worktree: true, preLaunchCmd: 'env', chrome: false });
  assert.deepEqual([p.el('sv-chrome').checked, p.el('sv-worktree').checked, p.el('sv-pre-launch').value], [true, true, 'env'], 'its own value stays');
  p.hearFolder('project:/p', {}, ['chrome']);
  assert.equal(p.el('sv-chrome').checked, false);
  p.type('sv-pre-launch', 'half');
  p.hear({ preLaunchCmd: 'late' });
  assert.equal(p.el('sv-pre-launch').value, 'half');
  p.hearFolder('project:/p', { ctxLimit: 700000, ctxRearm: null }, []);
  assert.deepEqual([p.el('sv-ctx-limit').value, p.el('sv-ctx-rearm').value], ['700', '150']);
  assert.deepEqual(p.patches, []);
});

test('the Scratch folder cannot be hidden', async () => {
  assert.ok((await openPanel({}, { project: '/p' })).el('sv-remove-btn'));
  assert.equal((await openPanel({}, { project: '/p', scratch: true })).el('sv-remove-btn'), undefined);
});

test('a quit hears of a refusal that comes a moment later, and asks nothing about copies itself', async () => {
  const p = await openPanel({ global: { keepCopiesGb: 5 } }, { api: { mergeSetting: async () => { await settle(); throw new Error('disk full'); }, sessionKeepOverview: async () => ({ bytes: 3e9 }) } });
  p.type('sv-add-dirs', '/lib');
  await p.window.settingsAnswered();
  assert.equal(p.window.settingsUnsaved(), true);
  const copies = await openPanel({ global: { keepCopiesGb: 5 } }, { api: { sessionKeepOverview: async () => ({ bytes: 3e9 }) } });
  copies.type('sv-keep-copies', '1');
  await copies.window.settingsAnswered();
  assert.deepEqual([copies.window.settingsUnsaved(), copies.asked], [true, []]);
});

test('under the texts of the cards stands what they used, and nothing with a main that does not count', async () => {
  const cards = { runs: 48, tokens: 96000, usd: 0.02 };
  const sums = (one) => ({ today: { cards: one }, week: { cards: one }, month: { cards: one } });
  let tell = null;
  const p = await openPanel({}, { api: { ownUse: async () => sums(cards), onOwnUseChanged: (fn) => { tell = fn; } } });
  assert.equal(p.el('sv-card-texts-use').textContent, 'Today 48 texts, 96K tokens, about $0.02. Last 7 days $0.02, at list price.');
  tell(sums({ runs: 49, tokens: 98000, usd: 0.03 }));
  assert.match(p.el('sv-card-texts-use').textContent, /^Today 49 texts, 98K tokens, about \$0\.03\./, 'it goes on while the page is open');
  assert.equal(p.el('sv-card-texts').checked, true, 'on until it is turned off');
  assert.match(p.body.html, /On its card, by Claude Haiku\. It uses a little of your plan\./);
  assert.equal((await openPanel({})).el('sv-card-texts-use').textContent, '');
});

test('new versions at the start: a setting of a source folder alone, and "Check for updates" says what is so', async () => {
  const api = { updaterCheck: async () => ({ available: false, dev: true }) };
  const says = async (p) => { await p.el('sv-check-updates-btn').fire('click'); await settle(); return p.el('sv-update-status').textContent; };
  const other = await openPanel({}, { api });
  assert.equal(other.el('sv-update-at-start'), undefined);
  assert.equal(other.window.SettingsList.settingsByLabel('new version start').length, 0, 'nor does the quick switcher offer it');
  assert.equal(await says(other), '— only an installed Switchboard can look for updates');

  const store = {};
  const p = await openPanel(store, { api, source: true });
  assert.equal(p.el('sv-update-at-start').checked, true);
  assert.equal(await says(p), '— npm start looks for a new version, and installs it');
  await p.set('sv-update-at-start', false);
  assert.deepEqual(store.global, { updateAtStart: false });
  assert.equal(await says(p), '— looking for one at the start is turned off');
  assert.equal(p.window.SettingsList.settingsByLabel('new version start').length, 1);
  assert.equal((await openPanel({}, { project: '/p', source: true })).el('sv-update-at-start'), undefined);
});
