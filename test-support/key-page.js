'use strict';
// A page small enough to read, for the tests of what keys do: elements in a
// tree, one that has the focus, and listeners that are called in the order of
// a browser (window, document, down to the element, and back up). No layout:
// what is on the page can be seen, unless it or a parent is `hidden`.
//
//   const page = keyPage();
//   page.make('button', { parent, className, attrs, text })
//   page.press('Tab', { shiftKey: true })   answers the event
//   page.globals                            for source-cut's load() or a vm context

/** One of "tag", ".class", "#id", "[name]", "[name=value]", "[class*=part]", or several of them in a row, and ":not(…)" with one of them at the end. " > " or a space between two of these. */
function meets(el, simple) {
  const child = simple.lastIndexOf(' > ');
  if (child > 0) return !!el.parentElement && meets(el, simple.slice(child + 3)) && meets(el.parentElement, simple.slice(0, child));
  const [, around, inner] = /^([^ ]+) ([^ ]+)$/.exec(simple) || [];
  if (inner) return meets(el, inner) && !!el.parentElement?.closest(around);
  const [, rest, not] = /^(.*):not\(([^()]+)\)$/.exec(simple) || [];
  if (not) return !(not === '[hidden]' ? el.hidden : meets(el, not)) && meets(el, rest);
  const parts = simple.match(/^[\w-]+|[.#][\w-]+|\[[^\]]+\]/g) || [];
  return parts.length > 0 && parts.every((part) => {
    if (part[0] === '.') return el.className.split(' ').includes(part.slice(1));
    if (part[0] === '#') return el.id === part.slice(1);
    if (part[0] !== '[') return el.tagName === part.toUpperCase();
    const [name, value] = part.slice(1, -1).split('=');
    if (name === 'class*') return el.className.includes(value.replace(/"/g, ''));
    const has = el.getAttribute(name);
    return value === undefined ? has !== null : has === value.replace(/"/g, '');
  });
}

function keyPage() {
  const listeners = new Map(); // target → [{ type, fn, capture }]
  const listenerApi = (target) => ({
    addEventListener(type, fn, options) {
      const list = listeners.get(target) || listeners.set(target, []).get(target);
      const capture = options === true || !!options?.capture;
      if (!list.some((l) => l.type === type && l.fn === fn && l.capture === capture)) list.push({ type, fn, capture });
    },
    removeEventListener(type, fn, options) {
      const capture = options === true || !!options?.capture;
      listeners.set(target, (listeners.get(target) || []).filter((l) => l.type !== type || l.fn !== fn || l.capture !== capture));
    },
  });

  function dispatch(target, event) {
    const up = [];
    for (let at = target; at; at = at.parentElement) up.push(at);
    up.push(document, window);
    let stopped = false;
    let atOnce = false;
    Object.assign(event, {
      target, defaultPrevented: false,
      preventDefault() { event.defaultPrevented = true; },
      stopPropagation() { stopped = true; },
      stopImmediatePropagation() { stopped = atOnce = true; },
    });
    const call = (at, capture) => {
      event.currentTarget = at;
      for (const l of [...(listeners.get(at) || [])]) if (!atOnce && l.type === event.type && l.capture === capture) l.fn(event);
      if (!capture && !atOnce && typeof at['on' + event.type] === 'function') at['on' + event.type](event);
    };
    for (const at of [...up].reverse()) if (!stopped) call(at, true);
    for (const at of up) if (!stopped) call(at, false);
    return event;
  }

  class Element {
    constructor(tag) {
      Object.assign(this, { tagName: tag.toUpperCase(), className: '', id: '', children: [], parentElement: null, attrs: {}, style: {}, dataset: {}, text: '', hidden: false, disabled: false });
      if (['INPUT', 'TEXTAREA'].includes(this.tagName)) this.value = '';
      Object.assign(this, listenerApi(this));
      this.classList = {
        contains: (name) => this.className.split(' ').includes(name),
        add: (name) => { if (!this.classList.contains(name)) this.className = `${this.className} ${name}`.trim(); },
        remove: (name) => { this.className = this.className.split(' ').filter((n) => n !== name).join(' '); },
        toggle: (name, on = !this.classList.contains(name)) => { this.classList[on ? 'add' : 'remove'](name); },
      };
    }
    get isConnected() { return document.body.contains(this); }
    get childNodes() { return [...this.children]; }
    get firstElementChild() { return this.children[0] || null; }
    get lastElementChild() { return this.children.at(-1) || null; }
    get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
    set textContent(text) { this.children = []; this.text = String(text); }
    get tabIndex() { return this.attrs.tabindex !== undefined ? Number(this.attrs.tabindex) : ['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(this.tagName) ? 0 : -1; }
    set tabIndex(n) { this.attrs.tabindex = String(n); }
    getAttribute(name) { return this.attrs[name] ?? null; }
    setAttribute(name, value) { this.attrs[name] = String(value); }
    removeAttribute(name) { delete this.attrs[name]; }
    contains(el) { for (let at = el; at; at = at.parentElement) if (at === this) return true; return false; }
    matches(list) { return list.split(',').some((s) => meets(this, s.trim())); }
    closest(list) { for (let at = this; at; at = at.parentElement) if (at.matches(list)) return at; return null; }
    querySelectorAll(list) { return this.children.flatMap((c) => [...(c.matches(list) ? [c] : []), ...c.querySelectorAll(list)]); }
    querySelector(list) { return this.querySelectorAll(list)[0] || null; }
    appendChild(child) { child.parentElement?.children.splice(child.parentElement.children.indexOf(child), 1); child.parentElement = this; this.children.push(child); return child; }
    append(...all) { for (const child of all) this.appendChild(child); }
    insertBefore(child, next) { this.appendChild(child); if (next) { this.children.pop(); this.children.splice(this.children.indexOf(next), 0, child); } return child; }
    prepend(child) { this.appendChild(child); this.children.unshift(this.children.pop()); }
    after(...all) { const list = this.parentElement.children; for (const child of all) this.parentElement.appendChild(child); list.splice(list.length - all.length, all.length); list.splice(list.indexOf(this) + 1, 0, ...all); }
    replaceChildren(...all) { for (const child of [...this.children]) child.remove(); this.append(...all); }
    remove() {
      if (!this.parentElement) return;
      if (this.contains(document.activeElement)) document.activeElement = document.body;
      this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1);
      this.parentElement = null;
    }
    getClientRects() { for (let at = this; at; at = at.parentElement) if (at.hidden) return []; return [{}]; }
    getBoundingClientRect() { return { left: 0, top: 0, right: 10, bottom: 10, width: 10, height: 10 }; }
    scrollIntoView() {}
    focus() {
      if (this.disabled || (this.tabIndex < 0 && this.attrs.tabindex === undefined) || !this.isConnected || document.activeElement === this) return;
      const relatedTarget = document.activeElement === document.body ? null : document.activeElement;
      document.activeElement = this;
      dispatch(this, { type: 'focusin', relatedTarget });
    }
    click() { if (!this.disabled) dispatch(this, { type: 'click' }); }
  }

  const document = { ...listenerApi(null), createElement: (tag) => new Element(tag) };
  Object.assign(document, listenerApi(document));
  const window = { innerWidth: 800, innerHeight: 600, document };
  Object.assign(window, listenerApi(window));
  document.body = new Element('body');
  document.activeElement = document.body;
  document.querySelectorAll = (list) => document.body.querySelectorAll(list);
  document.querySelector = (list) => document.body.querySelector(list);

  function make(tag, { parent = document.body, className = '', id = '', attrs = {}, text = '' } = {}) {
    const el = Object.assign(new Element(tag), { className, id, text });
    Object.assign(el.attrs, attrs);
    parent?.appendChild(el);
    return el;
  }

  /** A key that goes down. Enter then clicks a button, as the browser does, unless something has prevented it. */
  function press(key, more = {}) {
    const target = document.activeElement;
    const event = dispatch(target, { type: 'keydown', key, repeat: false, ctrlKey: false, shiftKey: false, altKey: false, metaKey: false, ...more });
    if (key === 'Enter' && !event.defaultPrevented && target.tagName === 'BUTTON' && target.isConnected) target.click();
    return event;
  }

  return { document, window, make, press, dispatch, globals: { document, window } };
}

module.exports = { keyPage };
