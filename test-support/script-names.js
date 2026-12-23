'use strict';
// test-support/script-names.js: which names a script declares, and which it
// uses without declaring them. acorn reads the text, nothing is run.
//
//   namesOf(text, { module })  =>
//     declared  names at the top of the file. Those of a page script are seen by
//               every other page script; those of a module (a file of main) by none
//     set       names put on window, globalThis or self: by "window.x =", by
//               Object.assign or by Object.defineProperty
//     uses      [{ name, line, guarded }] of every name the file does not declare.
//               guarded: a typeof of that name decides whether the line is reached
//     members   [{ of, name, line, guarded }] of every "window.x" and "window.api.x"
//               that is read; of is 'window' or 'api'. guarded: what follows is ?.
//               or it stands where a missing one is only asked about
//     unclear   [{ line, why }]: names are set here in a way this file cannot read
//
// As source-cut.js this file asserts nothing.

const acorn = require('acorn');

const GLOBAL_OBJECTS = new Set(['window', 'globalThis', 'self']);
const isFunction = (node) => /Function/.test(node.type);

/** The children of a node, with the key each stands under. */
const known = new WeakMap(); // each tree is gone through several times
function childrenOf(node) {
  let found = known.get(node);
  if (found) return found;
  known.set(node, found = []);
  for (const key of Object.keys(node)) {
    if (key === 'loc') continue;
    const value = node[key];
    if (Array.isArray(value)) { for (const child of value) if (child && typeof child.type === 'string') found.push([key, child]); }
    else if (value && typeof value.type === 'string') found.push([key, value]);
  }
  return found;
}

/** The names a pattern declares: x, { a, b: c = 1, ...d }, [e]. */
function patternNames(node, add) {
  if (!node) return;
  if (node.type === 'Identifier') add(node.name);
  else if (node.type === 'ObjectPattern') node.properties.forEach((p) => patternNames(p.type === 'RestElement' ? p.argument : p.value, add));
  else if (node.type === 'ArrayPattern') node.elements.forEach((e) => patternNames(e, add));
  else if (node.type === 'AssignmentPattern') patternNames(node.left, add);
  else if (node.type === 'RestElement') patternNames(node.argument, add);
}

/** The names a var, or a function in a block, puts at the top of its function. */
function hoisted(node, add, top = true) {
  if (node.type === 'VariableDeclaration' && node.kind === 'var') node.declarations.forEach((d) => patternNames(d.id, add));
  if (!top && isFunction(node)) return;
  for (const [, child] of childrenOf(node)) hoisted(child, add, false);
}

/** What the statements of one block declare for that block. */
function blockNames(statements, add) {
  for (const s of statements) {
    const node = /^Export/.test(s.type) && s.declaration ? s.declaration : s;
    if (node.type === 'VariableDeclaration') node.declarations.forEach((d) => patternNames(d.id, add));
    else if (node.type === 'ImportDeclaration') node.specifiers.forEach((x) => add(x.local.name));
    else if (/^(Function|Class)Declaration$/.test(node.type) && node.id) add(node.id.name);
  }
}

const keyOf = (node) => (!node.computed && node.property.type === 'Identifier' ? node.property.name
  : node.computed && node.property.type === 'Literal' ? String(node.property.value) : null);
const propertyKey = (p) => (p.type !== 'Property' || (p.computed && p.key.type !== 'Literal') ? null : p.key.name ?? String(p.key.value));

/** "window.x" and "window.api.x" as text, or null. */
const pathOf = (node, isWindow) => (node.type !== 'MemberExpression' || keyOf(node) === null ? null
  : isWindow(node.object) ? `window.${keyOf(node)}`
    : pathOf(node.object, isWindow) === 'window.api' ? `window.api.${keyOf(node)}` : null);

/** Every name this expression asks about with typeof, and every member of window or window.api in it. */
function askedIn(node, isWindow, names = new Set()) {
  if (node.type === 'UnaryExpression' && node.operator === 'typeof' && node.argument.type === 'Identifier') names.add(node.argument.name);
  const member = pathOf(node, isWindow);
  if (member) names.add(member);
  if (!isFunction(node)) for (const [, child] of childrenOf(node)) askedIn(child, isWindow, names);
  return names;
}
const leaves = (node) => !!node && (/^(Return|Throw|Continue|Break)Statement$/.test(node.type)
  || (node.type === 'BlockStatement' && node.body.length > 0 && leaves(node.body.at(-1))));

function namesOf(text, { module = false } = {}) {
  const tree = acorn.parse(text, {
    ecmaVersion: 'latest', locations: true, allowHashBang: true,
    sourceType: module === 'esm' ? 'module' : 'script', allowReturnOutsideFunction: !!module,
  });
  const declared = new Set();
  const set = new Set();
  const uses = [];
  const members = [];
  const unclear = [];
  const windowArgs = new Map(); // a function that is called at once => which of its parameters are window
  const lineOf = (node) => node.loc.start.line;

  const known = (scope, name) => { for (let s = scope; s; s = s.outer) if (s.names.has(name)) return true; return false; };
  /** windows: the names that stand for window here, as "root" in (function (root) { ... })(window). values: what a name was declared as. */
  const inner = (scope) => ({ names: new Set(), windows: new Set(), values: new Map(), outer: scope });
  const isGlobalObject = (node, scope) => {
    if (node.type === 'ConditionalExpression') return isGlobalObject(node.consequent, scope);
    if (node.type !== 'Identifier') return false;
    for (let s = scope; s; s = s.outer) if (s.names.has(node.name)) return s.windows.has(node.name);
    return GLOBAL_OBJECTS.has(node.name);
  };
  const valueOf = (name, scope) => { for (let s = scope; s; s = s.outer) if (s.names.has(name)) return s.values.get(name); return undefined; };
  const isApi = (node, scope) => node.type === 'MemberExpression' && isGlobalObject(node.object, scope) && keyOf(node) === 'api';

  /** The keys of an object that is put on window. */
  function takeKeys(given, scope) {
    const node = (given.type === 'Identifier' && valueOf(given.name, scope)) || given;
    if (node.type !== 'ObjectExpression') { unclear.push({ line: lineOf(node), why: 'what is assigned to window is not written out' }); return; }
    for (const p of node.properties) {
      const key = propertyKey(p);
      if (key === null) unclear.push({ line: lineOf(p), why: 'a name that is set on window is not written out' });
      else set.add(key);
    }
  }

  /** `guards`: the names a typeof around this place has asked about. `soft`: a missing member is allowed here. */
  function visit(node, scope, guards, soft = false) {
    const each = (child, s = scope, g = guards, isSoft = false) => { if (child) visit(child, s, g, isSoft); };
    const withAsked = (test) => { const asked = askedIn(test, (n) => isGlobalObject(n, scope)); return asked.size ? new Set([...guards, ...asked]) : guards; };
    /** The statements of a block. After "if (typeof x ...) return;" x has been asked about. */
    const statements = (list, s) => {
      let g = guards;
      for (const child of list) {
        visit(child, s, g);
        if (child.type === 'IfStatement' && leaves(child.consequent)) g = new Set([...g, ...askedIn(child.test, (n) => isGlobalObject(n, s))]);
      }
    };

    switch (node.type) {
      case 'Identifier':
        if (!known(scope, node.name)) uses.push({ name: node.name, line: lineOf(node), guarded: guards.has(node.name) });
        return;
      case 'Program': case 'BlockStatement': case 'StaticBlock': {
        const s = node.type === 'Program' ? scope : inner(scope);
        blockNames(node.body, (name) => s.names.add(name));
        if (node.type !== 'BlockStatement') hoisted(node, (name) => s.names.add(name));
        if (node.type === 'Program') for (const name of s.names) declared.add(name);
        statements(node.body, s);
        return;
      }
      case 'FunctionDeclaration': case 'FunctionExpression': case 'ArrowFunctionExpression': {
        const s = inner(scope);
        if (node.type === 'FunctionExpression' && node.id) s.names.add(node.id.name);
        if (node.type !== 'ArrowFunctionExpression') s.names.add('arguments');
        node.params.forEach((p) => patternNames(p, (name) => s.names.add(name)));
        hoisted(node, (name) => s.names.add(name));
        (windowArgs.get(node) || []).forEach((name) => s.windows.add(name));
        node.params.forEach((p) => pattern(p, s));
        each(node.body, s);
        return;
      }
      case 'ClassDeclaration': case 'ClassExpression': {
        const s = inner(scope);
        if (node.id) s.names.add(node.id.name);
        each(node.superClass);
        each(node.body, s);
        return;
      }
      case 'ForStatement': case 'ForInStatement': case 'ForOfStatement': {
        const s = inner(scope);
        const head = node.type === 'ForStatement' ? node.init : node.left;
        if (head) blockNames([head], (name) => s.names.add(name));
        for (const [, child] of childrenOf(node)) each(child, s);
        return;
      }
      case 'SwitchStatement': {
        const s = inner(scope);
        blockNames(node.cases.flatMap((c) => c.consequent), (name) => s.names.add(name));
        each(node.discriminant);
        node.cases.forEach((c) => each(c, s));
        return;
      }
      case 'CatchClause': {
        const s = inner(scope);
        patternNames(node.param, (name) => s.names.add(name));
        if (node.param) pattern(node.param, s);
        each(node.body, s);
        return;
      }
      case 'VariableDeclarator':
        pattern(node.id, scope);
        if (node.id.type === 'Identifier' && node.init) {
          for (let s = scope; s; s = s.outer) if (s.names.has(node.id.name)) { s.values.set(node.id.name, node.init); break; }
        }
        // const { a, b } = window.api
        if (node.init && node.id.type === 'ObjectPattern' && (isApi(node.init, scope) || isGlobalObject(node.init, scope))) {
          const of = isApi(node.init, scope) ? 'api' : 'window';
          for (const p of node.id.properties) members.push({ of, name: propertyKey(p) ?? '(not written out)', line: lineOf(p), guarded: p.value?.type === 'AssignmentPattern' });
        }
        each(node.init);
        return;
      case 'IfStatement': case 'ConditionalExpression': {
        const g = withAsked(node.test);
        each(node.test, scope, g, true);
        each(node.consequent, scope, g);
        each(node.alternate, scope, g);
        return;
      }
      case 'WhileStatement':
        each(node.test, scope, withAsked(node.test), true);
        each(node.body, scope, withAsked(node.test));
        return;
      case 'LogicalExpression':
        each(node.left, scope, guards, true);
        each(node.right, scope, withAsked(node.left), soft);
        return;
      case 'UnaryExpression':
        if (node.operator === 'typeof' && node.argument.type === 'Identifier') { each(node.argument, scope, new Set([node.argument.name])); return; }
        each(node.argument, scope, guards, node.operator === 'typeof' || node.operator === '!');
        return;
      case 'AssignmentExpression':
        if (node.left.type === 'MemberExpression' && isGlobalObject(node.left.object, scope)) {
          const key = keyOf(node.left);
          if (key === null) unclear.push({ line: lineOf(node), why: 'a name that is set on window is not written out' });
          else set.add(key);
        } else pattern(node.left, scope);
        each(node.right);
        return;
      case 'CallExpression': {
        const { callee, arguments: args } = node;
        if (callee.type === 'MemberExpression' && callee.object.type === 'Identifier' && callee.object.name === 'Object' && args.length && isGlobalObject(args[0], scope)) {
          if (keyOf(callee) === 'assign') args.slice(1).forEach((a) => takeKeys(a, scope));
          if (keyOf(callee) === 'defineProperty') {
            if (args[1].type === 'Literal') set.add(String(args[1].value));
            else unclear.push({ line: lineOf(node), why: 'a name that is set on window is not written out' });
          }
        }
        if (isFunction(callee)) windowArgs.set(callee, callee.params.filter((p, i) => p.type === 'Identifier' && args[i] && isGlobalObject(args[i], scope)).map((p) => p.name));
        each(callee, scope, guards, node.optional);
        args.forEach((a) => each(a));
        return;
      }
      case 'MemberExpression': {
        const of = isApi(node.object, scope) ? 'api' : isGlobalObject(node.object, scope) ? 'window' : null;
        if (of && keyOf(node) !== null) members.push({ of, name: keyOf(node), line: lineOf(node), guarded: soft || guards.has(of === 'api' ? `window.api.${keyOf(node)}` : `window.${keyOf(node)}`) });
        each(node.object, scope, guards, node.optional);
        if (node.computed) each(node.property);
        return;
      }
      case 'ChainExpression': each(node.expression, scope, guards, soft); return;
      case 'Property': case 'MethodDefinition': case 'PropertyDefinition':
        if (node.computed) each(node.key);
        each(node.value);
        return;
      case 'LabeledStatement': each(node.body); return;
      case 'BreakStatement': case 'ContinueStatement': case 'MetaProperty': case 'ImportDeclaration': case 'PrivateIdentifier': return;
      case 'ExportNamedDeclaration': each(node.declaration); return;
      default:
        for (const [, child] of childrenOf(node)) each(child);
    }

    /** A pattern: its names are declared or assigned to, its defaults and computed keys are read. */
    function pattern(p, s) {
      if (!p) return;
      if (p.type === 'ObjectPattern') p.properties.forEach((x) => { if (x.computed) visit(x.key, s, guards); pattern(x.type === 'RestElement' ? x.argument : x.value, s); });
      else if (p.type === 'ArrayPattern') p.elements.forEach((e) => pattern(e, s));
      else if (p.type === 'AssignmentPattern') { pattern(p.left, s); visit(p.right, s, guards); }
      else if (p.type === 'RestElement') pattern(p.argument, s);
      else visit(p, s, guards);
    }
  }

  visit(tree, inner(null), new Set());
  return { declared, set, uses, members, unclear };
}

/** The keys of the object that `contextBridge.exposeInMainWorld(name, { ... })` gives. */
function exposedKeys(text, name) {
  let keys = null;
  (function find(node) {
    if (node.type === 'CallExpression' && node.callee.type === 'MemberExpression' && keyOf(node.callee) === 'exposeInMainWorld' && node.arguments[0].value === name) {
      keys = node.arguments[1].properties.map(propertyKey);
      if (keys.includes(null)) throw new Error(`script-names: a key of "${name}" is not written out`);
    }
    for (const [, child] of childrenOf(node)) find(child);
  })(acorn.parse(text, { ecmaVersion: 'latest', locations: true }));
  if (!keys) throw new Error(`script-names: nothing is given to the page as "${name}"`);
  return new Set(keys);
}

module.exports = { namesOf, exposedKeys, patternNames };
