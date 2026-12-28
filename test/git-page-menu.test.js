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
/** What git-page-menu.js asks of project-git-view.js, from that file itself. */
const WHERE = /function gitPageProject\(\) \{[\s\S]*?\nconst gitPageView = .*\n/.exec(read('project-git-view.js').replace(/\r\n/g, '\n'))[0];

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
  vm.runInContext(WHERE, context);
  vm.runInContext(read('git-page-menu.js'), context);
  const f5 = (more) => { const e = { key: 'F5', defaultPrevented: false, preventDefault() { e.defaultPrevented = true; }, ...more }; onKey(e); return e.defaultPrevented; };
  return { did, state, f5, menu: vm.runInContext('GitPageMenu', context), context };
}
const at = (...inside) => ({ closest: (selector) => inside.some((one) => selector.split(', ').includes(one)) });

test('F5 reads the view on screen again', () => {
  for (const view of ['changes', 'history', 'worktrees']) {
    const p = page(view);
    assert.equal(p.f5(), true);
    p.state.at = at('#project-viewer');
    p.f5();
    assert.deepEqual(p.did, [view, view]);
  }
});

test('on the page Changes F5 reads the folder and the list again, also with the keyboard in the list, and no project is asked', () => {
  const p = page('history');
  p.context.selectedProject = () => assert.fail('the project of the other tab');
  let folder = { id: 'folder:/w' };
  p.context.ChangesPage = { isOpen: () => true, project: () => folder, view: () => ({ getClientRects: () => [1] }), refresh: () => p.did.push('page') };
  for (const where of ['#changes-viewer', '#changes-content']) { p.state.at = at(where); assert.equal(p.f5(), true); }
  assert.deepEqual(p.did, ['page', 'page']);
  assert.deepEqual(Array.from(p.menu.actions(), ({ name }) => name), ['Refresh the changes']);
  folder = null;
  assert.equal(p.f5(), false, 'without a folder it is the key of page-refresh.js');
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
    window: { api: { gitLand: async (action) => (action === 'behind' ? { ok: true, branch: 'a', main: behind.main === null ? null : { name: 'main', branch: 'origin/main', remote: true }, canFetch: true, at: 1, counts: behind.n === undefined ? {} : { a: behind.n } } : fetch()) } },
  });
  vm.runInContext(read('branch-behind.js'), context);
  const line = context.window.BranchBehind.strip({ place: {}, onlyBehind: true });
  const [text, bring, stop, said] = line.root.children;
  return { line, text, bring, stop, said };
}

test('a branch that has all of the main one has no line, and "Fetch" is known to the menu', async () => {
  const { line } = strip({ n: 0 });
  const { canFetch, isUnknown, later } = line.fetchState();
  assert.deepEqual([canFetch, isUnknown], [false, true], 'nothing is known yet');
  later.catch(() => {});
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

// On no branch (a commit that was checked out), and on the local main branch before the first fetch, main has no number for it.
test('a fetch out of the menu is seen too where no branch is counted', async () => {
  let answer;
  const { line, bring, stop, said } = strip({}, () => new Promise((done) => { answer = done; }));
  await line.load();
  assert.equal(line.root.hidden, true);
  const run = line.fetchState().run();
  assert.deepEqual([line.root.hidden, stop.hidden, bring.hidden, said.textContent], [false, false, true, 'Asking origin what is new…']);
  await nextTurn();
  answer({ ok: false, error: 'The remote “origin” refused the sign-in.' });
  await run;
  assert.deepEqual([line.root.hidden, stop.hidden, said.textContent], [false, true, 'The remote “origin” refused the sign-in.']);
});

/** The Changes page with the line of branch-behind.js and the button of pull-make.js. behind, facts: main's answers. */
function changesPage({ behind = async () => ({ n: 0 }), facts = async () => ({ ok: true, applies: false }) } = {}) {
  class Part extends Element {
    append(...nodes) { for (const node of nodes) this.appendChild(node); }
    after(node) { const { parentElement } = this; node.remove(); parentElement.insertBefore(node, this.nextElementSibling); }
    get nextElementSibling() { const all = this.parentElement?.children || []; return all[all.indexOf(this) + 1] || null; }
    get previousElementSibling() { const all = this.parentElement?.children || []; return all[all.indexOf(this) - 1] || null; }
    get isConnected() { return this.isPage || !!this.parentElement?.isConnected; }
  }
  const clock = { now: 1e6 };
  const asked = [];
  const context = vm.createContext({
    Date: class extends Date { static now() { return clock.now; } }, document: { activeElement: null }, tellIn: (el, text) => { el.textContent = text; }, formatDate: () => '2h ago', sessionMap: new Map(), activePtyIds: new Set(),
    makeEl: (tag, className = '', text = '') => Object.assign(new Part(tag), { className, textContent: text }),
    window: { api: {
      gitLand: async (action, { projectId }) => {
        asked.push(`${action} ${projectId}`);
        if (action !== 'behind') return { ok: true };
        const { n } = await behind();
        return { ok: true, branch: 'a', main: { name: 'main', branch: 'origin/main', remote: true }, canFetch: true, at: 1, counts: { a: n } };
      },
      pullMake: async (action, { projectId }) => { asked.push(`${action} ${projectId}`); return facts(); },
    } },
  });
  for (const file of ['branch-behind.js', 'pull-make.js']) vm.runInContext(read(file), context);
  const body = new Part();
  body.isPage = true;
  const { BranchBehind, PullMake } = context.window;
  const repo = { path: '/r', git: true, branch: 'a', commits: [{ hash: '1' }], ahead: 0, behind: 0 };
  const settle = async () => { for (let i = 0; i < 8; i += 1) await nextTurn(); };
  return {
    clock, asked, repo, settle, BranchBehind, PullMake,
    /** As renderProjectGitTab does it: a page that is read, or one that is written anew. */
    reading() { body.innerHTML = ''; },
    draw(id) {
      body.innerHTML = '';
      const head = new Part();
      const overview = new Part();
      overview.id = 'git-overview';
      body.append(head);
      head.append(overview);
      for (const part of [PullMake, BranchBehind]) part.place(body, { id }, { repositories: [repo], selectedRepo: '/r' });
    },
    said: () => body.querySelector('.bb-said').textContent,
    line: () => body.querySelector('.bb-line'),
  };
}

test('two that wait for how far a branch is behind wait for the same answer', async () => {
  let answer;
  const { BranchBehind, repo, settle, asked } = changesPage({ behind: () => new Promise((done) => { answer = done; }) });
  const done = [];
  BranchBehind.ready({ id: 'p' }, repo).then(() => done.push(1));
  BranchBehind.ready({ id: 'p' }, repo).then(() => done.push(2));
  await settle();
  assert.deepEqual([done, BranchBehind.isKnown({ id: 'p' }, repo), asked], [[], false, ['behind p']]);
  answer({ n: 1 });
  await settle();
  assert.deepEqual([done, BranchBehind.isKnown({ id: 'p' }, repo)], [[1, 2], true]);
  assert.equal(BranchBehind.isKnown({ id: 'p' }, { ...repo, branch: 'b' }), false, 'not for another branch');
});

test('while another project is read, the quick switcher does not fetch in the one before', async () => {
  const { BranchBehind, draw, reading, settle } = changesPage();
  draw('p');
  await settle();
  assert.equal(BranchBehind.fetchState().canFetch, true);
  reading();
  assert.equal(BranchBehind.fetchState(), null);
});

test('"Fetched." goes with a look at another project, and a minute later when the page is written anew', async () => {
  const { BranchBehind, draw, settle, said, line, clock } = changesPage();
  const fetchNow = async () => { await settle(); await BranchBehind.fetchState().run(); await settle(); };
  draw('p');
  await fetchNow();
  draw('p');
  assert.equal(said(), 'Fetched.', 'the page is written anew at each change of a session');
  draw('q');
  draw('p');
  assert.deepEqual([said(), line().hidden], ['', true]);
  await fetchNow();
  assert.equal(said(), 'Fetched.');
  clock.now += 61_000;
  draw('p');
  assert.equal(said(), '');
});

test('what was asked about a pull request for a page that nobody saw is asked again', async () => {
  const { PullMake, repo, draw, settle, asked, clock } = changesPage();
  const count = () => asked.filter((what) => what === 'facts p').length;
  PullMake.ready({ id: 'p' }, repo);
  await settle();
  draw('p');
  assert.equal(count(), 1, 'the page that waited for it');
  draw('q');
  PullMake.ready({ id: 'p' }, repo);
  await settle();
  clock.now += 60_000;
  const before = count();
  draw('p');
  assert.equal(count(), before + 1);
});

test('a menu that is opened before Git has answered has "Fetch", and it says since when once that is known', async () => {
  const { menu } = page();
  const { line, stop, said } = strip({ n: 0 }, async () => ({ ok: false, error: 'This repository has no remote “origin”.' }));
  const entry = menu.fetch(line.fetchState());
  assert.deepEqual([entry.label, entry.hint], ['Fetch', '']);
  const written = [];
  entry.onRow((change) => written.push(change));
  for (let i = 0; i < 6; i += 1) await nextTurn();
  assert.deepEqual(written.map(({ hint }) => hint), ['last fetched 2h ago']);
  // And where there is none, the same line says so: nothing moves under the pointer.
  const none = [];
  menu.fetch({ canFetch: false, isUnknown: true, since: '', run() {}, later: Promise.resolve({ canFetch: false }) }).onRow((change) => none.push(change));
  await nextTurn();
  assert.deepEqual(none.map(({ disabled, title }) => [disabled, title]), [[true, 'This repository has no remote “origin”']]);
  assert.ok(stop && said);
});

test('a fetch that is chosen before anything is known of the branch is seen, and what went wrong stays', async () => {
  let answer;
  const { line, stop, said, text } = strip({ n: 0 }, () => new Promise((done) => { answer = done; }));
  const run = line.fetchState().run(); // the question about the branch is still open
  assert.deepEqual([line.root.hidden, stop.hidden, said.textContent, text.textContent], [false, false, 'Asking origin what is new…', '']);
  await nextTurn();
  answer({ ok: false, error: 'No answer from origin.' });
  await run;
  assert.deepEqual([line.root.hidden, stop.hidden, said.textContent], [false, true, 'No answer from origin.']);
});

test('an origin nothing was fetched from yet names no main branch: "Fetch" is there all the same, and its answer is seen', async () => {
  const { line, said } = strip({ main: null }, async () => ({ ok: false, error: 'No answer from origin.' }));
  await line.load();
  assert.deepEqual([line.root.hidden, line.fetchState().canFetch, line.fetchState().isUnknown], [true, true, false]);
  await line.fetchState().run();
  assert.deepEqual([line.root.hidden, said.textContent], [false, 'No answer from origin.']);
});
