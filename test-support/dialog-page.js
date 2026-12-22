'use strict';
// For a test whose small fake page is its own and that opens a dialog of the
// page: what public/dialog-keys.js asks of a page, added to it, so that the
// dialog runs with the real thing and not with a stand-in.
//
//   vm.runInContext(dialogKeys(document), ctx)
//
// document.body.all() has to answer every element of the page.

const { cut } = require('./source-cut');

const STOPS = ['button', 'input', 'select', 'textarea'];

function dialogKeys(document) {
  const proto = Object.getPrototypeOf(document.body);
  const add = (name, get, set) => { if (!(name in proto)) Object.defineProperty(proto, name, { get, set, configurable: true }); };
  const method = (name, fn) => add(name, () => fn);
  add('firstElementChild', function () { return this.children[0] || null; });
  add('isConnected', function () { return document.body.contains(this); });
  add('tabIndex', function () { return this._tab ?? (STOPS.includes(this.tag) ? 0 : undefined); }, function (n) { this._tab = n; });
  method('getAttribute', function (name) { return this.attrs[name] ?? null; });
  method('getClientRects', function () {
    for (let el = this; el; el = el.parent) if (el.hidden || el.style.display === 'none') return [];
    return [{}];
  });
  // Lists of classes, and the list of what Tab stops at.
  const meets = (el, list) => list.split(', ').some((one) => {
    const name = /^\.([\w-]+)/.exec(one)?.[1];
    return name ? el.classList.contains(name) : one === el.tag || (one === '[tabindex]' && el._tab !== undefined);
  });
  method('querySelectorAll', function (list) { return this.all().filter((el) => meets(el, list)); });
  method('querySelector', function (list) { return this.all().find((el) => meets(el, list)) || null; });
  document.querySelectorAll = (list) => document.body.all().filter((el) => meets(el, list));
  return cut('public/dialog-keys.js', '/** What can lie over the page.');
}

module.exports = { dialogKeys };
