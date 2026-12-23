'use strict';
// The Worktrees view (public/git-worktrees-view.js) when it is closed during a
// look, on a page that is faked. What main does then: git-worktrees-loss.test.js.

const test = require('node:test');
require('../test-support/quick-timers').restingHere(1200); // so long a first list waits at most, and it has come
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element } = require('../test-support/fake-page');

const idleFetcher = () => ({ forMenu: () => null, isActive: () => false, isBusy: () => false, forget: () => {}, said: '' });
const nextTurn = () => new Promise(setImmediate);

/** The view with one worktree in it; asked: what the page asked of main. check() waits until it is told. */
function openView({ entries, details, gitLand = async () => ({ ok: true, merges: [] }), pulls = {}, globals = {} } = {}) {
  class Part extends Element {
    append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? Object.assign(new Part('text'), { textContent: node }) : node); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
    replaceWith(node) { const { children } = this.parentElement; children[children.indexOf(this)] = node; node.parentElement = this.parentElement; }
    get childNodes() { return this.children; }
    get isConnected() { return true; }
    all() { return this.children.flatMap((child) => [child, ...child.all()]); }
    querySelectorAll(selector) { return this.all().filter((one) => one.classList.contains(selector.slice(1))); }
  }
  const asked = [];
  const shown = []; // the dialogs
  const tells = []; // one for each time it was drawn
  let answer;
  let menu = []; // the one that was opened last
  entries ||= ['/r', '/w/fix'].map((at, i) => ({ path: at, main: !i, branch: 'b', head: '1', locked: null, sessions: { count: 0, running: 0, at: 0 }, commit: null, stays: [] }));
  const answers = { list: { ok: true, entries }, details: details || { ok: true, changed: 0, untracked: 0, only: 0, stays: [] }, stop: { ok: true }, pulls: { ok: true, pulls } };
  const context = vm.createContext({
    console, Date, Map, Set,
    makeEl: (tag, className = '', text) => Object.assign(new Part(tag), { className }, text === undefined ? {} : { textContent: text }),
    PICONS: { branch: () => '', plus: () => '', terminal: () => '', folder: () => '', trash: () => '' },
    showContextMenu: (items) => { menu = items; },
    formatDate: () => '', pathBasename: (name) => name.split('/').pop(), rememberFocus: () => () => {},
    WorktreeDialogs: { ignoredText: () => '', lostText: () => '' },
    confirmDialog: async () => { shown.push('question'); return false; }, alertDialog: async (text) => { shown.push(text); },
    watchOnScreen: (_host, tell) => { tells.push(tell); return () => {}; },
    GitPageMenu: { button: (_label, _title, items) => Object.assign(new Part('button'), { className: 'gp-more', onclick: () => { menu = items().filter(Boolean); } }), fetch: () => null, refresh: () => ({ label: 'Refresh' }) },
    BranchBehind: { fetcher: idleFetcher },
    setTimeout,
    ...globals,
    window: { ...globals, api: { gitLand, gitWorktrees: async (action) => { asked.push(action); return action === 'check' ? new Promise((resolve) => { answer = resolve; }) : answers[action]; } } },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'git-worktrees-view.js'), 'utf8'), context);
  const body = new Part();
  const { GitWorktrees } = context.window;
  return {
    asked, shown, tell: (visible) => tells.at(-1)(visible), answer: (what) => answer(what),
    body, draw: (id) => GitWorktrees.render({ id }, body, '/r'),
    changed: () => GitWorktrees.pullsChanged(), all: () => body.children.at(-1).all(),
    /** The menu of the last one. */
    more: () => { body.children.at(-1).querySelectorAll('.wt-more').at(-1).onclick(); return menu; },
    pressRemove() { this.more().find(({ label }) => label === 'Remove…').onClick(); },
  };
}

async function looking() {
  const view = openView();
  view.draw('p');
  view.tell(true);
  for (let i = 0; i < 5; i += 1) await nextTurn();
  view.pressRemove();
  await nextTurn();
  assert.equal(view.asked.at(-1), 'check');
  return view;
}

test('a look before the question ends when the view is closed, and nothing is asked any more', async () => {
  const view = await looking();
  view.tell(false);
  assert.equal(view.asked.at(-1), 'stop');
  view.answer({ ok: false, error: 'stopped' });
  await nextTurn();
  assert.deepEqual(view.shown, []);
});

test('it ends as well when another project takes its place, and goes on when the same one is drawn anew', async () => {
  const view = await looking();
  view.draw('p');
  assert.equal(view.asked.at(-1), 'check');
  view.draw('q');
  assert.equal(view.asked.at(-1), 'stop');
});

test('between the press on a button and the letting go nothing is drawn anew: the button would go, and the click with it', async () => {
  const heard = new Map();
  const timers = [];
  const pulls = {};
  const view = openView({ pulls, globals: {
    addEventListener: (type, fn) => heard.set(type, fn), removeEventListener: (type) => heard.delete(type), setTimeout: (fn) => timers.push(fn),
  } });
  view.draw('p');
  view.tell(true);
  for (let i = 0; i < 5; i += 1) await nextTurn();
  timers.splice(0);
  const host = view.body.children.at(-1);
  const top = () => host.querySelectorAll('.wt-row').at(-1).children[0]; // has the buttons
  const before = top();
  for (const fn of host.listeners.pointerdown || []) fn();
  pulls['/w/fix'] = { url: 'u' };
  view.changed();
  for (let i = 0; i < 5; i += 1) await nextTurn();
  assert.equal(top(), before, 'the same buttons');
  heard.get('pointerup')?.();
  assert.equal(top(), before, 'also until the click has come');
  timers.forEach((fn) => fn());
  assert.notEqual(top(), before, 'then what changed');
  assert.equal(heard.size, 0);
});

/** Three worktrees, of which only the first is behind. */
async function several() {
  const opened = [];
  const entries = [['/r', 'main'], ['/w/a', 'a'], ['/w/b', 'b'], ['/w/none', '']].map(([at, branch], i) => ({ path: at, main: !i, branch, head: '12345678', locked: null, sessions: { count: 0, running: 0, at: 0 }, commit: null, stays: [] }));
  const pulls = { '/w/b': { url: 'u' } };
  const view = openView({
    entries, pulls,
    gitLand: async (action) => (action === 'behind' ? { ok: true, main: { name: 'main', branch: 'origin/main', remote: true }, counts: { main: 0, a: 2, b: 0 } } : { ok: true, merges: [] }),
    globals: {
      BranchBehind: { fetcher: () => ({ ...idleFetcher(), said: '' }), sinceText: () => '', behindText: () => '', bringLabel: () => 'Bring', several: (what) => opened.push(['bring', what.items.map(({ branch }) => branch)]) },
      GitLand: { open: (what) => opened.push(['merge', what.branches]) }, WorktreePulls: { buildFor: (one) => one && Object.assign(new Element('button'), { className: 'wt-pull', all: () => [] }) },
    },
  });
  view.draw('p');
  view.tell(true);
  for (let i = 0; i < 8; i += 1) await nextTurn();
  const named = (name) => view.all().find((one) => one.attributes['aria-label'] === name);
  const choose = (name) => { const box = named(`Choose ${name}`); box.checked = true; box.onchange(); };
  return { view, opened, named, choose };
}

test('the worktrees to merge are chosen in the list; the main branch and one without a branch are not among them', async () => {
  const { opened, named, choose } = await several();
  assert.ok(!named('Choose r') && !named('Choose none'));
  assert.equal(named('Merge the 0 chosen branches into another branch').hidden, true, 'nothing to press until one is chosen');
  choose('b');
  choose('a');
  assert.equal(named('Merge the 2 chosen branches into another branch').hidden, false);
  named('Merge the 2 chosen branches into another branch').onclick();
  assert.deepEqual(JSON.parse(JSON.stringify(opened)), [['merge', ['a', 'b']]], 'in the order of the list');
});

test('a pull request stands at its worktree, and is asked of main again when one has changed, but only on screen', async () => {
  const { view } = await several();
  assert.equal(view.all().filter((one) => one.classList.contains('wt-pull')).length, 1);
  const count = () => view.asked.filter((action) => action === 'pulls').length;
  assert.equal(count(), 1);
  view.changed();
  assert.equal(count(), 2);
  await nextTurn();
  view.tell(false);
  view.changed();
  assert.equal(count(), 2);
  view.tell(true);
  assert.equal(view.asked.filter((action) => action === 'list').length, 2, 'all is read anew then');
});

/** What a row says, by its path. */
async function rowsOf(entries, { counts = {}, ...facts } = {}) {
  const view = openView({
    entries,
    gitLand: async (action) => (action === 'behind' ? { ok: true, main: { name: 'main', branch: 'origin/main', remote: true }, counts } : { ok: true, merges: [] }),
    globals: { BranchBehind: { fetcher: () => ({ ...idleFetcher(), said: '' }), sinceText: () => 'last fetched 2h ago', behindText: (n) => `${n} behind`, bringLabel: () => 'Bring' } },
    details: { ok: true, changed: 0, untracked: 0, only: 0, stays: [], ...facts },
  });
  view.draw('p');
  view.tell(true);
  for (let i = 0; i < 8; i += 1) await nextTurn();
  const factsIn = (row) => row.all().filter((one) => one.classList.contains('wt-fact')).map((one) => one.textContent);
  return { view, said: Object.fromEntries(view.all().filter((one) => one.classList.contains('wt-row')).map((row) => [row.dataset.path, factsIn(row)])) };
}

const entry = (at, more) => ({ path: at, main: at === '/r', branch: at.slice(3) || 'main', head: '12345678', locked: null, sessions: { count: 0, running: 0, at: 0 }, commit: null, stays: [], ...more });

test('a row says what is open in a worktree, and nothing of what is not', async () => {
  const quiet = await rowsOf([entry('/r'), entry('/w/a')], { counts: { main: 0, a: 0 } });
  assert.deepEqual(quiet.said, { '/r': [], '/w/a': [] });
  const open = await rowsOf([entry('/r'), entry('/w/a', { sessions: { count: 3, running: 1, at: 1 } })], { counts: { main: 0, a: 2 }, changed: 1, only: 4 });
  assert.deepEqual(open.said['/w/a'], ['1 session running', '1 file not committed', '4 commits only here', '2 behind']);
});

test('what is behind the dots of a worktree: its path, a terminal, its folder, its size and the way out, but no way out for the main folder', async () => {
  const { view } = await rowsOf([entry('/r'), entry('/w/a')]);
  assert.deepEqual(Array.from(view.more(), (item) => item.head || item.label || '-'), ['/w/a', 'Terminal', 'Open folder', 'Copy path', 'Size on disk', '-', 'Remove…']);
  const main = await rowsOf([entry('/r')]);
  assert.deepEqual(Array.from(main.view.more(), (item) => item.head || item.label), ['/r', 'Terminal', 'Open folder', 'Copy path', 'Size on disk']);
});

test('how far the branches are behind comes late: its line was kept free and stays, and is gone when the page is drawn anew', async () => {
  let answer;
  const gitLand = (action) => (action === 'behind' ? new Promise((resolve) => { answer = resolve; }) : Promise.resolve({ ok: true, merges: [] }));
  const view = openView({ gitLand, globals: { setTimeout: (done) => setImmediate(done), BranchBehind: { fetcher: idleFetcher, sinceText: () => '' } } }); // the wait is over at once
  const base = () => view.all().filter((one) => one.classList.contains('wt-base'));
  const settle = async () => { for (let i = 0; i < 8; i += 1) await nextTurn(); };
  view.draw('p');
  view.tell(true);
  await settle();
  assert.deepEqual([view.all().filter((one) => one.classList.contains('wt-row')).length, base().length], [2, 1], 'the list does not wait for ever');
  assert.ok(base()[0].classList.contains('late'));
  answer({ ok: true, main: { name: 'main', branch: 'main' }, counts: {}, canFetch: false });
  await settle();
  assert.equal(base().length, 1, 'nothing to say: the rows do not go up');
  view.draw('p');
  assert.equal(base().length, 0);
});

test('what came of a fetch goes when another repository was on the page', async () => {
  const forgot = [];
  const view = openView({ globals: { BranchBehind: { fetcher: () => ({ ...idleFetcher(), isActive: () => true, forget: (isOther) => forgot.push(isOther) }), sinceText: () => 'x' } },
    gitLand: async (action) => (action === 'behind' ? { ok: true, main: { name: 'main', branch: 'main' }, counts: {}, canFetch: true } : { ok: true, merges: [] }) });
  view.draw('p');
  view.tell(true);
  for (let i = 0; i < 8; i += 1) await nextTurn();
  view.draw('p');
  view.draw('q');
  view.draw('p');
  assert.deepEqual(forgot, [false, true]);
});
