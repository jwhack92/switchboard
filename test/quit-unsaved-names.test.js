'use strict';
// public/quit-question.js: the files it names to main as not saved. The tabs of
// the side panel and the list of unsaved texts are the real ones, because the
// names were once read from a field that the tabs do not have any more.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createContext, runInContext } = require('vm');
const fs = require('fs');
const path = require('path');
const { ROOT } = require('../test-support/source-cut');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');

const text = (value) => ({ length: value.length, toString: () => value });
const snapshot = (filePath, base, now) => ({ filePath, doc: { base }, state: { doc: text(now) }, options: {} });

/** A page with these panels, and one session with these tabs. */
function names({ panels = [], reloaded = [], tabs = [], dialogs = [], more = {} } = {}) {
  let ask;
  const replies = [];
  const window = {
    console, addEventListener() {}, document: { querySelectorAll: () => dialogs }, showStatusNote() {},
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    api: { onQuitQuestion: (heard) => { ask = heard; }, replyQuitQuestion: (step, _token, value) => replies.push([step, [...value]]) },
    ViewerPanel: { all: new Set(panels), reloaded: new Map(reloaded) },
  };
  window.window = window;
  createContext(window);
  const viewer = read('public/viewer-panel.js');
  const from = viewer.indexOf('function unsavedIn(');
  runInContext(viewer.slice(from, viewer.indexOf('\n}\n', from) + 3), window);
  for (const file of ['panel-tabs.js', 'quit-question.js']) runInContext(read(`public/${file}`), window);
  window.openTabs = tabs;
  runInContext(`const filePanelState = new Map([['s1', { tabs: createPanelTabs() }]]);
    for (const tab of openTabs) {
      const { tabs } = filePanelState.get('s1');
      if (tab.type === 'diff') tabs.openDiff(tab); else Object.assign(tabs.openFile(tab.filePath, {}), tab);
    }`, window);
  runInContext(read('public/unsaved-reload.js'), window);
  Object.assign(window, more);
  ask('look', 1);
  if (more.settingsAnswered) return replies;
  assert.equal(replies.length, 1);
  assert.equal(replies[0][0], 'look');
  return replies[0][1].sort();
}

const doc = { base: 'was' };
const panel = {
  _drafts: new Map([['/w/draft.md', { text: 'is', doc }]]), _aside: new Map([['/w/aside.md', [{ text: 'is', doc }]]]),
  _back: [snapshot('/w/under.md', 'was', 'is')], isDirty: () => true, filePath: '/w/open.md', getContent: () => 'is', _doc: doc,
};

test('what stands in a viewer, and text that was kept over a reload and not looked at since', () => {
  assert.deepEqual(names({ panels: [panel], reloaded: [['C:\\w\\kept.md', [{ text: 'is', doc }]]] }),
    ['aside.md', 'draft.md', 'kept.md', 'open.md', 'under.md']);
});

test('a file in a tab behind', () => {
  assert.deepEqual(names({ tabs: [
    { type: 'file', filePath: '/w/behind.md', snapshot: snapshot('/w/behind.md', 'was', 'is') },
    { type: 'file', filePath: '/w/same.md', snapshot: snapshot('/w/same.md', 'was', 'was') },
  ] }), ['behind.md']);
});

test('a diff that was changed, in front or behind; not one that is answered, saved or as it came', () => {
  assert.deepEqual(names({ tabs: [
    { type: 'diff', filePath: '/w/changed.js', draft: 'mine' },
    { type: 'diff', filePath: '/w/answered.js', draft: 'mine', resolved: true },
    { type: 'diff', filePath: '/w/saved.js', draft: 'mine', savedContent: 'mine' },
    { type: 'diff', filePath: '/w/as-it-came.js' },
    { type: 'diff', filePath: '/w/typing.js', lookForDraft() { this.draft = 'the last keys'; } },
  ] }), ['changed.js (diff)', 'typing.js (diff)']);
});

test('what is kept for the next start is not lost, so it is not named; what is only in this window is', () => {
  const kept = { keepUnsavedTexts() {}, isTextKept: (file) => file !== '/w/.env' };
  const open = { ...panel, _drafts: new Map([['/w/draft.md', { text: 'is', doc }], ['/w/.env', { text: 'is', doc }]]), _aside: new Map(), _back: [], filePath: '/w/open.md' };
  assert.deepEqual(names({ panels: [open], more: kept }), ['.env']);
  assert.deepEqual(names({ more: { TypedDrafts: { looseNames: () => ['a text with what looks like a password'], places: () => [], adopt: () => [] }, settingsUnsaved: () => true } }), ['a text with what looks like a password', 'the settings']);
});

test('what was typed in a dialog, and not one with nothing in it', () => {
  assert.deepEqual(names({ dialogs: [{}, { unsavedName: () => null }, { unsavedName: () => 'a scheduled task' }] }), ['a scheduled task']);
});

test('the answer waits for what the settings are saving, for that can be refused', async () => {
  let refused;
  let isWrong = false;
  const replies = names({ more: { settingsAnswered: () => new Promise((resolve) => { refused = resolve; }), settingsUnsaved: () => isWrong } });
  assert.equal(replies.length, 0);
  isWrong = true;
  refused();
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(replies, [['look', ['the settings']]]);
});
