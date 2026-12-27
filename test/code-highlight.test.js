'use strict';
// The colors of code blocks, how a file preview breaks lines, and that the
// classes the viewer sets have rules in style.css. code-highlight.js is bundled
// in memory; the built bundle is never loaded.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const esbuild = require('esbuild');
const { marked } = require('marked');

const { Element } = require('../test-support/fake-page');

const ROOT = path.join(__dirname, '..');
const source = name => fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');

const highlightCode = (() => {
  const built = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'public', 'code-highlight.js')],
    bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'silent',
  });
  const module = { exports: {} };
  new Function('module', 'exports', built.outputFiles[0].text)(module, module.exports);
  return module.exports.highlightCode;
})();

const joined = pieces => pieces.map(([text]) => text).join('');
const classOf = (pieces, word) => pieces.find(([text]) => text === word)?.[1];

// ── highlightCode ───────────────────────────────────────────────────

test('the pieces are the source again, and a keyword has its class', async () => {
  const samples = [
    ['js', '// note\nconst total = add(1, "two");\n', 'const'],
    ['sql', "SELECT name FROM people\nWHERE id = 7; -- one\n", 'SELECT'],
    ['bash', '#!/bin/sh\nif true; then\n  echo "hi $USER"\nfi\n', 'if'],
  ];
  for (const [info, code, keyword] of samples) {
    const pieces = await highlightCode(code, info);
    assert.equal(joined(pieces), code, info);
    assert.equal(classOf(pieces, keyword), 'code-keyword', info);
  }
});

test('an exact language name or an alias; anything else stays plain', async () => {
  assert.equal(await highlightCode('a b', 'text'), null, 'not LaTeX');
  assert.equal(await highlightCode('a b', ''), null);
  assert.equal(await highlightCode('a b', undefined), null);
  assert.equal(await highlightCode('a b', 'nonsense'), null);
  assert.equal(await highlightCode('a b', 'constructor'), null);
  const code = 'function Get-Thing { param($Name) Write-Output $Name }';
  const short = await highlightCode(code, 'ps1');
  assert.deepEqual(short, await highlightCode(code, 'powershell'));
  assert.equal(classOf(short, 'function'), 'code-keyword');
  for (const info of ['pwsh', 'py', 'rs', 'console', 'shell-session', 'jsonc', 'md', 'JS title="x"']) {
    assert.ok(await highlightCode('x = 1', info), info);
  }
});

test('a block over 40 KB stays plain', async () => {
  assert.ok(await highlightCode('a;'.repeat(20 * 1024), 'js'));
  assert.equal(await highlightCode('a'.repeat(41 * 1024), 'js'), null);
});

// ── Coloring a block in the page ────────────────────────────────────

/** viewer-toolbar.js alone, over a fake page. */
function toolbarPage(extra = {}) {
  const context = vm.createContext({
    document: { createElement: tag => new Element(tag), addEventListener() {} },
    navigator: { platform: 'Win32' },
    setTimeout: fn => fn(),
    needEditor: async () => '',
    CustomEvent: class { constructor(type) { this.type = type; } },
    ...extra,
  });
  context.window = context;
  return context;
}

test('code that looks like markup becomes only spans of text', async () => {
  const context = toolbarPage({ highlightCodeBlock: highlightCode });
  vm.runInContext(source('viewer-toolbar.js'), context);
  const hostile = '</code><img src=x onerror="alert(1)">\nconst a = "<b>";\n';
  for (const info of ['html', 'js']) {
    const code = new Element('code');
    code.className = `language-${info}`;
    code.textContent = hostile;
    let colored = 0;
    code.addEventListener('code-colored', () => { colored++; });
    assert.equal(await context.colorCodeBlock(code), true, info);
    assert.ok(code.children.length > 1, info);
    assert.deepEqual([...new Set(code.children.map(child => child.tagName))], ['SPAN'], info);
    assert.equal(code.children.map(child => child.textContent).join(''), hostile, info);
    assert.ok(code.innerHTML === '' && code.children.every(child => child.innerHTML === ''), info);
    assert.equal(colored, 1, info);
  }
});

test('with an old bundle a block stays as it is', async () => {
  const context = toolbarPage();
  vm.runInContext(source('viewer-toolbar.js'), context);
  const code = new Element('code');
  code.className = 'language-js';
  code.textContent = 'const a = 1;';
  assert.equal(await context.colorCodeBlock(code), false);
  assert.equal(code.textContent, 'const a = 1;');
});

// ── Line breaks ─────────────────────────────────────────────────────

test('a file preview joins wrapped lines; a message keeps them', () => {
  const context = toolbarPage();
  // As markdown-sanitize.js sets it for the app.
  marked.setOptions({ breaks: true, gfm: true });
  Object.assign(context, { marked, performance });
  for (const name of ['markdown-sanitize.js', 'markdown-bounded.js', 'front-matter.js', 'viewer-toolbar.js', 'jsonl-viewer.js']) {
    vm.runInContext(source(name), context);
  }
  const text = 'one line, wrapped\nby its writer';

  const previewEl = new Element();
  context.toggleMarkdownPreview({
    editorEl: new Element(), previewEl, toggleBtn: new Element('button'),
    editorView: { state: { doc: { toString: () => text } } }, isPreview: false,
  });
  assert.match(previewEl.innerHTML, /one line, wrapped\s+by its writer/);
  assert.doesNotMatch(previewEl.innerHTML, /<br/);

  assert.match(context.renderJsonlText(text), /wrapped<br>/);
});

test('a preview drawn again after a change on disk is drawn as a file too', () => {
  assert.doesNotMatch(source('viewer-panel.js'), /renderMarkdownSafe\(/);
});

// ── style.css ───────────────────────────────────────────────────────

const colors = require('../test-support/colors');
const css = (source('colors.css') + source('style.css') + source('viewer-notice.css') + source('viewer-more.css') + source('symbol-picker.css')).replace(/\/\*[\s\S]*?\*\//g, '');
const selectors = [...css.matchAll(/([^{}]+)\{/g)].map(match => match[1]).join('\n');
const hasRule = name => new RegExp(`\\.${name}(?![\\w-])`).test(selectors);

const VIEWER_SCRIPTS = ['viewer-panel.js', 'viewer-notice.js', 'viewer-toolbar.js', 'file-browser.js', 'file-panel.js',
  'find-in-view.js', 'file-refs.js', 'json-reader.js', 'file-menu.js', 'viewer-follow.js'];

// How a class name is written in those files. Each pattern's group is searched
// for quoted strings.
const CLASS_PLACES = [
  /\.className\s*\+?=\s*([^;\n]+)/g,
  /classList\.(?:add|remove|toggle)\(\s*((?:'[^']*'(?:\s*,\s*)?)+)/g,
  /\b(?:make|el)\(\s*'\w+'\s*,\s*([^,\n)]+(?:\)[^,\n)]*)?)/g,
  /\bcrumbOf\([^,\n]+,\s*([^,\n]+)/g,
  /\b(?:note|part|button)\(\s*('[^']*'|`[^`]*`)/g,
  /\b(?:navButton|iconButton)\([^,\n]+,\s*('[^']*')/g,
];

/** Class names written out in a script. A built-up part, `json-reader-${type}`, is left out. */
function classesOf(name) {
  const text = source(name);
  const found = new Set();
  for (const place of CLASS_PLACES) {
    for (const [, written] of text.matchAll(place)) {
      for (const [, , literal] of written.matchAll(/(['"`])((?:(?!\1)[\s\S])*)\1/g)) {
        for (const word of literal.replace(/\$\{[^}]*\}?/g, '\0').split(/\s+/)) {
          if (/^[a-z][\w-]*[a-z\d]$/i.test(word)) found.add(word);
        }
      }
    }
  }
  return found;
}

// Classes that need no rule of their own, each with the reason.
const NO_RULE = new Map(Object.entries({
  'terminal-search-prev': 'styled as `.terminal-search-bar button`',
  'terminal-search-next': 'styled as `.terminal-search-bar button`',
  'terminal-search-close': 'styled as `.terminal-search-bar button`',
  'viewer-back-btn': 'looks like any .fp-icon-btn; the class is for finding it',
  'viewer-folder-btn': 'looks like any .fp-icon-btn; the class is for finding it',
  'viewer-up-btn': 'looks like any .fp-icon-btn; the class is for finding it',
  'viewer-home-btn': 'looks like any .fp-icon-btn; the class is for finding it',
  'viewer-find-btn': 'looks like any .fp-icon-btn; the class is for finding it',
  'viewer-more-btn': 'looks like any .fp-icon-btn; the class is for finding it',
  'crumb-more': 'looks like any .crumb; the class is for finding it',
  'json-reader-value': 'the type class beside it carries the color',
}));

test('every class the viewer and the folder list set has a rule', () => {
  const all = new Set(VIEWER_SCRIPTS.flatMap(name => [...classesOf(name)]));
  // The scan is what the check rests on: these are written in each of its ways.
  for (const known of ['file-browser', 'crumbs', 'file-browser-name', 'crumb-root', 'file-browser-empty',
    'terminal-search-next', 'viewer-wrap-btn', 'viewer-image-stage', 'code-block', 'file-choice-menu',
    'json-reader-jump', 'has-menu', 'full']) {
    assert.ok(all.has(known), `the scan missed ${known}`);
  }
  const missing = [...all].filter(name => !NO_RULE.has(name) && !hasRule(name));
  assert.deepEqual(missing, []);
  assert.deepEqual([...NO_RULE.keys()].filter(name => !all.has(name) || hasRule(name)), [], 'the list is up to date');
});

test('every class of a code token has a color', () => {
  const classes = [...source('code-highlight.js').matchAll(/class: '([\w-]+)'/g)].map(match => match[1]);
  assert.ok(classes.length > 10);
  assert.deepEqual(classes.filter(name => !hasRule(name)), []);
});

test('the file viewer block uses no variable that style.css and colors.css do not define', () => {
  const full = source('style.css');
  const at = full.indexOf('/* ========== FILE VIEWER ========== */');
  assert.ok(at > 0);
  const used = [...full.slice(at).matchAll(/var\(\s*(--[\w-]+)/g)].map(match => match[1]);
  assert.deepEqual(used.filter(name => !new RegExp(`(^|[{;\\s])${name}\\s*:`).test(css)), []);
});

/** The declarations of every rule with exactly this selector, later ones last. */
const ruleOf = selector => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(match => match[1].split(',').some(one => one.trim() === selector)).map(match => match[2]).join(';');
const valueOf = (selector, property) => [...ruleOf(selector).matchAll(new RegExp(`(?:^|[;\\s])${property}:\\s*([^;]+)`, 'g'))].at(-1)?.[1].trim();

function contrast(a, b) {
  const light = hex => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map(v => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const [high, low] = [light(a), light(b)].sort((x, y) => y - x);
  return (high + 0.05) / (low + 0.05);
}

test('small text of the viewer reads against what it lies on', () => {
  const menu = valueOf('.ctx-menu', 'background');
  const pairs = [
    ['.code-comment', 'var(--c-code-ground)'],
    ['.file-choice-menu .ctx-item.disabled', menu],
    ['.file-choice-menu .ctx-hint', menu],
    ['.file-choice-menu .ctx-head', menu],
  ];
  for (const look of [colors.dark, colors.light]) for (const [selector, ground] of pairs) {
    const color = colors.resolve(valueOf(selector, 'color'), look);
    const background = colors.resolve(ground, look);
    assert.match(color || '', /^#[\da-f]{6}$/i, selector);
    assert.ok(contrast(color, background) >= 4.5, `${selector}: ${contrast(color, background).toFixed(2)}`);
  }
  // The editor takes its own comments and line numbers from the same color.
  assert.match(source('editor-colors-setup.js'), /tag: \[tags\.comment, tags\.meta\], color: color\('comment'\)/);
  assert.equal(valueOf('.code-comment', 'color'), 'var(--c-code-comment)');
});

test('the buttons of a diff show for the keyboard too, and its rules name the classes of the package', () => {
  assert.match(ruleOf('#file-panel-actions:focus-within'), /opacity: 1/);
  // The two buttons are ours, made in codemirror-setup.js.
  const merge = `${fs.readFileSync(require.resolve('@codemirror/merge'), 'utf8')} cm-chunk-accept cm-chunk-reject`;
  const used = new Set([...css.matchAll(/\.(cm-(?:merge|chunk|changed|deleted)[\w-]*)/g)].map(match => match[1]));
  assert.ok(used.size > 4);
  assert.deepEqual([...used].filter(name => !merge.includes(name)), []);
});

test('a block with no language has its Copy button, and no bar for a name', () => {
  const context = toolbarPage({ ICONS: { copy: () => '' } });
  vm.runInContext(source('viewer-toolbar.js'), context);
  const framed = className => {
    const code = new Element('code');
    code.className = className;
    new Element().appendChild(new Element('pre')).appendChild(code);
    context.frameCodeBlock(code);
    return code.parentElement.parentElement;
  };
  assert.equal(framed('language-js').className, 'code-block');
  const plain = framed('');
  assert.equal(plain.className, 'code-block code-block-plain');
  assert.ok(plain.querySelector('.code-block-copy'));
});

test('Copy takes a command out of a message without its prompt, and a file as it is', async () => {
  const copied = [];
  const { historyCodeText } = require('../public/history-text.js');
  const context = toolbarPage({ ICONS: { copy: () => '' }, historyCodeText, copyText: async (text) => { copied.push(text); return true; } });
  vm.runInContext(source('viewer-toolbar.js'), context);
  for (const id of ['jsonl-viewer-body', 'file-panel-viewer']) {
    const page = new Element();
    page.id = id;
    const code = new Element('code');
    code.className = 'language-sh';
    code.textContent = '$ mend lamp\n';
    page.appendChild(new Element('pre')).appendChild(code);
    context.frameCodeBlock(code);
    page.querySelector('.code-block-copy').click();
    await new Promise(setImmediate);
  }
  assert.deepEqual(copied, ['mend lamp', '$ mend lamp']);
});

test('the JSON reader tells the reader nothing about packages', () => {
  const { parseJsonForReader } = require('../public/json-reader.js');
  const answer = parseJsonForReader('{"a": 1}');
  const bad = parseJsonForReader('{"a": 1,}', { comments: true });
  for (const text of [answer.degraded || '', bad.message || '']) assert.doesNotMatch(text, /jsonc-parser|JSON\.parse|installed/);
});

// ── The marks of the editor's find bar ──────────────────────────────

const findMarks = (() => {
  const built = esbuild.buildSync({
    stdin: { contents: "export * from './find-marks.js'; export { EditorState } from '@codemirror/state'; export { EditorView } from '@codemirror/view';",
      resolveDir: path.join(ROOT, 'public') },
    bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'silent',
  });
  const module = { exports: {} };
  new Function('module', 'exports', built.outputFiles[0].text)(module, module.exports);
  return module.exports;
})();

test('every match is marked and the current one differently, until the text changes', () => {
  const { EditorState, EditorView, searchField, setSearchQuery, setActiveMatch } = findMarks;
  let state = EditorState.create({ doc: 'one two one', extensions: [searchField] });
  const marks = () => {
    const found = [];
    for (const set of state.facet(EditorView.decorations)) set.between(0, state.doc.length, (from, to, mark) => { found.push([from, to, mark.spec.class]); });
    return found;
  };
  const update = spec => { state = state.update(spec).state; };
  assert.deepEqual(marks(), []);
  update({ effects: setSearchQuery.of('one') });
  assert.deepEqual(marks(), [[0, 3, 'cm-find-match'], [8, 11, 'cm-find-match']]);
  update({ effects: setActiveMatch.of(1) });
  assert.deepEqual(marks(), [[0, 3, 'cm-find-match'], [8, 11, 'cm-find-match cm-find-match-active']]);
  update({ effects: setActiveMatch.of(7) });
  assert.equal(state.field(searchField).active, 1, 'a match that is not there changes nothing');
  update({ changes: { from: 0, insert: 'one ' } });
  assert.deepEqual(marks().map(mark => mark[2]), ['cm-find-match', 'cm-find-match', 'cm-find-match']);
  update({ effects: setSearchQuery.of(null) });
  assert.deepEqual(marks(), []);
});
