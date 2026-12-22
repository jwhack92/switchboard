'use strict';

// Two branches can be merged without a conflict although one took a function out
// of a module and the other began to use it. The app then starts, and the first
// call fails: once that was the list of sessions. So each name that a file takes
// from a module of the app has to be exported there.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');
const FOLDERS = ['.', 'workers', 'harnesses', 'scripts/smoke', 'scripts/bench', 'scripts/standin', 'scripts/upgrade', 'test-support'];
const parse = (src) => acorn.parse(src, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, allowReturnOutsideFunction: true, locations: true });

function visit(node, see, parent = null) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const part of node) visit(part, see, parent); return; }
  if (typeof node.type !== 'string') return;
  see(node, parent);
  for (const key of Object.keys(node)) if (key !== 'loc') visit(node[key], see, node);
}

const nameOf = (key, computed) => (computed ? null : key.name ?? String(key.value));
const isMember = (node, object, property) => node?.type === 'MemberExpression' && !node.computed && node.object.name === object && node.property.name === property;
const isExports = (node) => isMember(node, 'module', 'exports') || (node?.type === 'Identifier' && node.name === 'exports');

/** The names a module exports, or null when they cannot be told from its text. */
function exportsOf(src) {
  const ast = parse(src);
  const names = new Set();
  let known = false;
  let unclear = false;
  const objects = new Map(); // const api = { … }
  visit(ast, (node) => {
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init?.type === 'ObjectExpression') objects.set(node.id.name, node.init);
  });
  const take = (value) => {
    const object = value.type === 'Identifier' ? objects.get(value.name) : value;
    if (object?.type !== 'ObjectExpression') { unclear = true; return; }
    known = true;
    for (const p of object.properties) {
      const name = p.type === 'Property' ? nameOf(p.key, p.computed) : null;
      if (name === null) unclear = true; else names.add(name);
    }
    if (value.type === 'Identifier') {
      visit(ast, (node) => {
        if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && node.left.object.name === value.name) names.add(nameOf(node.left.property, node.left.computed));
      });
    }
  };
  visit(ast, (node) => {
    if (node.type === 'AssignmentExpression' && isExports(node.left)) take(node.right);
    else if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && isExports(node.left.object)) { known = true; names.add(nameOf(node.left.property, node.left.computed)); }
    else if (node.type === 'CallExpression' && isMember(node.callee, 'Object', 'assign') && isExports(node.arguments[0])) unclear = true;
  });
  return known && !unclear ? names : null;
}

/** [module, name, line] for each name that a file takes from a module of the app. */
function takenBy(src) {
  const ast = parse(src);
  const from = (node) => (node?.type === 'CallExpression' && node.callee.name === 'require' && /^\.\.?\//.test(node.arguments[0]?.value) ? node.arguments[0].value : null);
  const taken = [];
  const spaces = new Map(); // const x = require('./y')
  const declared = new Map(); // how often a name is declared: twice, and x.name may be another x
  visit(ast, (node) => {
    if (node.type === 'VariableDeclarator') {
      if (node.id.type === 'Identifier') declared.set(node.id.name, (declared.get(node.id.name) || 0) + 1);
      const module = from(node.init);
      if (module && node.id.type === 'Identifier') spaces.set(node.id.name, module);
      if (module && node.id.type === 'ObjectPattern') for (const p of node.id.properties) if (p.type === 'Property') taken.push([module, nameOf(p.key, p.computed), node.loc.start.line]);
    }
    if (/Function/.test(node.type)) for (const p of node.params) if (p.type === 'Identifier') declared.set(p.name, (declared.get(p.name) || 0) + 1);
    if (node.type === 'MemberExpression' && !node.computed && from(node.object)) taken.push([from(node.object), node.property.name, node.loc.start.line]);
  });
  visit(ast, (node, parent) => {
    if (node.type !== 'MemberExpression' || node.computed || node.object.type !== 'Identifier') return;
    const module = spaces.get(node.object.name);
    if (!module || declared.get(node.object.name) !== 1) return;
    if (node.optional || (parent?.type === 'AssignmentExpression' && parent.left === node)) return;
    taken.push([module, node.property.name, node.loc.start.line]);
  });
  return taken.filter(([, name]) => name !== null);
}

test('exportsOf and takenBy read the ways the app writes both', () => {
  assert.deepEqual([...exportsOf('module.exports = { a, b: 1, c() {} }; module.exports.d = 2; exports.e = 3;')], ['a', 'b', 'c', 'd', 'e']);
  assert.deepEqual([...exportsOf('const api = { a }; api.b = 1; if (typeof module !== "undefined") module.exports = api;')], ['a', 'b']);
  assert.equal(exportsOf('module.exports = { ...other };'), null);
  assert.equal(exportsOf('module.exports = make();'), null);
  assert.deepEqual(takenBy("const { a, b: c } = require('./m');\nconst m = require('./m');\nm.d(); m.e = 1; require('../n').f(); require('fs').g(); function x(y) { y.z(); }"), [['./m', 'a', 1], ['./m', 'b', 1], ['../n', 'f', 3], ['./m', 'd', 3]]);
  assert.deepEqual(takenBy("const m = require('./m'); function x(m) { m.other(); }"), [], 'another m');
});

test('each name that a file takes from a module of the app is exported there', () => {
  const known = new Map();
  const missing = [];
  let looked = 0;
  for (const folder of FOLDERS) {
    const at = path.join(ROOT, folder);
    if (!fs.existsSync(at)) continue;
    for (const file of fs.readdirSync(at).filter((name) => name.endsWith('.js'))) {
      for (const [module, name, line] of takenBy(fs.readFileSync(path.join(at, file), 'utf8'))) {
        const full = [path.resolve(at, module), path.resolve(at, `${module}.js`), path.resolve(at, module, 'index.js')].find((p) => p.endsWith('.js') && fs.existsSync(p));
        if (!full) continue;
        if (!known.has(full)) known.set(full, exportsOf(fs.readFileSync(full, 'utf8')));
        const names = known.get(full);
        if (!names) continue;
        looked += 1;
        if (!names.has(name)) missing.push(`${path.join(folder, file).replace(/\\/g, '/')}:${line} takes ${name} from ${module}`);
      }
    }
  }
  assert.deepEqual(missing, []);
  assert.ok(looked > 800, `only ${looked} names were looked at`);
});
