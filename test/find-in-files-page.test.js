'use strict';
// public/find-in-files.js: the field, the list under it and its keys. The page
// is a fake, and the test plays main. Where the field stands in the Files panel
// and in the Files tab is tested in file-panel.test.js and project-files-editor.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Element } = require('../test-support/fake-page');
const { create, summary } = require('../public/find-in-files.js');

let hear = null; // the page has one listener for all fields
const api = { onFindInFiles: (fn) => { hear = fn; } };

function field() {
  const page = { asked: [], stopped: [], opened: [], left: 0, cleared: 0, timers: new Set(), hears: {}, focused: null };
  Object.assign(api, { findInFiles: (request) => page.asked.push(request), stopFindInFiles: (id) => page.stopped.push(id) });
  const body = new Element('body');
  const document = {
    body, hidden: false, get activeElement() { return page.focused && body.contains(page.focused) ? page.focused : body; },
    createElement: (tag) => { const el = new Element(tag); el.focus = () => { page.focused = el; el.emit('focus'); }; return el; },
    createTextNode: (text) => Object.assign(new Element(), { textContent: text }),
    addEventListener: (type, fn) => { page.hears[type] = fn; }, removeEventListener: (type) => { delete page.hears[type]; },
  };
  const finder = create({
    api, document, open: (path, place) => page.opened.push([path, place]), leave: () => { page.left += 1; }, onClear: () => { page.cleared += 1; },
    setTimer: (run) => { const timer = { run }; page.timers.add(timer); return timer; }, clearTimer: (timer) => page.timers.delete(timer),
  });
  finder.setFolder('/work/app');
  finder.mount(body, null);
  const input = finder.el.querySelector('.ff-input');
  Object.assign(page, {
    finder, body, document, input,
    settle: () => { for (const timer of [...page.timers]) { page.timers.delete(timer); timer.run(); } },
    type: (words) => { input.value = words; input.emit('input'); },
    search: (words) => { page.type(words); page.settle(); return page.asked.at(-1).id; },
    key: (key, more) => input.emit('keydown', { key, ...more }),
    say: (type, more, id = page.asked.at(-1).id) => hear({ type, id, ...more }),
    rows: () => finder.el.all('.ff-row').map((row) => row.textContent),
    selected: () => finder.el.all('.selected').map((row) => row.textContent).join(),
    status: () => finder.el.querySelector('.ff-status').textContent,
  });
  return page;
}

const line = (number, text, marks = [[0, 1]]) => ({ line: number, column: 3, length: 1, text, marks });
const NAMES = { names: [{ path: 'src/a.js', marks: [[4, 5]] }, { path: 'a.md', marks: [[0, 1]] }], total: 2 };
const LINES = { files: [{ path: 'x.txt', lines: [line(4, 'a four'), line(9, 'a nine')] }, { path: 'y.txt', lines: [line(1, 'a one')], cut: true }] };

test('words are searched for once they are quiet, and what ran before is ended at once', () => {
  const page = field();
  page.type('ne');
  page.type('needle');
  assert.equal(page.asked.length, 0);
  page.settle();
  assert.deepEqual(page.asked.map(({ id, ...rest }) => rest), [{ root: '/work/app', words: 'needle', regex: false, fresh: false }]);
  const { id } = page.asked[0];
  page.type('needles');
  assert.deepEqual(page.stopped, [id], 'without waiting for the next search');
  page.say('lines', LINES, id);
  assert.deepEqual(page.rows(), [], 'its late answer is not listed');
});

test('names and lines come one after the other, the lines below their file', () => {
  const page = field();
  page.search('a');
  assert.equal(page.status(), 'Searching…');
  page.say('lines', { files: [LINES.files[0]] });
  page.say('names', NAMES);
  page.say('lines', { files: [{ path: 'x.txt', lines: [line(12, 'a twelve')] }, LINES.files[1]] });
  assert.deepEqual(page.rows(), ['a.jssrc', 'a.md', '4a four', '9a nine', '12a twelve', '1a one']);
  assert.deepEqual(page.finder.el.all('.ff-head').map((head) => head.textContent), ['x.txt3', 'y.txt1+'], 'a file that goes on has one head');
  assert.match(page.finder.el.querySelector('.ff-cut').textContent, /^Only the first 1 /);
  page.say('done', { limits: ['lines'], large: 0 });
  assert.equal(page.status(), '2 files by name, 4 lines in 2 files. There are more lines: type more to narrow it down.');
});

test('text of a file is text, whatever is in it', () => {
  const page = field();
  page.search('b');
  page.say('lines', { files: [{ path: '<i>.js', lines: [line(1, '<img src=x onerror=1>', [[1, 4]])] }] });
  assert.equal(page.rows()[0], '1<img src=x onerror=1>');
  assert.deepEqual(page.finder.el.querySelector('.ff-text').children.map((part) => [part.tagName, part.textContent]), [['DIV', '<'], ['MARK', 'img'], ['DIV', ' src=x onerror=1>']]);
  assert.ok(page.finder.el.all('.ff-text').concat(page.finder.el.all('.ff-name')).every((el) => !el.innerHTML));
});

test('the arrows go through names and lines, Enter opens, and the list and the keyboard stay', () => {
  const page = field();
  page.search('a');
  page.say('names', NAMES);
  page.say('lines', LINES);
  page.key('Enter');
  assert.deepEqual(page.opened.at(-1), ['src/a.js', null], 'the best one without choosing');
  for (let i = 0; i < 2; i += 1) page.key('ArrowDown');
  assert.equal(page.selected(), '4a four');
  assert.equal(page.input.attributes['aria-activedescendant'], page.finder.el.all('.selected')[0].id);
  page.key('Enter');
  assert.deepEqual(page.opened.at(-1), ['x.txt', { line: 4, column: 3, length: 1 }]);
  page.key('PageDown');
  assert.equal(page.selected(), '1a one', 'and end at the last one');
  page.key('ArrowUp');
  assert.equal(page.selected(), '9a nine');
  page.key('Enter', { repeat: true });
  assert.equal(page.opened.length, 2, 'a held Enter opens one');
  page.finder.el.all('.ff-row')[0].click();
  assert.deepEqual([page.opened.length, page.focused === page.input], [3, true]);
});

test('Enter before the answer searches now, and does not open what older words found', () => {
  const page = field();
  page.search('a');
  page.say('names', NAMES);
  page.type('ab');
  page.key('Enter');
  assert.equal(page.asked.length, 2);
  page.key('Enter');
  assert.deepEqual(page.opened, []);
  assert.equal(page.rows().length, 2, 'they stay until something new comes');
  page.say('done', {});
  assert.deepEqual([page.rows(), page.status()], [[], 'Nothing found.']);
});

test('a choice stays when more names come, and the rest of them is one step away', () => {
  const page = field();
  const many = (count) => Array.from({ length: count }, (_, i) => ({ path: `f${i}.js`, marks: [] }));
  page.search('f');
  page.say('names', { names: many(3), total: 3 });
  page.key('ArrowDown');
  page.key('ArrowDown');
  page.say('names', { names: many(10), total: 40 });
  assert.equal(page.selected(), 'f1.js');
  assert.equal(page.rows().at(-1), '34 more files, show');
  page.key('PageDown');
  page.key('Enter');
  assert.equal(page.rows().length, 11);
  assert.equal(page.selected(), 'f6.js');
  assert.match(page.rows().at(-1), /^30 more files: type more/);
  assert.deepEqual(page.opened, []);
});

test('Escape clears, then leaves; held it does neither', () => {
  const page = field();
  page.search('a');
  page.key('Escape');
  assert.deepEqual([page.input.value, page.rows(), page.cleared, page.left], ['', [], 1, 0]);
  assert.equal(page.stopped.length, 1);
  const held = page.key('Escape', { repeat: true });
  assert.deepEqual([held.stopped, page.left], [true, 0]);
  page.key('Escape');
  assert.equal(page.left, 1);
  page.search('b');
  page.type('');
  assert.equal(page.cleared, 1, 'emptied to type other words is not put away');
});

test('nothing runs while it cannot be seen, and what had not ended is searched for again', () => {
  const page = field();
  const id = page.search('a');
  page.document.hidden = true;
  page.hears.visibilitychange();
  assert.deepEqual(page.stopped, [id]);
  page.document.hidden = false;
  page.hears.visibilitychange();
  assert.equal(page.asked.length, 2);
  page.say('done', {});
  page.finder.unmount();
  page.finder.mount(page.body, null);
  page.finder.setVisible(true);
  assert.equal(page.asked.length, 2, 'a search that has ended is not made again');
  page.finder.unmount();
  page.type('late');
  page.settle();
  assert.equal(page.asked.length, 2);
  page.finder.setVisible(true);
  assert.equal(page.asked.at(-1).words, 'late');
});

test('the switch, F5 and another folder search again', () => {
  const page = field();
  page.search('a.b');
  const button = page.finder.el.querySelector('.ff-regex');
  button.click();
  page.settle();
  assert.deepEqual([page.asked.at(-1).regex, button.attributes['aria-pressed']], [true, 'true']);
  page.key('F5');
  assert.equal(page.asked.at(-1).fresh, true);
  page.finder.setFolder('/work/other');
  page.settle();
  assert.equal(page.asked.at(-1).root, '/work/other');
  page.say('done', { error: 'git: missing )' });
  assert.equal(page.status(), 'git: missing )');
});

test('moved to another place it keeps the keyboard, but takes it from nobody', () => {
  const page = field();
  page.input.focus();
  const other = page.body.appendChild(new Element());
  page.focused = null; // taken off the page, it loses it
  page.finder.mount(other, null);
  assert.equal(page.focused, page.input);
  const button = page.focused = page.body.appendChild(new Element());
  page.input.emit('blur');
  page.finder.mount(page.body, null);
  assert.equal(page.focused, button);
});

test('what is said at the end', () => {
  const none = { names: 0, lines: 0, files: 0 };
  assert.equal(summary({ limits: ['time'], large: 2 }, none), 'Nothing found. Stopped after 20 seconds, there may be more. 2 files over 2 MB left out.');
  assert.equal(summary({}, { names: 1, lines: 1200, files: 1 }), '1 file by name, 1,200 lines in 1 file.');
  assert.match(summary({ limits: ['files'] }, none), /too many files/);
});

test('a click on the name above the lines opens the file, as one on a file listed by its name does', () => {
  const page = field();
  page.search('a');
  page.say('lines', LINES);
  const [head] = page.finder.el.all('.ff-head');
  head.emit('click', { target: { closest: () => null } });
  assert.deepEqual(page.opened, [['x.txt', null]]);
  head.emit('click', { target: { closest: () => ({}) } });
  assert.equal(page.opened.length, 1, 'its button for a replace is no click on the name');
});
