'use strict';
// Diagrams in Markdown (public/markdown-diagrams.js) on a small stand-in for
// the DOM, with stand-ins for mermaid and DOMPurify. The real packages need a
// browser: what they do with hostile diagrams is a check of `npm run smoke`
// (scripts/smoke/diagrams.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  mermaidConfig, checkDiagramSource, checkDiagramStyles, checkDiagramWork, cleanDiagramSvg, filterDiagramFragment,
  loadDiagramBundle, renderDiagrams: render, redrawDiagrams, showDiagramSource,
} = require('../public/markdown-diagrams');
const { HOSTILE, KINDS } = require('../scripts/smoke/diagrams');

class El {
  constructor(tag, doc) {
    this.localName = tag;
    this.ownerDocument = doc;
    this.children = [];
    this.parentElement = null;
    this.attrs = new Map();
    this.style = {};
    this.className = '';
    this.own = '';
    this.on = {};
    this.hidden = false;
  }
  get classList() { return { contains: (n) => this.className.split(' ').includes(n), add: (n) => { this.className = `${this.className} ${n}`.trim(); } }; }
  get attributes() { return [...this.attrs].map(([name, value]) => ({ name, value })); }
  getAttribute(name) { return this.attrs.has(name) ? this.attrs.get(name) : null; }
  setAttribute(name, value) { this.attrs.set(name, String(value)); }
  removeAttribute(name) { this.attrs.delete(name); }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { for (const c of this.children) c.parentElement = null; this.children = []; this.own = String(v); }
  set innerHTML(v) { throw new Error('innerHTML must not be used'); }
  getClientRects() { return this.isConnected ? [1] : []; }
  get isConnected() { return !!this.isRoot || !!this.parentElement?.isConnected; }
  append(...list) { for (const c of list) { c.remove(); c.parentElement = this; this.children.push(c); } }
  appendChild(c) { this.append(c); return c; }
  prepend(...list) { for (const c of list) { c.remove(); c.parentElement = this; } this.children.unshift(...list); }
  before(c) { c.remove(); c.parentElement = this.parentElement; const l = this.parentElement.children; l.splice(l.indexOf(this), 0, c); }
  replaceWith(c) { this.before(c); this.remove(); }
  remove() { const l = this.parentElement?.children; if (l) l.splice(l.indexOf(this), 1); this.parentElement = null; }
  attachShadow() { this.shadowRoot = new El('#shadow', this.ownerDocument); return this.shadowRoot; }
  addEventListener(type, fn) { this.on[type] = fn; }
  cloneNode() { const c = new El(this.localName, this.ownerDocument); c.own = this.own; c.attrs = new Map(this.attrs); c.append(...this.children.map((x) => x.cloneNode(true))); return c; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(selector) {
    if (selector === 'pre > code.language-mermaid') return this.all().filter((e) => e.localName === 'code' && e.classList.contains('language-mermaid') && e.parentElement.localName === 'pre');
    return this.all().filter((e) => selector === '*' || e.localName === selector || (selector[0] === '.' && e.classList.contains(selector.slice(1))));
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
}

function page() {
  const doc = { createElement: (tag) => new El(tag, doc) };
  doc.head = new El('head', doc);
  doc.body = new El('body', doc);
  doc.body.isRoot = true;
  return doc;
}

/** A preview with one mermaid block per source. */
function preview(...sources) {
  const doc = page();
  const root = doc.createElement('div');
  doc.body.append(root);
  fill(root, ...sources);
  return root;
}
function fill(root, ...sources) {
  root.textContent = '';
  for (const source of sources) {
    const pre = new El('pre', root.ownerDocument), code = new El('code', root.ownerDocument);
    code.className = 'language-mermaid';
    code.textContent = source;
    pre.append(code);
    root.append(pre);
  }
}

/** Stand-ins: a source with "broken" in it cannot be drawn. */
function bundle({ onRender } = {}) {
  const log = [];
  let running = 0;
  const mermaid = {
    log,
    initialized: 0,
    initialize() { this.initialized++; },
    detectType: () => 'flowchart-v2',
    mermaidAPI: { defaultConfig: { theme: 1 }, getDiagramFromText: async () => ({ db: {} }) },
    async render(id, source) {
      assert.equal(running, 0, 'one at a time');
      running++;
      log.push(source);
      try {
        await new Promise((r) => setImmediate(r));
        if (onRender) await onRender(source);
        if (source.includes('broken')) throw new Error('Parse error');
        return { svg: `drawing of ${source}` };
      } finally { running--; }
    },
  };
  const DOMPurify = {
    sanitize(text) {
      const doc = page(), fragment = new El('#fragment', doc), svg = new El('svg', doc);
      svg.own = text;
      fragment.append(svg);
      return fragment;
    },
  };
  return { mermaid, DOMPurify };
}
/** A window in which everything that is in the page can be seen. */
const everywhere = { observe: (box, seen) => seen(box.isConnected), unobserve() {} };
const renderDiagrams = (root, options) => render(root, { sight: everywhere, ...options });
const load = (made) => async () => made;
/** Every test has its own sources: drawings are kept by their source. */
let n = 0;
const src = (word = 'fine') => `flowchart TD\nA[${word} ${++n}]`;
const drawings = (root) => root.querySelectorAll('.md-diagram-view').map((v) => v.shadowRoot.querySelector('svg').textContent);

// --- Settings ---

test('mermaidConfig: strict, dark, and every default key locked, with those that have no default', () => {
  const config = mermaidConfig(['theme', 'flowchart', 'securityLevel']);
  const { secure, ...rest } = config;
  assert.deepEqual(rest, {
    startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true,
    htmlLabels: false, flowchart: { htmlLabels: false }, theme: 'dark',
    maxTextSize: 10000, maxEdges: 150,
  });
  for (const key of ['theme', 'flowchart', 'securityLevel', 'secure', 'htmlLabels', 'themeCSS', 'themeVariables', 'altFontFamily', 'dompurifyConfig', 'wrap']) {
    assert.ok(secure.includes(key), key);
  }
});

test('mermaidConfig in light: dark text where mermaid would write white on a pale section or bar, and no diagram may set it', () => {
  const { theme, themeVariables, secure } = mermaidConfig(['theme'], true);
  assert.equal(theme, 'default');
  assert.deepEqual(themeVariables, { cScaleLabel0: '#000000', cScaleLabel3: '#000000', taskTextColor: '#000000' });
  assert.ok(secure.includes('themeVariables'));
});

// --- The source ---

test('checkDiagramSource: plain diagrams of each kind pass', () => {
  for (const [kind, source] of Object.entries(KINDS)) assert.deepEqual(checkDiagramSource(source), { ok: true }, kind);
  for (const source of [
    'flowchart LR\nA[first<br/>second<br>third] -->|yes & no| B{"x < y"}',
    'flowchart LR\nR & D --> S\nA <--> B',
    'classDiagram\nclass Shape {\n<<interface>>\n}\nShape <|-- Box\nBox : List~int~ items',
    'sequenceDiagram\nA->>B: 50% off #59; done\nNote over A: C:\\Users\\x',
    '%%{init: {"theme": "forest"}}%%\n  %%{wrap}%%\nflowchart TD\nA[tour; list (short)] --> B',
  ]) assert.deepEqual(checkDiagramSource(source), { ok: true }, source);
});

test('checkDiagramSource: what could load, run or read something is refused', () => {
  for (const line of [
    'A[<img src=x onerror=alert(1)>]', 'A["<b>x</b>"]', 'A["</text>"]', 'A["<!-- x"]',
    'A[&#60;img&#62;]', 'A[&lt;img&gt;]', '<<a onclick=x>>',
    'A@{ img: "https://example.invalid/x.png" }', 'A@{ "icon" : "fa:x" }', 'A@{ "\\x69mg": "x" }', 'A@{ "\\u0069mg": "x" }',
    'A@{ label: &k img, *k : "x" }',
    '%%{init: {"themeCSS": "@import \'x\'"}}%%', 'style A fill:url(http://example.invalid/x)', 'style A fill:URL (x)',
    // The letters of url as an escape of CSS that is no number; and in what the check leaves out or mermaid takes out.
    'classDef a mask-image:u\\rl(file://example.invalid/x)', 'todayMarker mask-image:\\url(x)', 'classDef a fill:red} @im\\port "x"', 'rect -webkit-image\\-set("x" 1x)',
    'classDef a b:<<c,mask-image:url(file://example.invalid/x),d:e>>', 'rect u%%{wrap}%%rl(file://example.invalid/x)', '%%{wrap}%%u%%{wrap}%%rl(x)',
    'classDef a fill:#fff,mask-image:u;rl(file://example.invalid/x)',
    'style A background:image-set("x" 1x)', 'classDef a fill:u\\72l(x)', 'A["$$x$$"]',
  ]) assert.equal(checkDiagramSource('flowchart TD\n' + line).ok, false, line);
  assert.equal(checkDiagramSource('sequenceDiagram\nparticipant A\ndetails A: settings').ok, false);
});

test('checkDiagramSource: too long, too many lines or an endless word is refused, and says so', () => {
  assert.match(checkDiagramSource('flowchart TD\n' + 'A-->B \n'.repeat(400)).reason, /too large/);
  assert.match(checkDiagramSource('flowchart TD\nA[' + 'word '.repeat(2100) + ']').reason, /too large/);
  assert.match(checkDiagramSource('flowchart TD\nA[' + 'x<br>'.repeat(400) + ']').reason, /too large/);
  assert.match(checkDiagramSource('flowchart TD\n' + 'A;'.repeat(400)).reason, /too large/);
  assert.match(checkDiagramSource('flowchart TD\nA[' + 'w'.repeat(301) + ']').reason, /too large/);
});

test('checkDiagramSource: answers quickly whatever the text', () => {
  const from = process.hrtime.bigint();
  for (const piece of ['@{ ', '---\n', '<<a ', '&', ' \\', '<br ', 'style ']) checkDiagramSource('flowchart TD\n' + piece.repeat(Math.floor(9900 / piece.length)));
  assert.ok(Number(process.hrtime.bigint() - from) / 1e6 < 500);
});

test('checkDiagramStyles: what mermaid has read is looked at again, wherever it puts a style', () => {
  const bad = 'mask-image:url("file://example.invalid/x")';
  for (const db of [
    { getClasses: () => new Map([['a', { styles: ['fill:red', bad] }]]) },
    { getClasses: () => ({ a: { textStyles: [bad] } }) },
    { getClasses: () => new Map([['a', { styles: ['mask-image:image-set("x"', 'type("image/png"))'] }]]) },
    { getData: () => ({ nodes: [{ cssStyles: ['mask-image:u\\rl(x)'] }], edges: [] }) },
    { getData: () => ({ nodes: [], edges: [{ style: ['fill:none', bad] }] }) },
    { getTodayMarker: () => bad },
    { getMessages: () => [{ message: { text: 'url(x)' } }] },
    { getBoxes: () => [{ fill: 'url(x)' }] },
  ]) assert.equal(checkDiagramStyles(db).ok, false, JSON.stringify(db));
  const around = { getData: () => ({ nodes: [{ label: 'x', cssStyles: ['fill:#fff'] }], edges: [{ label: 'curl', id: '(x)' }] }), getClasses: () => new Map(), getTodayMarker: () => '' };
  around.self = around;
  assert.deepEqual(checkDiagramStyles(around), { ok: true });
  assert.deepEqual(checkDiagramStyles({}), { ok: true });
});

test('checkDiagramWork: long labels count, each word is measured', () => {
  const words = 'ab '.repeat(3000);
  assert.equal(checkDiagramWork('flowchart-v2', { getData: () => ({ nodes: [{ label: words }], edges: [] }) }, '').ok, false);
  assert.equal(checkDiagramWork('er', { getData: () => ({ nodes: [], edges: [{ label: words }] }) }, '').ok, false);
  assert.equal(checkDiagramWork('flowchart-v2', { getData: () => ({ nodes: [{ label: 'ab '.repeat(300) }], edges: [] }) }, '').ok, true);
  const timeline = (body) => checkDiagramWork('timeline', {}, `timeline\n${body}`);
  // Measured: 3 s and 48 s without an answer of the window.
  assert.match(timeline(`1900 : ${'ab '.repeat(800)}`).reason, /too large/);
  assert.match(timeline(`1900 : ${words}`).reason, /too large/);
  assert.match(timeline(`section ${'ab<br>'.repeat(800)}`).reason, /too large/);
  assert.equal(timeline(`1900 : ${'ab '.repeat(200)}`).ok, true);
  assert.equal(timeline(Array.from({ length: 100 }, (_, i) => `${i} : event ${i} of many`).join('\n')).ok, true);
});

test('checkDiagramWork: a graph is counted before it is laid out', () => {
  const graph = (nodes, edges) => ({ getData: () => ({ nodes: Array(nodes).fill({ label: 'x' }), edges: Array(edges).fill({}) }) });
  assert.equal(checkDiagramWork('flowchart-v2', graph(100, 100), '').ok, true);
  assert.match(checkDiagramWork('flowchart-v2', graph(100, 140), '').reason, /too large/);
  assert.equal(checkDiagramWork('mindmap', graph(50, 49), '').ok, true);
  assert.equal(checkDiagramWork('mindmap', graph(90, 89), '').ok, false);
  const one = (node) => ({ getData: () => ({ nodes: [node], edges: [] }) });
  assert.equal(checkDiagramWork('er', one({ attributes: Array(250) }), '').ok, false);
  assert.equal(checkDiagramWork('stateDiagram', one({ label: 'x\n'.repeat(250) }), '').ok, false);
  // However it was written: the parser has read it now.
  assert.equal(checkDiagramWork('flowchart-v2', one({ img: 'file:///x' }), '').ok, false);
  assert.equal(checkDiagramWork('flowchart-v2', one({ icon: 'x' }), '').ok, false);
  assert.equal(checkDiagramWork('sequence', { getActors: () => ({ size: 101 }) }, '').ok, false);
});

test('checkDiagramWork: a gantt with endless ticks or endless days to leave out is refused', () => {
  const day = 86400000;
  const db = (days, tick, tasks = 1) => ({
    getTasks: () => Array(tasks).fill({ startTime: new Date(0), endTime: new Date(days * day) }),
    getTickInterval: () => tick,
  });
  assert.equal(checkDiagramWork('gantt', db(300, '1day'), '').ok, true);
  assert.equal(checkDiagramWork('gantt', db(30000), '').ok, true);
  for (const tick of ['1millisecond', '1second', '1minute']) assert.equal(checkDiagramWork('gantt', db(300, tick), '').ok, false, tick);
  assert.equal(checkDiagramWork('gantt', db(3000, '1day'), '').ok, false);
  assert.equal(checkDiagramWork('gantt', db(3000, undefined, 300), 'gantt\nexcludes weekends').ok, false);
  assert.equal(checkDiagramWork('gantt', db(450, undefined, 200), 'gantt\nexcludes weekends').ok, false, 'measured: a second');
  assert.equal(checkDiagramWork('gantt', db(300, undefined, 20), 'gantt\nexcludes weekends').ok, true);
});

// --- The drawing ---

test('cleanDiagramSvg: DOMPurify gets these options, and answers with nodes', () => {
  let options;
  const { DOMPurify } = bundle();
  const got = cleanDiagramSvg('<svg/>', { sanitize: (text, given) => { options = given; return DOMPurify.sanitize(text); } });
  assert.equal(got.children[0].localName, 'svg');
  assert.deepEqual(options, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['foreignObject', 'image', 'feImage', 'animate', 'animateMotion', 'animateTransform', 'set'],
    ADD_ATTR: ['dominant-baseline'],
    RETURN_DOM_FRAGMENT: true,
  });
});

test('cleanDiagramSvg: a drawing whose labels or colors would be lost is not shown', () => {
  const { DOMPurify } = bundle();
  assert.equal(cleanDiagramSvg('<svg><foreignObject>label</foreignObject></svg>', DOMPurify), null);
  const styled = { sanitize: () => { const f = DOMPurify.sanitize(''), s = new El('style'); s.own = '@import "x"'; f.children[0].append(s); return f; } };
  assert.equal(cleanDiagramSvg('<svg/>', styled), null);
  assert.equal(cleanDiagramSvg('', { sanitize: () => new El('#fragment') }), null);
});

const drawn = (attrs, text = '', tag = 'g') => {
  const fragment = new El('#fragment'), el = new El(tag);
  for (const [name, value] of Object.entries(attrs)) el.setAttribute(name, value);
  el.own = text;
  fragment.append(el);
  filterDiagramFragment(fragment);
  return el;
};

test('filterDiagramFragment: only #ids stay as links, and nothing that loads', () => {
  const el = drawn({ href: '#a', 'xlink:href': '#b', id: 'x' });
  assert.deepEqual([...el.attrs.keys()], ['href', 'xlink:href', 'id']);
  for (const [name, value] of [
    ['href', 'https://example.invalid'], ['href', 'javascript:alert(1)'], ['xlink:href', 'data:x'], ['HREF', ' #a'],
    ['src', '#a'], ['xml:base', '#a'], ['target', '_blank'], ['onclick', 'x'],
    ['fill', 'url(http://example.invalid/#a)'], ['marker-end', 'URL( "file://host/x#a" )'], ['mask', 'url(#a) url(x)'],
  ]) assert.equal(drawn({ [name]: value }).attrs.size, 0, `${name}=${value}`);
  assert.equal(drawn({ 'marker-end': 'url(#arrow)' }).attrs.size, 1);
});

test('filterDiagramFragment: a style that could load something is emptied, url(#id) stays', () => {
  for (const css of ['a{fill:url(http://x)}', 'a{fill:url("//x")}', '@import "x";', 'a{width:expression(1)}', 'a{fill:u\\72l(x)}',
    'a{background:image-set("x" 1x)}', '</style><b>', 'a{b:javascript:x}', '@font-face{src:local(x)}']) {
    assert.equal(drawn({}, css, 'style').textContent, '', css);
    assert.equal(drawn({ style: css }).attrs.size, 0, css);
  }
  const fine = '#d1 .edge>path{fill:url(#grad);stroke:url("#g")}@keyframes dash{to{stroke-dashoffset:0;}}';
  assert.equal(drawn({}, fine, 'style').textContent, fine);
  assert.equal(drawn({ style: 'fill:red; max-width: 20px' }).attrs.size, 1);
});

// --- The bundle ---

test('loadDiagramBundle: one script for all callers; after a failure the next caller tries again', async () => {
  const doc = page();
  doc.defaultView = {};
  const first = loadDiagramBundle(doc), second = loadDiagramBundle(doc);
  assert.equal(doc.head.children.length, 1);
  assert.equal(doc.head.children[0].src, 'diagram-bundle.js');
  doc.head.children[0].on.error();
  await assert.rejects(first);
  await assert.rejects(second);
  assert.equal(doc.head.children.length, 0);

  const empty = loadDiagramBundle(doc);
  doc.head.children[0].on.load();
  await assert.rejects(empty);
  assert.equal(doc.head.children.length, 0);

  const { mermaid, DOMPurify } = bundle();
  const third = loadDiagramBundle(doc);
  doc.defaultView.SwitchboardDiagrams = { mermaid, DOMPurify };
  doc.head.children[0].on.load();
  assert.equal((await third).mermaid, mermaid);
  assert.equal(await loadDiagramBundle(doc), await third);
  assert.equal(mermaid.initialized, 1);
});

// --- A preview ---

test('renderDiagrams: nothing is loaded without a mermaid block, or for one that is refused', async () => {
  const never = async () => { throw new Error('loaded'); };
  await renderDiagrams(preview(), { load: never });
  const root = preview('flowchart TD\nA[<img src=x>]');
  await renderDiagrams(root, { load: never });
  assert.match(root.textContent, /Unable to render Mermaid diagram\./);
  assert.match(root.textContent, /<img src=x>/);
});

test('renderDiagrams: one at a time, in the order of the page', async () => {
  const sources = [src(), src(), src()], made = bundle(), root = preview(...sources);
  await renderDiagrams(root, { load: load(made) });
  assert.deepEqual(made.mermaid.log, sources);
  assert.deepEqual(drawings(root), sources.map((s) => `drawing of ${s}`));
  assert.equal(root.ownerDocument.body.children.length, 1, 'the place it is drawn in is gone');
});

test('renderDiagrams: two previews at once do not draw at the same time', async () => {
  const made = bundle();
  await Promise.all([renderDiagrams(preview(src(), src()), { load: load(made) }), renderDiagrams(preview(src()), { load: load(made) })]);
  assert.equal(made.mermaid.log.length, 3);
});

test('renderDiagrams: a block that fails shows a note and its source, the others are drawn', async () => {
  const bad = src('broken'), root = preview(src(), bad, src());
  await renderDiagrams(root, { load: load(bundle()) });
  assert.equal(drawings(root).length, 2);
  const errors = root.querySelectorAll('.md-diagram-error');
  assert.equal(errors.length, 1);
  assert.equal(errors[0].textContent, 'Unable to render Mermaid diagram.' + bad);
  assert.equal(root.children[1], errors[0]);
});

test('renderDiagrams: a kind that is not drawn here says so', async () => {
  const made = bundle();
  made.mermaid.detectType = () => 'wardley';
  const root = preview(src());
  await renderDiagrams(root, { load: load(made) });
  assert.match(root.textContent, /This kind of diagram is not drawn here\./);
  assert.deepEqual(made.mermaid.log, []);
});

test('renderDiagrams: what an older call still draws never lands in the newer preview', async () => {
  const old = src('old'), fresh = src('fresh'), root = preview(old, src('old too'));
  let second;
  const made = bundle({ onRender: async (source) => {
    if (source !== old) return;
    fill(root, fresh);
    second = renderDiagrams(root, { load: load(made) });
  } });
  renderDiagrams(root, { load: load(made) });
  await later();
  await second;
  assert.deepEqual(drawings(root), [`drawing of ${fresh}`]);
  assert.deepEqual(made.mermaid.log, [old, fresh]);
});

test('renderDiagrams: without the bundle the blocks stay code with one note, and the next call loads again', async () => {
  const sources = [src(), src()], root = preview(...sources);
  let loads = 0;
  await renderDiagrams(root, { load: async () => { loads++; throw new Error('no file'); } });
  assert.equal(root.querySelectorAll('code').length, 2);
  assert.equal(root.querySelectorAll('.md-diagram-note').length, 1);
  assert.match(root.textContent, /bundle:diagrams/);
  fill(root, ...sources);
  await renderDiagrams(root, { load: async () => { loads++; return bundle(); } });
  assert.ok(loads > 1);
  assert.equal(drawings(root).length, 2);
});

test('renderDiagrams: the same source again is there at once, without being drawn again', async () => {
  const source = src(), made = bundle(), root = preview(source);
  await renderDiagrams(root, { load: load(made) });
  fill(root, source, source);
  renderDiagrams(root, { load: load(made) });
  assert.equal(drawings(root).length, 2, 'before anything is waited for: the text below does not jump');
  assert.equal(made.mermaid.log.length, 1);
});

test('the Source button shows the text of the diagram and hides it again', async () => {
  const source = src(), root = preview(source);
  await renderDiagrams(root, { load: load(bundle()) });
  const button = root.querySelector('button'), pre = root.querySelector('pre'), view = root.querySelector('.md-diagram-view');
  assert.equal(button.type, 'button');
  assert.deepEqual([pre.hidden, view.hidden, button.getAttribute('aria-pressed')], [true, false, 'false']);
  button.on.click();
  assert.deepEqual([pre.hidden, view.hidden, button.getAttribute('aria-pressed')], [false, true, 'true']);
  assert.equal(pre.textContent, source);
  button.on.click();
  assert.deepEqual([pre.hidden, view.hidden], [true, false]);
  showDiagramSource(root.querySelector('.md-diagram'), true);
  assert.equal(pre.hidden, false);
});

test('a change of the look draws every diagram again in its colors, and once for each look', async (t) => {
  t.after(() => { delete globalThis.matchMedia; });
  const source = src(), root = preview(source), made = bundle(), themes = [];
  made.mermaid.initialize = ({ theme }) => { themes.push(theme); };
  const doc = root.ownerDocument;
  doc.querySelectorAll = (selector) => doc.body.querySelectorAll(selector);
  doc.defaultView = { SwitchboardDiagrams: made };
  const loading = loadDiagramBundle(doc);
  doc.head.children[0].on.load();
  await loading;
  await renderDiagrams(root);
  showDiagramSource(root.querySelector('.md-diagram'), true);
  const change = async (light) => { globalThis.matchMedia = () => ({ matches: light }); await redrawDiagrams(doc, { sight: everywhere }); };
  await change(true);
  assert.equal(root.querySelectorAll('.md-diagram-view').length, 1, 'in the place of the old one');
  assert.equal(root.querySelectorAll('button').length, 1);
  assert.equal(root.querySelector('pre').hidden, false, 'who read the text goes on reading it');
  assert.deepEqual(themes, ['dark', 'default']);
  await change(false);
  assert.equal(made.mermaid.log.length, 2, 'the dark one was kept');
});

// --- The message history ---

/** Stands in for the IntersectionObserver. */
function sight() {
  const boxes = new Map();
  return {
    observe: (box, seen) => boxes.set(box, seen),
    unobserve: (box) => boxes.delete(box),
    see(box, inView) { boxes.get(box)?.(inView); },
    boxes,
  };
}
async function later() { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); }

test('fixedHeight: a box of a fixed height at once, drawn when it is seen, and its height stays', async () => {
  const source = src(), root = preview(source), made = bundle(), eyes = sight();
  renderDiagrams(root, { load: load(made), fixedHeight: true, sight: eyes });
  const box = root.children[0], { height } = box.style;
  assert.match(height, /^\d+px$/);
  assert.equal(root.querySelector('pre').hidden, false);
  await later();
  assert.deepEqual(made.mermaid.log, []);
  eyes.see(box, true);
  await later();
  assert.deepEqual(drawings(root), [`drawing of ${source}`]);
  assert.equal(root.children[0], box);
  assert.equal(box.style.height, height);
  assert.equal(eyes.boxes.size, 0);
});

test('in sight: a message that has gone out of sight before its turn is not drawn until it comes back', async () => {
  const [a, b] = [src(), src()], root = preview(a, b), eyes = sight();
  const made = bundle({ onRender: async (source) => { if (source === a) eyes.see(second, false); } });
  renderDiagrams(root, { load: load(made), fixedHeight: true, sight: eyes });
  const [first, second] = root.children;
  eyes.see(first, true);
  eyes.see(second, true);
  await later();
  assert.deepEqual(made.mermaid.log, [a]);
  eyes.see(second, true);
  await later();
  assert.deepEqual(made.mermaid.log, [a, b]);
});

test('in sight: of a long file only what is seen is drawn, and the rest stays code', async () => {
  const sources = Array.from({ length: 50 }, () => src()), root = preview(...sources), made = bundle(), eyes = sight();
  renderDiagrams(root, { load: load(made), sight: eyes });
  eyes.see(root.children[1], true);
  eyes.see(root.children[2], true);
  await later();
  assert.deepEqual(made.mermaid.log, [sources[1], sources[2]]);
  assert.equal(root.children[0].style.height, undefined, 'a drawing in a file has its own height');
  assert.equal(root.children[0].querySelector('pre').hidden, false);
});

test('in sight: a preview that was closed, hidden or filled again is not drawn on, though the observer has not told yet', async () => {
  for (const leave of [(root) => root.remove(), (root) => { root.textContent = ''; }, (root) => { root.children[1].getClientRects = () => []; }]) {
    const first = src('leave'), root = preview(first, src()), eyes = sight();
    const made = bundle({ onRender: async (source) => { if (source === first) leave(root); } });
    renderDiagrams(root, { load: load(made), sight: eyes });
    for (const box of [...root.children]) eyes.see(box, true);
    await later();
    assert.deepEqual(made.mermaid.log, [first]);
  }
});

test('in sight: what was away for the moment of its turn is watched anew, and drawn when it is back', async () => {
  const [a, b] = [src(), src()], root = preview(a, b), eyes = sight();
  const second = () => root.children[1], { getClientRects } = El.prototype;
  const made = bundle({ onRender: async (source) => { if (source === a) second().getClientRects = () => []; } });
  renderDiagrams(root, { load: load(made), sight: eyes });
  for (const box of [...root.children]) eyes.see(box, true);
  const before = eyes.boxes.get(second());
  await later();
  assert.deepEqual(made.mermaid.log, [a]);
  assert.notEqual(eyes.boxes.get(second()), before, 'the observer tells a new watch at once where the box is');
  second().getClientRects = getClientRects;
  eyes.see(second(), true);
  await later();
  assert.deepEqual(made.mermaid.log, [a, b]);
});

test('drawings are kept up to a number of elements, so that large ones do not stay in memory', async () => {
  const large = [src('large'), src('large')], small = src(), made = bundle();
  const { sanitize } = made.DOMPurify;
  made.DOMPurify.sanitize = (text) => {
    const fragment = sanitize(text);
    if (text.includes('large')) fragment.append(...Array.from({ length: 20000 }, () => new El('path')));
    return fragment;
  };
  for (const source of [large[0], large[1], small, large[1], large[0]]) await renderDiagrams(preview(source), { load: load(made) });
  assert.deepEqual(made.mermaid.log, [large[0], large[1], small, large[0]]);
});

test('fixedHeight: a failure is shown in the same box, with the same height', async () => {
  const root = preview(src('broken')), eyes = sight();
  renderDiagrams(root, { load: load(bundle()), fixedHeight: true, sight: eyes });
  const box = root.children[0], { height } = box.style;
  eyes.see(box, true);
  await later();
  assert.equal(root.children[0], box);
  assert.equal(box.style.height, height);
  assert.match(box.textContent, /^Unable to render/);
});

// --- Hostile diagrams, as far as that shows without a browser ---

test('hostile diagrams: those that the source gives away never reach mermaid', () => {
  assert.ok(HOSTILE.length >= 15);
  for (const { name, source, refused } of HOSTILE) assert.equal(!checkDiagramSource(source).ok, !!refused, name);
});
