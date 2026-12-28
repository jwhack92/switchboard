'use strict';
// What is listened to before the script has run that it needs (public/press-when-ready.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const { ROOT } = require('../test-support/source-cut');
const { namesOf } = require('../test-support/script-names');
const { waitForScripts, PRESSES } = require('../public/press-when-ready');

const read = (name) => fs.readFileSync(path.join(ROOT, 'public', name), 'utf8');
const own = [...read('index.html').replace(/<!--[^]*?-->/g, '').matchAll(/<script\b[^>]*\bsrc="([\w-]+\.js)"/g)].map((m) => m[1]);

/** A window and its document, in which a script has put its listener. */
function page(readyState) {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { readyState });
  waitForScripts(win, doc);
  const heard = [];
  for (const type of [...PRESSES, 'resize']) win.addEventListener(type, () => heard.push(type), true);
  const press = (type) => { const e = new Event(type, { cancelable: true }); win.dispatchEvent(e); return e; };
  return { heard, press, ready: () => doc.dispatchEvent(new Event('DOMContentLoaded')) };
}

test('a press reaches nobody until all scripts have run, and everybody from then on', () => {
  const p = page('interactive');
  for (const type of PRESSES) assert.equal(p.press(type).defaultPrevented, false, 'the browser still does its part');
  p.press('resize');
  assert.deepEqual(p.heard.splice(0), ['resize']);
  p.ready();
  for (const type of PRESSES) p.press(type);
  assert.deepEqual(p.heard, PRESSES);
});

test('in a page that is there already nothing is held', () => {
  const p = page('complete');
  p.press('click');
  assert.deepEqual(p.heard, ['click']);
});

test('it is the first script of our own', () => {
  assert.equal(own[0], 'press-when-ready.js');
});

// Why it cannot come too early. A new one belongs here only with a reason; else ask with typeof, or wait for DOMContentLoaded.
const FINE = {
  'sidebar-keys.js focusin activeSessionId': 'the list has no rows before app.js',
  'history-agents.js MutationObserver': 'only app.js and what comes after it show a history',
  'history-place.js ResizeObserver': 'does nothing before a place in a history is kept',
  'agents-page.js MutationObserver': 'asks first whether its page is open',
  'projects-overview.js MutationObserver activeTab': 'both pages come only with a press, after app.js',
};

test('nothing else is listened to that needs a script of later', () => {
  const later = new Map(); // name → the number of the script that brings it
  const names = own.map((file, i) => {
    const found = namesOf(read(file));
    for (const name of [...found.declared, ...found.set]) if (!later.has(name)) later.set(name, i);
    return found;
  });
  const early = new Set();
  let seen = 0;
  own.forEach((file, i) => {
    const tree = acorn.parse(read(file), { ecmaVersion: 'latest', locations: true });
    const functions = new Map();
    const isFunction = (node) => /Function/.test(node?.type);
    const kids = (node) => Object.values(node).flat().filter((one) => typeof one?.type === 'string');
    (function collect(node) {
      if (node.type === 'FunctionDeclaration') functions.set(node.id.name, node);
      kids(node).forEach(collect);
    })(tree);
    const look = (what, given) => {
      const heard = isFunction(given) ? given : functions.get(given?.name);
      if (!heard) return;
      seen += 1;
      for (const { name, line, guarded } of names[i].uses) {
        if (guarded || line < heard.loc.start.line || line > heard.loc.end.line || !(later.get(name) > i)) continue;
        if (!FINE[`${file} ${what} ${name}`] && !FINE[`${file} ${what}`]) early.add(`${file}:${line} ${what} needs ${name} of ${own[later.get(name)]}`);
      }
    };
    // Only what runs with the script itself: the functions that are called where they stand.
    (function run(node) {
      if (node.type === 'CallExpression') {
        const { callee, arguments: args } = node;
        if (callee.property?.name === 'addEventListener' && ![...PRESSES, 'DOMContentLoaded'].includes(args[0]?.value)) look(args[0]?.value, args[1]);
        const called = isFunction(callee) ? callee : isFunction(callee.object) ? callee.object : null;
        if (called) run(called.body);
      }
      if (node.type === 'NewExpression' && /Observer$/.test(node.callee.name)) look(node.callee.name, node.arguments[0]);
      for (const child of kids(node)) if (!isFunction(child)) run(child);
    })(tree);
  });
  assert.ok(seen > 40, `only ${seen} were seen`);
  assert.deepEqual([...early], []);
});
