'use strict';

// Two branches that both add the same thing are merged without a conflict when they add it
// in two places. The later one then takes the place of the first without a word: the smoke
// check had two recycle bins, and what one branch looked for was in the other's.

const test = require('node:test');
const assert = require('node:assert/strict');
const { visit, isFunction, keyOf, line, parse, readScripts } = require('../test-support/module-shapes');

const FOLDERS = ['.', 'workers', 'harnesses', 'public', 'scripts/smoke', 'scripts/bench', 'scripts/standin', 'scripts/upgrade', 'scripts/random-user', 'test-support'];

/** "line name" for each key, function or method = function that stands twice in one place. */
function definedTwice(text) {
  const found = [];
  const once = (list) => {
    const seen = new Set();
    for (const [name, node] of list) { if (seen.has(name)) found.push(`${line(node)} ${name}`); seen.add(name); }
  };
  visit(parse(text), (node) => {
    if (node.type === 'ObjectExpression') once(node.properties.filter((one) => one.kind === 'init' && keyOf(one) !== null).map((one) => [keyOf(one), one]));
    if (node.type !== 'Program' && node.type !== 'BlockStatement') return;
    once(node.body.filter((one) => one.type === 'FunctionDeclaration').map((one) => [one.id.name, one]));
    once(node.body.map((one) => one.expression).filter((one) => one?.type === 'AssignmentExpression' && one.operator === '=' && one.left.type === 'MemberExpression' && isFunction(one.right))
      .map((one) => [text.slice(one.left.start, one.left.end), one]));
  });
  return found;
}

test('a key, a function and a method that stand twice are found, and what only looks like it is not', () => {
  assert.deepEqual(definedTwice('const a = {\n b: 1,\n c() {},\n b: 2 };\nfunction d() {}\nfunction d() {}\nx.y = () => 1;\nx.y = function () {};'), ['6 d', '8 x.y', '4 b']);
  assert.deepEqual(definedTwice('const a = { get b() { return 1; }, set b(v) {}, [c]: 1, [c]: 2 };\nif (x) { x.y = () => 1; } else { x.y = () => 2; }\nx.z = 1; x.z = 2;'), []);
});

test('nothing in the app and its checks is defined twice in one place', () => {
  const scripts = Object.entries(readScripts(FOLDERS)).filter(([, text]) => !/^(?:import|export) /m.test(text));
  assert.deepEqual(scripts.flatMap(([file, text]) => definedTwice(text).map((one) => `${file}:${one}`)), []);
  assert.ok(scripts.length > 350, `only ${scripts.length} scripts were looked at`);
});
