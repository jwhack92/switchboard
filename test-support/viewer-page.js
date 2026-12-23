'use strict';
// test-support/viewer-page.js: a small page on which the shipped viewer files
// run: editor-load.js, text-base.js, viewer-notice.js, viewer-toolbar.js, viewer-panel.js and,
// for the tests that need it, file-panel.js or parts of projects-view.js.
//
// Real: those files, CodeMirror's state and its undo history. Fake: the DOM,
// CodeMirror's view (it needs a browser), and window.api, whose files are a Map
// from path to text. A save goes to `disk` the way main's does in what the page
// can see of it: it is refused when the file is not what the save started from.
//
// No assertions here, like source-cut.js.

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { EditorState, Compartment } = require('@codemirror/state');
const { history, undo } = require('@codemirror/commands');

const PUBLIC = path.join(__dirname, '..', 'public');

class El {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.style = {};
    this.dataset = {};
    this.attributes = {};
    this.listeners = {};
    this.className = '';
    this.id = '';
    this.own = '';
    this.offsetWidth = 400;
    const names = () => this.className.split(/\s+/).filter(Boolean);
    const set = (list) => { this.className = [...new Set(list)].join(' '); };
    this.classList = {
      contains: (n) => names().includes(n),
      add: (...n) => set([...names(), ...n]),
      remove: (...n) => set(names().filter((x) => !n.includes(x))),
      toggle: (n, on = !names().includes(n)) => { set(on ? [...names(), n] : names().filter((x) => x !== n)); return on; },
    };
  }
  get firstChild() { return this.children[0] || null; }
  get isConnected() { return this.root || !!this.parentElement?.isConnected; }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(''); }
  set textContent(v) { this.replaceChildren(); this.own = String(v); }
  get innerHTML() { return this.html || ''; }
  // Not parsed. What a test looks for in it is made here by its id.
  set innerHTML(v) {
    this.replaceChildren();
    this.html = String(v);
    for (const [, id] of this.html.matchAll(/ id="([\w-]+)"/g)) this.appendChild(Object.assign(new El(), { id }));
  }
  insertBefore(child, before) {
    child.remove();
    const at = before ? this.children.indexOf(before) : this.children.length;
    this.children.splice(at, 0, child);
    child.parentElement = this;
    return child;
  }
  appendChild(child) { return this.insertBefore(child, null); }
  append(...list) { for (const c of list) this.appendChild(c); }
  removeChild(child) { child.remove(); return child; }
  replaceChildren(...list) { for (const c of [...this.children]) c.remove(); this.own = ''; this.append(...list); }
  replaceWith(other) { this.parentElement.insertBefore(other, this); this.remove(); }
  remove() {
    const list = this.parentElement?.children;
    if (list) list.splice(list.indexOf(this), 1);
    this.parentElement = null;
  }
  contains(el) { for (let e = el; e; e = e.parentElement) if (e === this) return true; return false; }
  matches(sel) { return sel[0] === '#' ? this.id === sel.slice(1) : sel[0] === '.' && this.classList.contains(sel.slice(1)); }
  closest(sel) { for (let e = this; e; e = e.parentElement) if (e.matches(sel)) return e; return null; }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  querySelectorAll(sel) { return this.all().filter((e) => e.matches(sel)); }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  setAttribute(k, v) { this.attributes[k] = String(v); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  fire(type, event = {}) { for (const fn of this.listeners[type] || []) fn({ type, target: this, preventDefault() {}, stopPropagation() {}, ...event }); }
  click() { this.fire('click'); }
  focus() {}
}

/** The parts of an EditorView the viewer uses, around a real state with a real undo history. */
function fakeEditor(parent, doc, { readOnly = false } = {}) {
  const wrap = new Compartment();
  const dom = new El();
  dom.className = 'cm-editor';
  parent.appendChild(dom);
  return {
    dom,
    // Each edit is an undo step of its own; in the app that needs half a second between them.
    state: EditorState.create({ doc, extensions: [history({ newGroupDelay: 0 }), EditorState.readOnly.of(readOnly), wrap.of([])] }),
    _wrapCompartment: wrap,
    dispatch(spec) {
      const before = this.state.doc;
      this.state = this.state.update(spec).state;
      if (this.state.doc !== before) for (let el = dom; el; el = el.parentElement) el.fire('cm-change');
    },
    setState(state) { this.state = state; },
    focus() {},
    destroy() { dom.remove(); },
  };
}

/**
 * The page. `disk` is the Map of files; `globals` are added to the context.
 *   run(...files)    load files of public/ into it
 *   panel(opts)      a ViewerPanel whose saves go to `disk`
 *   settle()         until every answer that is on its way has arrived
 */
function viewerPage({ disk = new Map(), globals = {} } = {}) {
  const store = new Map();
  const body = new El();
  body.root = true;
  const changed = [];
  const heard = [];   // what the page listens to on the document
  const reads = [];
  const saves = [];
  const plain = (text) => page.window.TextBase.plainText(text);
  const api = {
    platform: 'win32',
    onFileChanged: (cb) => changed.push(cb),
    watchFile: async () => ({ ok: true }),
    unwatchFile: async () => ({ ok: true }),
    readFileForPanel: async (filePath) => {
      reads.push(filePath);
      return disk.has(filePath) ? { ok: true, filePath, previewType: 'text', content: disk.get(filePath) } : { ok: false, error: 'ENOENT' };
    },
    saveFileForPanel: async (filePath, content, base) => {
      saves.push({ filePath, content, base });
      if (!disk.has(filePath)) return { ok: false, error: 'File does not exist' };
      const now = disk.get(filePath);
      if (plain(now) !== plain(base) && plain(now) !== plain(content)) {
        return { ok: false, code: 'CONFLICT', error: 'The file changed on disk.', disk: now };
      }
      disk.set(filePath, content);
      return { ok: true };
    },
  };
  const window = {
    api,
    CMEditorView: { lineWrapping: [] },
    createPlanEditor: (parent, doc = '', opts) => fakeEditor(parent, doc, opts),
    createEditableViewer: (parent, doc, _name, opts) => fakeEditor(parent, doc, opts),
    createDiffEditor: (parent, original, doc, _name, { split, ...opts }) => Object.assign(fakeEditor(parent, doc, opts), { original, split }),
    document: {
      createElement: (tag) => new El(tag),
      createTextNode: (text) => Object.assign(new El(), { own: text }),
      removeEventListener: () => {},
      getElementById: (id) => body.querySelector('#' + id),
      addEventListener: (type, fn) => heard.push([type, fn]),
      hidden: false,
      body,
      activeElement: null,
    },
    navigator: { platform: 'Win32' },
    samePathKey: require('../public/worktree-groups').samePathKey,
    localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)) },
    renderMarkdownDocument: (text, { prepare = (t) => t } = {}) => 'rendered:' + prepare(text),
    requestAnimationFrame: () => {},
    // A button's "Saved" goes after a second or more: the file's process does not stay for it.
    setTimeout: (fn, ms, ...args) => { const timer = setTimeout(fn, ms, ...args); return ms >= 1000 ? timer.unref() : timer; },
    clearTimeout, console, KeyTitles: require('./key-titles').keyTitles(),
    ...globals,
  };
  window.window = window;
  const context = vm.createContext(window);
  const page = {
    window, body, disk, reads, saves, api,
    El,
    run(...files) {
      for (const file of files) vm.runInContext(fs.readFileSync(path.join(PUBLIC, file), 'utf8'), context, { filename: path.join(PUBLIC, file) });
    },
    eval: (code) => vm.runInContext(code, context),
    panel(opts = {}) {
      const container = body.appendChild(new El());
      return new window.ViewerPanel(container, { language: 'auto', onSave: (...args) => api.saveFileForPanel(...args), ...opts });
    },
    /** Another program writes the file; main tells the page. */
    write(filePath, text) { disk.set(filePath, text); for (const cb of changed) cb(filePath); return page.settle(); },
    /** Main tells the page that a file is gone. */
    gone(filePath) { disk.delete(filePath); for (const cb of changed) cb(filePath, { gone: true }); return page.settle(); },
    /** The window is minimized, or shown again. */
    hide(hidden) {
      window.document.hidden = hidden;
      for (const [type, fn] of heard) if (type === 'visibilitychange') fn();
      return page.settle();
    },
    async settle() { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); },
  };
  page.run('editor-load.js', 'icons.js', 'text-base.js', 'text-changes.js', 'viewer-follow.js', 'viewer-notice.js', 'viewer-toolbar.js', 'viewer-panel.js');
  return page;
}

/** What a user does in the editor of a ViewerPanel. */
const type = (panel, text) => {
  const view = panel.editorView;
  if (!view.state.readOnly) view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: 'input.type' });
};
const undoIn = (panel) => undo({ state: panel.editorView.state, dispatch: (tr) => { panel.editorView.state = tr.state; } });
/** The notice's kind on screen, or null; and a click on one of its buttons. */
const notice = (panel) => (panel.notice.el.style.display === 'none' ? null : panel.notice.kind);
const press = (panel, label) => {
  const button = panel.notice.el.all().find((c) => c.tagName === 'BUTTON' && c.textContent === label);
  if (!button) throw new Error(`no button "${label}" in the notice: ${panel.notice.el.textContent}`);
  button.click();
};

module.exports = { El, viewerPage, type, undoIn, notice, press };
