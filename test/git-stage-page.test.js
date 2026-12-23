'use strict';
// The page's side of "Stage" (public/git-stage.js): what it tells main, asks and says.

const test = require('node:test');
const assert = require('node:assert/strict');
const { createGitStage } = require('../public/git-stage');

/** Runs it with an element that knows only what this module uses. */
function page(t, changes, answer, options = {}) {
  const said = { asked: [], done: [], alerts: [], questions: [] };
  const element = () => ({ children: [], attributes: {}, append(...all) { this.children.push(...all); }, focus() { document.activeElement = this; },
    setAttribute(name, value) { this.attributes[name] = value; }, getAttribute(name) { return this.attributes[name]; } });
  const before = Object.fromEntries(['document', 'alertDialog', 'confirmDialog'].map((name) => [name, globalThis[name]]));
  t.after(() => Object.assign(globalThis, before));
  Object.assign(globalThis, {
    document: { createElement: element, activeElement: null },
    alertDialog: async (text, { title }) => { said.alerts.push([title, text]); },
    confirmDialog: async (text, { title }) => { said.questions.push(title); return said.yes; },
  });
  const stage = createGitStage({ listed: () => changes, done: (now, text) => said.done.push(text), ask: async (files, on) => { said.asked.push([files, on]); return answer; }, ...options });
  return { stage, said };
}
const change = (path, code, more) => ({ path, code, oldPath: null, status: 'modified', indexStatus: code[0], worktreeStatus: code[1], stamp: `now ${path}`, ...more });

test('main is told what was on screen: for one file the diff, for all the list', async (t) => {
  const files = [change('a', ' M'), change('b', '??', { stamp: null, listedAt: 5 })];
  const { stage, said } = page(t, files, { changes: [], left: [] }, { seen: () => 'older' });
  await stage.toggle(files[0]);
  assert.deepEqual(said.asked.pop(), [[{ path: 'a', code: ' M', oldPath: null, stamp: 'older', listedAt: undefined }], true]);
  assert.deepEqual(said.done, ['Staged: a']);
  stage.paintAll();
  await stage.el.children[1].onclick();
  assert.deepEqual(said.asked.pop()[0].map((file) => [file.path, file.stamp, file.listedAt]), [['a', 'now a', undefined], ['b', null, 5]]);
});

test('what was left out is said, with the reason, and is not counted as done', async (t) => {
  const files = ['a', 'b', 'c'].map((name) => change(name, ' M'));
  const { stage, said } = page(t, files, { changes: [], left: [{ path: 'b', why: 'was changed' }, { path: 'c', why: 'was changed' }] });
  stage.paintAll();
  stage.el.children[1].onclick();
  await new Promise(setImmediate);
  assert.deepEqual(said.done, ['Staged: 1 file']);
  assert.deepEqual(said.alerts, [['Not staged: 2 files', 'b\nc\nEach was changed.']]);
});

test('a file that is staged and gone from the disk: its only copy goes after a question', async (t) => {
  const kept = [change('m', 'MM'), change('d', 'D ', { status: 'deleted' }), change('e', ' D', { status: 'deleted' })];
  for (const code of ['AD', 'MD', 'RD', 'CD', 'TD']) {
    const one = change('gone', code);
    const { stage, said } = page(t, [one, ...kept], { changes: [], left: [] });
    said.yes = false;
    await stage.toggle(one); // stages the deletion
    await stage.buttons(one).unstage.onclick();
    await new Promise(setImmediate);
    assert.equal(said.asked.length, 0, 'the answer was no');
    assert.equal(said.questions.length, 2);
    assert.match(said.questions[0], /“gone”/);
    said.yes = true;
    await stage.toggle(one);
    assert.equal(said.asked.length, 1);
  }
  const { stage, said } = page(t, kept, { changes: [], left: [] });
  for (const one of kept) await stage.toggle(one);
  assert.deepEqual([said.questions.length, said.asked.length], [0, 3]);
});

test('"Stage all" and "Unstage all" are there only when they can do something, and the keyboard goes to the other one', async (t) => {
  const files = [change('a', ' M')];
  const { stage } = page(t, files, { changes: [], left: [] }, { ask: async () => { files[0] = change('a', files[0].code === ' M' ? 'M ' : ' M'); return { changes: [], left: [] }; } });
  const [, all, none] = stage.el.children;
  const seen = () => [!all.hidden, !none.hidden];
  stage.paintAll();
  assert.deepEqual(seen(), [true, false]);
  all.focus();
  all.onclick();
  await new Promise(setImmediate);
  assert.deepEqual(seen(), [false, true]);
  assert.equal(document.activeElement, none);
  none.onclick();
  await new Promise(setImmediate);
  assert.equal(document.activeElement, all);
  files.push(change('b', 'M '));
  stage.paintAll();
  assert.deepEqual(seen(), [true, true]);
});
