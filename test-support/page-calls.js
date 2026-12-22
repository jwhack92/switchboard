'use strict';
// test-support/page-calls.js: follows the calls of the page scripts, which share
// one scope, to the function they call. acorn reads the texts, nothing is run.
//
//   pageScripts([[file, text]])  =>  [{ file, text, tree }], each node with its scope
//   calls(scripts)  =>  { known, tooMany, unknownOptions }
//       known           how many calls lead to a function that is in the texts
//       tooMany         'file:line name takes n, gets m'
//       unknownOptions  'file:line name has no option x', for a parameter { a, b }
//
// A call that cannot be followed for sure (a parameter, a variable that is set
// twice, what a library gives) is left out. As source-cut.js this asserts nothing.

const acorn = require('acorn');

const isFunction = (node) => !!node && /Function/.test(node.type);
const SCOPES = new Set(['BlockStatement', 'ForStatement', 'ForInStatement', 'ForOfStatement', 'CatchClause', 'SwitchStatement', 'StaticBlock']);

function* kids(node) {
  for (const [key, value] of Object.entries(node)) {
    if (key === 'loc' || key === 'scope') continue;
    for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === 'string') yield child;
  }
}
function visit(node, see) {
  see(node);
  for (const child of kids(node)) visit(child, see);
}

function patternNames(node, add) {
  if (!node) return;
  if (node.type === 'Identifier') add(node.name);
  else if (node.type === 'ObjectPattern') node.properties.forEach((p) => patternNames(p.type === 'RestElement' ? p.argument : p.value, add));
  else if (node.type === 'ArrayPattern') node.elements.forEach((e) => patternNames(e, add));
  else if (node.type === 'AssignmentPattern') patternNames(node.left, add);
  else if (node.type === 'RestElement') patternNames(node.argument, add);
}

/** Gives every node its scope: { names: name => { value, scope } or null for one that is not known, outer }. */
function addScopes(node, scope) {
  let own = scope;
  const open = () => { own = { names: new Map(), outer: scope, isFunction: isFunction(node) }; };
  if (!scope) open();
  else if (isFunction(node)) {
    open();
    node.params.forEach((p) => patternNames(p, (name) => own.names.set(name, null)));
    if (node.type === 'FunctionExpression' && node.id) own.names.set(node.id.name, { value: node, scope: own });
  } else if (SCOPES.has(node.type)) open();
  if (node.type === 'CatchClause') patternNames(node.param, (name) => own.names.set(name, null));
  node.scope = own;
  if (node.type === 'VariableDeclaration') {
    let place = own;
    if (node.kind === 'var') while (place.outer && !place.isFunction) place = place.outer;
    for (const { id, init } of node.declarations) {
      patternNames(id, (name) => place.names.set(name, id.type === 'Identifier' && node.kind === 'const' && init ? { value: init, scope: place } : null));
    }
  }
  if (node.type === 'FunctionDeclaration' && scope) scope.names.set(node.id.name, { value: node, scope });
  if (node.type === 'ClassDeclaration') own.names.set(node.id.name, null);
  for (const child of kids(node)) addScopes(child, own);
}

function pageScripts(files) {
  return files.map(([file, text]) => {
    const tree = acorn.parse(text, { ecmaVersion: 'latest', locations: true });
    addScopes(tree, null);
    return { file, text, tree };
  });
}

const keyOf = (p) => (p.type !== 'Property' || p.computed ? null : String(p.key.name ?? p.key.value));

function calls(scripts) {
  const top = new Map(); // the names every script sees
  const onWindow = new Map();
  const set = (map, name, value) => map.set(name, map.has(name) ? null : value); // twice: which one counts is not known
  for (const { tree } of scripts) {
    for (const [name, value] of tree.scope.names) set(top, name, value);
    visit(tree, (node) => {
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && !node.left.computed && node.left.object.name === 'window') {
        set(onWindow, node.left.property.name, { value: node.right, scope: node.scope });
      }
    });
  }
  const find = (name, scope) => {
    for (let s = scope; s?.outer; s = s.outer) if (s.names.has(name)) return s.names.get(name);
    return top.has(name) ? top.get(name) : onWindow.get(name) || null;
  };

  function returned(fn) {
    if (fn.body.type !== 'BlockStatement') return [fn.body];
    const found = [];
    (function look(node) {
      if (node.type === 'ReturnStatement' && node.argument) found.push(node.argument);
      for (const child of kids(node)) if (!isFunction(child)) look(child);
    })(fn.body);
    return found;
  }

  /** The function or the object an expression stands for, or null. */
  function follow(node, scope, depth = 0) {
    if (!node || depth > 8) return null;
    if (isFunction(node) || node.type === 'ObjectExpression') return node;
    const on = (found) => found && follow(found.value, found.scope, depth + 1);
    if (node.type === 'Identifier') return on(find(node.name, scope));
    if (node.type === 'MemberExpression' && !node.computed) {
      if (node.object.name === 'window') return on(onWindow.get(node.property.name) || top.get(node.property.name));
      const object = follow(node.object, scope, depth + 1);
      if (object?.type !== 'ObjectExpression') return null;
      const same = object.properties.filter((p) => keyOf(p) === node.property.name);
      return same.length === 1 ? follow(same[0].value, same[0].value.scope, depth + 1) : null;
    }
    if (node.type === 'CallExpression') {
      const fn = follow(node.callee, scope, depth + 1);
      if (!isFunction(fn) || fn.async) return null;
      const all = returned(fn);
      return all.length === 1 ? follow(all[0], all[0].scope, depth + 1) : null;
    }
    return null;
  }

  const answer = { known: 0, tooMany: [], unknownOptions: [] };
  for (const { file, text, tree } of scripts) {
    visit(tree, (node) => {
      if (node.type !== 'CallExpression' || node.arguments.some((a) => a.type === 'SpreadElement')) return;
      const fn = follow(node.callee, node.scope);
      if (!isFunction(fn)) return;
      answer.known += 1;
      const at = `${file}:${node.loc.start.line} ${text.slice(node.callee.start, node.callee.end)}`;
      let readsAll = fn.params.some((p) => p.type === 'RestElement');
      visit(fn.body, (inner) => { if (inner.type === 'Identifier' && inner.name === 'arguments') readsAll = true; });
      if (!readsAll && node.arguments.length > fn.params.length) answer.tooMany.push(`${at} takes ${fn.params.length}, gets ${node.arguments.length}`);
      fn.params.forEach((param, i) => {
        const pattern = param.type === 'AssignmentPattern' ? param.left : param;
        const given = node.arguments[i];
        if (pattern.type !== 'ObjectPattern' || given?.type !== 'ObjectExpression' || pattern.properties.some((p) => keyOf(p) === null)) return;
        const taken = new Set(pattern.properties.map(keyOf));
        for (const p of given.properties) if (keyOf(p) !== null && !taken.has(keyOf(p))) answer.unknownOptions.push(`${at} has no option ${keyOf(p)}`);
      });
    });
  }
  return answer;
}

module.exports = { kids, visit, pageScripts, calls };
