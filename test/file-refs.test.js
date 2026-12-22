'use strict';
// public/file-refs.js: the chooser for a file name with more than one match,
// and the file references in rendered Markdown and in messages.
// The page and the shared context menu are small fakes; the chooser's element
// throws on innerHTML, so a path can only get in as text.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FileRefs = require('../public/file-refs');
const { chooseFile } = FileRefs;

function fakePage() {
  const listeners = [];
  const doc = { activeElement: null };
  class Element {
    constructor(className = '') { this.className = className; this.children = []; this.text = ''; this.isConnected = true; this.attributes = {}; }
    set textContent(value) { this.text = String(value); this.children = []; }
    get textContent() { return this.text + this.children.map(child => child.textContent).join(''); }
    set innerHTML(_value) { throw new Error('innerHTML'); }
    get classList() { return { add: name => { this.className = `${this.className} ${name}`.trim(); } }; }
    appendChild(child) { this.children.push(child); return child; }
    setAttribute(name, value) { this.attributes[name] = value; }
    focus() { doc.activeElement = this; }
    click() { this.onclick?.({ stopPropagation() {} }); }
    contains(other) { return other === this || this.children.some(child => child.contains(other)); }
    remove() { this.isConnected = false; }
    querySelectorAll(selector) {
      const name = selector.slice(1);
      return this.children.flatMap(child => [...(child.className.split(' ').includes(name) ? [child] : []), ...child.querySelectorAll(selector)]);
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }
  doc.createElement = () => new Element();
  doc.defaultView = {
    addEventListener: (type, fn) => listeners.push({ type, fn }),
    removeEventListener: (type, fn) => {
      const at = listeners.findIndex(item => item.type === type && item.fn === fn);
      if (at >= 0) listeners.splice(at, 1);
    },
  };

  const page = { doc, listeners, menu: null, placed: 0 };
  const closeContextMenu = () => { page.menu?.remove(); page.menu = null; };
  const showContextMenu = (items) => {
    closeContextMenu();
    const menu = new Element('ctx-menu');
    for (const item of items) {
      if (item.head) { const head = menu.appendChild(new Element('ctx-head')); head.textContent = item.head; continue; }
      const row = menu.appendChild(new Element('ctx-item' + (item.disabled ? ' disabled' : '')));
      row.appendChild(new Element('ctx-label')).textContent = item.label;
      if (item.hint) row.appendChild(new Element('ctx-hint')).textContent = item.hint;
      if (!item.disabled) row.onclick = () => { closeContextMenu(); item.onClick?.(); };
    }
    page.menu = menu;
    return menu;
  };
  page.ui = { document: doc, showContextMenu, closeContextMenu, placeMenu: () => { page.placed++; } };
  page.press = (key) => {
    const event = { key, stopped: false, prevented: false,
      stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    for (const item of [...listeners]) if (item.type === 'keydown') item.fn(event);
    return event;
  };
  page.before = new Element('terminal');
  page.before.focus();
  page.rows = () => page.menu.querySelectorAll('.ctx-item');
  return page;
}

const EVIL = '/work/b/<img src=x onerror=alert(1)>.js';
const answer = () => ({ choices: [
  { filePath: '/work/a/x.js', label: 'Current folder', line: 3, column: 1 },
  { filePath: EVIL, label: '<b>Project</b>' },
] });

function open(extra = {}) {
  const page = fakePage();
  const opened = [];
  const found = { ...answer(), ...extra };
  chooseFile({ clientX: 5, clientY: 6 }, found, choice => opened.push(choice), page.ui);
  return { page, opened, found };
}

test('one row per full path with its folder label, the first focused', () => {
  const { page } = open();
  const rows = page.rows();
  assert.equal(page.menu.className, 'ctx-menu file-choice-menu');
  assert.deepEqual(rows.map(row => row.querySelector('.ctx-label').textContent), ['/work/a/x.js', EVIL]);
  assert.deepEqual(rows.map(row => row.querySelector('.ctx-hint').textContent), ['Current folder', '<b>Project</b>']);
  assert.equal(rows[0].title, '/work/a/x.js:3:1');
  assert.deepEqual(rows.map(row => row.tabIndex), [0, 0]);
  assert.equal(page.doc.activeElement, rows[0]);
  assert.equal(page.menu.querySelector('.ctx-head').textContent, 'Open which file?');
  assert.equal(page.placed, 1, 'placed again once it has its real size');
});

test('Up and Down move, Enter opens the focused row and focus goes back', () => {
  const { page, opened, found } = open();
  const rows = page.rows();
  assert.ok(page.press('ArrowDown').prevented);
  assert.equal(page.doc.activeElement, rows[1]);
  page.press('ArrowDown');
  assert.equal(page.doc.activeElement, rows[0], 'wraps');
  page.press('ArrowUp');
  assert.equal(page.doc.activeElement, rows[1]);
  assert.ok(page.press('Enter').stopped, 'the terminal behind does not get the key');
  assert.deepEqual(opened, [found.choices[1]]);
  assert.equal(page.menu, null);
  assert.equal(page.doc.activeElement, page.before);
  assert.equal(page.listeners.length, 0);
});

test('Escape opens nothing and gives focus back', () => {
  const { page, opened } = open();
  const event = page.press('Escape');
  assert.ok(event.stopped && event.prevented);
  assert.deepEqual(opened, []);
  assert.equal(page.menu, null);
  assert.equal(page.doc.activeElement, page.before);
  assert.equal(page.listeners.length, 0);
});

test('a click opens that row; closing from outside leaves focus alone and takes the key handling with it', () => {
  const clicked = open();
  clicked.page.rows()[1].click();
  assert.deepEqual(clicked.opened, [clicked.found.choices[1]]);
  assert.equal(clicked.page.doc.activeElement, clicked.page.before);

  const { page, opened } = open();
  const elsewhere = page.doc.createElement('input');
  elsewhere.focus();
  assert.equal(page.press('Enter').stopped, false, 'keys aimed elsewhere are left alone');
  page.ui.closeContextMenu();
  assert.equal(page.doc.activeElement, elsewhere);
  assert.equal(page.listeners.length, 0);
  assert.deepEqual(opened, []);
});

test('a last disabled row says what was left out', () => {
  const rows = (extra) => open(extra).page.rows();
  assert.equal(rows().length, 2);
  const more = rows({ more: 14 }).at(-1);
  assert.equal(more.className, 'ctx-item disabled');
  assert.equal(more.textContent, 'and 14 more');
  assert.equal(rows({ partial: true }).at(-1).textContent, 'The search stopped early; there may be others');
  assert.equal(rows({ more: 2, partial: true }).at(-1).textContent, 'and 2 more. The search stopped early; there may be others');
});

test('a single uncertain match and a guess are headed as such', () => {
  const head = (extra) => open(extra).page.menu.querySelector('.ctx-head').textContent;
  assert.equal(head({ choices: [{ filePath: '/work/a/x.js' }], partial: true }), 'Open this file?');
  assert.equal(head({ guessed: true }), 'Guessed from recent projects');
});

test('a file of another worktree, and folders, are headed as such', () => {
  const heads = extra => open(extra).page.menu.querySelector('.ctx-head').textContent;
  assert.equal(heads({ worktrees: true }), 'Only in another worktree');
  assert.equal(heads({ choices: ['/a', '/b'].map(filePath => ({ filePath, directory: true })) }), 'Open which folder?');
});

test('nothing to choose from shows no menu', () => {
  const page = fakePage();
  for (const value of [null, {}, { choices: [] }]) assert.equal(chooseFile({}, value, () => {}, page.ui), null);
  assert.equal(page.menu, null);
});

test('the chooser has its width and focus rules', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'style.css'), 'utf8');
  const block = css.slice(css.indexOf('========== FILE VIEWER'));
  assert.match(block, /\.ctx-menu\.file-choice-menu \{ max-width: min\(760px, 92vw\); \}/);
  assert.match(block, /\.file-choice-menu \.ctx-item:not\(\.disabled\) \.ctx-label \{ direction: rtl;/);
  assert.match(block, /\.file-choice-menu \.ctx-item:focus \{/);
});

// ── References in a rendered document ───────────────────────────────

// Just enough of an element for attach(), the headings and the images.
class Node {
  constructor(tag, attributes = {}, ...children) {
    this.tagName = tag.toUpperCase();
    this.attributes = { ...attributes };
    this.dataset = {};
    this.children = [];
    this.parentNode = null;
    this.listeners = {};
    this.className = '';
    this.title = '';
    this.scrollTop = 0;
    this.ownText = '';
    for (const child of children) this.appendChild(child);
  }
  appendChild(child) {
    if (typeof child === 'string') { this.ownText += child; return child; }
    child.parentNode = this;
    this.children.push(child);
    return child;
  }
  get textContent() { return this.ownText + this.children.map(child => child.textContent).join(''); }
  get classList() {
    return {
      add: name => { if (!this.classList.contains(name)) this.className = `${this.className} ${name}`.trim(); },
      contains: name => this.className.split(' ').includes(name),
    };
  }
  getAttribute(name) { return name in this.attributes ? this.attributes[name] : null; }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  removeAttribute(name) { delete this.attributes[name]; }
  matches(selector) {
    if (selector === '[data-file-ref]') return this.dataset.fileRef !== undefined;
    const [, tag, attribute] = /^([a-z0-9]+)(?:\[([a-z]+)\])?$/.exec(selector);
    return this.tagName === tag.toUpperCase() && (!attribute || attribute in this.attributes);
  }
  querySelectorAll(selector) {
    const wanted = selector.split(',').map(part => part.trim());
    return this.children.flatMap(child =>
      [...(wanted.some(one => child.matches(one)) ? [child] : []), ...child.querySelectorAll(selector)]);
  }
  contains(other) { return other === this || this.children.some(child => child.contains(other)); }
  get isConnected() { return true; }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(item => item !== fn); }
  closest() {
    for (let node = this; node; node = node.parentNode) if (node.classList.contains('markdown-preview')) return node;
    return null;
  }
  getBoundingClientRect() { return { top: this.top || 0 }; }
  scrollIntoView() { throw new Error('scrollIntoView moves the whole window'); }
}
const el = (tag, attributes, ...children) => new Node(tag, attributes, ...children);
const linkTo = (href, text = 'link') => el('a', { href }, text);
const code = text => el('code', {}, text);

const tick = () => new Promise(resolve => setImmediate(resolve));

/** attach() on `children`, with main, the observer and the chooser faked. */
function attached(children, { answers = {}, context = { sessionId: 's1' }, later, ...options } = {}) {
  const container = el('div', {}, ...children);
  const page = { container, calls: [], opened: [], notices: [], chosen: [], observed: new Set(), answers };
  class Observer {
    constructor(callback) { page.callback = callback; }
    observe(element) { page.observed.add(element); }
    unobserve(element) { page.observed.delete(element); }
    disconnect() { page.observed.clear(); }
  }
  page.refs = FileRefs.attach(container, {
    getContext: () => context,
    open: target => page.opened.push(target),
    notice: message => page.notices.push(message),
    ...options,
    ui: {
      IntersectionObserver: Observer,
      resolve: async (references, scope) => {
        page.calls.push({ references, context: scope });
        return references.map(reference => page.answers[reference] ?? null);
      },
      chooseFile: (event, answer, open) => page.chosen.push({ answer, open }),
      setTimeout: later,
    },
  });
  page.refs.refresh();
  page.show = async (...elements) => {
    const shown = elements.filter(element => page.observed.has(element));
    if (shown.length) page.callback(shown.map(target => ({ target, isIntersecting: true })));
    await tick();
  };
  page.showAll = () => page.show(...page.observed);
  page.fire = async (type, target, extra = {}) => {
    const event = { type, target, button: 0, prevented: false, preventDefault() { this.prevented = true; },
      stopPropagation() {}, ...extra };
    for (const fn of container.listeners[type] || []) fn(event);
    await tick();
    return event;
  };
  return page;
}

test('collected: a link without a scheme, inline code that is one reference, a marked element', async () => {
  const relative = linkTo('docs/x.md');
  const inline = code('src/a.js:3');
  const spaced = code('C:\\Program Files\\app\\a.js');
  const header = code('b/c.js');
  header.dataset.fileRef = '/work/b/c.js';
  const left = [
    code('npm test'), code('see src/a.js'), el('pre', {}, code('src/b.js')), linkTo('https://example.com/a.md'),
    linkTo('mailto:someone@example.com'), linkTo('//example.com/a.md'), linkTo('docs/y.md', 'label'),
  ];
  left[6].appendChild(code('src/c.js'));
  const page = attached([relative, inline, spaced, header, ...left]);
  assert.deepEqual([...page.observed].map(node => node.textContent), ['link', 'src/a.js:3', 'C:\\Program Files\\app\\a.js', 'b/c.js', 'labelsrc/c.js']);
  await page.showAll();
  assert.deepEqual(page.calls, [
    { references: ['docs/x.md', 'docs/y.md'], context: { sessionId: 's1', mode: 'link' } },
    { references: ['src/a.js:3', 'C:\\Program Files\\app\\a.js', '/work/b/c.js'], context: { sessionId: 's1' } },
  ]);
});

test('only what is in view is asked for, the same text once, 32 at a time', async () => {
  const many = Array.from({ length: 500 }, (_, i) => code(`src/f${i}.js`));
  const twin = code('src/f1.js');
  const page = attached([...many, twin]);
  await page.show(many[0], many[1], many[2]);
  assert.deepEqual(page.calls.map(call => call.references), [['src/f0.js', 'src/f1.js', 'src/f2.js']]);
  await page.show(twin);
  assert.equal(page.calls.length, 1, 'the answer for the same text and context is shared');
  page.calls.length = 0;
  await page.show(...many.slice(3, 43));
  assert.deepEqual(page.calls.map(call => call.references.length), [32, 8]);
});

test('a found reference is marked; a missing link too, missing code stays as it was', async () => {
  const found = code('src/a.js:3-5');
  const several = linkTo('x.md');
  const missingLink = linkTo('gone.md');
  const missingCode = code('gone.js');
  const page = attached([found, several, missingLink, missingCode], { answers: {
    'src/a.js:3-5': { filePath: '/work/src/a.js', line: 3, column: 1, endLine: 5 },
    'x.md': { choices: [{ filePath: '/a/x.md' }, { filePath: '/b/x.md' }] },
  } });
  await page.showAll();
  assert.equal(found.className, 'file-ref');
  assert.equal(found.tabIndex, 0);
  assert.equal(found.attributes.role, 'link');
  assert.equal(found.title, '/work/src/a.js:3-5');
  assert.equal(several.title, '/a/x.md\n/b/x.md');
  assert.equal(missingLink.className, 'file-ref-missing');
  assert.equal(missingLink.title, 'No such file');
  assert.deepEqual([missingCode.className, missingCode.title, missingCode.tabIndex], ['', '', undefined]);
});

test('a click and Enter ask again, then open with the line and end line', async () => {
  const inline = code('src/a.js:3-5');
  const page = attached([inline], { answers: { 'src/a.js:3-5': { filePath: '/work/src/a.js', line: 3, column: 1, endLine: 5 } } });
  await page.showAll();
  const expected = { filePath: '/work/src/a.js', line: 3, column: 1, endLine: 5 };
  for (const [type, extra] of [['click', {}], ['keydown', { key: 'Enter' }], ['click', { ctrlKey: true }],
    ['click', { shiftKey: true }], ['auxclick', { button: 1 }]]) {
    page.opened.length = 0;
    page.calls.length = 0;
    const event = await page.fire(type, inline, extra);
    assert.ok(event.prevented, `${type} ${JSON.stringify(extra)}`);
    assert.equal(page.calls.length, 1, 'resolved again');
    assert.deepEqual(page.opened, [expected], `${type} ${JSON.stringify(extra)}`);
  }
  page.opened.length = 0;
  await page.fire('keydown', inline, { key: 'a' });
  await page.fire('auxclick', inline, { button: 2 });
  assert.deepEqual(page.opened, []);
});

test('a folder goes to the opener of folders, without the line or heading of its link', async () => {
  const folder = { filePath: '/work/src', directory: true };
  const folders = [];
  const link = linkTo('src#top');
  const page = attached([link], { answers: { src: folder }, openFolder: target => folders.push(target) });
  await page.showAll();
  assert.equal(link.title, '/work/src/');
  await page.fire('click', link);
  assert.deepEqual(folders, [folder]);
  assert.deepEqual(page.opened, []);
});

test('several matches open the chooser; one gone since the scan gives the notice', async () => {
  const inline = code('x.js');
  const link = linkTo('y.md#part-two');
  const page = attached([inline, link], { answers: {
    'x.js': { filePath: '/a/x.js' }, 'y.md': { filePath: '/a/y.md' },
  } });
  await page.showAll();
  page.answers['x.js'] = { choices: [{ filePath: '/a/x.js', label: 'A' }, { filePath: '/b/x.js', label: 'B' }] };
  await page.fire('click', inline);
  assert.equal(page.opened.length, 0);
  assert.equal(page.chosen.length, 1);
  page.chosen[0].open(page.chosen[0].answer.choices[1]);
  assert.equal(page.opened[0].filePath, '/b/x.js');

  page.opened.length = 0;
  delete page.answers['y.md'];
  await page.fire('click', link);
  assert.deepEqual(page.opened, []);
  assert.deepEqual(page.notices, ['No longer there: y.md']);
});

test('a link is followed in link mode with its heading or line; web links are left alone', async () => {
  const heading = linkTo('y.md#part-two');
  const lines = linkTo('y.md#L4-L9');
  const web = linkTo('https://example.com/');
  const mail = linkTo('mailto:someone@example.com');
  const page = attached([heading, lines, web, mail], { answers: { 'y.md': { filePath: '/a/y.md' } } });
  await page.showAll();
  await page.fire('click', heading);
  await page.fire('click', lines);
  assert.deepEqual(page.opened, [
    { filePath: '/a/y.md', anchor: 'part-two' },
    { filePath: '/a/y.md', line: 4, column: 1, endLine: 9 },
  ]);
  assert.equal(page.calls.at(-1).context.mode, 'link');
  for (const target of [web, mail]) assert.equal((await page.fire('click', target)).prevented, false);
  assert.equal(page.opened.length, 2);
});

test('a #link scrolls within its own scope and asks main nothing', async () => {
  const first = el('h2', {}, 'Part two');
  const second = el('h2', {}, 'Part two');
  const jump = linkTo('#part%20two');
  const real = linkTo('#Part-Two');
  first.top = 300;
  second.top = 250;
  const one = el('div', {}, first);
  const two = el('div', {}, second, jump, real);
  one.className = two.className = 'markdown-preview';
  FileRefs.markHeadings(one);
  FileRefs.markHeadings(two);
  const page = attached([one, two], { anchorScope: () => two });
  assert.equal(page.observed.size, 0);
  const event = await page.fire('click', real);
  assert.ok(event.prevented, 'the window must not navigate');
  assert.deepEqual([one.scrollTop, two.scrollTop], [0, 250]);
  assert.deepEqual(page.calls, []);
});

test('refresh drops an answer that arrives for content that is gone, dispose stops listening', async () => {
  const inline = code('x.js');
  const page = attached([inline], { answers: { 'x.js': { filePath: '/a/x.js' } } });
  await page.showAll();
  const pending = page.fire('click', inline);
  page.refs.refresh();
  await pending;
  assert.deepEqual(page.opened, []);
  page.refs.dispose();
  assert.equal(page.observed.size, 0);
  for (const type of ['click', 'auxclick', 'keydown']) assert.deepEqual(page.container.listeners[type], []);
});

test('link text: the fragment is split off first, then the text is decoded', () => {
  const parse = FileRefs.parseLink;
  assert.deepEqual(parse('my%20file.md'), { reference: 'my file.md' });
  assert.deepEqual(parse('%E0%A4%A'), { reference: '%E0%A4%A' });
  assert.deepEqual(parse('x.md#part-two'), { reference: 'x.md', anchor: 'part-two' });
  assert.deepEqual(parse('x.md#L42'), { reference: 'x.md', line: 42, column: 1 });
  assert.deepEqual(parse('a%23b.md#c'), { reference: 'a#b.md', anchor: 'c' });
  assert.deepEqual(parse('..%5Clib%5Ca.js'), { reference: '..\\lib\\a.js' });
  assert.deepEqual(parse('#L42'), { reference: '', anchor: 'L42' });
  for (const href of ['https://h/x', 'mailto:a@b.c', '//h/x', 'javascript:alert(1)', '', null]) {
    assert.equal(parse(href), null, String(href));
  }
});

test('headings get GitHub slugs in data, never an id', () => {
  const headings = [
    el('h1', {}, 'My Part & ', code('code')), el('h2', {}, 'Terminals'), el('h3', {}, 'Terminals'),
    el('h4', {}, 'Terminals-1'), el('h5', {}, ' Été: 2.0_x '),
  ];
  const container = el('div', {}, ...headings);
  container.className = 'markdown-preview';
  container.scrollTop = 100;
  container.top = 20;
  headings[4].top = 90;
  FileRefs.markHeadings(container);
  assert.deepEqual(headings.map(h => h.dataset.anchor), ['my-part--code', 'terminals', 'terminals-1', 'terminals-1-1', 'été-20_x']);
  for (const heading of headings) assert.deepEqual([heading.id, heading.getAttribute('id')], [undefined, null]);
  assert.equal(FileRefs.scrollToAnchor(container, '%C3%89t%C3%A9-20_x'), true);
  assert.equal(container.scrollTop, 170, 'by how far the heading is below the top');
  assert.equal(FileRefs.scrollToAnchor(container, 'nothing'), false);
});

test('a relative image is taken off the app folder at once and shown from its file address', async () => {
  const local = el('img', { src: 'img/a%20b.png?raw=1' });
  const gone = el('img', { src: 'no.png' });
  const remote = el('img', { src: 'https://example.com/a.png' });
  const elsewhere = el('img', { src: 'share.png' });
  const container = el('div', {}, local, gone, remote, elsewhere);
  const calls = [];
  const done = FileRefs.localImages(container, { fromFile: '/work/doc.md' }, { resolve: async (references, context) => {
    calls.push({ references, context });
    return [{ filePath: 'C:\\work\\img\\a b#.png' }, null, { filePath: '\\\\server\\share\\share.png' }];
  } });
  assert.deepEqual([local.getAttribute('src'), gone.getAttribute('src')], [null, null], 'before main answers');
  await done;
  assert.deepEqual(calls, [{ references: ['img/a b.png', 'no.png', 'share.png'], context: { fromFile: '/work/doc.md', mode: 'link' } }]);
  assert.equal(local.getAttribute('src'), 'file:///C:/work/img/a%20b%23.png');
  assert.equal(gone.getAttribute('src'), null);
  assert.equal(elsewhere.getAttribute('src'), null, 'Windows would connect to another computer for it');
  assert.equal(remote.getAttribute('src'), 'https://example.com/a.png');
});

// ── The message viewer ──────────────────────────────────────────────

/** jsonl-viewer.js in a context of its own. innerHTML is only recorded. */
function messageViewer() {
  const html = [];
  const listeners = [];
  const panels = [];
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.style = {}; this.className = ''; this.found = {}; this.text = ''; }
    set textContent(value) { this.text = String(value); }
    get textContent() { return this.text; }
    set innerHTML(value) { html.push(String(value)); this.markup = String(value); }
    get innerHTML() { return this.markup ?? this.text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
    appendChild(child) { this.children.push(child); return child; }
    querySelector(selector) {
      if (selector !== '.jsonl-tool-summary code') return null;
      return (this.found[selector] ||= new Element('code'));
    }
    querySelectorAll() { return []; }
    prepend(child) { this.children.unshift(child); }
    contains(other) { return other === this || this.children.some(child => child.contains(other)); }
  }
  const document = { body: new Element('body'), createElement: tag => new Element(tag), addEventListener() {} };
  const jsonlViewer = new Element('div');
  jsonlViewer.style.display = 'flex';
  const context = vm.createContext({
    document,
    jsonlViewer,
    historyCopyButton: () => new Element('button'),
    HistoryMarks: { dress() {} },
    escapeHtml: text => { const div = new Element('div'); div.textContent = text; return div.innerHTML; },
    ViewerPanel: class {
      constructor(container, opts) { this.opts = opts; this.opened = []; this.destroyed = 0; panels.push(this); }
      openLinked(target) { this.opened.push(target); }
      destroy() { this.destroyed++; }
    },
    window: { RecentFiles: { note() {} },
      addEventListener: (type, fn) => { if (!listeners.some(item => item.fn === fn)) listeners.push({ type, fn }); },
      removeEventListener: (type, fn) => {
        const at = listeners.findIndex(item => item.fn === fn);
        if (at >= 0) listeners.splice(at, 1);
      },
    },
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'jsonl-viewer.js'), 'utf8'), context);
  const press = (key, target = document.body) => {
    const event = { key, target, stopped: false, prevented: false,
      stopPropagation() { this.stopped = true; }, preventDefault() { this.prevented = true; } };
    for (const item of [...listeners]) item.fn(event);
    return event;
  };
  return { context, document, jsonlViewer, listeners, panels, html, press, Element };
}

test('Read, Edit and Write headers carry the full path in data, and it stays text', () => {
  const { context, html } = messageViewer();
  const evil = 'C:\\work\\a"\'<img src=x onerror=alert(1)>\\b.js';
  const ref = (name, input) => context.renderToolUse({ name, input }).querySelector('.jsonl-tool-summary code').dataset.fileRef;
  assert.equal(ref('Read', { file_path: evil, offset: 40, limit: 5 }), `${evil}:40`);
  assert.equal(ref('Read', { file_path: evil }), evil);
  assert.equal(ref('Edit', { file_path: evil }), evil);
  assert.equal(ref('Write', { file_path: evil }), evil);
  assert.equal(ref('Read', {}), undefined);
  assert.ok(html.length > 0);
  for (const markup of html) assert.doesNotMatch(markup, /<img/);
  assert.equal(context.shortPath('C:\\work\\app\\src\\a.js'), 'app/src/a.js');
  assert.equal(context.shortPath('/work/app/src/a.js'), 'app/src/a.js');
});

test('a message keeps the folder it was written in', () => {
  const { context } = messageViewer();
  const entry = context.renderJsonlEntry({ type: 'assistant', cwd: '/work/app', message: { content: 'hello' } }, new Map());
  assert.equal(entry.dataset.cwd, '/work/app');
});

test('Escape closes the drawer and does not reach a handler behind it', () => {
  const page = messageViewer();
  page.context.openInJsonlDrawer({ filePath: '/work/a.js' });
  const drawer = page.jsonlViewer.children[0];
  assert.equal(drawer.id, 'jsonl-file-drawer');
  assert.equal(drawer.style.display, 'flex');
  assert.equal(page.panels.length, 1);
  assert.deepEqual(page.panels[0].opened, [{ filePath: '/work/a.js' }]);

  const elsewhere = new page.Element('input');
  assert.equal(page.press('Escape', elsewhere).stopped, false, 'focus is in a dialog or a menu');
  const bar = new page.Element('input');
  bar.closest = selector => (selector === '.terminal-search-bar' ? {} : null);
  drawer.appendChild(bar);
  assert.equal(page.press('Escape', bar).stopped, false, 'the find bar closes itself');
  page.jsonlViewer.style.display = 'none';
  assert.equal(page.press('Escape').stopped, false, 'the terminal behind keeps its Escape');
  page.jsonlViewer.style.display = 'flex';
  assert.equal(drawer.style.display, 'flex');

  const event = page.press('Escape');
  assert.ok(event.stopped && event.prevented);
  assert.equal(drawer.style.display, 'none');
  assert.equal(page.panels[0].destroyed, 1);
  assert.equal(page.listeners.length, 0);
  assert.equal(page.press('Escape').stopped, false);
});

test('a name the search did not get to is asked for again, and is not called missing', async () => {
  const link = linkTo('late.md');
  const inline = code('late.js');
  const never = linkTo('never.md');
  const unfinished = { choices: [], partial: true };
  const timers = [];
  const page = attached([link, inline, never], {
    answers: { 'late.md': unfinished, 'late.js': unfinished, 'never.md': unfinished },
    later: (fn, ms) => timers.push({ fn, ms }),
  });
  await page.showAll();
  assert.deepEqual([link.className, link.title, inline.className], ['', '', '']);
  assert.equal(page.observed.size, 0);
  await page.fire('click', never);
  assert.match(page.notices[0], /stopped early.*never\.md/);

  page.answers['late.md'] = { filePath: '/a/late.md' };
  page.answers['late.js'] = { filePath: '/a/late.js' };
  for (let round = 0; timers.length; round++) {
    assert.ok(round < 10, 'it gives up');
    for (const { fn } of timers.splice(0)) fn();
    await page.showAll();
  }
  assert.equal(link.className, 'file-ref');
  assert.equal(inline.className, 'file-ref');
  assert.equal(never.className, '');
  assert.equal(page.calls.filter(call => call.references.includes('never.md')).length, 5, 'the click, and four looks');

  page.answers['late.md'] = unfinished;
  page.refs.refresh();
  await page.showAll();
  page.refs.refresh();
  assert.ok(timers.length);
  const calls = page.calls.length;
  for (const { fn } of timers.splice(0)) fn();
  assert.equal(page.calls.length, calls, 'a timer of content that is gone does nothing');
});

test('a document written in parts: each part is added, and what was there stays', async () => {
  const [one, two] = [code('src/a.js'), code('src/b.js')];
  const page = attached([], { answers: { 'src/a.js': { kind: 'file', filePath: 'C:\\\\w\\\\src\\\\a.js' }, 'src/b.js': { kind: 'file', filePath: 'C:\\\\w\\\\src\\\\b.js' } } });
  page.refs.add(el('div', {}, one));
  page.refs.add(el('div', {}, two));
  assert.deepEqual([...page.observed], [one, two]);
  page.refs.clear();
  assert.equal(page.observed.size, 0);
});

test('a path with a drive letter is a file and no address, also as marked writes it', () => {
  const parse = FileRefs.parseLink;
  assert.deepEqual(parse('C:/dev/app.js#L3'), { reference: 'C:/dev/app.js', line: 3, column: 1 });
  assert.deepEqual(parse('c:%5Cdev%5Ca.md'), { reference: 'c:\\dev\\a.md' });
  for (const other of ['c:alert(1)', 'javascript:x', 'vscode://file/C:/a.js', '//host/a.md', '\\\\host\\a.md']) assert.equal(parse(other), null, other);
});
