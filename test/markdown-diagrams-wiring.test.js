'use strict';
// Where diagrams are drawn: the preview of a Markdown file, also when the file
// changes, and the message history. And that the bundle is built whenever the
// app is, and not kept in git.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, cut, load } = require('../test-support/source-cut');
const { viewerPage } = require('../test-support/viewer-page');

const FILE = 'C:\\w\\a.md';

test('the preview of a file draws its diagrams once it is filled, and again when the file changes', async () => {
  const calls = [];
  const page = viewerPage({
    disk: new Map([[FILE, 'one\n']]),
    globals: { renderDiagrams: (el, options) => calls.push([el.className, el.innerHTML, options]) },
  });
  const panel = page.panel();
  panel.open('a.md', FILE, 'one\n');
  assert.deepEqual(calls, []);
  panel.toolbar.previewBtn.click();
  await page.write(FILE, 'two\n');
  assert.deepEqual(calls, [
    ['markdown-preview', 'rendered:one\n', undefined],
    ['markdown-preview', 'rendered:two\n', undefined],
  ]);
});

test('the preview works without markdown-diagrams.js', () => {
  const page = viewerPage({ disk: new Map([[FILE, 'one\n']]) });
  const panel = page.panel();
  panel.open('a.md', FILE, 'one\n');
  panel.toolbar.previewBtn.click();
  assert.equal(panel.previewEl.innerHTML, 'rendered:one\n');
});

test('the text of a message draws its diagrams in boxes of a fixed height', () => {
  const calls = [], parent = { appendChild() {} };
  const block = cut('public/jsonl-viewer.js', "const textEl = document.createElement('div');", 'div.appendChild(textEl);', { includeEnd: true });
  load(block, {
    file: 'public/jsonl-viewer.js',
    globals: {
      document: { createElement: () => ({ querySelectorAll: () => [] }) },
      window: { renderDiagrams: (el, options) => calls.push([el.innerHTML, options.fixedHeight]) },
      renderJsonlText: (text) => 'rendered:' + text, block: { text: ' hello ' }, div: parent,
    },
  });
  assert.deepEqual(calls, [['rendered:hello', true]]);
});

test('a search in the history that finds the text of a diagram opens it, and passes over its button', () => {
  const calls = [];
  const box = { scrollHeight: 0, clientHeight: 0, scrollWidth: 0, clientWidth: 0, parentElement: null };
  const inside = { ...box, parentElement: box, closest: (selector) => (selector === '.md-diagram' ? box : null) };
  const block = cut('public/history-find.js', 'function show(range) {', '  function placePicked() {');
  load(`${block}\nshow({ startContainer: { parentElement: inside } });`, {
    file: 'public/history-find.js',
    globals: { inside, window: { showDiagramSource: (...args) => calls.push(args) }, historyLayOut() {}, historyUnfold() {}, jsonlViewer: null, jsonlViewerBody: null },
  });
  assert.deepEqual(calls, [[box, true]]);
  assert.match(cut('public/history-find.js', 'function historyIndexOf(root) {', 'const parts = [];'), /HISTORY_NOT_FOUND_IN/);
  assert.match(cut('public/history-find.js', 'const HISTORY_NOT_FOUND_IN', '/** parts: [{ node'), /md-diagram-bar/);
});

test('the bundle is built with the CodeMirror one, wherever that is, and is not in git', () => {
  const { scripts } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.match(scripts['bundle:diagrams'], /^esbuild public\/diagram-setup\.js --bundle --outfile=public\/diagram-bundle\.js --format=iife --platform=browser --minify$/);
  // npm runs it after bundle:codemirror by itself, also for the launchers and the build on GitHub.
  assert.equal(scripts['postbundle:codemirror'], 'npm run bundle:diagrams');
  for (const name of ['start', 'smoke', 'electron', 'electron-dev', 'build', 'build:mac', 'build:mac:arm64', 'build:win', 'build:linux', 'release']) {
    assert.match(scripts[name], name === 'start' ? /^node scripts\/update-at-start\.js && npm run bundle:codemirror && / : /^npm run bundle:codemirror && /, name);
  }
  assert.ok(fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/).includes('public/diagram-bundle.js'));
});

test('a copied text has the source of a drawn diagram: it is out of sight, not gone, and the button is not text', () => {
  const css = fs.readFileSync(path.join(ROOT, 'public', 'markdown-diagrams.css'), 'utf8');
  const rule = (selector) => css.slice(css.indexOf(`${selector} {`)).split('}')[0];
  assert.match(rule('.md-diagram pre[hidden]'), /display: block;[^]*height: 1px;[^]*overflow: hidden/);
  assert.doesNotMatch(rule('.md-diagram pre[hidden]'), /position:/, 'the text would jump when something above it is drawn');
  assert.match(rule('.md-diagram-bar'), /user-select: none/);
});

test('index.html loads the drawing code before the pages that use it, and never the bundle', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8');
  const at = html.indexOf('<script defer src="markdown-diagrams.js">');
  assert.ok(at > 0 && at < html.indexOf('<script defer src="viewer-toolbar.js">'));
  assert.match(html, /<link rel="stylesheet" href="markdown-diagrams\.css">/);
  assert.doesNotMatch(html, /diagram-bundle/);
});
