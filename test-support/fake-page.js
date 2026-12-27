'use strict';
// A page and a CodeMirror editor, faked just far enough to run the viewer and
// the side panel scripts in a vm context. No test assertions here.

class Element {
  constructor(tag = 'div') {
    this.tagName = tag.toUpperCase();
    this.children = [];
    this.parentElement = null;
    this.style = {};
    this.dataset = {};
    this.className = '';
    this.listeners = {};
    this.attributes = {};
    this.scrollTop = 0;
    this.scrollLeft = 0;
    this._text = '';
    this._html = '';
  }
  get textContent() { return this._text + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this._text = String(value); this.children = []; }
  get innerHTML() { return this._html; }
  set innerHTML(value) { this._html = String(value); for (const child of [...this.children]) this.removeChild(child); }
  get classList() {
    const names = () => this.className.split(' ').filter(Boolean);
    const set = (name, on) => { this.className = [...names().filter(n => n !== name), ...(on ? [name] : [])].join(' '); };
    return { add: n => set(n, true), remove: n => set(n, false), toggle: (n, on) => set(n, on), contains: n => names().includes(n) };
  }
  get firstChild() { return this.children[0] || null; }
  get offsetWidth() { return parseInt(this.style.width, 10) || 0; }
  append(...nodes) { for (const node of nodes) this.appendChild(node); }
  appendChild(child) { child.parentElement?.removeChild(child); child.parentElement = this; this.children.push(child); return child; }
  insertBefore(child, before) {
    this.appendChild(child);
    this.children.pop();
    const at = this.children.indexOf(before);
    this.children.splice(at < 0 ? this.children.length : at, 0, child);
    return child;
  }
  removeChild(child) { this.children = this.children.filter(one => one !== child); child.parentElement = null; return child; }
  remove() { this.parentElement?.removeChild(this); }
  replaceChildren(...nodes) { for (const child of this.children) child.parentElement = null; this.children = []; for (const node of nodes) this.appendChild(node); }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); }
  removeEventListener(type, fn) { this.listeners[type] = (this.listeners[type] || []).filter(one => one !== fn); }
  /** Calls the listeners here and up the tree; returns the event. */
  emit(type, fields = {}) {
    const event = {
      target: this, defaultPrevented: false, stopped: false, ...fields,
      preventDefault() { event.defaultPrevented = true; },
      stopPropagation() { event.stopped = true; },
    };
    for (let el = this; el && !event.stopped; el = el.parentElement) {
      for (const fn of el.listeners[type] || []) fn(event);
    }
    return event;
  }
  dispatchEvent(event) { this.emit(event.type); return true; }
  click() { this.emit('click'); }
  contains(node) {
    for (let el = node; el; el = el.parentElement) if (el === this) return true;
    return false;
  }
  matches(selector) {
    if (selector === ':hover') return !!this.hovered;
    if (selector.startsWith('#')) return this.id === selector.slice(1);
    return this.classList.contains(selector.slice(1));
  }
  closest(selector) {
    for (let el = this; el; el = el.parentElement) if (el.matches(selector)) return el;
    return null;
  }
  /** Every element below this one with the class or id of `selector`. */
  all(selector) {
    return this.children.flatMap(child => [...(child.matches(selector) ? [child] : []), ...child.all(selector)]);
  }
  querySelector(selector) { return this.all(selector)[0] || null; }
  querySelectorAll(selector) { return this.all(selector); }
  focus() {}
  scrollIntoView() {}
  setSelectionRange() {}
}

/** A CodeMirror state: the text, the selection and what undo would go back to. */
function editorState(text, history = [], selection = { anchor: 0, head: 0 }) {
  const lines = text.split('\n');
  return {
    text, history, selection,
    changes: spec => spec,
    doc: {
      toString: () => text, length: text.length, lines: lines.length,
      line: n => {
        const from = lines.slice(0, n - 1).reduce((sum, line) => sum + line.length + 1, 0);
        return { from, to: from + lines[n - 1].length };
      },
    },
  };
}

/** An editor in `parent`. A change to its text raises cm-change, as the bundle's does. */
function fakeEditor(parent, content, options) {
  const made = {
    options, destroyed: false, dispatched: [], scrollDOM: new Element(), dom: new Element(),
    _wrapCompartment: { reconfigure: value => ({ wrap: value }) },
    state: editorState(String(content).replace(/\r\n?/g, '\n')),
    dispatch(spec) {
      made.dispatched.push(spec);
      if (spec.changes) {
        let { text } = made.state;
        // From the last to the first: their places are those of the text before.
        for (const { from, to = from, insert } of [spec.changes].flat().reverse()) {
          text = text.slice(0, from) + insert.replace(/\r\n?/g, '\n') + text.slice(to);
        }
        made.state = editorState(text, [...made.state.history, made.state.text]);
      }
      if (spec.selection) made.state = { ...made.state, selection: { head: spec.selection.anchor, ...spec.selection } };
      if (spec.changes) parent?.emit('cm-change');
    },
    setState(state) { made.state = state; },
    focus() {},
    destroy() { made.destroyed = true; },
  };
  return made;
}

/** The paths that are watched. Main counts the viewers of a path, so one that is watched twice is in it twice. */
function watchList() {
  const paths = [];
  return {
    add: filePath => { paths.push(filePath); },
    delete: filePath => { const at = paths.indexOf(filePath); if (at >= 0) paths.splice(at, 1); },
    get size() { return paths.length; },
    [Symbol.iterator]: () => paths[Symbol.iterator](),
  };
}

module.exports = { Element, editorState, fakeEditor, watchList };
