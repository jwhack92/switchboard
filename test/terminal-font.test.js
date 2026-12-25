'use strict';
// The terminal font settings (public/terminal-font.js): what a typed family
// and size become, which terminals are changed and refitted, Ctrl+wheel, and
// that a save reaches every window through main.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const { createTerminalFont, cleanSize, cleanFamily, cleanLineHeight, DEFAULT_SIZE, DEFAULT_FAMILY } = require('../public/terminal-font');
const { cut, load } = require('../test-support/source-cut');

const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');

function boot() {
  const refitted = [];
  const saved = [];
  const timers = [];
  const terminal = (name, onScreen) => ({
    name, onScreen, sets: 0,
    terminal: { options: { fontSize: DEFAULT_SIZE, fontFamily: DEFAULT_FAMILY, lineHeight: 1 } },
  });
  const entries = [terminal('shown', true), terminal('hidden', false)];
  const font = createTerminalFont({
    entries: () => entries, onScreen: e => e.onScreen,
    refit: e => refitted.push(e.name), save: size => saved.push(size),
    setTimer: cb => timers.push(cb), clearTimer: id => { timers[id - 1] = null; },
  });
  const sizes = () => entries.map(e => e.terminal.options.fontSize);
  const runTimers = () => { for (const cb of timers.splice(0)) cb?.(); };
  return { font, entries, refitted, saved, sizes, runTimers };
}

const notch = (deltaY, extra = {}) => ({ ctrlKey: true, altKey: false, shiftKey: false, metaKey: false, deltaMode: 0, deltaY, ...extra });

test('a size is a whole number from 8 to 32, and 12 when it is none', () => {
  assert.deepEqual([14, '15', 7, 99, 12.6].map(cleanSize), [14, 15, 8, 32, 13]);
  assert.deepEqual(['', null, undefined, 'big', NaN].map(cleanSize), [12, 12, 12, 12, 12]);
});

test('a family is quoted and followed by the built-in list', () => {
  assert.equal(cleanFamily(''), DEFAULT_FAMILY);
  assert.equal(cleanFamily(undefined), DEFAULT_FAMILY);
  assert.equal(cleanFamily('Consolas'), `'Consolas', ${DEFAULT_FAMILY}`);
  assert.equal(cleanFamily('"3270 Nerd Font", monospace,'), `'3270 Nerd Font', monospace, ${DEFAULT_FAMILY}`);
  assert.equal(cleanFamily("x'; } body { display: none"), `'x  body  display: none', ${DEFAULT_FAMILY}`,
    'xterm puts it in a style sheet: nothing may end the declaration');
});

test('a line height is from 1 to 1.6, and 1 when it is none', () => {
  assert.deepEqual([1.2, '1.35', 0.5, 9, 1.123].map(cleanLineHeight), [1.2, 1.35, 1, 1.6, 1.12], 'xterm throws for one below 1');
  assert.deepEqual(['', null, undefined, 'wide', NaN].map(cleanLineHeight), [1, 1, 1, 1, 1]);
});

test('a line height alone reaches the terminals on screen, which are fitted again, and stays with Ctrl+wheel', () => {
  const { font, entries, refitted } = boot();
  const heights = () => entries.map((e) => e.terminal.options.lineHeight);
  font.apply({ terminalLineHeight: 1.4 });
  assert.deepEqual([heights(), refitted], [[1.4, 1], ['shown']]);
  font.sync(entries[1]);
  assert.deepEqual(heights(), [1.4, 1.4]);
  font.onWheel(notch(-100));
  assert.equal(font.options().lineHeight, 1.4);
  font.apply({ terminalFontSize: 14 });
  assert.equal(heights()[0], 1);
});

test('a saved change reaches the terminals on screen at once and a hidden one when it is shown', () => {
  const { font, entries, refitted, sizes } = boot();
  font.apply({ terminalFontSize: 16, terminalFontFamily: 'Consolas' });
  assert.deepEqual(sizes(), [16, 12]);
  assert.deepEqual(refitted, ['shown']);
  font.sync(entries[1]);
  assert.deepEqual(sizes(), [16, 16]);
  assert.equal(entries[1].terminal.options.fontFamily, `'Consolas', ${DEFAULT_FAMILY}`);
  assert.deepEqual(font.options(), { fontSize: 16, fontFamily: `'Consolas', ${DEFAULT_FAMILY}`, lineHeight: 1 }, 'new terminals start with it');
  font.apply({ terminalFontSize: 16, terminalFontFamily: 'Consolas' });
  assert.equal(refitted.length, 1, 'the same font again touches nothing');
  font.apply(null);
  assert.equal(sizes()[0], 12);
});

test('Ctrl+wheel changes the size a step per notch and saves once it stops', () => {
  const { font, saved, sizes, runTimers } = boot();
  assert.equal(font.onWheel(notch(-100)), true);
  font.onWheel(notch(-100));
  font.onWheel(notch(100));
  assert.equal(sizes()[0], 13);
  assert.deepEqual(saved, []);
  runTimers();
  assert.deepEqual(saved, [13]);
});

test('small touchpad steps add up, and turning back starts over', () => {
  const { font, sizes } = boot();
  for (let i = 0; i < 3; i++) font.onWheel(notch(-15));
  assert.equal(sizes()[0], 13, '45 pixels make one step');
  for (let i = 0; i < 2; i++) font.onWheel(notch(-15));
  font.onWheel(notch(15));
  assert.equal(sizes()[0], 13);
});

test('without Ctrl, or with another key, the wheel still scrolls', () => {
  const { font, sizes } = boot();
  assert.equal(font.onWheel(notch(-100, { ctrlKey: false })), false);
  assert.equal(font.onWheel(notch(-100, { shiftKey: true })), false);
  assert.deepEqual(sizes(), [12, 12]);
});

test('the echo of an earlier save does not undo a turn in progress', () => {
  const { font, sizes, saved, runTimers } = boot();
  font.onWheel(notch(-100));
  runTimers();
  font.onWheel(notch(-100));
  font.apply({ terminalFontSize: saved[0] });
  assert.equal(sizes()[0], 14);
  runTimers();
  font.apply({ terminalFontSize: saved[1] });
  assert.equal(sizes()[0], 14);
});

test('main tells every window when the font was saved, and only then', async () => {
  const sent = [];
  const handlers = new Map();
  load(cut('main.js', "ipcMain.handle('merge-setting'", '// --- IPC: project order ---'), {
    file: 'main.js',
    globals: {
      ipcMain: { handle: (name, cb) => handlers.set(name, cb) },
      isOwnSetting: () => false,
      mergeSetting: (key, patch) => ({ terminalFontFamily: 'Consolas', other: 1, ...patch }),
      registry: { broadcast: (...args) => { if (args[0] === 'terminal-font-changed') sent.push(args); } }, sessionOutside: { settingsSaved() {} }, cardTexts: { settingsSaved() {} }, keepAwake: { settingsSaved() {} }, sessionKeep: { settingsSaved() {} }, appLook: { settingsSaved() {} }, fromAnywhere: { settingsSaved() {} }, planUse: { settingsSaved() {} }, linkAgain: { settingsSaved() {} }, pullChecks: { settingsSaved() {} }, taskbar: { update() {} }, sessionSignals: { snapshot() {} },
    },
  });
  const merge = handlers.get('merge-setting');
  assert.equal(merge(null, 'global', { uiScale: 1 }).ok, true);
  merge(null, 'project:x', { terminalFontSize: 20 });
  assert.deepEqual(sent, []);
  const reply = merge(null, 'global', { terminalFontSize: 14 });
  assert.equal(reply.value.terminalFontSize, 14);
  assert.deepEqual(JSON.parse(JSON.stringify(sent)),
    [['terminal-font-changed', { terminalFontSize: 14, terminalFontFamily: 'Consolas' }]]);
  merge(null, 'global', { terminalLineHeight: 1.3 });
  assert.equal(sent.at(-1)[1].terminalLineHeight, 1.3);
});

test('showing a terminal brings its font up to date before it is fitted', () => {
  const order = [];
  const app = load(cut('public/terminal-manager.js', 'function safeFit(entry, _isRetry)', 'function scheduleFitRetry(entry)'), {
    file: 'public/terminal-manager.js',
    globals: {
      terminalFont: { sync: () => order.push('font') }, webglPool: { reveal: () => order.push('renderer') },
      measurePaneRows: () => ({ rows: 40, measured: true }), isAtBottom: () => true, readBeforeSize: () => order.push('read'),
    },
  });
  app.safeFit({
    fitAddon: { proposeDimensions: () => { order.push('measure'); return { cols: 100, rows: 40 }; } },
    terminal: { resize: (cols, rows) => order.push(`${cols}x${rows}`) },
  });
  assert.deepEqual(order, ['font', 'renderer', 'measure', 'read', '100x40']);
});

test('both kinds of terminal take the font, and the page loads it first', () => {
  for (const file of ['public/terminal-manager.js', 'public/task-runner.js']) {
    const options = cut(file, 'new Terminal({', 'cursorBlink: false');
    assert.match(options, /\.\.\.terminalFont\.options\(\)/, file);
  }
  const html = read('public/index.html');
  const at = html.indexOf('<script defer src="terminal-font.js">');
  assert.ok(at !== -1 && at < html.indexOf('<script defer src="terminal-manager.js">'));
});

/** Open the global settings and change some inputs. Returns what was merged. */
async function saveSettings(stored, edits) {
  const element = (id) => ({
    id, style: {}, dataset: {}, value: '', checked: false, textContent: '', html: '', listeners: {},
    addEventListener(type, cb) { this.listeners[type] = cb; },
    querySelectorAll: () => [],
  });
  const body = element('body');
  body.focus = () => {};
  const inputs = new Map();
  Object.defineProperty(body, 'innerHTML', { set(html) { this.html = html; }, get() { return this.html; } });
  body.querySelector = (selector) => {
    const id = selector.slice(1);
    if (!inputs.has(id)) {
      const input = element(id);
      const tag = body.html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`));
      input.value = tag?.[0].match(/value="([^"]*)"/)?.[1] ?? '';
      inputs.set(id, input);
    }
    return inputs.get(id);
  };
  const elements = { 'settings-viewer-body': body };
  const merged = {};
  const window = { api: {
    getSetting: async () => stored, getSettingDefaults: async () => ({ terminalFontSize: 12, terminalFontFamily: '', mcpEmulation: false }),
    getShellProfiles: async () => [], getAppVersion: async () => '0', onUpdaterEvent() {}, updaterCheck() {},
    mergeSetting: async (_key, patch) => { Object.assign(merged, patch); },
  } };
  require('../test-support/settings-files').runSettings(vm.createContext({
    window, document: { getElementById: id => (elements[id] ||= element(id)) },
    ...require('../test-support/no-notify-settings'), escapeHtml: String, nameFields() {}, shortProjectPath: String, TERMINAL_THEMES: {}, PERMISSION_MODES: [],
    sessionStorage: { getItem: () => null }, setTimeout() {},
  }));
  await window.openSettingsViewer('global');
  for (const [id, value] of Object.entries(edits)) { body.querySelector('#' + id).value = value; body.querySelector('#' + id).listeners.change(); }
  return { merged, shown: body.html };
}

test('the settings panel saves an edited font and leaves an unedited one out', async () => {
  const stored = { terminalFontSize: 15, terminalFontFamily: 'Consolas' };
  const untouched = await saveSettings(stored, {});
  assert.match(untouched.shown, /id="sv-terminal-font-size"[^>]*value="15"/);
  assert.ok(!('terminalFontSize' in untouched.merged), 'Ctrl+wheel may have saved another size since');
  assert.ok(!('terminalFontFamily' in untouched.merged));

  const edited = await saveSettings(stored, { 'sv-terminal-font-size': '32', 'sv-terminal-font': '' });
  assert.equal(edited.merged.terminalFontSize, 32);
  assert.equal(edited.merged.terminalFontFamily, '', 'emptied means back to the built-in list');
});

test('a change of the terminal theme reaches every window, and the task logs too', () => {
  const sent = [];
  let merge = null;
  load(cut('main.js', "ipcMain.handle('merge-setting'", '// --- IPC: project order ---'), { file: 'main.js', globals: {
    ipcMain: { handle: (_name, cb) => { merge = cb; } }, isOwnSetting: () => false,
    mergeSetting: (_key, patch) => patch, registry: { broadcast: (...args) => sent.push(args) }, sessionOutside: { settingsSaved() {} }, cardTexts: { settingsSaved() {} }, keepAwake: { settingsSaved() {} }, sessionKeep: { settingsSaved() {} }, appLook: { settingsSaved() {} }, fromAnywhere: { settingsSaved() {} }, planUse: { settingsSaved() {} }, linkAgain: { settingsSaved() {} }, pullChecks: { settingsSaved() {} }, taskbar: { update() {} }, sessionSignals: { snapshot() {} },
  } });
  merge(null, 'global', { terminalTheme: 'nord' });
  assert.deepEqual(sent, [['settings-changed', { terminalTheme: 'nord' }]]);

  const entry = () => ({ terminal: { options: {} }, element: { style: {}, getClientRects: () => [1] } });
  const session = entry(), log = entry();
  const window = {};
  load(cut('public/app.js', 'window._applyTerminalTheme = ', '/** Global settings at startup'), { file: 'public/app.js', globals: {
    window, currentThemeName: '', TERMINAL_THEME: null, getTerminalTheme: () => ({ background: '#123456' }),
    openSessions: new Map([['s', session]]), taskLogViews: new Map([['t', log]]), activeSessionId: 's',
    recolorTerminals: (list, theme, first) => require('../public/look-change').recolorTerminals(list, theme, first, { later: (run) => run() }),
  } });
  window._applyTerminalTheme('nord');
  for (const { terminal, element } of [session, log]) {
    assert.equal(terminal.options.theme.background, '#123456');
    assert.equal(element.style.backgroundColor, '#123456');
  }
});

test('a screen with another scaling: every terminal on screen is fitted anew, each time', () => {
  const asked = [];
  const listeners = [];
  const window = { devicePixelRatio: 1.25 };
  const entry = (name, rects) => ({ name, element: { getClientRects: () => ({ length: rects }) } });
  const fitted = [];
  load(cut('public/terminal-manager.js', 'function onScalingChange(refit) {', '// Keep the scroll position right for the first frames'), { file: 'public/terminal-manager.js', globals: {
    window, matchMedia: (query) => { asked.push(query); return { addEventListener: (_type, cb) => listeners.push(cb) }; },
    openSessions: new Map([['a', entry('a', 1)], ['b', entry('b', 0)]]), taskLogViews: new Map([['t', entry('t', 1)]]),
    fitWhenSettled: ({ name }) => fitted.push(name),
  } });
  window.devicePixelRatio = 2;
  listeners.pop()();
  assert.deepEqual(asked, ['(resolution: 1.25dppx)', '(resolution: 2dppx)']);
  listeners.pop()();
  assert.deepEqual(fitted, ['a', 't', 'a', 't']);
});

test('another scaling while the page is still read: no error, and the next one is heard', () => {
  const listeners = [];
  const globals = { window: { devicePixelRatio: 1 }, matchMedia: () => ({ addEventListener: (_type, cb) => listeners.push(cb) }), fitWhenSettled: () => {} };
  load(cut('public/terminal-manager.js', 'function onScalingChange(refit) {', '// Keep the scroll position right for the first frames'), { file: 'public/terminal-manager.js', globals });
  assert.doesNotThrow(listeners.pop());
  assert.equal(listeners.length, 1);
});
