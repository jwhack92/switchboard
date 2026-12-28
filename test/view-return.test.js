'use strict';
// Closing Settings brings back what it covered: public/view-return.js with the
// real public/settings-panel.js, run whole against a small page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { ROOT, cut } = require('../test-support/source-cut');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const VIEWS = ['placeholder', 'terminal-area', 'terminal-header', 'plan-viewer', 'stats-viewer', 'memory-viewer', 'jsonl-viewer', 'ask-viewer', 'folder-viewer', 'overview-viewer', 'changes-viewer', 'project-viewer'];

/** A page that shows `shown` (id: display); every other view is hidden. */
function boot(shown, { active = null, open = active ? [active] : [], grid = false, task = null } = {}) {
  const elements = {};
  const element = (display) => {
    const parts = {};
    const heard = {};
    return {
      focus() {}, style: { display }, contains: (el) => !!el && el.inSettings === true, textContent: '', innerHTML: '', value: '', classList: { add() {}, remove() {} },
      addEventListener: (type, fn) => { heard[type] = fn; }, click: () => heard.click(),
      querySelector: (selector) => (parts[selector] ||= element('')), querySelectorAll: () => [],
    };
  };
  for (const id of [...VIEWS, 'settings-viewer']) elements[id] = element(id in shown ? shown[id] : 'none');
  const storage = { activeSessionId: active, gridViewActive: grid ? '1' : '0' };
  const window = {
    _openSessions: new Set(open),
    api: {
      getSetting: async () => ({}), getSettingDefaults: async () => ({}), getShellProfiles: async () => [], getAppVersion: async () => '0', onUpdaterEvent() {},
    },
  };
  const focus = [];
  const page = { activeElement: { inSettings: true }, getElementById: (id) => (elements[id] ||= element('')) };
  const ctx = vm.createContext({
    window, activeTaskView: task, activeTab: 'sessions', document: page,
    restoreFocusAfterAppDialog: (previous) => focus.push(previous),
    sessionStorage: { getItem: (key) => storage[key] ?? null },
    ...require('../test-support/no-notify-settings'), escapeHtml: String, nameFields() {}, shortProjectPath: String, clampNum: (n) => n, TERMINAL_THEMES: {}, PERMISSION_MODES: [], DANGEROUS_SKIP: 'skip',
  });
  require('../test-support/settings-files').runSettings(ctx, { before: ['view-return.js'] });
  return {
    ctx, storage, window, page, focus,
    set: (id, display) => { elements[id].style.display = display; },
    views: () => Object.fromEntries(VIEWS.map((id) => [id, elements[id].style.display]).filter(([, display]) => display !== 'none')),
    settingsShown: () => elements['settings-viewer'].style.display !== 'none',
    openSettings: () => window.openSettingsViewer('global'),
    close: () => elements['settings-close'].onclick(),
  };
}

const TERMINAL = { 'terminal-area': '', 'terminal-header': '' };

test('closing Settings shows what was there before', async (t) => {
  for (const [name, shown, page] of [
    ['a session', TERMINAL, { active: 'a' }],
    ['no session', { placeholder: '', 'terminal-area': '' }, {}],
    ['Stats, a session active behind it', { 'stats-viewer': 'flex', 'terminal-header': '' }, { active: 'a' }],
    ['a project page', { 'project-viewer': 'flex', 'terminal-header': '' }, { active: 'a' }],
    ['the grid', { 'terminal-area': '' }, { active: 'a', grid: true }],
    ['a task log', TERMINAL, { task: { label: 'build' } }],
    ['a plan', { 'plan-viewer': 'flex' }, {}],
    ['an agent file', { 'memory-viewer': 'flex', 'terminal-header': '' }, { active: 'a' }],
    ['the message history', { 'jsonl-viewer': 'flex' }, {}],
  ]) {
    await t.test(name, async () => {
      const p = boot(shown, page);
      await p.openSettings();
      assert.equal(p.settingsShown(), true);
      await p.openSettings(); // the gear again: what it covers is still the view from before
      await p.close();
      assert.equal(p.settingsShown(), false);
      assert.deepEqual(p.views(), shown);
    });
  }
});

test('closing Settings gives the keyboard back, but not out of a field the user is in, or behind another view', async () => {
  const terminal = boot(TERMINAL, { active: 'a' });
  await terminal.openSettings();
  await terminal.close();
  assert.deepEqual(terminal.focus, [null], 'to the terminal: the button that was pressed is gone');

  const elsewhere = boot(TERMINAL, { active: 'a' });
  await elsewhere.openSettings();
  const field = elsewhere.page.activeElement = { name: 'search' };
  await elsewhere.close();
  assert.deepEqual(elsewhere.focus, [field]);

  const stats = boot({ 'stats-viewer': 'flex' }, { active: 'a' });
  await stats.openSettings();
  await stats.close();
  assert.deepEqual(stats.focus, []);
});

test('a page with projects takes the keyboard again when Settings over it close, but not from a field', async () => {
  for (const [name, id] of [['ProjectsOverview', 'overview-viewer'], ['FolderPage', 'folder-viewer']]) {
    const p = boot({ [id]: 'flex' }, { active: 'a' });
    let shown = 0;
    p.window[name] = { isOpen: () => p.views()[id] === 'flex', showAgain: () => { shown += 1; }, hide() {} };
    p.window.keyboardSomewhere = () => { p.focus.push('tab'); };
    await p.openSettings();
    await p.close();
    assert.deepEqual([shown, p.focus], [1, []], name);
    await p.openSettings();
    p.page.activeElement = { name: 'search' };
    await p.close();
    assert.deepEqual([shown, p.focus], [1, ['tab']], name);
  }
});

test('who went to the notes while Settings covered all projects or Changes gets the terminal beside them, and not that page again', async () => {
  for (const [name, id] of [['ProjectsOverview', 'overview-viewer'], ['ChangesPage', 'changes-viewer']]) for (const [page, after] of [[{ active: 'a' }, { 'terminal-area': '' }], [{}, { placeholder: '', 'terminal-area': '' }]]) {
    const p = boot({ [id]: 'flex' }, page);
    const at = (id) => p.page.getElementById(id);
    p.window[name] = { isOpen: () => p.views()[id] === 'flex', show: () => assert.fail('it changes the tab'), showAgain: () => assert.fail('it changes the tab'), hide: () => p.set(id, 'none') };
    Object.assign(p.ctx, {
      [name]: p.window[name], planViewer: at('plan-viewer'), statsViewer: at('stats-viewer'), memoryViewer: at('memory-viewer'), settingsViewer: at('settings-viewer'), jsonlViewer: at('jsonl-viewer'),
      terminalArea: at('terminal-area'), placeholder: at('placeholder'), gridViewActive: false, openSessions: p.window._openSessions, activeSessionId: page.active || null,
    });
    vm.runInContext(cut('public/projects-view.js', 'function showPaneAfterProject() {', '/**\n * Re-render whatever project view'), p.ctx);
    await p.openSettings();
    p.ctx.activeTab = 'memory'; // the click leaves the pane as it is (app.js)
    await p.close();
    assert.deepEqual([p.views(), p.focus], [after, [null]]);
  }
});

test('Settings over the page Changes put it away and bring it back, with what was written meanwhile', async () => {
  const p = boot({ 'changes-viewer': 'flex' }, { active: 'a' });
  p.ctx.activeTab = 'changes';
  let drawn = 0;
  p.window.ChangesPage = { isOpen: () => p.views()['changes-viewer'] === 'flex', hide: () => p.set('changes-viewer', 'none'), show: () => { drawn += 1; } };
  p.window.keyboardSomewhere = () => { p.focus.push('somewhere'); };
  await p.openSettings();
  assert.deepEqual([p.views(), p.settingsShown()], [{}, true]);
  await p.close();
  assert.deepEqual([p.views(), drawn, p.focus], [{ 'changes-viewer': 'flex' }, 1, ['somewhere']]);
  // The form that was left with something typed in it, by Back.
  await p.openSettings();
  p.set('settings-viewer', 'none');
  p.set('changes-viewer', 'flex');
  assert.equal(p.window.returnToSettings('global', undefined), true);
  assert.deepEqual(p.views(), {});
  await p.close();
  assert.deepEqual(p.views(), { 'changes-viewer': 'flex' });
});

test('a session that ended behind Settings leaves the placeholder, a view that covered it stays', async () => {
  const single = boot(TERMINAL, { active: 'a' });
  await single.openSettings();
  single.storage.activeSessionId = null;
  single.window._openSessions.clear();
  single.set('terminal-header', 'none');
  await single.close();
  assert.deepEqual(single.views(), { placeholder: '', 'terminal-area': '' });

  const stats = boot({ 'stats-viewer': 'flex', 'terminal-header': '' }, { active: 'a' });
  await stats.openSettings();
  stats.storage.activeSessionId = null;
  stats.window._openSessions.clear();
  stats.set('terminal-header', 'none');
  stats.set('placeholder', '');
  await stats.close();
  assert.deepEqual(stats.views(), { 'stats-viewer': 'flex' });
});

test('a project page that was left behind Settings: the terminal, the grid or the placeholder', async () => {
  for (const [page, after] of [
    [{ active: 'a' }, TERMINAL], [{ active: 'a', grid: true }, { 'terminal-area': '' }], [{}, { placeholder: '' }],
  ]) {
    const p = boot({ 'project-viewer': 'flex' }, page);
    await p.openSettings();
    p.set('project-viewer', 'none');
    await p.close();
    assert.deepEqual(p.views(), after);
  }
});

test('a close that comes late does nothing when the user has gone on to something else', async () => {
  const p = boot(TERMINAL, { active: 'a' });
  await p.openSettings();
  // It waits for what is being saved; a plan was opened in that time.
  p.set('settings-viewer', 'none');
  p.set('plan-viewer', 'flex');
  p.window.closeSettingsViewer();
  assert.deepEqual(p.views(), { 'plan-viewer': 'flex', 'terminal-header': '' });

  // And the next time Settings opens, it is the plan it covers.
  await p.openSettings();
  await p.close();
  assert.deepEqual(p.views(), { 'plan-viewer': 'flex', 'terminal-header': '' });
});

test('view-return.js is loaded before the settings panel', () => {
  const html = read('public/index.html');
  const at = html.indexOf('src="view-return.js"');
  assert.ok(at > 0 && at < html.indexOf('src="settings-panel.js"'));
});
