'use strict';
// The view of the notes graph (public/note-graph-view.js) on a small page: what opens it, what closes
// it, who has the keyboard, and that nothing is left running. How it looks, real events and the
// worker itself are checked in the real app (scripts/smoke/run.js, scripts/smoke/graph.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { El } = require('../test-support/viewer-page');
const { cut } = require('../test-support/source-cut');

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');

const ANSWER = {
  folders: ['app', 'Plans'], isCut: false, reading: false, missing: ['later'],
  notes: [
    { kind: 'memory', path: '/a.md', title: 'a.md', where: 'app', folder: 0 },
    { kind: 'memory', path: '/b.md', title: 'b.md', where: 'app', folder: 0 },
    { kind: 'plan', path: '/p.md', title: 'p.md', where: 'Plans', folder: 1 },
  ],
  links: [0, 1, 1, 2, 0, 3],
};

function setup({ open = null, answer = ANSWER, still = false } = {}) {
  const heard = {};
  const frames = [];
  const page = { answer, opened: [], workers: [], drawn: 0, observers: [], asked: 0, moves: 0, faults: 0 };
  const document = {
    hidden: false, activeElement: null,
    createElement: (tag) => new PageEl(tag),
    getElementById: (id) => page.body.querySelector('#' + id),
    addEventListener: (type, fn) => { (heard[type] ||= []).push(fn); },
    removeEventListener: (type, fn) => { heard[type] = heard[type].filter((f) => f !== fn); },
  };
  class PageEl extends El {
    constructor(tag) {
      super(tag);
      this.style.setProperty = (name, value) => { this.style[name] = value; };
      this.offsetHeight = 30;
      this.value = '';
    }
    focus() { document.activeElement = this; }
    matches(sel) { return sel.split(',').some((one) => super.matches(one.trim())); }
    getBoundingClientRect() { return { left: 0, top: 0, width: 800, height: 600 }; }
    setPointerCapture() {}
    getContext() { return new Proxy({}, { get: (o, k) => (k in o ? o[k] : k === 'measureText' ? () => ({ width: 40 }) : (k === 'fillRect' ? () => { page.drawn++; } : () => {})) }); }
  }
  page.body = new PageEl('body');
  page.body.root = true;
  const main = page.body.appendChild(Object.assign(new PageEl(), { id: 'main' }));
  page.terminal = main.appendChild(new PageEl());
  page.settings = main.appendChild(new PageEl());
  page.settings.style.display = 'none';
  page.tools = page.body.appendChild(Object.assign(new PageEl(), { id: 'note-graph-tools' }));
  page.button = page.tools.appendChild(Object.assign(new PageEl('button'), { id: 'note-graph-btn' }));
  class Observer {
    constructor(fn) { this.fn = fn; page.observers.push(this); }
    observe() { this.on = true; }
    disconnect() { this.on = false; }
  }
  const globals = {
    document, console: { error() { page.faults++; } }, Event: class { constructor(type) { this.type = type; } },
    api: { getNotesGraph: async () => { page.asked++; if (page.answer instanceof Error) throw page.answer; return structuredClone(page.answer); }, onNotesChanged: (fn) => { page.notesChanged = fn; } },
    matchMedia: () => ({ matches: still }),
    requestAnimationFrame: (fn) => frames.push(fn), cancelAnimationFrame: () => { frames.length = 0; },
    ResizeObserver: Observer, MutationObserver: Observer,
    Worker: class {
      constructor(file) { this.file = file; this.got = []; page.workers.push(this); }
      postMessage(message) { this.got.push(message); }
      terminate() { this.ended = true; }
    },
    noteOnScreen: () => (open ? { note: open } : null), viewHistory: { changed() { page.moves++; } },
    openNote: (note, options) => { page.opened.push([note.path, note.kind, options.focus]); globals.closeNoteGraph({ focus: false }); },
  };
  globals.window = globals;
  const context = vm.createContext(globals);
  for (const file of ['terminal-themes.js', 'note-list.js', 'note-graph-model.js', 'note-graph-geometry.js', 'note-graph-draw.js', 'note-graph-list.js', 'note-graph-view.js']) {
    vm.runInContext(read(file), context, { filename: file });
  }
  Object.assign(page, {
    document, globals,
    settle: async () => { for (let i = 0; i < 5; i++) await new Promise(setImmediate); },
    graph: () => main.querySelector('.note-graph'),
    find: (sel) => main.querySelector(sel),
    press: (key, more = {}) => {
      const event = { key, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...more };
      const on = document.activeElement;
      for (const fn of on?.listeners[event.type || 'keydown'] || []) fn(event);
      for (const fn of heard.keydown || []) fn(event);
    },
    /** What the worker answers: the dots in a row, 100 apart. */
    places(settled = true) {
      const last = page.workers.at(-1).got.filter((m) => m.run).at(-1);
      const x = Float32Array.from({ length: last.layout.count }, (_, i) => i * 100);
      page.workers.at(-1).onmessage({ data: { run: last.run, x, y: x.map(() => 0), settled } });
      return last;
    },
    frame() { for (const fn of frames.splice(0)) fn(); },
    frames,
    tell: (type) => { for (const fn of heard[type] || []) fn(); },
    heard,
    async open() {
      page.button.focus();
      page.button.click();
      page.observers.at(-2).fn([{ devicePixelContentBoxSize: [{ inlineSize: 1000, blockSize: 750 }] }]);
      await page.settle();
    },
  });
  return page;
}
const button = (page, text) => page.graph().all().find((el) => el.tagName === 'BUTTON' && el.textContent === text);

test('the button opens it, Escape closes it, the keyboard goes back and nothing is left', async () => {
  const page = setup();
  await page.open();
  assert.equal(page.document.activeElement, page.find('.note-graph-canvas'));
  assert.ok(page.terminal.inert, 'what is behind it cannot take the keyboard');
  assert.equal(page.find('.note-graph-canvas').width, 1000, 'the pixels of the screen, not of the page');
  page.places();
  page.frame();
  assert.ok(page.drawn);
  page.press('Escape');
  assert.equal(page.graph(), null);
  assert.equal(page.document.activeElement, page.button);
  assert.equal(page.terminal.inert, false);
  assert.ok(page.workers[0].ended);
  assert.ok(page.observers.every((o) => !o.on));
  assert.deepEqual([page.heard.keydown, page.heard.visibilitychange, page.frames.length], [[], [], 0]);
  page.notesChanged({});
  assert.equal(page.asked, 1, 'closed, it asks for nothing');
});

test('left and opened again it is as it was: range, filter, list, the dot and the part of the picture', async () => {
  const page = setup({ open: { kind: 'memory', path: '/a.md' } });
  const state = () => JSON.parse(JSON.stringify(vm.runInContext('noteGraph.place()', page.globals)));
  await page.open();
  page.places();
  button(page, 'Everything').click();
  page.places();
  page.press('ArrowRight');
  page.press('+');
  page.find('.note-graph-filter').value = 'app';
  const left = state();
  assert.ok(left.view && left.dot && !left.isNear);
  page.globals.closeNoteGraph();
  page.globals.openNoteGraph(left);
  page.observers.at(-2).fn([{ devicePixelContentBoxSize: [{ inlineSize: 1000, blockSize: 750 }] }]);
  await page.settle();
  page.places();
  assert.deepEqual(state(), left);
});

test('Escape empties the filter first, and is left to a dialog over it', async () => {
  const page = setup();
  await page.open();
  const filter = page.find('.note-graph-filter');
  filter.dispatchEvent = (e) => filter.fire(e.type);
  filter.value = 'b';
  filter.focus();
  page.press('Escape');
  assert.equal(filter.value, '');
  assert.ok(page.graph());
  const dialog = page.body.appendChild(new El());
  dialog.closest = () => dialog;
  page.document.activeElement = dialog;
  page.press('Escape');
  assert.ok(page.graph());
});

test('with a note open it starts with that note and one step, else with everything', async () => {
  const page = setup({ open: { path: '/a.md' } });
  await page.open();
  const first = page.places();
  assert.equal(first.layout.count, 3, 'a, b and the missing one');
  assert.equal(first.layout.center, 0);
  const steps = page.find('.note-graph-steps');
  steps.value = '2';
  steps.fire('change');
  assert.equal(page.places().layout.count, 4);
  assert.equal(page.workers.length, 1);
  button(page, 'Everything').click();
  assert.equal(page.places().layout.center, -1);
  const other = setup();
  await other.open();
  assert.equal(other.places().layout.count, 4);
  assert.ok(button(other, 'This note').disabled);
});

test('the arrow keys show the title, Enter opens the note; one that does not exist opens nothing', async () => {
  const page = setup({ open: { path: '/a.md' } });
  await page.open();
  page.places();
  page.press('ArrowRight');
  page.frame();
  assert.equal(page.find('.note-graph-tip-title').textContent, 'b.md');
  page.press('ArrowRight');
  page.frame();
  assert.match(page.find('.note-graph-tip').textContent, /later.*Does not exist\. Linked from a\.md\./);
  page.press('Enter');
  assert.deepEqual(page.opened, []);
  page.press('ArrowLeft');
  page.press('Enter');
  assert.deepEqual(page.opened, [['/b.md', 'memory', true]]);
  assert.equal(page.graph(), null);
});

test('a click opens the note, a drag moves the picture', async () => {
  const page = setup();
  await page.open();
  page.places();
  const canvas = page.find('.note-graph-canvas');
  const at = (x, y) => ({ button: 0, pointerId: 1, clientX: x, clientY: y });
  // Four dots 100 apart, fitted into 800 by 600: twice their size, the first at 100.
  canvas.fire('pointerdown', at(100, 300));
  canvas.fire('pointermove', at(180, 300));
  canvas.fire('pointerup', at(180, 300));
  assert.deepEqual(page.opened, []);
  canvas.fire('pointerdown', at(180, 300));
  canvas.fire('pointerup', at(181, 300));
  assert.deepEqual(page.opened, [['/a.md', 'memory', true]]);
});

test('nothing runs while the window is hidden', async () => {
  const page = setup();
  await page.open();
  page.places(false);
  page.frame();
  page.document.hidden = true;
  page.tell('visibilitychange');
  assert.equal(page.workers[0].got.at(-1).paused, true);
  page.places(false);
  assert.equal(page.frames.length, 0);
  page.document.hidden = false;
  page.tell('visibilitychange');
  assert.equal(page.workers[0].got.at(-1).paused, false);
  assert.equal(page.frames.length, 1);
});

test('with less motion asked for only the finished picture comes', async () => {
  const page = setup({ still: true });
  await page.open();
  assert.equal(page.workers[0].got.find((m) => m.run).quiet, true);
});

test('changed notes are laid out behind the picture, the same ones not again', async () => {
  const page = setup();
  await page.open();
  page.places();
  const runs = () => page.workers[0].got.filter((m) => m.run);
  page.notesChanged({});
  await page.settle();
  assert.equal(runs().length, 1);
  page.answer = { ...ANSWER, links: [0, 1] };
  page.notesChanged({});
  await page.settle();
  assert.equal(runs().length, 2);
  assert.equal(runs()[1].quiet, true);
  assert.match(page.find('.note-graph-count').textContent, /^3 notes, 1 link\./);
});

test('another viewer in the main area closes it; the placeholder does not', async () => {
  const page = setup();
  await page.open();
  page.settings.id = 'placeholder';
  page.settings.style.display = '';
  page.observers.at(-1).fn();
  assert.ok(page.graph());
  page.settings.id = 'settings-viewer';
  page.settings.style.display = 'none';
  page.observers.at(-1).fn();
  page.settings.style.display = 'flex';
  page.observers.at(-1).fn();
  assert.equal(page.graph(), null);
  assert.notEqual(page.document.activeElement, page.button);
});

test('it says why there is no picture', async () => {
  const words = (page) => page.find('.note-graph-words').textContent;
  const none = setup({ answer: { folders: [], notes: [], missing: [], links: [], isCut: false, reading: false } });
  await none.open();
  none.places();
  assert.match(words(none), /no notes yet/);
  const failed = setup({ answer: new Error('gone') });
  await failed.open();
  assert.match(words(failed), /could not be read/);
  // One that is in no picture, as a plan that no note links to: all the others come, not an empty picture.
  const alone = setup({ open: { path: '/x.md' } });
  await alone.open();
  assert.equal(alone.places().layout.count, 4);
  assert.equal(button(alone, 'Everything').attributes['aria-pressed'], 'true');
  button(alone, 'This note').click();
  alone.places();
  assert.match(words(alone), /has no links/);
  const broken = setup();
  await broken.open();
  broken.workers[0].onerror({ message: 'x', preventDefault() {} });
  assert.match(broken.find('.note-graph-count').textContent, /list has the same notes/);
  assert.equal(broken.find('.note-graph-list').hidden, false);
});

test('closed while the worker still loads: that it could not is no fault', async () => {
  const page = setup();
  await page.open();
  page.press('Escape');
  page.workers[0].onerror({ message: 'x', preventDefault() {} });
  assert.equal(page.faults, 0);
});

test('the list has the notes and links of the range, and only what the filter leaves', async () => {
  const page = setup();
  await page.open();
  button(page, 'List').click();
  const rows = () => page.find('.note-graph-list').children[1].children;
  assert.deepEqual(rows().map((r) => r.children[0].children[0].textContent), ['a.md', 'b.md', 'p.md', 'later (does not exist)']);
  const toggle = rows()[0].querySelector('.note-graph-toggle');
  assert.equal(toggle.textContent, '2 links');
  toggle.click();
  assert.equal(rows()[0].querySelector('.note-graph-sub').textContent, 'Links tob.mdLinks tolater (does not exist)');
  const filter = page.find('.note-graph-filter');
  filter.value = 'plans';
  filter.fire('input');
  assert.equal(rows().length, 1);
  rows()[0].querySelector('.note-graph-open').click();
  assert.deepEqual(page.opened, [['/p.md', 'plan', true]]);
});

// --- Where the rest of the app knows it ---

test('the wiring: the button belongs to the tab, and what takes the main area closes the graph', () => {
  assert.match(cut('public/app.js', '// --- Tab switching ---', "    if (tabName === 'sessions') {"), /showNoteGraphButton\(tabName === 'memory'\);/);
  assert.match(cut('public/plans-memory-view.js', 'function hideAllViewers() {', 'function hidePlanViewer() {'), /closeNoteGraph\(\{ focus: false \}\)/);
  assert.match(cut('public/note-view.js', 'function openNote(', 'const run = async () => {'), /closeNoteGraph\(\{ focus: false \}\)/);
  const html = read('index.html');
  const order = ['note-list.js', 'note-graph-model.js', 'note-graph-geometry.js', 'note-graph-draw.js', 'note-graph-list.js', 'note-graph-view.js', 'app.js'].map((file) => html.indexOf(`<script defer src="${file}">`));
  assert.ok(order.every((place, i) => place > (order[i - 1] || 0)), String(order));
  assert.match(html, /href="note-graph\.css"/);
  assert.match(read('note-graph-worker.js'), /importScripts\('note-graph-layout\.js'\)/);
  const page = setup();
  page.globals.showNoteGraphButton(false);
  assert.equal(page.tools.style.display, 'none');
});

test('a session that comes on screen behind it closes it and has the keyboard, which it could not take before', async () => {
  const page = setup();
  const given = [];
  page.globals.restoreFocusAfterAppDialog = (previous) => given.push(previous);
  page.document.body = page.body;
  await page.open();
  page.document.activeElement = page.body; // as the browser does it when the graph goes
  page.settings.style.display = '';
  page.observers.at(-1).fn();
  assert.equal(page.graph(), null);
  assert.deepEqual(given, [null]);
});

test('what took the keyboard itself keeps it when the graph closes for it', async () => {
  const page = setup();
  page.globals.restoreFocusAfterAppDialog = () => assert.fail('it has it already');
  page.document.body = page.body;
  await page.open();
  page.button.focus();
  page.settings.style.display = '';
  page.observers.at(-1).fn();
  assert.equal(page.graph(), null);
});
