'use strict';
// What the three views of the Git tab have in common (public/git-page-menu.js), and the
// line about a branch that is behind (public/branch-behind.js), on a page that is faked.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element } = require('../test-support/fake-page');

const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
const nextTurn = () => new Promise(setImmediate);

function page(view = 'changes') {
  const did = [];
  let onKey;
  const state = { view, tab: 'git', isDialog: false, at: null, isThere: true, cleanUp: true };
  const context = vm.createContext({
    makeEl: (tag, className = '', text = '') => Object.assign(new Element(tag), { className, textContent: text }),
    showContextMenu: (items) => { did.push(items); }, isDialogOpen: () => state.isDialog,
    selectedProject: () => ({ id: 'p' }), projectTab: () => state.tab, projectGitView: () => state.view,
    rememberFocus: () => () => {}, readGitChangesAgain: () => did.push('changes'), refreshProjectHistory: () => did.push('history'),
    GitWorktrees: { changed: () => did.push('worktrees'), fetchState: () => ({ canFetch: true, run: () => did.push('fetch') }), canCleanUp: () => state.cleanUp, cleanUp: () => did.push('clean') },
    document: { body: 'body', get activeElement() { return state.at; }, addEventListener: (_type, tell) => { onKey = tell; }, getElementById: () => ({ getClientRects: () => (state.isThere ? [1] : []) }) },
  });
  vm.runInContext(read('git-page-menu.js'), context);
  const f5 = (more) => { const e = { key: 'F5', defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...more }; onKey(e); return e.defaultPrevented; };
  return { did, state, f5, menu: vm.runInContext('GitPageMenu', context) };
}
const at = (...inside) => ({ closest: (selector) => inside.includes(selector) });

test('F5 reads the view on screen again', () => {
  for (const view of ['changes', 'history', 'worktrees']) {
    const p = page(view);
    assert.equal(p.f5(), true);
    p.state.at = at('#project-viewer');
    p.f5();
    assert.deepEqual(p.did, [view, view]);
  }
});

test('F5 is left alone in an editor, a dialog, another part of the window, and when the tab is not on screen', () => {
  const p = page();
  for (const [state, back] of [[{ at: at('#project-viewer', '.cm-editor') }, { at: null }], [{ at: at() }, { at: null }], [{ isDialog: true }, { isDialog: false }], [{ isThere: false }, { isThere: true }], [{ tab: 'files' }, { tab: 'git' }]]) {
    Object.assign(p.state, state);
    assert.equal(p.f5(), false, JSON.stringify(state));
    Object.assign(p.state, back);
  }
  for (const more of [{ ctrlKey: true }, { shiftKey: true }, { repeat: true }, { defaultPrevented: true, preventDefault: () => assert.fail() }]) p.f5(more);
  assert.deepEqual(p.did, []);
});

test('"Fetch" says when that was last, can be stopped, and is not there without an origin', () => {
  const { menu } = page();
  assert.equal(menu.fetch(null), null);
  assert.equal(menu.fetch({ canFetch: false }), null);
  const { label, hint } = menu.fetch({ canFetch: true, since: 'last fetched 2h ago' });
  assert.deepEqual([label, hint], ['Fetch', 'last fetched 2h ago']);
  assert.equal(menu.fetch({ canFetch: true, isBusy: true }).label, 'Stop fetching');
});

test('the quick switcher has what is behind the dots, for the view on screen', () => {
  const p = page('worktrees');
  const names = () => Array.from(p.menu.actions(), ({ name }) => name);
  assert.deepEqual(names(), ['Refresh the Git tab', 'Fetch from origin', 'Clean up worktrees…']);
  for (const action of p.menu.actions()) action.run();
  assert.deepEqual(p.did, ['worktrees', 'fetch', 'clean']);
  p.state.cleanUp = false;
  assert.equal(names().length, 2);
  p.state.view = 'history';
  assert.deepEqual(names(), ['Refresh the Git tab']);
  p.state.tab = 'files';
  assert.deepEqual(names(), []);
});

/** The line of the Git tab for one branch. behind: main's answer; fetch(): what it says to a fetch. */
function strip(behind, fetch = async () => ({ ok: true })) {
  class Part extends Element {
    append(...nodes) { for (const node of nodes) this.appendChild(node); }
  }
  const context = vm.createContext({
    document: { activeElement: null }, tellIn: (el, text) => { el.textContent = text; }, formatDate: () => '2h ago',
    makeEl: (tag, className = '', text = '') => Object.assign(new Part(tag), { className, textContent: text }),
    window: { api: { gitLand: async (action) => (action === 'behind' ? { ok: true, branch: 'a', main: { name: 'main', branch: 'origin/main', remote: true }, canFetch: true, at: 1, counts: { a: behind.n } } : fetch()) } },
  });
  vm.runInContext(read('branch-behind.js'), context);
  const line = context.window.BranchBehind.strip({ place: {}, onlyBehind: true });
  const [text, bring, stop, said] = line.root.children;
  return { line, text, bring, stop, said };
}

test('a branch that has all of the main one has no line, and "Fetch" is known to the menu', async () => {
  const { line } = strip({ n: 0 });
  assert.equal(line.fetchState(), null, 'nothing is known yet');
  await line.load();
  assert.equal(line.root.hidden, true);
  assert.deepEqual([line.fetchState().canFetch, line.fetchState().since], [true, 'last fetched 2h ago']);
});

test('a branch that is behind says so with the way to bring it in, and no second Fetch', async () => {
  const { line, text, bring, stop } = strip({ n: 2 });
  await line.load();
  assert.deepEqual([line.root.hidden, text.textContent, bring.hidden, stop.hidden], [false, '2 commits behind origin/main, last fetched 2h ago', false, true]);
});

test('a fetch out of the menu is seen while it runs, can be stopped there, and what went wrong stays', async () => {
  let answer;
  const { line, stop, said } = strip({ n: 0 }, () => new Promise((done) => { answer = done; }));
  await line.load();
  const run = line.fetchState().run();
  assert.deepEqual([line.root.hidden, stop.hidden, stop.textContent, line.fetchState().isBusy], [false, false, 'Stop', true]);
  await nextTurn();
  answer({ ok: false, error: 'No answer from origin.' });
  await run;
  assert.deepEqual([line.root.hidden, stop.hidden, said.textContent], [false, true, 'No answer from origin.']);
});
