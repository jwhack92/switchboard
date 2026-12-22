'use strict';
// Which keys a dialog keeps for itself. The dialogs (public/dialogs.js), the
// list of their classes (public/quick-switcher.js) and the end of a sidebar
// repaint (public/sidebar.js) are the texts that ship, run against a small page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { ROOT, cut } = require('../test-support/source-cut');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const DIALOG_CLASSES = cut('public/quick-switcher.js', 'const QUICK_SWITCH_DIALOGS =', 'function isSessionRunning(');
const REPAINT_END = cut('public/sidebar.js', '  rebindSidebarEvents(projects);\n\n', '/**\n * What the two "archive all" buttons ask.');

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
    get activeElement() { return page.active; },
    body: page.body,
    createElement: (tag) => { const el = element(page, tag); made.push(el); return el; },
    querySelector: (list) => made.find((el) => el.parent && el.matches(list)) || null,
    addEventListener: (type, fn) => { if (type === 'keydown') keydown.add(fn); },
    removeEventListener: (_type, fn) => { keydown.delete(fn); },
  };
  const ctx = vm.createContext({
    document, console,
    window: { addEventListener() {}, api: {
      getEffectiveSettings: async () => ({}),
      addProject: async (folder) => { page.calls.push('add ' + folder); return { ok: true, created: false }; },
      browseFolder: async () => null,
    } },
    escapeHtml: String, shortProjectPath: String,
    SessionConfigForm: { mount: () => ({ getOptions: () => ({}) }) },
    launchNewSession: (project) => { page.calls.push('start ' + project.projectPath); },
    openSession: (session) => { page.calls.push('resume ' + session.sessionId); },
    loadProjects: async () => {},
    rebindSidebarEvents() {}, projects: [],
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
    page.ctx.repaintEnds();
    assert.deepEqual(page.calls, ['terminal focus'], 'closed: the terminal gets it back as before');
  });

  test(`${name}: the dialog has the focus from the start, on the button that starts it`, async () => {
    const page = bootPage();
    await open(page);
    assert.equal(page.active, page.dialog().querySelector('.new-session-start-btn'));
  });
}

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
