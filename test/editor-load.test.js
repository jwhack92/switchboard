'use strict';
// The editor's bundle is not there when a window starts: editor-load.js loads
// it for the first file or diff. Whoever uses a name of it without asking first
// works in every window but a new one, so the places are listed here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { ROOT } = require('../test-support/source-cut');
const { namesOf } = require('../test-support/script-names');

const PUBLIC = path.join(ROOT, 'public');
const read = (name) => fs.readFileSync(path.join(PUBLIC, name), 'utf8');
const html = read('index.html').replace(/<!--[^]*?-->/g, '');
const tags = [...html.matchAll(/<script\b[^>]*>/g)].map(([tag]) => tag);
const scripts = tags.map((tag) => /src="([^"]+)"/.exec(tag)[1]);
const own = scripts.filter((src) => !src.startsWith('../'));

const ASKS = /\b(?:needEditor|readWithEditor)\(/;
// Who uses a name of the bundle, and why it is there by then. A new file belongs
// here only when it asks, or runs in an editor that is open.
const USERS = {
  'editor-load.js': 'loads it',
  'viewer-toolbar.js': 'asks: the colors of a code block',
  'git-changes-view.js': 'asks: the words and colors of a diff',
  'file-panel.js': 'asks: a file, and a diff of the CLI',
  'viewer-panel.js': 'asks for a link; whoever calls open() has asked',
  'viewer-follow.js': 'gets an open editor',
  'symbol-picker.js': 'gets an open editor',
  'reading-size.js': 'tells the editors that are open',
  'preview-place.js': 'gets an open editor',
};
// Who calls open() of a ViewerPanel.
const OPENERS = ['file-panel.js', 'git-file-viewer.js', 'plans-memory-view.js', 'projects-view.js', 'session-files.js'];

test('editor: no script tag loads a bundle, and every one is deferred', () => {
  assert.ok(scripts.length > 150);
  assert.deepEqual(scripts.filter((src) => src.endsWith('-bundle.js')), []);
  assert.deepEqual(tags.filter((tag) => !/ defer /.test(tag)), [], 'this one would run before all the others');
});

test('editor: only the listed scripts use what the bundle brings, and they ask for it', () => {
  const brought = new Set(namesOf(read('codemirror-setup.js'), { module: 'esm' }).set);
  assert.ok(brought.has('createPlanEditor') && brought.has('DiffColors'));
  const users = own.filter((src) => {
    const { uses, members } = namesOf(read(src));
    return [...uses, ...members].some(({ name, of }) => of !== 'api' && brought.has(name)) || src === 'viewer-follow.js' && /root\.cmSetDiskMarks/.test(read(src));
  });
  assert.deepEqual(users.filter((src) => src !== 'editor-load.js').sort(), Object.keys(USERS).filter((src) => src !== 'editor-load.js').sort());
  for (const src of Object.keys(USERS).filter((name) => USERS[name].startsWith('asks'))) assert.match(read(src), ASKS, src);
});

test('editor: every script that opens a file in a viewer asks first', () => {
  const opens = own.filter((src) => /\b(?:\w*[pP]anel)\.open\((?!\))/.test(read(src)));
  assert.deepEqual(opens.sort(), OPENERS);
  for (const src of opens) assert.match(read(src), ASKS, src);
});

/** A window with the real script. scriptTags: what it put into the page; said: the status bar. */
function page() {
  const heard = {};
  const scriptTags = [], said = [], timers = [], inserted = [];
  const window = {
    addEventListener: (type, fn) => { (heard[type] ||= new Set()).add(fn); },
    removeEventListener: (type, fn) => heard[type]?.delete(fn),
    showStatusNote: ({ text }) => said.push(text),
    clearStatusNote: () => said.push(null),
    setTimeout: (fn, ms) => { const timer = { fn, ms }; timers.push(timer); return timer; },
    clearTimeout: (timer) => { if (timer) timer.fn = () => {}; },
    document: {
      activeElement: null,
      head: { append: (script) => scriptTags.push(script) },
      createElement: () => { const on = {}; return { on, addEventListener: (type, fn) => { on[type] = fn; }, setAttribute() {}, remove() { this.gone = true; } }; },
      execCommand: (_what, _ui, text) => inserted.push(text),
    },
  };
  window.window = window;
  vm.runInContext(read('editor-load.js'), vm.createContext(window));
  const fire = (type, event) => { for (const fn of [...heard[type] || []]) fn(event); };
  return {
    window, scriptTags, said, inserted, heard,
    arrives() { window.createEditableViewer = () => {}; scriptTags.at(-1).on.load(); },
    after(ms) { for (const timer of timers.splice(0)) if (timer.ms === undefined || timer.ms <= ms) timer.fn(); else timers.push(timer); },
    key: (key, more = {}) => fire('keydown', { key, target: { closest: () => null }, ...more }),
    press: () => fire('pointerdown', {}),
    focusEditor() {
      const target = { closest: (sel) => sel === '.cm-content', contains: (el) => el === target };
      window.document.activeElement = target;
      fire('focusin', { target });
      this.after(0);
    },
  };
}

test('editor: it is loaded once for all that ask, and not asked for again', async () => {
  const p = page();
  const both = Promise.all([p.window.needEditor(), p.window.needEditor()]);
  assert.equal(p.scriptTags.length, 1);
  assert.equal(p.scriptTags[0].src, 'codemirror-bundle.js');
  p.arrives();
  assert.deepEqual(await both, ['', '']);
  assert.equal(await p.window.needEditor(), '');
  assert.equal(p.scriptTags.length, 1);
  assert.deepEqual(p.said, []);
});

test('editor: a load that takes longer than 200 ms is said, in the place that waits', async () => {
  const p = page();
  const lines = [];
  const place = { append: (line) => lines.push(line) };
  const inPlace = p.window.needEditor(place), without = p.window.needEditor();
  p.after(199);
  assert.deepEqual([lines.length, p.said.length], [0, 0]);
  p.after(200);
  assert.match(lines[0].textContent, /is loading/);
  assert.match(p.said[0], /is loading/);
  p.arrives();
  await Promise.all([inPlace, without]);
  assert.equal(lines[0].gone, true);
  assert.equal(p.said.at(-1), null);
});

test('editor: two files opened at once in one place say it once', async () => {
  const p = page();
  const lines = [];
  const place = { append: (line) => lines.push(line), querySelector: () => lines.find((line) => !line.gone) || null };
  const both = [p.window.needEditor(place), p.window.needEditor(place)];
  p.after(200);
  assert.equal(lines.length, 1);
  p.arrives();
  await Promise.all(both);
  assert.equal(lines[0].gone, true);
});

test('editor: a bundle that is not there is an answer of the read, and the next try loads again', async () => {
  const p = page();
  const answer = p.window.readWithEditor(Promise.resolve({ ok: true, content: 'a' }));
  p.scriptTags[0].on.error();
  assert.deepEqual({ ...await answer, error: '' }, { ok: false, error: '' });
  assert.match((await answer).error, /npm run bundle:codemirror/);
  const again = p.window.readWithEditor(Promise.resolve({ ok: true, content: 'a' }));
  assert.equal(p.scriptTags.length, 2);
  p.arrives();
  assert.deepEqual(await again, { ok: true, content: 'a' });
});

test('editor: letters nobody took while it loaded go into the editor that gets the keyboard', async () => {
  const p = page();
  const ready = Promise.all([p.window.needEditor(), p.window.needEditor()]); // two wait, and the letters come once
  p.key('a');
  p.key('Shift');
  p.key('B');
  p.key('x', { defaultPrevented: true });                                 // a shortcut
  p.key('y', { target: { closest: (sel) => sel.includes('textarea') } }); // typed in a terminal
  p.key(' ', { target: { closest: (sel) => sel.includes('button') } });   // presses the button
  p.arrives();
  await ready;
  p.focusEditor();
  assert.deepEqual(p.inserted, ['aB']);
  p.focusEditor();
  assert.deepEqual(p.inserted, ['aB'], 'once');
});

test('editor: they are dropped when the user does something else first', async () => {
  for (const other of [(p) => p.press(), (p) => p.key('Escape'), (p) => p.key('s', { ctrlKey: true }), (p) => p.after(1000)]) {
    const p = page();
    const ready = p.window.needEditor();
    p.key('a');
    p.arrives();
    await ready;
    other(p);
    p.focusEditor();
    assert.deepEqual(p.inserted, []);
    assert.equal([...Object.values(p.heard)].reduce((n, set) => n + set.size, 0), 0, 'nothing listens any more');
  }
});
