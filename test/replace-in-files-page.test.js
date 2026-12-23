'use strict';
// public/replace-in-files.js in the list of public/find-in-files.js: the second field, its
// keys, the question and what is said. The page is a fake, and the test plays main.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Element } = require('../test-support/fake-page');
globalThis.ReplaceText = require('../public/replace-text');
globalThis.ReplaceInFiles = require('../public/replace-in-files');
const { create } = require('../public/find-in-files');
const { question, outcome, summary, isReplaceKey } = globalThis.ReplaceInFiles;

let hear = null;
const api = { onFindInFiles: (fn) => { hear = fn; }, stopFindInFiles() {} };
let folders = 0;

function field({ answers = [], yes = true } = {}) {
  const page = { asked: [], sent: [], undone: [], stopped: [], opened: [], questions: [], timers: new Set(), focused: null };
  Object.assign(api, {
    findInFiles: (request) => page.asked.push(request),
    replaceInFiles: (request) => { page.sent.push(request); return Promise.resolve(answers.shift()); },
    undoReplaceInFiles: (id) => { page.undone.push(id); return Promise.resolve(answers.shift()); },
    stopReplaceInFiles: (id) => page.stopped.push(id),
  });
  globalThis.confirmDialog = async (text, { title }) => { page.questions.push(`${title}\n${text}`); return yes; };
  const body = new Element('body');
  const document = {
    body, hidden: false, get activeElement() { return page.focused || body; },
    createElement: (tag) => { const el = new Element(tag); el.focus = () => { page.focused = el; el.emit('focus'); }; return el; },
    createTextNode: (text) => Object.assign(new Element(), { textContent: text }),
    addEventListener() {}, removeEventListener() {},
  };
  const finder = create({
    api, document, open: (path, place) => page.opened.push([path, place.line]), leave() {},
    setTimer: (run) => { const timer = { run }; page.timers.add(timer); return timer; }, clearTimer: (timer) => page.timers.delete(timer),
  });
  const root = `/work/${++folders}`;
  finder.setFolder(root);
  finder.mount(body, null);
  const [input, by] = [finder.el.querySelector('.ff-input'), finder.el.querySelector('.ff-by')];
  return Object.assign(page, {
    finder, root, input, by,
    el: (selector) => finder.el.querySelector(selector),
    settle: () => { for (const timer of [...page.timers]) { page.timers.delete(timer); timer.run(); } },
    type: (words) => { input.value = words; input.emit('input'); page.settle(); },
    put: (text) => { by.value = text; by.emit('input'); },
    key: (key, more, el = by) => el.emit('keydown', { key, ...more }),
    say: (type, more) => hear({ type, id: page.asked.at(-1).id, ...more }),
    rows: () => finder.el.all('.ff-line').map((row) => row.children.slice(0, 2).map((part) => part.textContent).join(' ')),
    selected: () => finder.el.all('.selected').map((row) => row.children.slice(0, 2).map((part) => part.textContent).join(' ')).join(),
    status: () => finder.el.querySelector('.ff-status').textContent,
    /** The words, the replacement, and the list for them. */
    list(files = [entry('a.txt', 1, 2), entry('b.txt', 5)]) {
      page.type('old');
      finder.replace();
      page.settle();
      page.put('new');
      page.say('lines', { files });
      page.say('done', { limits: [], large: 0 });
    },
  });
}
const row = (line, nth) => ({ line, column: 5, length: 3, text: 'the old one', marks: [[4, 7]], nth });
const entry = (path, ...lines) => ({ path, sum: `sum of ${path}`, matches: lines.length, lines: lines.map(row) });
const done = (path, count, again = { path, sum: 'next', matches: 0, lines: [] }) => ({ path, state: 'done', count, again });
const tick = () => new Promise((resolve) => setImmediate(resolve));

test('the field opens with its key, and the list is made again for it, with the new text beside the old', () => {
  const page = field();
  page.type('old');
  assert.equal('replace' in page.asked[0], false);
  assert.equal(page.el('.ff-with').style.display, 'none');
  page.key('h', { ctrlKey: true, code: 'KeyH' }, page.input);
  page.settle();
  assert.deepEqual([page.asked.at(-1).replace, page.focused === page.by, page.el('.ff-replace').attributes['aria-expanded']], [true, true, 'true']);
  page.say('lines', { files: [entry('a.txt', 1)] });
  page.put('new');
  assert.deepEqual(page.rows(), ['1 the oldnew one']);
  assert.deepEqual([page.el('.ff-line').title, page.el('.ff-line').attributes['aria-label']], ['old  →  new', 'Line 1: old becomes new']);
  assert.equal(page.asked.length, 2, 'typing it searches for nothing');
  page.key('Escape');
  page.settle();
  assert.deepEqual([page.el('.ff-with').style.display, page.focused === page.input, 'replace' in page.asked.at(-1)], ['none', true, false]);
});

test('an expression: the groups are filled in, and the switches go along', () => {
  const page = field();
  page.el('.ff-regex').click();
  page.el('.ff-whole').click();
  page.el('.ff-case').click();
  page.list([{ path: 'a.txt', sum: 's', matches: 1, lines: [{ ...row(1, 0), groups: ['old', 'ol'], named: { n: 'd' } }] }]);
  page.put('$1-$<n>');
  assert.deepEqual(page.rows(), ['1 the oldol-d one']);
  const { regex, whole, matchCase } = page.asked.at(-1);
  assert.deepEqual([regex, whole, matchCase], [true, true, true]);
});

test('text of a file and what is typed never become markup', () => {
  const page = field();
  page.list([{ path: '<b>.txt', sum: 's', matches: 1, lines: [{ ...row(1, 0), text: '<img src=x>', marks: [[0, 4]] }] }]);
  page.put('<script>');
  assert.equal(page.rows()[0], '1 <img<script> src=x>');
  assert.ok(page.finder.el.all('.ff-text').flatMap((el) => el.children).every((el) => !el.innerHTML));
});

test('Enter shows the first one, then replaces one after the other', async () => {
  const page = field({ answers: [
    { files: [done('a.txt', 1, entry('a.txt', 2))], undo: 7 }, { files: [done('a.txt', 1)], undo: 8 }] });
  page.list();
  page.key('Enter');
  assert.deepEqual([page.selected(), page.sent.length], ['1 the oldnew one', 0]);
  page.key('Enter');
  page.key('Enter');
  await tick();
  assert.deepEqual(page.sent.map(({ id: _id, ...rest }) => rest), [{ root: page.root, words: 'old', matchCase: false, whole: false, regex: false, by: 'new', files: [{ path: 'a.txt', sum: 'sum of a.txt', nth: 0 }] }], 'one at a time');
  assert.deepEqual([page.rows().length, page.selected()], [2, '2 the oldnew one']);
  page.key('Enter');
  await tick();
  assert.deepEqual([page.rows(), page.selected()], [['5 the oldnew one'], '5 the oldnew one']);
  assert.equal(page.status(), 'Replaced 1 match in 1 file.');
  assert.deepEqual(page.questions, []);
  page.key('Enter', { repeat: true });
  assert.equal(page.sent.length, 2, 'a held Enter replaces nothing');
});

test('what was put in and has the words again is not the next one', async () => {
  const again = { path: 'a.txt', sum: 'n', matches: 2, lines: [row(1, 0), { ...row(1, 1), column: 20 }] };
  const page = field({ answers: [{ files: [done('a.txt', 1, again)], undo: 1 }] });
  page.list();
  page.put('old!');
  page.key('ArrowDown');
  page.key('Enter');
  await tick();
  const at = page.finder.el.all('.ff-line').findIndex((el) => el.classList.contains('selected'));
  assert.equal(at, 1);
});

test('all, and all of a file, only after a question with the numbers', async () => {
  const page = field({ yes: false });
  page.list();
  page.key('Enter', { ctrlKey: true });
  await tick();
  assert.deepEqual([page.questions, page.sent], [['Replace 3 matches in 2 files?\n“old” becomes “new”.'], []]);
  globalThis.confirmDialog = async (_text, { title }) => { page.questions.push(title); return true; };
  api.replaceInFiles = async (request) => { page.sent.push(request); return { files: [done('b.txt', 1)], undo: 3 }; };
  page.key('PageDown');
  page.key('PageDown');
  page.key('Enter', { shiftKey: true });
  await tick();
  assert.match(page.questions[1], /^Replace 1 match in 1 file\?/);
  assert.deepEqual(page.sent[0].files, [{ path: 'b.txt', sum: 'sum of b.txt' }]);
  assert.deepEqual(page.rows().length, 2);
  page.finder.el.all('.ff-row-btn')[0].click();
  await tick();
  assert.match(page.questions[2], /^Replace 2 matches in 1 file\?/);
});

test('nothing is replaced from a list that is not whole', async () => {
  const page = field();
  page.type('old');
  page.finder.replace();
  page.settle();
  page.say('lines', { files: [entry('a.txt', 1)] });
  page.key('ArrowDown');
  page.key('Enter');
  page.key('Enter', { ctrlKey: true });
  await tick();
  assert.deepEqual([page.sent, page.questions, page.el('.ff-all').disabled], [[], [], true]);
  page.say('done', {});
  assert.equal(page.el('.ff-all').disabled, false);
  page.input.value = 'other';
  page.input.emit('input');
  page.key('Enter');
  assert.deepEqual([page.sent, page.asked.at(-1).words], [[], 'other'], 'Enter searches for the new words first');
});

test('while it runs the words cannot change, and Escape stops it', async () => {
  const page = field();
  page.list();
  let finish;
  api.replaceInFiles = (request) => { page.sent.push(request); return new Promise((resolve) => { finish = resolve; }); };
  page.key('Enter', { ctrlKey: true });
  await tick();
  assert.deepEqual([page.input.readOnly, page.status(), page.el('.ff-stop').style.display, page.el('.ff-all').style.display], [true, 'Replacing…', '', 'none']);
  page.key('Escape');
  page.key('Escape', {}, page.input);
  assert.deepEqual([page.stopped, page.input.value], [[page.sent[0].id, page.sent[0].id], 'old']);
  finish({ files: [done('a.txt', 2)], left: 1, stopped: true, undo: 9 });
  await tick();
  assert.deepEqual([page.input.readOnly, page.status()], [false, 'Replaced 2 matches in 1 file. Stopped. 1 file was not looked at any more.']);
});

test('a file that was left alone is named, and its list is the new one', async () => {
  const page = field({ answers: [{ files: [done('a.txt', 2), { path: 'b.txt', state: 'changed', again: entry('b.txt', 6, 7) }], undo: 2 }] });
  page.list();
  page.key('Enter', { ctrlKey: true });
  await tick();
  assert.deepEqual(page.rows().map((text) => text[0]), ['6', '7']);
  assert.equal(page.status(), 'Replaced 2 matches in 1 file. Left as it is: b.txt (changed since the search).');
  assert.ok(page.el('.ff-status').classList.contains('ff-failed'));
});

test('Undo takes back the last one first, says so, and searches again', async () => {
  const page = field({ answers: [{ files: [done('a.txt', 2)], undo: 4 }, { files: [done('b.txt', 1)], undo: 5 }, { files: [{ path: 'b.txt', state: 'done', count: 1 }], undo: null }] });
  assert.equal(page.el('.ff-undo').style.display, 'none');
  page.list();
  page.key('PageDown');
  page.key('Enter');
  await tick();
  page.key('Enter');
  await tick();
  const searches = page.asked.length;
  page.el('.ff-undo').click();
  await tick();
  assert.deepEqual([page.undone, page.asked.length], [[5], searches + 1]);
  page.say('done', {});
  assert.match(page.status(), /^Took back 1 match in 1 file\. Nothing found\.$/);
  assert.equal(page.el('.ff-undo').style.display, '', 'the one before it is still there');
});

test('the field keeps the keyboard when the page around it is drawn anew', () => {
  const page = field();
  page.list();
  const other = page.finder.el.parentElement.appendChild(new Element());
  page.focused = null; // taken off the page, it loses it
  page.finder.mount(other, null);
  assert.equal(page.focused, page.by);
});

test('the sentences', () => {
  assert.deepEqual(question({ words: 'a', by: '', matches: 2001, files: 1, listed: 2000, editors: 1, late: true }),
    { title: 'Replace 2,001 matches in 1 file?', message: '“a” is removed.\n1 match is not in the list, and replaced too.\n1 file has text that is not saved: there it is changed in the editor.\nThe search was stopped after 20 seconds, so only what it found is replaced.' });
  const gone = ['a', 'b', 'c', 'd', 'e'].map((path) => ({ path, state: 'gone' }));
  assert.equal(outcome({ files: gone }).text, 'Nothing was replaced. Left as it is: a, b, c, d and 1 more (not there any more).');
  assert.match(outcome({ files: gone }).all, /a, b, c, d, e \(/);
  assert.equal(outcome({ files: [], error: 'No.' }).text, 'Nothing was replaced. No.');
  assert.equal(summary({ odd: 1, limits: ['lines'] }, { matches: 5000, files: 2 }), '5,000 matches in 2 files. Not all of them are listed. 1 file that is not UTF-8 text left out.');
});

test('its key: Ctrl+H, and not Cmd+H, which hides the app', () => {
  const key = (fields) => ({ key: 'h', code: 'KeyH', ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...fields });
  assert.equal(isReplaceKey(key({ ctrlKey: true }), false), true);
  assert.equal(isReplaceKey(key({ ctrlKey: true, shiftKey: true }), false), false, 'that is Help');
  assert.equal(isReplaceKey(key({ metaKey: true }), true), false);
  assert.equal(isReplaceKey(key({ key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true }), true), true);
});

/** An answer that comes when the test says so. */
function held() {
  let give;
  const answer = new Promise((resolve) => { give = resolve; });
  return { answer, give };
}

test('Stop reaches an Undo that runs', async () => {
  const { answer, give } = held();
  const page = field({ answers: [{ files: [done('a.txt', 1)], undo: 7 }, answer] });
  page.list();
  page.key('Enter');
  page.key('Enter');
  await tick();
  page.el('.ff-undo').click();
  page.key('Escape');
  assert.deepEqual([page.undone, page.stopped], [[7], ['undo 7']]);
  give({ files: [], stopped: true, undo: 7 });
  await tick();
});

test('after an Undo a file that is left alone changed since the replace, not since the search', () => {
  assert.match(outcome({ files: [{ path: 'a', state: 'changed' }] }, { back: true }).text, /a \(changed since the replace\)/);
});

test('another folder while a replace runs is searched when it has ended', async () => {
  const { answer, give } = held();
  const page = field({ answers: [answer] });
  page.list();
  page.key('Enter');
  page.key('Enter');
  page.finder.setFolder('/work/other');
  page.settle();
  const before = page.asked.length;
  give({ files: [done('a.txt', 1)], undo: 1 });
  await tick();
  assert.deepEqual(page.asked.slice(before).map(({ root }) => root), ['/work/other']);
});

test('a question that was asked for one folder replaces nothing in another', async () => {
  const { answer, give } = held();
  const page = field({ answers: [{ files: [] }] });
  page.list();
  globalThis.confirmDialog = () => answer;
  page.key('Enter', { ctrlKey: true });
  page.finder.setFolder('/work/copy');
  page.settle();
  page.say('lines', { files: [entry('a.txt', 1, 2), entry('b.txt', 5)] });
  page.say('done', { limits: [], large: 0 });
  give(true);
  await tick();
  assert.deepEqual(page.sent, []);
});

test('a match that is already as wanted does not hold up the ones behind it', async () => {
  const page = field({ answers: [{ files: [{ path: 'a.txt', state: 'same', count: 0 }], undo: null }] });
  page.list();
  page.key('Enter');
  page.key('Enter');
  await tick();
  assert.equal(page.selected(), '2 the oldnew one');
});
