'use strict';

// A draw of the Sessions list asks the page for no more than it needs (public/sidebar.js, list-stays.js, task-runner.js).
// It is done once a second while sessions work, and a key pressed meanwhile waits for it.

const test = require('node:test');
const assert = require('node:assert/strict');
const { listPage } = require('../test-support/list-page');
const { cut, load } = require('../test-support/source-cut');

const shop = { projectPath: '/w/shop', sessions: [{ sessionId: 'a', modified: new Date().toISOString() }] };

/** A list with the terminal of session a on screen. asked: how often the page was looked through for a dialog. */
function boot({ dialog = false } = {}) {
  const page = { asked: 0, focused: 0 };
  const list = listPage({ projects: [shop], activePtyIds: new Set(['a']), activeSessionId: 'a', openSessions: new Map([['a', {}]]),
    isDialogOpen: () => { page.asked++; return dialog; }, focusSessionView: () => { page.focused++; } });
  return Object.assign(page, { list });
}

test('the page is not looked through for a dialog while a field has the keyboard, as that of the terminal', () => {
  const page = boot();
  const { document } = page.list.page;
  page.asked = page.focused = 0;
  const field = document.createElement('textarea');
  document.body.append(field);
  field.focus();
  page.list.draw();
  assert.deepEqual([page.asked, page.focused], [0, 0]);
});

test('with the keyboard nowhere the terminal gets it, but not from a dialog', () => {
  for (const dialog of [false, true]) {
    const page = boot({ dialog });
    page.focused = 0;
    page.list.draw();
    assert.equal(page.focused, dialog ? 0 : 1);
  }
});

test('a folder with signs of html in its name is called so, and its html is that of all others', () => {
  const name = '/w/<img src=x onerror=1>';
  const stamped = [];
  const page = listPage({ projects: [shop, { ...shop, projectPath: name, sessions: [{ sessionId: 'b', modified: shop.sessions[0].modified }] }], activePtyIds: new Set(['a', 'b']),
    folderDisplayName: (path) => path.slice(3), shortProjectPath: (path) => path.slice(3) });
  const { stampHtml } = page.context;
  page.context.stampHtml = (el, html) => { stamped.push(html); stampHtml(el, html); };
  page.draw();
  assert.ok(page.lines().includes('<img src=x onerror=1>'), page.lines().join('|'));
  assert.equal(stamped.some((html) => html.includes('img')), false, 'what is stamped is kept for good');
});

test('the button of the tasks is parsed once, and says of each folder what is so there', () => {
  const FILE = 'public/task-runner.js';
  const parsed = [];
  const page = load(cut(FILE, 'function runningTaskCount(', '\nfunction updateProjectTaskButtons('), { file: FILE, globals: {
    stampHtml: (button, html) => { parsed.push(html); button.badge = { style: {} }; },
    document: { createElement: () => ({ dataset: {}, classList: { names: new Set(), toggle(name, on) { this.names[on ? 'add' : 'delete'](name); } }, querySelector() { return this.badge; } }) },
  } });
  const one = page.createProjectTaskButton({ projectPath: '/a', tasks: [{ run: { running: true } }], hasTaskFile: true });
  const other = page.createProjectTaskButton({ projectPath: '/b' });
  assert.equal(new Set(parsed).size, 1, 'the text of both is the same, so it is kept');
  assert.equal(parsed.length, 2);
  assert.deepEqual([one.badge.textContent, one.title, [...one.classList.names]], ['1', '1 task running', ['running']]);
  assert.deepEqual([other.badge.textContent, other.title, other.badge.style.display], ['', 'Set up tasks', 'none']);
});
