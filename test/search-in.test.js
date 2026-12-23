'use strict';

// The search box limited to one project (public/search-in.js): which sessions it
// lets through, and how the word in the box comes and goes.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { load } = require('../test-support/source-cut');
const SidebarModel = require('../public/sidebar-model');
const { samePathKey, WORKTREE_PATH } = require('../public/worktree-groups');

const HARBOR = 'C:\\work\\harbor';
const PROJECTS = [
  [HARBOR, 'plain'], ['c:/work/harbor', 'otherSpelling'], [`${HARBOR}\\.claude\\worktrees\\fix`, 'worktree'],
  ['C:\\work\\harbor-2', 'neighbour'], ['D:\\repos\\site', 'filed'],
];

function boot() {
  const h = { searches: 0, tabs: [] };
  const element = () => ({ hidden: false, listeners: {}, children: [], style: {}, offsetWidth: 50, attributes: {},
    classList: { on: new Set(), toggle(name, on) { on ? this.on.add(name) : this.on.delete(name); }, remove() {} },
    append(...els) { this.children.push(...els); }, prepend(el) { this.children.unshift(el); },
    get firstChild() { return this.children[0]; },
    setAttribute(name, value) { this.attributes[name] = value; },
    addEventListener(type, run) { this.listeners[type] = run; }, focus() { h.focus = this; }, select() {} });
  h.input = Object.assign(element(), { value: '' });
  h.bar = element();
  h.window = {};
  h.app = load(fs.readFileSync(path.join(__dirname, '../public/search-in.js'), 'utf8'), { file: 'public/search-in.js', globals: {
    window: h.window, searchInput: h.input, searchBar: h.bar, activeTab: 'sessions', SEARCH_SESSIONS: 'Search sessions and notes…', samePathKey, WORKTREE_PATH,
    runSearch: () => { h.searches++; }, listedFolderName: (p) => p.split('\\').slice(-2).join('/'), SidebarModel,
    projectForSession: (session) => (session.sessionId === 'filed' ? { project: { id: 'p1' } } : null),
    cachedAllProjects: PROJECTS.map(([projectPath, sessionId]) => ({ projectPath, sessions: [{ sessionId, projectPath }] })),
    cachedProjectTreeAll: { projects: [{ id: 'p1', name: 'Site' }] },
    ResizeObserver: class { observe() {} },
    document: { createElement: element, getElementById: element, querySelector: () => ({ click: () => { h.app.activeTab = 'sessions'; h.window.SearchIn.paint(); } }) },
  } });
  h.key = (key) => { const e = { key, preventDefault() { e.prevented = true; } }; h.input.listeners.keydown(e); return !!e.prevented; };
  h.word = () => (h.bar.children[0] && !h.bar.children[0].hidden ? h.bar.children[0].firstChild.textContent : null);
  h.ids = () => { const ids = h.window.SearchIn.sessionIds(); return ids && [...ids]; };
  return h;
}

test('a folder has its own sessions and those of its worktrees, a project those that are filed in it', () => {
  const h = boot();
  assert.equal(h.ids(), null);
  h.window.SearchIn.folder(HARBOR);
  assert.deepEqual([h.word(), h.ids()], ['harbor', ['plain', 'otherSpelling', 'worktree']]);
  assert.equal(h.focus, h.input);
  h.window.SearchIn.project({ id: 'p1', name: 'Site' });
  assert.deepEqual([h.word(), h.ids()], ['Site', ['filed']]);
});

test('a click on the word and Backspace in the empty box take it away, and what is typed is searched again', () => {
  const h = boot();
  h.window.SearchIn.folder(HARBOR);
  assert.equal(h.searches, 0, 'nothing is typed yet');
  h.input.value = 'gate';
  assert.equal(h.key('Backspace'), false, 'it takes a letter');
  h.bar.children[0].listeners.click();
  assert.deepEqual([h.word(), h.ids(), h.searches, h.input.style.paddingLeft], [null, null, 1, '']);
  h.input.value = '';
  h.window.SearchIn.folder(HARBOR);
  assert.equal(h.key('Backspace'), true);
  assert.equal(h.word(), null);
  assert.equal(h.key('Backspace'), false);
});

test('on another tab the word is not there and limits nothing, and is back with the Sessions tab', () => {
  const h = boot();
  h.window.SearchIn.folder(HARBOR);
  h.app.activeTab = 'plans';
  h.window.SearchIn.paint();
  assert.deepEqual([h.word(), h.ids()], [null, null]);
  h.app.activeTab = 'sessions';
  h.window.SearchIn.paint();
  assert.equal(h.word(), 'harbor');
  h.app.activeTab = 'projects';
  h.window.SearchIn.folder(HARBOR);
  assert.equal(h.app.activeTab, 'sessions', 'from the menu of a project');
});

test('a limit follows a new name, and goes with its project or folder: else nothing would be found', () => {
  const h = boot();
  const { SearchIn } = h.window;
  SearchIn.project({ id: 'p1', name: 'Site' });
  h.input.value = 'gate';
  h.app.cachedProjectTreeAll = { projects: [{ id: 'p1', name: 'Boats' }] }; // renamed, here or in another window
  SearchIn.refresh();
  assert.deepEqual([h.word(), h.bar.children[0].title, h.searches], ['Boats', 'Only sessions of Boats are searched. Click to search all.', 0]);
  h.app.cachedProjectTreeAll = { projects: [] };
  SearchIn.refresh();
  assert.deepEqual([h.word(), h.ids(), h.searches], [null, null, 1]);

  SearchIn.folder(HARBOR);
  const all = h.app.cachedAllProjects;
  h.app.cachedAllProjects = [];
  SearchIn.refresh();
  assert.equal(h.word(), 'harbor', 'the index is being built');
  h.app.cachedAllProjects = all.slice(2);
  SearchIn.refresh();
  assert.equal(h.word(), 'harbor', 'a worktree of it is listed');
  h.app.cachedAllProjects = all.slice(3);
  SearchIn.refresh();
  assert.equal(h.word(), null);
});
