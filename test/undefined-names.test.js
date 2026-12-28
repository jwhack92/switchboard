'use strict';
// A name that is used and that nobody defines. The page scripts share one
// global scope: after a merge a script can call a function that no other script
// has any more. git does not notice, and a unit test has a stand-in for it.
// test-support/script-names.js reads the scripts; none of them runs here.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { ROOT } = require('../test-support/source-cut');
const { namesOf, exposedKeys } = require('../test-support/script-names');

const PUBLIC = path.join(ROOT, 'public');
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8');

// What the page scripts use of the browser. Written out, because a browser has a
// thousand names, "name", "status", "event" and "close" among them, and a
// forgotten variable of such a name would not be seen. A new one is added here.
const BROWSER = new Set(`window document navigator performance crypto localStorage sessionStorage CSS
  setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame requestIdleCallback cancelIdleCallback getComputedStyle getSelection atob
  addEventListener removeEventListener dispatchEvent innerWidth innerHeight devicePixelRatio alert confirm
  URL Blob TextDecoder TextEncoder Event Node NodeFilter Range StaticRange Highlight
  Worker CustomEvent MouseEvent DOMRect requestIdleCallback matchMedia AudioContext AbortController AbortSignal ResizeObserver MutationObserver IntersectionObserver speechSynthesis SpeechSynthesisUtterance`.split(/\s+/));
const LANGUAGE = new Set(vm.runInNewContext('Object.getOwnPropertyNames(globalThis)'));
const NODE = new Set([...Object.getOwnPropertyNames(globalThis), 'require', 'module', 'exports', '__dirname', '__filename']);

// What each library puts on window.
const LIBRARIES = {
  'xterm.js': ['Terminal'],
  'addon-fit.js': ['FitAddon'],
  'addon-web-links.js': ['WebLinksAddon'],
  'addon-search.js': ['SearchAddon'],
  'addon-unicode-graphemes.js': ['UnicodeGraphemesAddon'],
  'addon-webgl.js': ['WebglAddon'],
  'addon-serialize.js': ['SerializeAddon'],
  'morphdom-umd.js': ['morphdom'],
  'marked.umd.js': ['marked'],
};
// Made by "npm run bundle:codemirror" from this file, and not in the repository.
const BUNDLE = 'codemirror-bundle.js';
const BUNDLE_SOURCE = 'codemirror-setup.js';

// Asked about before it is used, and defined by nobody: each with its reason. A
// name that is defined, or not asked about any more, has to leave the list.
const NOBODY_DEFINES = {
  module: 'the end of a script that main or a test loads as well',
  require: 'json-reader.js under Node',
  copy: 'only the console of the developer tools has it',
  hideViewerPanels: 'task-runner.js, the FORK note beside it',
  'window.JsoncParser': 'json-reader.js looks for a parser that a build could add',
  'window.api.openFileExternally': 'file-actions.js, note 1 at its top: taken away on purpose',
};
// Places where a name is put on window by a variable, looked at by a person.
const SET_BY_VARIABLE = { 'terminal-diagnostics.js': 1 }; // wraps window.confirm and window.alert, which are there

/** The src of every script tag of a page, without the comments. */
const scriptsOf = (page) => [...read('public', page).replace(/<!--[^]*?-->/g, '').matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1]);

/** What is wrong in these page scripts, { name: text }, as lines; and the guarded names that nobody defines. */
function checkPage(scripts, { given = [], api = new Set() } = {}) {
  const found = Object.entries(scripts).map(([file, text]) => [file, namesOf(text)]);
  const defined = new Set([...LANGUAGE, ...BROWSER, ...given]);
  for (const [, names] of found) for (const name of [...names.declared, ...names.set]) defined.add(name);
  const wrong = [];
  const guarded = new Set();
  const unclear = {};
  for (const [file, { uses, members, unclear: places }] of found) {
    const missing = (name, what) => { if (what.guarded) guarded.add(name); else wrong.push(`${file}:${what.line} ${name}`); };
    for (const use of uses) if (!defined.has(use.name)) missing(use.name, use);
    for (const member of members) {
      if (member.of === 'api') { if (!api.has(member.name)) missing(`window.api.${member.name}`, member); }
      else if (member.name !== 'api' && !defined.has(member.name)) missing(`window.${member.name}`, member);
    }
    if (places.length) unclear[file] = places.length;
  }
  return { wrong, guarded: [...guarded].sort(), unclear };
}

const pageScripts = scriptsOf('index.html');
const own = pageScripts.filter((src) => !src.startsWith('../'));

test('every script a page names is there', () => {
  assert.ok(own.length > 60, 'the script tags were read');
  for (const page of fs.readdirSync(PUBLIC).filter((name) => name.endsWith('.html'))) {
    for (const src of scriptsOf(page)) {
      const file = src === BUNDLE ? BUNDLE_SOURCE : src;
      assert.ok(fs.existsSync(path.join(PUBLIC, file)), `${page} names ${src}, which is not there`);
    }
  }
});

test('the page scripts use no name and no window.api call that nobody defines', () => {
  const given = [...namesOf(read('public', BUNDLE_SOURCE), { module: 'esm' }).set];
  assert.ok(given.includes('createPlanEditor'), 'the names of the bundle were read');
  for (const src of pageScripts.filter((name) => name.startsWith('../'))) {
    const names = LIBRARIES[path.basename(src)];
    assert.ok(names, `${src} is not in the list of libraries`);
    const text = fs.readFileSync(path.join(PUBLIC, src), 'utf8');
    for (const name of names) assert.ok(text.includes(name), `${src} has no ${name}`);
    given.push(...names);
  }
  const answer = checkPage(Object.fromEntries(own.map((src) => [src, read('public', src)])), { given, api: exposedKeys(read('preload.js'), 'api') });
  // Behind a look at `module`, at the top of those that a test loads as well.
  const wrong = answer.wrong.filter((line) => !/^((find-in-view|file-refs)\.js:[56]|sidebar-model\.js:[56]|folder-page-model\.js:[78]|projects-overview-model\.js:(?:[789]|10)|session-state\.js:4|sidebar-details\.js:10|active-model\.js:7|view-menu\.js:\d+|list-views\.js:18|start-options\.js:11|terminal-links\.js:1[56]|link-colors\.js:19|(?:text|editor)-refs\.js:7|attempts\.js:24|cloud-link\.js:11|kept-copies-note\.js:11|key-titles\.js:13|terminal-carry\.js:26|console-redraw\.js:34|replaced-screen\.js:29) require$/.test(line));
  assert.deepEqual(wrong, []);
  assert.deepEqual(answer.guarded, Object.keys(NOBODY_DEFINES).sort());
  assert.deepEqual(answer.unclear, SET_BY_VARIABLE);
});

test('window-down.html, a page of its own, uses nothing that is not there', () => {
  const scripts = Object.fromEntries(scriptsOf('window-down.html').map((src) => [src, read('public', src)]));
  assert.deepEqual(checkPage(scripts, { api: exposedKeys(read('preload.js'), 'api') }).wrong, []);
});

test('the files of main use no name that nobody defines', () => {
  const files = ['.', 'harnesses', 'workers'].flatMap((folder) => fs.readdirSync(path.join(ROOT, folder)).filter((name) => name.endsWith('.js')).map((name) => path.join(folder, name)));
  assert.ok(files.includes('main.js') && files.length > 90, 'the files were read');
  const wrong = files.flatMap((file) => namesOf(read(file), { module: true }).uses
    .filter(({ name, guarded }) => !NODE.has(name) && !guarded).map(({ name, line }) => `${file}:${line} ${name}`));
  assert.deepEqual(wrong, []);
});

// --- The check itself ---

const wrongIn = (text, more = {}, options = {}) => checkPage({ 'a.js': text, ...more }, options).wrong;

test('a name of another page script counts, one inside its function does not', () => {
  const other = { 'b.js': 'function there() { const hidden = 1; } let state = {}; class Box {} const { deep: [x], ...rest } = state; { var loose; let block; }' };
  assert.deepEqual(wrongIn('there(); state.x = 1; new Box(); x; rest; loose;', other), []);
  assert.deepEqual(wrongIn('hidden;\nblock;\ngone();\nmissing = 1;', other), ['a.js:1 hidden', 'a.js:2 block', 'a.js:3 gone', 'a.js:4 missing']);
});

test('names put on window count: one by one, through Object.assign, and by a script that is given window', () => {
  assert.deepEqual(wrongIn('one(); two(); three(); four(); five();', {
    'b.js': 'window.one = () => {}; Object.assign(globalThis, { two() {} }); Object.defineProperty(window, "three", {});',
    'c.js': "(function (root) { const four = 1; const api = { four }; root.five = 1; Object.assign(root, api); })(typeof window !== 'undefined' ? window : globalThis);",
  }), []);
  assert.deepEqual(wrongIn('one(); window.two();', { 'b.js': 'function f(window) { window.one = 1; } const other = {}; Object.assign(other, { two: 1 });' }), ['a.js:1 one', 'a.js:1 window.two']);
  assert.deepEqual(checkPage({ 'a.js': 'Object.assign(window, make()); window[key()] = 1; function make() {} function key() {}' }).unclear, { 'a.js': 2 });
});

test('every place a name can be declared or read is known', () => {
  assert.deepEqual(wrongIn(`
    const f = function self2(a, { b, c: [d] = [], ...e }, g = a) { return [self2, a, b, d, e, g, arguments, later, h]; var later; function h() {} };
    for (const i of []) i; for (let j = 0; j < 1; j++) j; try { f(); } catch ({ message }) { message; }
    switch (1) { case 1: let k; k; } class A { static m = 1; #p = 2; get() { return this.#p; } } outer: for (;;) break outer;
    const o = { plain: 1, f, get x() { return 1; } }; o.member; o?.other; \`\${f}\`;`), []);
  assert.deepEqual(wrongIn('const { a = u1, [u2]: b } = {};\n({ u3 });\n`${u4}`;\nclass A extends u5 { [u6]() {} x = u7; }\n(x = u8) => {};\n[...u9];'),
    ['a.js:1 u1', 'a.js:1 u2', 'a.js:2 u3', 'a.js:3 u4', 'a.js:4 u5', 'a.js:4 u6', 'a.js:4 u7', 'a.js:5 u8', 'a.js:6 u9']);
});

test('a use that a typeof decides about is guarded, any other is not', () => {
  const guarded = (text) => { const { wrong, guarded: names } = checkPage({ 'a.js': text }); return [wrong.length, names]; };
  for (const text of ["if (typeof x === 'function') x();", "typeof x === 'function' && x();", "typeof x === 'function' ? x() : 0;", "if (typeof x !== 'function') {} else x();",
    "function f() { if (typeof x === 'undefined') return; x(); }"]) assert.deepEqual(guarded(text), [0, ['x']], text);
  for (const text of ["if (typeof x === 'function') {} x();", "if (typeof y === 'function') x(); var y;", "function f() { if (typeof x === 'undefined') log(); x(); } function log() {}"]) assert.equal(guarded(text)[0], 1, text);
});

test('a window.api call that the preload does not give', () => {
  const api = exposedKeys("contextBridge.exposeInMainWorld('api', { have: 1, on: (cb) => cb({ inner: 1 }) });", 'api');
  assert.deepEqual([...api], ['have', 'on']);
  assert.deepEqual(wrongIn('window.api.have();\nwindow.api.gone();\nconst { have, away } = window.api;\nwindow.api.inner;', {}, { api }), ['a.js:2 window.api.gone', 'a.js:3 window.api.away', 'a.js:4 window.api.inner']);
  assert.deepEqual(checkPage({ 'a.js': 'if (window.api.maybe) window.api.maybe(); window.api.perhaps?.();' }, { api }), { wrong: [], guarded: ['window.api.maybe', 'window.api.perhaps'], unclear: {} });
});
