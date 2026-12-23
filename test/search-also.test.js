'use strict';
// What the search box finds of the other kind (public/search-also.js): shown beside the list, dropped
// when it comes too late, and never in the way of the list itself.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { cut, load } = require('../test-support/source-cut');
const { El } = require('../test-support/viewer-page');

const FILE = 'public/search-also.js';
const settle = () => new Promise(setImmediate);

function setup() {
  const box = new El();
  const h = { box, asked: [], opened: [], tabs: [], runs: 0, warned: 0 };
  const ask = (kind) => (...args) => new Promise((resolve, reject) => h.asked.push({ kind, args, resolve, reject }));
  h.page = load(fs.readFileSync(path.join(__dirname, '..', FILE), 'utf8'), { file: FILE, globals: {
    document: { getElementById: () => box, createElement: (tag) => new El(tag), querySelector: () => h.under }, setTimeout, clearTimeout,
    window: { api: { searchNotes: ask('notes'), search: ask('sessions') }, NoteList: require('../public/note-list') },
    sessionMap: new Map([['s1', { sessionId: 's1', name: 'Paint it' }], ['s2', { sessionId: 's2' }]]), SessionChains: require('../test-support/no-session-chains'),
    openNote: (note) => h.opened.push(note.path), showJsonlViewer: (session, at) => h.opened.push([session.sessionId, at]),
    searchInput: { value: 'tide', focus() {} }, searchBar: new El(), clickTab: (name) => { h.tabs.push(name); h.page.searchInput.value = ''; },
    runSearch: () => { h.runs++; }, console: { warn() { h.warned++; } },
  } });
  h.texts = () => box.children.map((el) => el.textContent);
  return h;
}

test('the Sessions tab shows the notes, and the count leads to all of them with the same words', async () => {
  const h = setup();
  h.page.searchAlso('sessions', 'tide', false);
  assert.deepEqual([h.asked[0].kind, h.asked[0].args], ['notes', ['tide', false]]);
  h.asked[0].resolve({ count: 1200, top: [1, 2, 3, 4].map((n) => ({ path: `/${n}.md`, title: `N${n}`, where: 'kb' })), reading: true });
  await settle();
  assert.equal(h.box.hidden, false);
  assert.deepEqual(h.texts(), ['1,200 notes match too, more may be found', 'N1kb', 'N2kb', 'N3kb']);
  assert.ok(h.box.children.every((el) => el.tagName === 'BUTTON'));
  h.box.children[2].click();
  assert.deepEqual(h.opened, ['/2.md']);
  h.box.children[0].click();
  assert.deepEqual([h.tabs, h.page.searchInput.value, h.runs], [['memory'], 'tide', 1]);
});

test('the Memory tab shows the sessions; one opens its messages and starts nothing', async () => {
  const h = setup();
  h.page.searchAlso('memory', 'tide', true);
  h.asked[0].resolve({ ids: ['s1', 'gone', 's2'], passages: { s1: { uuid: 'u' } }, coverage: 'whole' });
  await settle();
  assert.deepEqual(h.texts(), ['3 sessions match too', 'Paint it', 's2']);
  h.box.children[1].click();
  assert.deepEqual(h.opened, [['s1', { uuid: 'u' }]]);
});

test('none is no line; a late answer and a failure leave nothing behind; other tabs ask for nothing', async () => {
  const h = setup();
  h.page.searchAlso('sessions', 'a', false);
  h.page.searchAlso('sessions', 'ab', false);
  h.asked[1].resolve({ count: 1, top: [], reading: false });
  await settle();
  assert.deepEqual(h.texts(), ['1 note matches too']);
  h.asked[0].resolve({ count: 9, top: [], reading: false });
  await settle();
  assert.deepEqual(h.texts(), ['1 note matches too']);
  h.page.searchAlso('sessions', 'abc', false);
  h.asked[2].reject(new Error('no'));
  await settle();
  assert.deepEqual([h.box.hidden, h.texts(), h.warned], [true, [], 1]);
  h.page.searchAlso('sessions', 'abcd', false);
  h.page.hideSearchAlso();
  h.asked[3].resolve({ count: 1, top: [], reading: false });
  await settle();
  assert.equal(h.box.hidden, true);
  h.page.searchAlso('sessions', 'x', false);
  h.asked[4].resolve({ count: 0, top: [], reading: false });
  await settle();
  assert.equal(h.box.hidden, true);
  for (const tab of ['projects', 'plans']) h.page.searchAlso(tab, 'x', false);
  assert.equal(h.asked.length, 5);
});

test('what was only found with other words than the typed ones does not "match too"', async () => {
  const h = setup();
  h.page.searchAlso('sessions', 'tdie', false);
  h.asked[0].resolve({ count: 2, top: [], reading: false, instead: ['tide'] });
  await settle();
  assert.equal(h.box.hidden, true);
  for (const more of [{ instead: ['tide'] }, { some: true }]) {
    h.page.searchAlso('memory', 'tdie', false);
    h.asked.at(-1).resolve({ ids: ['s1'], coverage: 'whole', ...more });
    await settle();
    assert.equal(h.box.hidden, true);
  }
});

test('the box comes together with the list, not before it and not after it', async () => {
  const h = setup();
  h.page.searchAlso('sessions', 'tide', false, { isHeld: true });
  h.asked[0].resolve({ count: 1, top: [], reading: false });
  await settle();
  assert.deepEqual(h.texts(), [], 'the list of the last search is still there: it would be pushed down');
  await h.page.searchAlsoWithList();
  assert.deepEqual(h.texts(), ['1 note matches too']);
});

test('the list waits only a moment; what comes later moves no row under the pointer', async () => {
  const h = setup();
  h.box.hidden = true;
  h.page.searchAlso('sessions', 'tide', false, { isHeld: true });
  await h.page.searchAlsoWithList(); // resolves without the answer
  let left;
  h.under = { addEventListener: (type, fn) => { assert.equal(type, 'pointerleave'); left = fn; } };
  h.asked[0].resolve({ count: 1, top: [], reading: false });
  await settle();
  assert.equal(h.box.hidden, true);
  left();
  assert.deepEqual([h.box.hidden, h.texts()], [false, ['1 note matches too']]);

  h.box.hidden = true;
  h.page.searchAlso('sessions', 'tides', false, { isHeld: true });
  await h.page.searchAlsoWithList();
  h.asked[1].resolve({ count: 2, top: [], reading: false });
  await settle();
  h.page.hideSearchAlso();
  left();
  assert.equal(h.box.hidden, true, 'the search is over by now');
});

test('an answer that a later search has overtaken, also a failed one, does not show the box over the list that is still there', async () => {
  for (const isFailed of [false, true]) {
    const h = setup();
    h.page.searchInput.value = 'tide';
    const drawn = [];
    // runSearch() of app.js on the same page.
    const app = load(cut('public/app.js', "const SEARCH_TYPES = {", 'function showSearchAnswer('), { file: 'public/app.js', globals: {
      searchDebounceTimer: null, searchVersion: 0, activeTab: 'sessions', searchTitlesOnly: false, searchShown: null, searchInput: h.page.searchInput,
      setTimeout, clearTimeout, console: { error() {} }, window: h.page.window, showSearchStatus() {}, clearSearch() {},
      searchAlso: h.page.searchAlso, searchAlsoWithList: h.page.searchAlsoWithList, hideSearchAlso: h.page.hideSearchAlso, showSearchAnswer: (_tab, _answer, query) => drawn.push(query),
    } });
    const [list, notes] = ['sessions', 'notes'].map((kind) => (n) => h.asked.filter((one) => one.kind === kind)[n]);
    const first = app.runSearch();
    h.page.searchInput.value = 'tide table';
    const second = app.runSearch();
    notes(1).resolve({ count: 2, top: [], reading: false });
    if (isFailed) list(0).reject(new Error('no')); else list(0).resolve({ ids: [] });
    await first;
    await settle();
    assert.deepEqual([drawn, h.texts()], [[], []], 'it pushed the rows down, and the next list moved them once more');
    list(1).resolve({ ids: [] });
    await second;
    assert.deepEqual([drawn, h.texts()], [['tide table'], ['2 notes match too']]);
  }
});
