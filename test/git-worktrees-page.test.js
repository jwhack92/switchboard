'use strict';
// The Worktrees view (public/git-worktrees-view.js) when it is closed during a
// look, on a page that is faked. What main does then: git-worktrees-loss.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { Element } = require('../test-support/fake-page');

const nextTurn = () => new Promise(setImmediate);

/** The view with one worktree in it; asked: what the page asked of main. check() waits until it is told. */
function openView() {
  class Part extends Element {
    append(...nodes) { for (const node of nodes) this.appendChild(typeof node === 'string' ? Object.assign(new Part('text'), { textContent: node }) : node); }
    replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
    get childNodes() { return this.children; }
    get isConnected() { return true; }
    all() { return this.children.flatMap((child) => [child, ...child.all()]); }
    querySelectorAll(selector) { return this.all().filter((one) => one.classList.contains(selector.slice(1))); }
  }
  const asked = [];
  const shown = []; // the dialogs
  const tells = []; // one for each time it was drawn
  let answer;
  const entries = ['/r', '/w/fix'].map((at, i) => ({ path: at, main: !i, branch: 'b', head: '1', locked: null, sessions: { count: 0, running: 0, at: 0 }, commit: null, stays: [] }));
  const answers = { list: { ok: true, entries }, details: { ok: true, changed: 0, untracked: 0, only: 0, stays: [] }, stop: { ok: true } };
  const context = vm.createContext({
    console, Date, Map, Set,
    makeEl: (tag, className = '', text) => Object.assign(new Part(tag), { className }, text === undefined ? {} : { textContent: text }),
    PICONS: { branch: () => '', plus: () => '', terminal: () => '', folder: () => '' },
    formatDate: () => '', pathBasename: (name) => name.split('/').pop(), rememberFocus: () => () => {},
    WorktreeDialogs: { ignoredText: () => '', lostText: () => '' },
    confirmDialog: async () => { shown.push('question'); return false; }, alertDialog: async (text) => { shown.push(text); },
    watchOnScreen: (_host, tell) => { tells.push(tell); return () => {}; },
    window: { api: { gitLand: async () => ({ ok: true, merges: [] }), gitWorktrees: async (action) => { asked.push(action); return action === 'check' ? new Promise((resolve) => { answer = resolve; }) : answers[action]; } } },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'git-worktrees-view.js'), 'utf8'), context);
  const body = new Part();
  const { GitWorktrees } = context.window;
  return {
    asked, shown, tell: (visible) => tells.at(-1)(visible), answer: (what) => answer(what),
    draw: (id) => GitWorktrees.render({ id }, body, '/r'),
    pressRemove: () => body.children.at(-1).querySelectorAll('.wt-remove').at(-1).onclick(),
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
