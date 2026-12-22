import { EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter, drawSelection, highlightSpecialChars, ViewPlugin } from '@codemirror/view';
import { EditorState, Compartment, Prec } from '@codemirror/state';
import { history } from '@codemirror/commands';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { languages } from '@codemirror/language-data';
import { LanguageDescription, syntaxHighlighting, HighlightStyle, indentOnInput, bracketMatching, foldGutter, foldKeymap } from '@codemirror/language';
import { highlightSelectionMatches } from '@codemirror/search';
import { tags } from '@lezer/highlight';
import { MergeView, goToNextChunk, goToPreviousChunk, unifiedMergeView } from '@codemirror/merge';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { json } from '@codemirror/lang-json';
import { html } from '@codemirror/lang-html';
import { css } from '@codemirror/lang-css';
import { rust } from '@codemirror/lang-rust';
import { go } from '@codemirror/lang-go';
import { java } from '@codemirror/lang-java';
import { xml } from '@codemirror/lang-xml';
import { yaml } from '@codemirror/lang-yaml';
import { sql } from '@codemirror/lang-sql';
import { cpp } from '@codemirror/lang-cpp';
import * as DiffColors from './diff-colors-setup.js';
import { searchField, setActiveMatch, setSearchQuery } from './find-marks.js';
import { diskMarksField, setDiskMarks } from './disk-marks.js';
import { highlightCode } from './code-highlight.js';
import { editorColors } from './editor-colors-setup.js';
import { editorKeys } from './editor-keys-setup.js';
import { symbolsOf } from './symbols-setup.js';

const appThemePatch = EditorView.theme({
  '&': { height: '100%', fontSize: 'calc(12.5px * var(--read-scale, 1))' }, // reading-size.js
  '.cm-content': { padding: '10px 8px' },
  '.cm-scroller': {
    scrollbarWidth: 'thin',
    scrollbarColor: 'rgb(var(--c-veil) / 0.08) transparent',
  },
}, { dark: true });

// ── Custom search bar (matches xterm search bar style) ───────────────

// A match takes one text color, whatever the language gave its parts.
const cmSearchTheme = EditorView.theme({
  '.cm-find-match': { backgroundColor: 'var(--c-code-find)', borderRadius: '2px' },
  '.cm-find-match, .cm-find-match *': { color: 'var(--c-code-find-text)' },
  '.cm-find-match-active': { backgroundColor: 'var(--c-code-find-now)' },
  '.cm-find-match-active, .cm-find-match-active *': { color: 'var(--c-find-text-18)' },
});

function cmFloatingSearch() {
  return [searchField, cmSearchTheme];
}

// Where a view's bars go: beside the view, and for a side-by-side diff beside
// the two of them, because in there a bar would scroll away with the text.
function barHost(view) {
  return (view.dom.closest('.cm-mergeView') || view.dom).parentElement;
}

/** The host's bar for this view; one made for its other side is replaced. */
function barFor(host, key, view, create) {
  if (host[key] && host[key].view !== view) {
    host[key].close({ focus: false });
    host[key].bar.remove();
    host[key] = null;
  }
  host[key] ||= { view, ...create(host, view) };
  return host[key];
}

function createCMSearchBar(parent, view) {
  const bar = document.createElement('div');
  bar.className = 'terminal-search-bar';
  bar.style.display = 'none';
  bar.innerHTML = `
    <input type="text" class="terminal-search-input" aria-label="Find in the file" placeholder="Find…" />
    <span class="terminal-search-count" role="status"></span>
    <button class="terminal-search-prev" aria-label="Previous" title="Previous (Shift+Enter)">&#x25B2;</button>
    <button class="terminal-search-next" aria-label="Next" title="Next (Enter)">&#x25BC;</button>
    <button class="terminal-search-close" aria-label="Close" title="Close (Escape)">&times;</button>
  `;
  parent.style.position = 'relative';
  parent.appendChild(bar);

  const input = bar.querySelector('.terminal-search-input');
  const countEl = bar.querySelector('.terminal-search-count');
  let matches = [];
  let activeIdx = -1;
  const total = () => `${matches.length}${view.state.field(searchField).limited ? '+' : ''}`;

  function findAll() {
    const q = input.value;
    activeIdx = -1;
    view.dispatch({ effects: setSearchQuery.of(q || null) });
    matches = view.state.field(searchField).matches;
    countEl.textContent = !q ? '' : matches.length > 0 ? `${total()} found` : 'No results';
  }

  function goTo(idx) {
    // The text may have changed under an open bar.
    matches = view.state.field(searchField).matches;
    if (matches.length === 0) return;
    activeIdx = ((idx % matches.length) + matches.length) % matches.length;
    const [from, to] = matches[activeIdx];
    view.dispatch({
      selection: { anchor: from, head: to },
      effects: setActiveMatch.of(activeIdx),
      scrollIntoView: true,
    });
    countEl.textContent = `${activeIdx + 1} of ${total()}`;
  }

  function open() {
    bar.style.display = 'flex';
    input.focus();
    const sel = view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
    if (sel) { input.value = sel; findAll(); if (matches.length) goTo(0); }
    // What is typed next takes the place of what is there.
    input.select();
  }

  function close({ focus = true } = {}) {
    if (bar.style.display === 'none') return;
    bar.style.display = 'none';
    input.value = '';
    matches = [];
    activeIdx = -1;
    view.dispatch({ effects: setSearchQuery.of(null) });
    countEl.textContent = '';
    if (focus) view.focus();
  }

  const isMacPlatform = /Mac|iPhone|iPad/.test(navigator.platform);
  input.addEventListener('input', () => { findAll(); if (matches.length) goTo(0); });
  input.addEventListener('keydown', (e) => {
    const mod = isMacPlatform ? e.metaKey : e.ctrlKey;
    if (e.key === 'Escape') { close(); e.preventDefault(); }
    else if (e.key.toLowerCase() === 'g' && mod && !e.shiftKey) { openGotoLine(view); e.preventDefault(); }
    else if (e.key.toLowerCase() === 's' && mod && !e.shiftKey) { view.dom.dispatchEvent(new CustomEvent('cm-save', { bubbles: true })); e.preventDefault(); }
    else if (e.key === 'Enter' && e.shiftKey) { goTo(activeIdx - 1); e.preventDefault(); }
    else if (e.key === 'Enter') { goTo(activeIdx + 1); e.preventDefault(); }
  });
  bar.querySelector('.terminal-search-next').addEventListener('click', () => goTo(activeIdx + 1));
  bar.querySelector('.terminal-search-prev').addEventListener('click', () => goTo(activeIdx - 1));
  bar.querySelector('.terminal-search-close').addEventListener('click', () => close());

  return { open, close, bar };
}

const cmFindKeymap = keymap.of([{
  key: 'Mod-f',
  run(view) {
    openCMSearch(view);
    return true;
  },
}]);

function openCMSearch(view) {
  const parent = barHost(view);
  // Close goto-line if open
  if (parent._cmGotoLine) parent._cmGotoLine.close();
  barFor(parent, '_cmSearchBar', view, createCMSearchBar).open();
}

// DOM-level Cmd/Ctrl+F listener for read-only editors where CM keymaps don't fire
const cmFindDomHandler = ViewPlugin.fromClass(class {
  constructor(view) {
    this._handler = (e) => {
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? e.metaKey : e.ctrlKey;
      if (e.key.toLowerCase() === 'f' && mod && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        openCMSearch(view);
      }
    };
    // Make the wrapper focusable so clicks give it focus
    if (!view.dom.getAttribute('tabindex')) view.dom.setAttribute('tabindex', '0');
    view.dom.addEventListener('keydown', this._handler);
  }
  destroy() {
    // cleanup handled by CM disposing the DOM
  }
});

// ── Go to line (Cmd/Ctrl+G) ──────────────────────────────────────────

function createGotoLineBar(parent, view) {
  const bar = document.createElement('div');
  bar.className = 'terminal-search-bar';
  bar.style.display = 'none';
  bar.innerHTML = `
    <input type="text" class="terminal-search-input" aria-label="Go to line" placeholder="Go to line..." style="width:120px" />
    <span class="terminal-search-count" role="status"></span>
    <button class="terminal-search-close" aria-label="Close" title="Close (Escape)">&times;</button>
  `;
  parent.style.position = 'relative';
  parent.appendChild(bar);

  const input = bar.querySelector('.terminal-search-input');
  const countEl = bar.querySelector('.terminal-search-count');

  function goTo() {
    const lineNum = parseInt(input.value, 10);
    if (!lineNum || lineNum < 1) { countEl.textContent = 'Invalid'; return; }
    const doc = view.state.doc;
    if (lineNum > doc.lines) { countEl.textContent = `Max: ${doc.lines}`; return; }
    const line = doc.line(lineNum);
    view.dispatch({
      selection: { anchor: line.from },
      scrollIntoView: true,
    });
    countEl.textContent = `Line ${lineNum}`;
  }

  function open() {
    bar.style.display = 'flex';
    input.value = '';
    countEl.textContent = `of ${view.state.doc.lines}`;
    input.focus();
  }

  function close({ focus = true } = {}) {
    bar.style.display = 'none';
    input.value = '';
    countEl.textContent = '';
    if (focus) view.focus();
  }

  const isMacPlatform = /Mac|iPhone|iPad/.test(navigator.platform);
  input.addEventListener('keydown', (e) => {
    const mod = isMacPlatform ? e.metaKey : e.ctrlKey;
    if (e.key === 'Escape') { close(); e.preventDefault(); }
    else if (e.key.toLowerCase() === 'f' && mod && !e.shiftKey) { openCMSearch(view); e.preventDefault(); }
    else if (e.key.toLowerCase() === 's' && mod && !e.shiftKey) { view.dom.dispatchEvent(new CustomEvent('cm-save', { bubbles: true })); e.preventDefault(); }
    else if (e.key === 'Enter') { goTo(); e.preventDefault(); }
  });
  bar.querySelector('.terminal-search-close').addEventListener('click', () => close());

  return { open, close, bar };
}

function openGotoLine(view) {
  const parent = barHost(view);
  // Close search if open
  if (parent._cmSearchBar) parent._cmSearchBar.close();
  barFor(parent, '_cmGotoLine', view, createGotoLineBar).open();
}

const cmGotoLineKeymap = keymap.of([{
  key: 'Mod-g',
  run(view) { openGotoLine(view); return true; },
}]);

// Cmd/Ctrl+S — dispatch custom event so ViewerPanel can handle save
const cmSaveKeymap = keymap.of([{
  key: 'Mod-s',
  run(view) {
    view.dom.dispatchEvent(new CustomEvent('cm-save', { bubbles: true }));
    return true;
  },
}]);

const cmGotoLineDomHandler = ViewPlugin.fromClass(class {
  constructor(view) {
    this._handler = (e) => {
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? e.metaKey : e.ctrlKey;
      if (e.key.toLowerCase() === 'g' && mod && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        openGotoLine(view);
      }
    };
    view.dom.addEventListener('keydown', this._handler);
  }
  destroy() {}
});

// DOM-level Cmd/Ctrl+S for read-only editors
const cmSaveDomHandler = ViewPlugin.fromClass(class {
  constructor(view) {
    this._handler = (e) => {
      const mod = /Mac|iPhone|iPad/.test(navigator.platform) ? e.metaKey : e.ctrlKey;
      if (e.key.toLowerCase() === 's' && mod && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        view.dom.dispatchEvent(new CustomEvent('cm-save', { bubbles: true }));
      }
    };
    view.dom.addEventListener('keydown', this._handler);
  }
  destroy() {}
});

// The panel marks a file with unsaved edits as they are typed.
const cmChangeListener = EditorView.updateListener.of((update) => {
  if (update.docChanged) update.view.dom.dispatchEvent(new CustomEvent('cm-change', { bubbles: true }));
});

// The text is given here and not put in afterwards: an edit after this lands in
// the undo history, and the first undo would then empty the file.
function createPlanEditor(parent, content = '', { readOnly = false } = {}) {
  const wrapCompartment = new Compartment();
  const state = EditorState.create({
    doc: content,
    extensions: [
      lineNumbers(),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      foldGutter(),
      drawSelection(),
      indentOnInput(),
      bracketMatching(),
      highlightActiveLine(),
      highlightSelectionMatches(),
      editorKeys(content),
      cmFindKeymap,
      cmGotoLineKeymap,
      cmSaveKeymap,
      cmChangeListener,
      diskMarksField,
      cmFloatingSearch(),
      markdown({ base: markdownLanguage, codeLanguages: languages }),
      editorColors,
      appThemePatch,
      EditorState.readOnly.of(readOnly),
      wrapCompartment.of(EditorView.lineWrapping),
    ],
  });

  const view = new EditorView({ state, parent });
  view._wrapCompartment = wrapCompartment;
  return view;
}

// ── Language Detection ───────────────────────────────────────────────

const LANG_MAP = {
  js: () => javascript(),
  mjs: () => javascript(),
  cjs: () => javascript(),
  jsx: () => javascript({ jsx: true }),
  ts: () => javascript({ typescript: true }),
  tsx: () => javascript({ jsx: true, typescript: true }),
  py: () => python(),
  json: () => json(),
  html: () => html(),
  htm: () => html(),
  css: () => css(),
  rs: () => rust(),
  go: () => go(),
  java: () => java(),
  xml: () => xml(),
  svg: () => xml(),
  yaml: () => yaml(),
  yml: () => yaml(),
  sql: () => sql(),
  c: () => cpp(),
  cpp: () => cpp(),
  cc: () => cpp(),
  h: () => cpp(),
  hpp: () => cpp(),
  md: () => markdown({ base: markdownLanguage, codeLanguages: languages }),
  mdx: () => markdown({ base: markdownLanguage, codeLanguages: languages }),
};

function getLanguageExt(filename) {
  const ext = (filename || '').split('.').pop()?.toLowerCase();
  const factory = LANG_MAP[ext];
  return factory ? factory() : [];
}

/** The languages that are only made when a file needs them: shell, TOML, Dockerfile and about a hundred more. */
async function loadLanguage(view, filename, compartment) {
  const name = String(filename || '').split(/[\\/]/).pop();
  if (LANG_MAP[name.split('.').pop().toLowerCase()]) return;
  const description = LanguageDescription.matchFilename(languages, name);
  if (!description) return;
  let support;
  try { support = await description.load(); } catch { return; }
  // The tab may be left, or hold another state, by now.
  if (view.dom.isConnected && compartment.get(view.state)) view.dispatch({ effects: compartment.reconfigure(support) });
}

// ── Read-Only File Viewer ───────────────────────────────────────────

function createReadOnlyViewer(parent, content, filename) {
  const langExt = getLanguageExt(filename);
  const state = EditorState.create({
    doc: content,
    extensions: [
      EditorView.editable.of(false),
      EditorState.readOnly.of(true),
      lineNumbers(),
      highlightSpecialChars(),
      foldGutter(),
      bracketMatching(),
      highlightSelectionMatches(),
      keymap.of([...foldKeymap]),
      cmFindKeymap,
      cmFindDomHandler,
      cmGotoLineDomHandler,
      cmSaveDomHandler,
      cmFloatingSearch(),
      langExt,
      editorColors,
      appThemePatch,
    ],
  });
  return new EditorView({ state, parent });
}

// ── Editable File Viewer (for file panel) ───────────────────────────

/** What such an editor is made of; attach(view) once it is there. */
function editableParts(content, filename, { wrap, readOnly }) {
  const langExt = getLanguageExt(filename);
  const wrapCompartment = new Compartment();
  const languageCompartment = new Compartment();
  const extensions = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    foldGutter(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    editorKeys(content),
    cmFindKeymap,
    cmGotoLineKeymap,
    cmSaveKeymap,
    cmChangeListener,
    diskMarksField,
    cmFloatingSearch(),
    languageCompartment.of(langExt),
    editorColors,
    appThemePatch,
    EditorState.readOnly.of(readOnly),
    wrapCompartment.of(wrap ? EditorView.lineWrapping : []),
  ];
  const attach = (view) => {
    view._wrapCompartment = wrapCompartment;
    loadLanguage(view, filename, languageCompartment);
    return view;
  };
  return { extensions, attach };
}

function createEditableViewer(parent, content, filename, { wrap = false, readOnly = false } = {}) {
  const { extensions, attach } = editableParts(content, filename, { wrap, readOnly });
  return attach(new EditorView({ state: EditorState.create({ doc: content, extensions }), parent }));
}

/**
 * The same editor with `original` beside it (`split`), or with the lines that went
 * above those that came. Answers the view of the text that is edited. Its destroy()
 * takes both away.
 */
function createDiffEditor(parent, original, content, filename, { split = false, wrap = false, readOnly = false } = {}) {
  const { extensions, attach } = editableParts(content, filename, { wrap, readOnly });
  // The package's own limit makes one block of a file with some hundred changes.
  const look = { gutter: true, highlightChanges: true, collapseUnchanged: { margin: 3, minSize: 4 }, diffConfig: { scanLimit: 5000, timeout: 200 } };
  if (!split) {
    const inline = unifiedMergeView({ ...look, original, syntaxHighlightDeletions: true, mergeControls: false });
    return attach(new EditorView({ state: EditorState.create({ doc: content, extensions: [extensions, inline] }), parent }));
  }
  const before = editableParts(original, filename, { wrap, readOnly: true });
  let left = null;
  // The button for wrapping knows one view only.
  const wrapToo = EditorView.updateListener.of(({ view }) => {
    if (left && left.lineWrapping !== view.lineWrapping) left.dispatch({ effects: left._wrapCompartment.reconfigure(view.lineWrapping ? EditorView.lineWrapping : []) });
  });
  const merge = new MergeView({
    ...look,
    parent,
    a: { doc: original, extensions: [before.extensions, EditorView.editable.of(false), EditorView.contentAttributes.of({ 'aria-label': 'Before the change' })] },
    b: { doc: content, extensions: [extensions, wrapToo, EditorView.contentAttributes.of({ 'aria-label': 'The file now' })] },
  });
  left = before.attach(merge.a);
  const view = attach(merge.b);
  view._around = merge.dom; // it scrolls, not the editors (viewer-follow.js)
  const destroy = view.destroy.bind(view);
  view.destroy = () => { view.destroy = destroy; merge.destroy(); };
  return view;
}

// ── Diff / Merge Viewer ─────────────────────────────────────────────

function createMergeViewer(parent, originalContent, modifiedContent, filename) {
  const langExt = getLanguageExt(filename);
  const sharedExts = [
    lineNumbers(),
    highlightSpecialChars(),
    foldGutter(),
    bracketMatching(),
    highlightSelectionMatches(),
    keymap.of([...foldKeymap]),
    cmFindKeymap,
    cmFindDomHandler,
    cmFloatingSearch(),
    langExt,
    editorColors,
    appThemePatch,
  ];

  return new MergeView({
    parent,
    a: {
      doc: originalContent,
      extensions: [
        ...sharedExts,
        EditorView.editable.of(false),
        EditorState.readOnly.of(true),
        EditorView.contentAttributes.of({ 'aria-label': 'Before the change' }),
      ],
    },
    b: {
      doc: modifiedContent,
      extensions: [...sharedExts, EditorView.contentAttributes.of({ 'aria-label': 'The file as Claude wants it' })],
    },
    gutter: true,
    highlightChanges: true,
    collapseUnchanged: { margin: 3, minSize: 4 },
  });
}

// The package's own answer to the mouse button only.
function chunkButton(type, act) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = `cm-chunk-${type}`;
  button.textContent = type === 'accept' ? 'Accept' : 'Reject';
  button.title = type === 'accept' ? 'Keep this change and stop marking it' : 'Undo this change';
  button.addEventListener('mousedown', (e) => e.preventDefault());
  button.addEventListener('click', act);
  return button;
}

function createUnifiedMergeViewer(parent, originalContent, modifiedContent, filename) {
  const langExt = getLanguageExt(filename);
  const state = EditorState.create({
    doc: modifiedContent,
    extensions: [
      lineNumbers(),
      highlightSpecialChars(),
      foldGutter(),
      bracketMatching(),
      highlightSelectionMatches(),
      keymap.of([...foldKeymap]),
      cmFindKeymap,
      cmFindDomHandler,
      cmGotoLineDomHandler,
      cmSaveDomHandler,
      cmFloatingSearch(),
      langExt,
      editorColors,
      appThemePatch,
      unifiedMergeView({
        original: originalContent,
        gutter: true,
        highlightChanges: true,
        syntaxHighlightDeletions: true,
        collapseUnchanged: { margin: 3, minSize: 4 },
        mergeControls: chunkButton,
      }),
    ],
  });
  return new EditorView({ state, parent });
}

// ── Exports ─────────────────────────────────────────────────────────

window.createPlanEditor = createPlanEditor;
window.createReadOnlyViewer = createReadOnlyViewer;
window.createEditableViewer = createEditableViewer;
window.createDiffEditor = createDiffEditor;
window.createMergeViewer = createMergeViewer;
window.createUnifiedMergeViewer = createUnifiedMergeViewer;
window.CMEditorView = EditorView;
window.CMEditorState = EditorState;
window.CMMergeView = MergeView;
window.cmOpenGotoLine = openGotoLine;
window.DiffColors = DiffColors;
window.cmOpenSearch = openCMSearch;
// Of a diff: the view of the new side, or the one of an inline diff.
window.cmGoToChange = (view, way) => (way > 0 ? goToNextChunk : goToPreviousChunk)(view);
window.cmSymbols = (view) => symbolsOf(view.state);
window.cmSetDiskMarks = (view, places) => view.dispatch({ effects: setDiskMarks.of(places) });
window.highlightCodeBlock = highlightCode;
