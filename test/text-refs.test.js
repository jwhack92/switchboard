'use strict';
// public/text-refs.js: which places of a rendered text name a file, and the
// element that is laid around one; then with file-refs.js, from the look to the
// click. The page is a small stand-in with real text nodes; the kinds of names are
// in test/reference-lines.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');

const events = [];
let selection = null;
globalThis.CustomEvent ||= class { constructor(type, init) { Object.assign(this, { type }, init); } };
globalThis.getSelection = () => selection;

class Text {
  constructor(data) { this.nodeType = 3; this.data = data; this.parentNode = null; }
  get parentElement() { return this.parentNode; }
  get textContent() { return this.data; }
  get isConnected() { return !!this.parentNode; }
  get ownerDocument() { return { createElement: (tag) => new El(tag) }; }
  splitText(at) {
    const rest = new Text(this.data.slice(at));
    this.data = this.data.slice(0, at);
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this) + 1, 0, rest);
    rest.parentNode = this.parentNode;
    return rest;
  }
  replaceWith(other) {
    const { childNodes } = this.parentNode;
    childNodes[childNodes.indexOf(this)] = other;
    other.parentNode = this.parentNode;
    this.parentNode = null;
  }
}
class El {
  constructor(tag, ...children) {
    Object.assign(this, { nodeType: 1, tagName: tag.toUpperCase(), childNodes: [], parentNode: null, dataset: {}, attributes: {}, className: '', title: '', listeners: {} });
    this.classList = { add: (name) => { this.className = `${this.className} ${name}`.trim(); }, contains: (name) => this.className.split(' ').includes(name) };
    for (const child of children) this.appendChild(typeof child === 'string' ? new Text(child) : child);
  }
  appendChild(child) { child.parentNode = this; this.childNodes.push(child); return child; }
  get parentElement() { return this.parentNode; }
  get previousElementSibling() { const all = this.parentNode?.children || []; return all[all.indexOf(this) - 1] || null; }
  get nextElementSibling() { const all = this.parentNode?.children || []; return all[all.indexOf(this) + 1] || null; }
  get children() { return this.childNodes.filter((child) => child.nodeType === 1); }
  get textContent() { return this.childNodes.map((child) => child.textContent).join(''); }
  get isConnected() { return true; }
  matches(list) {
    return list.split(', ').some((one) => (one[0] === '.' ? this.classList.contains(one.slice(1))
      : one === 'a[href]' ? this.tagName === 'A' : one === '[data-file-ref]' ? 'fileRef' in this.dataset : this.tagName === one.toUpperCase()));
  }
  closest(list) { for (let at = this; at; at = at.parentNode) if (at.matches(list)) return at; return null; }
  querySelectorAll(list) { return this.children.flatMap((child) => [...(child.matches(list) ? [child] : []), ...child.querySelectorAll(list)]); }
  getAttribute(name) { return this.attributes[name] ?? null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(type, run) { (this.listeners[type] ||= []).push(run); }
  removeEventListener() {}
  contains(other) { for (let at = other; at; at = at.parentNode) if (at === this) return true; return false; }
  dispatchEvent(event) { events.push(event); }
}
const el = (tag, ...children) => new El(tag, ...children);

const TextRefs = require('../public/text-refs');
const FileRefs = require('../public/file-refs');
const tick = () => new Promise((done) => setImmediate(done));

/** Writes `parts`, answers with `files` (reference -> target) and looks at all of it. */
async function shown(parts, files, options = {}) {
  const container = el('div', ...parts);
  const page = { container, calls: [], opened: [], later: [], observed: new Set() };
  class Observer {
    constructor(run) { page.see = (...elements) => run(elements.map((target) => ({ target, isIntersecting: true }))); }
    observe(element) { page.observed.add(element); }
    unobserve(element) { page.observed.delete(element); }
    disconnect() { page.observed.clear(); }
  }
  const refs = FileRefs.attach(container, {
    getContext: () => ({ sessionId: 's' }), open: (target) => page.opened.push(target),
    ui: { textRefs: TextRefs, IntersectionObserver: Observer, setTimeout: (run) => page.later.push(run),
      resolve: async (references) => { page.calls.push(references); return references.map((one) => files[one] ?? null); }, ...options },
  });
  refs.refresh();
  page.look = async () => { page.see(...page.observed); await tick(); await tick(); };
  await page.look();
  page.links = () => container.querySelectorAll('.file-ref').map((one) => [one.tagName, one.textContent, one.title]);
  page.click = async (target) => { for (const run of container.listeners.click) run({ type: 'click', target, button: 0, preventDefault() {} }); await tick(); };
  return page;
}
const at = (filePath, line) => ({ filePath, ...(line ? { line, column: 1 } : {}) });

test('names in a sentence become links, and all other text stays as it was', async () => {
  const text = 'See src/a.js:3, b.js and gone.js.';
  const page = await shown([el('p', text)], { 'src/a.js:3': at('/w/src/a.js', 3), 'b.js': at('/w/b.js') });
  assert.deepEqual(page.links(), [['SPAN', 'src/a.js:3', '/w/src/a.js:3:1'], ['SPAN', 'b.js', '/w/b.js']]);
  assert.equal(page.container.textContent, text);
  for (const link of page.container.querySelectorAll('.file-ref')) assert.deepEqual([link.tabIndex, link.attributes.role], [0, 'link']);
  await page.click(page.container.querySelectorAll('.file-ref')[0]);
  assert.deepEqual(page.opened, [at('/w/src/a.js', 3)]);
});

test('a name goes with the folder of its own text, or of the text beside it, also when it is clicked', async () => {
  const asked = [];
  const resolve = async (references, { near = [], around = [] }) => {
    asked.push({ references, near, around });
    const [folder] = [...near, ...around];
    return references.map((one) => (one === 'REPORT.md' && folder ? { filePath: `${folder}/REPORT.md` } : null));
  };
  const page = await shown([el('p', 'REPORT.md is in /w/one.'), el('p', 'Files are in /w/two:'), el('ul', el('li', 'REPORT.md'), el('li', el('code', 'REPORT.md'), ' again')), el('p', 'REPORT.md')], {}, { resolve });
  const names = page.container.querySelectorAll('.file-ref').filter((one) => one.textContent === 'REPORT.md');
  assert.deepEqual(names.map((one) => one.title), ['/w/one/REPORT.md', '/w/two/REPORT.md', '/w/two/REPORT.md'], 'the last one has nothing beside it');
  for (const name of names) await page.click(name);
  assert.deepEqual(page.opened.map((one) => one.filePath), ['/w/one/REPORT.md', '/w/two/REPORT.md', '/w/two/REPORT.md']);
});

test('a name with markup in it stays text', async () => {
  const evil = '"<img src=x onerror=alert(1)>.js"';
  const page = await shown([el('p', `${evil} and b.js`)], { 'b.js': at('/w/b.js') });
  assert.equal(page.container.textContent, `${evil} and b.js`);
  assert.equal(page.container.querySelectorAll('img').length, 0);
});

test('a code block is read line by line, a sentence over its line ends', async () => {
  const block = el('pre', el('code', 'a.js\nline 12\nb.js'));
  const page = await shown([block, el('p', 'It is in a.js\nline 12 now')], { 'a.js': at('/w/a.js'), 'a.js:12': at('/w/a.js', 12), 'b.js': at('/w/b.js') });
  assert.deepEqual(page.links().map(([, text, title]) => [text, title]), [['a.js', '/w/a.js'], ['b.js', '/w/b.js'], ['a.js', '/w/a.js:12:1']]);
});

test('code that is a name has the link itself, with the line that stands beside it', async () => {
  const page = await shown([el('p', el('code', 'a.js'), ' line 12, and ', el('code', 'node b.js --watch'))],
    { 'a.js': at('/w/a.js'), 'a.js:12': at('/w/a.js', 12), 'b.js': at('/w/b.js') });
  assert.deepEqual(page.links(), [['CODE', 'a.js', '/w/a.js:12:1'], ['SPAN', 'b.js', '/w/b.js']]);
  await page.click(page.container.querySelectorAll('code')[0]);
  assert.equal(page.opened[0].line, 12);
});

test('links, buttons and what has a reference of its own are left alone', async () => {
  const marked = el('code', 'a.js');
  marked.dataset.fileRef = '/w/other/a.js';
  const page = await shown([el('p', el('button', 'a.js'), el('a', 'a.js'), marked)], { 'a.js': at('/w/a.js') });
  assert.deepEqual(page.links(), []);
});

test('nothing is asked before a part is seen, and a part without a name is not watched', async () => {
  const container = el('div', el('p', 'only words here'), el('p', 'a.js'));
  const observed = [];
  const calls = [];
  const refs = FileRefs.attach(container, { ui: { textRefs: TextRefs, resolve: async (list) => { calls.push(list); return []; },
    IntersectionObserver: class { observe(one) { observed.push(one.textContent); } unobserve() {} disconnect() {} } } });
  refs.refresh();
  await tick();
  assert.deepEqual([observed, calls], [['a.js'], []]);
});

test('a name the search did not get to is looked for again, a few times', async () => {
  const files = { 'a.js': { choices: [], partial: true }, 'b.js': at('/w/b.js') };
  const page = await shown([el('p', 'a.js and b.js')], files);
  assert.deepEqual(page.links().map(([, text]) => text), ['b.js']);
  files['a.js'] = at('/w/a.js');
  page.later.splice(0).forEach((run) => run());
  await page.look();
  assert.deepEqual(page.links().map(([, text]) => text), ['a.js', 'b.js']);
  assert.equal(page.later.length, 0);

  const never = await shown([el('p', 'a.js')], { 'a.js': { choices: [], partial: true } });
  let looks = 0;
  for (; never.later.length && looks < 10; looks++) { never.later.splice(0).forEach((run) => run()); await never.look(); }
  assert.equal(looks, 3);
});

test('a selection stays on its letters, and a search is told of the new nodes', async () => {
  const text = new Text('See a.js now');
  const other = new Text('before');
  selection = { rangeCount: 1, anchorNode: other, anchorOffset: 2, focusNode: text, focusOffset: 6,
    setBaseAndExtent(...ends) { this.ends = ends; } };
  events.length = 0;
  const p = el('p');
  p.appendChild(text);
  await shown([p], { 'a.js': at('/w/a.js') });
  const [anchor, anchorOffset, focus, focusOffset] = selection.ends;
  selection = null;
  assert.deepEqual([anchor.data, anchorOffset, focus.data, focusOffset], ['before', 2, 'a.js', 2]);
  assert.equal(events[0].type, 'text-linked');
  assert.equal(events[0].detail.node, text);
  assert.deepEqual(events[0].detail.nodes.map((one) => one.data), ['See ', 'a.js', ' now']);
});

test('a very long output gives links for its beginning only, and soon', () => {
  const lines = Array.from({ length: 60000 }, (_, i) => `src/file${i}.js:1: a hit`).join('\n');
  const found = TextRefs.findPlaces(el('pre', lines));
  const count = found.reduce((sum, one) => sum + one.places.length, 0);
  assert.ok(count > 500 && count <= 1200, String(count));
});

test('lines without end and nothing but brackets do not hold up the page', () => {
  const size = 200000;
  const began = Date.now();
  for (const piece of ['(', '[', '{', '[[a', '](', '[a](b', '{a => ', 'a', '\u201ca', 'a/', 'src/a b ', 'src/\\\\ a', 'a.b(', '{"a":"src/x.js"},', ' ']) {
    TextRefs.findPlaces(el('pre', piece.repeat(size / piece.length)));
  }
  TextRefs.findPlaces(el('pre', `x/a.js${')'.repeat(size)}`));
  // Seconds would be minutes if one of them grew with the square of the length.
  assert.ok(Date.now() - began < 30000, `${Date.now() - began} ms`);
});

test('in a line of many thousand letters each name keeps its place', () => {
  const line = Array.from({ length: 700 }, (_, i) => `src/f${i}.js:1`).join(' ');
  const pre = el('pre', line);
  for (const { text, places } of TextRefs.findPlaces(pre)) for (const { reference, start, end } of places) assert.equal(text.slice(start, end), reference);
});
