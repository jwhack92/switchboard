'use strict';

// main.js makes most parts of the app with createX({ registry, signals: sessionSignals, … }).
// Two branches can be merged without a conflict although one renamed a function and the
// other calls it through a part it was handed: module-members.test.js sees only names that a
// file takes from a module itself. So each name asked of such a part has to be there.

const test = require('node:test');
const assert = require('node:assert/strict');
const { visit, isFunction, keyOf, line, readShapes, readScripts } = require('../test-support/module-shapes');

/** { missing, looked }: "file:line part.name" for each name that a part handed in by `caller` does not have. */
function checkHandedIn(files, caller = 'main.js') {
  const shapes = readShapes(files);
  const missing = new Set();
  let looked = 0;

  /** Every name that is asked of the variable `name` in this function. */
  const follow = (file, fn, name, { names, from }) => {
    const hides = (node) => isFunction(node) && node !== fn && node.params.some((param) => param.name === name || param.properties?.some((one) => one.value?.name === name));
    const ask = (asked, node) => {
      looked += 1;
      if (!names.has(asked)) missing.add(`${file}:${line(node)} ${name}.${asked} is not in ${from}`);
    };
    visit(fn.body, (node, above) => {
      if (above.some(hides)) return;
      const up = above.at(-1);
      if (node.type === 'MemberExpression' && !node.computed && node.object.name === name && !node.optional
        && !(up?.type === 'AssignmentExpression' && up.left === node) && !(up?.type === 'CallExpression' && up.optional)) ask(node.property.name, node);
      if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern' && node.init?.name === name) for (const one of node.id.properties) if (keyOf(one)) ask(keyOf(one), node);
      if (node.type === 'CallExpression' && shapes.madeBy(file, node)) {
        node.arguments.forEach((given, i) => { if (given.name === name) hand({ names, from }, shapes.madeBy(file, node), i); });
        node.arguments.forEach((given, i) => {
          if (given.type !== 'ObjectExpression') return;
          for (const one of given.properties) if (one.value?.name === name) hand({ names, from }, shapes.madeBy(file, node), i, keyOf(one));
        });
      }
    });
  };
  const seen = new Set();
  /** `key`: the part is in an object, under this name. */
  const hand = (shape, [file, name], at, key = null) => {
    const id = `${file} ${name} ${at} ${key} ${shape.from}`;
    if (seen.has(id)) return;
    seen.add(id);
    const fn = shapes.functionOf(file, name);
    const param = fn.params[at]?.left || fn.params[at];
    if (key === null) { if (param?.type === 'Identifier') follow(file, fn, param.name, shape); return; }
    if (param?.type !== 'ObjectPattern') return;
    const value = param.properties.find((one) => keyOf(one) === key)?.value;
    if (value) follow(file, fn, value.left?.name || value.name, shape);
  };

  visit(shapes.trees.get(caller), (node) => {
    if (node.type === 'MemberExpression' && !node.computed && !node.optional && node.object.type === 'Identifier') {
      const shape = shapes.shapeOf(caller, node.object);
      if (shape) {
        looked += 1;
        if (!shape.names.has(node.property.name)) missing.add(`${caller}:${line(node)} ${node.object.name}.${node.property.name} is not in ${shape.from}`);
      }
    }
    const made = node.type === 'CallExpression' && shapes.madeBy(caller, node);
    if (!made) return;
    node.arguments.forEach((given, i) => {
      const parts = given.type === 'ObjectExpression' ? given.properties.map((one) => [keyOf(one), one.value]) : [[null, given]];
      for (const [key, value] of parts) {
        const shape = shapes.shapeOf(caller, value);
        if (shape) hand(shape, made, i, key);
      }
    });
  });
  return { missing: [...missing].sort(), looked };
}

test('a name that a part does not have is found, however the part came there', () => {
  const files = {
    'main.js': `const windows = require('./windows');
      const signals = require('./signals').createSignals({ windows });
      let late = null;
      late = require('./late').createLate({ windows, from: signals }, signals);
      signals.old(); late.start();`,
    'windows.js': 'function tell() {} module.exports = { tell };',
    'signals.js': 'function createSignals({ windows }) { windows.tell(); windows.shout(); return { all() {} }; } module.exports = { createSignals };',
    'late.js': `function help(w) { w.whisper(); w.maybe?.(); }
      function createLate({ windows, from }, same) { const { all, some } = from; [1].map((windows) => windows.none()); help(windows); const api = { start() { same.gone(); } }; return api; }
      module.exports = { createLate };`,
  };
  assert.deepEqual(checkHandedIn(files).missing, [
    'late.js:1 w.whisper is not in windows.js',
    'late.js:2 from.some is not in signals.js createSignals()',
    'late.js:2 same.gone is not in signals.js createSignals()',
    'main.js:5 signals.old is not in signals.js createSignals()',
    'signals.js:1 windows.shout is not in windows.js',
  ]);
});

test('each part that main.js hands in has every name that is asked of it', () => {
  const { missing, looked } = checkHandedIn(readScripts(['.', 'workers', 'harnesses']));
  assert.deepEqual(missing, []);
  assert.ok(looked > 400, `only ${looked} names were looked at`);
});
