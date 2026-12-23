'use strict';
// Which keys a dialog keeps for itself. The dialogs (public/dialogs.js), the
// list of their classes (public/quick-switcher.js) and the end of a sidebar
// repaint (public/sidebar.js) are the texts that ship, run against a small page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { ROOT, cut, load } = require('../test-support/source-cut');
const { layerKeys } = require('../test-support/layer-keys');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const DIALOG_CLASSES = cut('public/quick-switcher.js', 'const QUICK_SWITCH_DIALOGS =', ".task-confirm-overlay';", { includeEnd: true });
const REPAINT_END = cut('public/sidebar.js', '  // Restore terminal focus after morphdom', '/**\n * What the two "archive all" buttons ask.');

/** One element. A selector list is met by the tag or one of the classes. */
function element(page, tag, className = '') {
  const parts = new Map();
  const el = {
    tagName: tag.toUpperCase(), className, isContentEditable: false, parent: null,
    innerHTML: '', textContent: '', value: '', style: {}, disabled: false, onclick: null,
    matches: (list) => list.split(',').map((s) => s.trim())
      .some((s) => s === tag || (s.startsWith('.') && el.className.split(' ').includes(s.slice(1)))),
    closest: (list) => { for (let at = el; at; at = at.parent) if (at.matches(list)) return at; return null; },
    appendChild: (child) => { child.parent = el; return child; },
    remove: () => { el.parent = null; if (page.active !== el && !page.active.closest('body')) page.active = page.body; },
    focus: () => { page.active = el; },
    select() {},
    addEventListener() {},
    querySelector: (selector) => {
      if (!parts.has(selector)) {
        const kind = /btn$/.test(selector) ? 'button' : selector === '#add-project-path' ? 'input' : 'div';
        const part = element(page, kind, selector.replace(/^[.#]/, ''));
        part.parent = el;
        parts.set(selector, part);
      }
      return parts.get(selector);
    },
  };
  return el;
}

function bootPage() {
  const keydown = new Set();
  const made = [];
  const page = { calls: [], made };
  page.body = element(page, 'body');
  page.active = page.body;
  const document = {
    getSelection: () => ({ isCollapsed: true }),
    get activeElement() { return page.active; },
    body: page.body,
    createElement: (tag) => { const el = element(page, tag); made.push(el); return el; },
    querySelector: (list) => made.find((el) => el.parent && el.matches(list)) || null,
    addEventListener: (type, fn) => { if (type === 'keydown') keydown.add(fn); },
    removeEventListener: (_type, fn) => { keydown.delete(fn); },
  };
  const ctx = vm.createContext({
    document, console, ...layerKeys(),
    window: { addEventListener() {}, api: {
      getEffectiveSettings: async () => ({}),
      addProject: async (folder) => { page.calls.push('add ' + folder); return { ok: true, created: false }; },
      browseFolder: async () => null,
    } },
    escapeHtml: String, shortProjectPath: String,
    // public/dialog-keys.js, tested in dialog-keys.test.js: here only where the keyboard goes back to.
    holdDialogKeys: () => {
      const previous = page.active;
      return { release({ focus = true } = {}) { if (focus) ctx.restoreFocusAfterAppDialog(previous); } };
    },
    StartOptions: require('../public/start-options'), RelaunchOptions: require('../public/relaunch-options'), pendingSessions: new Map(), SessionConfigForm: { mount: () => ({ getOptions: () => ({}) }) },
    launchNewSession: (project) => { page.calls.push('start ' + project.projectPath); },
    openSession: (session) => { page.calls.push('resume ' + session.sessionId); },
    loadProjects: async () => {},
    rebindSidebarEvents() {}, projects: [], ignoreHeldKey() {}, SessionChains: require('../test-support/no-session-chains'),
    focusSessionView: (entry) => entry.terminal.focus(),
    activeSessionId: 'a',
    openSessions: new Map([['a', { terminal: { focus: () => page.calls.push('terminal focus') } }]]),
  });
  vm.runInContext([DIALOG_CLASSES, read('public/dialogs.js')].join('\n'), ctx, { filename: 'public/dialogs.js' });
  // What the end of a repaint does with the focus.
  vm.runInContext('function repaintEnds() {\n' + REPAINT_END, ctx, { filename: 'public/sidebar.js' });
  page.ctx = ctx;
  page.dialog = () => made[made.length - 1];
  /** Enter the way the page gets it: the listeners first, then the press of the focused button. */
  page.enter = (target = page.active) => {
    for (const fn of [...keydown]) fn({ type: 'keydown', key: 'Enter', target });
    if (target.tagName === 'BUTTON' && target.closest('body') && target.onclick) target.onclick();
  };
  return page;
}

const PROJECT = { projectPath: '/work/p' };
const DIALOGS = [
  ['New Session', (page) => page.ctx.showNewSessionDialog(PROJECT), 'start /work/p'],
  ['Resume Session', (page) => page.ctx.showResumeSessionDialog({ sessionId: 's1', projectPath: '/work/p' }), 'resume s1'],
];

for (const [name, open] of DIALOGS) {
  test(`${name}: a repaint of the sidebar leaves the keyboard alone while the dialog is open`, async () => {
    const page = bootPage();
    await open(page);
    const dialog = page.dialog();
    for (const at of [page.body, element(page, 'select'), dialog.querySelector('.new-session-cancel-btn')]) {
      page.active = at;
      page.ctx.repaintEnds();
      assert.deepEqual(page.calls, [], 'focus on ' + at.tagName);
    }
    dialog.querySelector('.new-session-cancel-btn').onclick();
    page.active = page.body;
    page.calls.length = 0;
    page.ctx.repaintEnds();
    assert.deepEqual(page.calls, ['terminal focus'], 'closed: the terminal gets it back as before');
  });

  test(`${name}: the dialog has the focus from the start, on the button that starts it`, async () => {
    const page = bootPage();
    await open(page);
    assert.equal(page.active, page.dialog().querySelector('.new-session-start-btn'));
  });
}

test('Resume Session and Add Project give the keyboard back when they close', async () => {
  for (const open of [(page) => DIALOGS[1][1](page), (page) => page.ctx.showAddProjectDialog()]) {
    const page = bootPage();
    const terminal = element(page, 'textarea');
    terminal.parent = page.body;
    Object.assign(terminal, { isConnected: true });
    terminal.focus();
    await open(page);
    assert.notEqual(page.active, terminal);
    const cancel = page.dialog();
    (cancel.querySelector('.new-session-cancel-btn').onclick || cancel.querySelector('.add-project-cancel-btn').onclick)();
    assert.equal(page.active, terminal);
  }
});

test('every dialog of the page counts as open, and nothing else does', () => {
  const page = bootPage();
  assert.equal(page.ctx.isDialogOpen(), false);
  for (const name of ['modal-overlay', 'add-project-overlay', 'new-session-overlay', 'task-confirm-overlay']) {
    const overlay = page.ctx.document.createElement('div');
    overlay.className = name;
    page.body.appendChild(overlay);
    assert.equal(page.ctx.isDialogOpen(), true, name);
    overlay.remove();
  }
  assert.equal(page.ctx.isDialogOpen(), false);
});

for (const [name, open, does] of DIALOGS) {
  test(`${name}: Enter does what the focused button says, and starts from anywhere but a field`, async () => {
    for (const target of ['cancel', 'button', 'select', 'input', 'textarea']) {
      const page = bootPage();
      await open(page);
      const dialog = page.dialog();
      const at = target === 'cancel' ? dialog.querySelector('.new-session-cancel-btn') : dialog.appendChild(element(page, target));
      page.enter(at);
      assert.deepEqual(page.calls, [], target);
      assert.equal(page.ctx.isDialogOpen(), target !== 'cancel', target);
    }
    for (const target of ['start', 'body']) {
      const page = bootPage();
      await open(page);
      page.enter(target === 'start' ? page.dialog().querySelector('.new-session-start-btn') : page.body);
      assert.deepEqual(page.calls, [does], target + ': once');
      assert.equal(page.ctx.isDialogOpen(), false);
    }
  });
}

test('Add Project: Enter on Cancel or Browse adds nothing, in the path or on Add it adds once', async () => {
  for (const [target, calls] of [
    ['.add-project-cancel-btn', []], ['.add-project-browse-btn', []],
    ['#add-project-path', ['add /work/p']], ['.add-project-add-btn', ['add /work/p']],
  ]) {
    const page = bootPage();
    page.ctx.showAddProjectDialog();
    const dialog = page.dialog();
    dialog.querySelector('#add-project-path').value = '/work/p';
    page.enter(dialog.querySelector(target));
    assert.deepEqual(page.calls, calls, target);
  }
});

test('the one-line question of the Projects tab: Enter on Cancel cancels', async () => {
  const code = cut('public/projects-view.js', 'const promptLeft = new Map();', 'async function promptNewTrack(project) {');
  for (const [target, answer] of [['.add-project-cancel-btn', null], ['#ws-prompt-input', 'Build'], ['.add-project-add-btn', 'Build']]) {
    const page = bootPage();
    vm.runInContext(code, page.ctx, { filename: 'public/projects-view.js' });
    const asked = page.ctx.showPromptDialog({ title: 'New track' });
    const dialog = page.dialog();
    dialog.querySelector('#ws-prompt-input').value = 'Build';
    page.enter(dialog.querySelector(target));
    assert.equal(await asked, answer, target);
  }
});

test('a new name that was typed is there after Escape or Cancel; a used one and that of something that has a name are not', async () => {
  const page = bootPage();
  vm.runInContext(cut('public/projects-view.js', 'const promptLeft = new Map();', 'async function promptNewTrack(project) {'), page.ctx, { filename: 'public/projects-view.js' });
  const ask = async (options, typed, target) => {
    const asked = page.ctx.showPromptDialog(options);
    const input = page.dialog().querySelector('#ws-prompt-input');
    const shown = /value="([^"]*)"/.exec(page.dialog().innerHTML)?.[1] ?? input.value;
    input.value = typed;
    page.enter(page.dialog().querySelector(target));
    await asked;
    return shown;
  };
  const [no, yes] = ['.add-project-cancel-btn', '.add-project-add-btn'];
  assert.equal(await ask({ title: 'New track' }, 'Build', no), '');
  assert.equal(await ask({ title: 'New track' }, 'Build', yes), 'Build');
  assert.equal(await ask({ title: 'New track' }, '', no), '');
  await ask({ title: 'Rename track', value: 'Old' }, 'New', no);
  assert.equal(await ask({ title: 'Rename track', value: 'Old' }, 'New', no), 'Old');
});

// A session can be moved into this window, and is shown, while a view or a box is open.
test('a box or view that closes gives the keyboard to the terminal on screen, not to one that has left it', () => {
  const focused = [];
  const textarea = (name, rects) => ({ tagName: 'TEXTAREA', isConnected: true, getClientRects: () => rects, focus: () => focused.push(name) });
  const { restoreFocusAfterAppDialog } = load(cut('public/dialogs.js', 'function restoreFocusAfterAppDialog(previous) {', 'function openAppDialog(request, done) {'), {
    file: 'public/dialogs.js',
    globals: {
      ...layerKeys(), document: { body: {} }, activeSessionId: 'moved here',
      focusSessionView: (entry) => entry.terminal.focus(),
      openSessions: new Map([['moved here', { element: { offsetParent: {} }, terminal: { focus: () => focused.push('moved here') } }]]),
    },
  });
  restoreFocusAfterAppDialog(textarea('hidden', []));
  restoreFocusAfterAppDialog(textarea('a field on screen', [{}]));
  assert.deepEqual(focused, ['moved here', 'a field on screen']);
});

test('a box that closes over the graph of the notes gives the keyboard back to the graph, not to the terminal behind it', () => {
  const focused = [];
  const { restoreFocusAfterAppDialog } = load(cut('public/dialogs.js', 'function restoreFocusAfterAppDialog(previous) {', 'function openAppDialog(request, done) {'), {
    file: 'public/dialogs.js',
    globals: {
      ...layerKeys(), document: { body: {}, activeElement: { isConnected: true, getClientRects: () => [1] } }, activeSessionId: 'behind',
      focusSessionView: () => focused.push('behind'),
      openSessions: new Map([['behind', { element: { offsetParent: {}, closest: (selector) => (selector === '[inert]' ? {} : null) }, terminal: {} }]]),
    },
  });
  restoreFocusAfterAppDialog({ tagName: 'BUTTON', isConnected: true, getClientRects: () => [1], focus: () => focused.push('a button of the graph') });
  assert.deepEqual(focused, ['a button of the graph']);
});
