'use strict';
// The box for a commit as it is used (public/git-commit.js): what becomes of the
// message and of the keyboard. And the files selected in the list (git-picked.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { typedDrafts, pageStore } = require('../test-support/typed-drafts');

const source = (name) => fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
const KEY = 'gitCommitText:/w';
const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

/** Just enough of an element. */
function element(document, className = '', text = '') {
  const el = {
    className, textContent: text, value: '', children: [], parentElement: null, attributes: {}, listeners: {}, hidden: false,
    append(...nodes) { for (const node of nodes) { node.parentElement = el; el.children.push(node); } },
    setAttribute(name, value) { el.attributes[name] = value; },
    removeAttribute(name) { delete el.attributes[name]; },
    addEventListener(type, fn) { el.listeners[type] = fn; },
    contains(node) { for (let at = node; at; at = at.parentElement) if (at === el) return true; return false; },
    focus() { document.activeElement = el; },
    classList: { toggle() {} },
    querySelectorAll: () => el.children,
    querySelector: () => null,
    closest: () => el,
  };
  return el;
}

/** One window. `store` is the localStorage all windows share. */
function openWindow(store, api = {}, drafts = undefined) {
  const document = { activeElement: null };
  const found = {};
  const make = (className, text) => element(document, className, text);
  const listeners = {};
  const context = vm.createContext({
    TypedDrafts: drafts, document, console, setTimeout: (...args) => setTimeout(...args).unref(), clearTimeout, requestAnimationFrame: (fn) => fn(), sessionMap: new Map(), sessionFilesName: String, stateForId: () => ({}),
    localStorage: { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, value), removeItem: (key) => store.delete(key) },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    gitEl: (_tag, className, text) => make(className, text),
    gitButton: (className, text) => make(className, text),
    gitNamesText: String, showGitChanges() {},
    window: { api: { projectGitLastCommit: async () => ({ commit: null }), projectGitCommitStop: async () => ({}), ...api } },
  });
  vm.runInContext(`${source('git-commit.js')}\nthis.gitCommit = gitCommit;`, context);
  const slot = make();
  const walk = (el) => { if (el.id) found[el.id.replace('git-commit-', '')] = el; el.children.forEach(walk); };
  const repo = (more) => ({ path: '/w', root: '/w', head: 'h', ahead: 1, operation: null, changes: [{ path: 'a', code: 'M ', staged: true, status: 'modified', inIndex: 'x' }], ...more });
  const place = async (more) => { context.gitCommit.place(slot, { id: 'p' }, repo(more)); walk(slot); await settle(); };
  const type = (text) => { found.text.value = text; found.text.oninput(); };
  return { document, found, place, type, storage: () => listeners.storage({ key: KEY }), said: () => slot.children[0].children[0].textContent };
}
const held = () => { let answer; const asked = new Promise((resolve) => { answer = resolve; }); return { asked, answer }; };
const made = { made: { id: 'i', short: 'i', subject: 's', differs: [] } };
const textIn = (store) => JSON.parse(store.get(KEY) || '{}').text;

test('a message typed in another window while the commit is made stays', async () => {
  const store = new Map();
  for (const [answer, name] of [[made, 'made'], [{ failed: { why: 'no', output: '' } }, 'refused']]) {
    store.clear();
    const commit = held();
    const one = openWindow(store, { projectGitCommit: () => commit.asked });
    const other = openWindow(store);
    await one.place();
    await other.place();
    one.type('first');
    other.storage();
    one.found.btn.onclick();
    other.type('first, and what comes next');
    one.storage(); // it is busy
    commit.answer(answer);
    await settle();
    assert.equal(textIn(store), 'first, and what comes next', name);
    assert.equal(one.found.text.value, 'first, and what comes next', name);
  }
});

test('a message is taken away once its commit is made, also when nothing could be kept', async () => {
  for (const full of [false, true]) {
    const store = new Map();
    if (full) store.set = () => { throw new Error('full'); };
    const answers = [{ failed: { why: 'no', output: '' } }, made];
    const one = openWindow(store, { projectGitCommit: async () => answers.shift() });
    await one.place();
    one.type('first');
    one.found.btn.onclick();
    await settle();
    assert.equal(one.found.text.value, 'first');
    one.found.btn.onclick();
    await settle();
    assert.deepEqual([one.found.text.value, store.has(KEY)], ['', false]);
  }
});

test('words for an amended commit are not lost when it is no longer the last one, nor when git gives no answer', async () => {
  const store = new Map();
  let last = async () => ({ commit: { id: '1', short: '1', subject: 'old', message: 'old', shared: false } });
  const one = openWindow(store, { projectGitLastCommit: () => last() });
  await one.place();
  one.type('a message of its own');
  Object.assign(one.found.amend, { checked: true }).onchange();
  one.type('old, in better words');
  const answers = last;
  last = async () => { throw new Error('timed out'); };
  await one.place({ head: 'h2' });
  last = answers;
  await one.place({ head: 'h2' });
  assert.deepEqual([one.found.text.value, one.found.amend.checked], ['old, in better words', true]);
  last = async () => ({ commit: { id: '2', short: '2', subject: 'theirs', message: 'theirs', shared: false } });
  await one.place({ head: 'h3' });
  assert.equal(one.found.amend.checked, false);
  assert.equal(one.found.text.value, 'a message of its own\n\nold, in better words');
});

test('words for an amended commit that is pushed meanwhile stay in the box, for the next commit', async () => {
  const store = new Map();
  const old = { id: '1', short: '1', subject: 'old', message: 'old', shared: false };
  let last = old;
  const one = openWindow(store, { projectGitLastCommit: async () => ({ commit: last }) });
  await one.place();
  Object.assign(one.found.amend, { checked: true }).onchange();
  one.type('old, in better words');
  last = { ...old, shared: true };
  await one.place({ ahead: 0 });
  assert.deepEqual([one.found.text.value, one.found.amend.checked, textIn(store)], ['old, in better words', false, 'old, in better words']);
});

test('words for an amended commit, written in another window while a new commit is made, are not lost', async () => {
  const store = new Map();
  const commit = held();
  let asked = 0;
  const old = { id: '1', short: '1', subject: 'old', message: 'old', shared: false };
  const one = openWindow(store, { projectGitCommit: () => commit.asked, projectGitLastCommit: async () => { asked += 1; return { commit: old }; } });
  const other = openWindow(store, { projectGitLastCommit: async () => ({ commit: old }) });
  await one.place();
  await other.place();
  one.type('new');
  other.storage();
  one.found.btn.onclick();
  Object.assign(other.found.amend, { checked: true }).onchange();
  other.type('old, in better words');
  commit.answer({ ...made, last: { id: '2', short: '2', subject: 'new', message: 'new', shared: false }, state: { head: '2', ahead: 2 }, changes: [] });
  await settle();
  await one.place({ head: '2', ahead: 2, changes: [] });
  assert.deepEqual([one.found.text.value, one.found.amend.checked, textIn(store), asked], ['old, in better words', false, 'old, in better words', 1]);
});

test('the keyboard on Stop goes to the message when the commit ends by itself', async () => {
  const commit = held();
  const one = openWindow(new Map(), { projectGitCommit: () => commit.asked });
  await one.place();
  one.type('m');
  one.found.btn.onclick();
  one.found.stop.focus();
  commit.answer(made);
  await settle();
  assert.equal(one.found.stop.hidden, true);
  assert.ok(one.document.activeElement === one.found.text);
});

test('Shift+click after the first file has left the screen selects this file, not all above it', () => {
  const document = { activeElement: null };
  const list = element(document);
  for (const name of ['a', 'b', 'c', 'd']) { const row = element(document); row._path = name; list.append(row); }
  const rows = [...list.children];
  let picked = [];
  const context = vm.createContext({ document, gitEl: (_t, name, text) => element(document, name, text), gitButton: (name, text) => element(document, name, text), showContextMenu() {} });
  vm.runInContext(`${source('git-picked.js')}\nthis.make = createGitPicked;`, context);
  const { el } = context.make({ list, listed: () => ['a', 'b', 'c', 'd'].map((name) => ({ path: name })), items: () => [], onDiscard: (changes) => { picked = changes.map((one) => one.path); } });
  const click = (row, keys) => list.listeners.click({ target: row, preventDefault() {}, stopPropagation() {}, ...keys });
  const chosen = () => { el.children[1].onclick(); return picked; };
  click(rows[1], { ctrlKey: true });
  click(rows[3], { shiftKey: true });
  assert.deepEqual([...chosen()], ['b', 'c', 'd']);
  list.children = rows.filter((row) => row._path !== 'b'); // its folder was closed
  click(rows[3], { shiftKey: true });
  assert.deepEqual([...chosen()], ['d']);
});

test('a message with a password is not in the store on the disk, not a beginning of it either, and is there after a reload', async () => {
  const store = new Map();
  const disk = pageStore();
  const drafts = typedDrafts(disk);
  const page = openWindow(store, {}, drafts);
  await page.place();
  const text = 'rotate the password: marlin99';
  for (let i = 1; i <= text.length; i++) {
    page.type(text.slice(0, i));
    assert.doesNotMatch(JSON.stringify([...store.values(), ...disk.kept.values()]), /: m/);
  }
  const next = openWindow(store, {}, drafts);
  await next.place();
  assert.equal(next.found.text.value, text);
  next.type('rotate it');
  assert.equal(textIn(store), 'rotate it');
  assert.equal(drafts.looseNames().length, 0);
});
