'use strict';

// What the modules of the main process give, read from their text: the names a
// module exports, and the names in the object that a create...() answers. For the
// tests that look for names one file uses and another does not have. Nothing runs.

const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');
const parse = (text) => acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, allowReturnOutsideFunction: true, locations: true });

/** see(node, ancestors), the outermost first. */
function visit(node, see, above = []) {
  if (!node || typeof node !== 'object') return;
  if (Array.isArray(node)) { for (const part of node) visit(part, see, above); return; }
  if (typeof node.type !== 'string') return;
  see(node, above);
  const inside = [...above, node];
  for (const key of Object.keys(node)) if (key !== 'loc') visit(node[key], see, inside);
}

const isFunction = (node) => /Function/.test(node?.type || '');
const keyOf = (property) => (property.key && !property.computed ? property.key.name ?? String(property.key.value) : null);
const line = (node) => node.loc.start.line;

/**
 * files: { name: text }, names as "main.js" or "workers/search.js".
 *   functionOf(file, name)  the function of that name, when there is one only
 *   requires(file, node)    the file that a require('./x') means, or null
 *   madeBy(file, call)      [file, name] of the function of the app a call goes to, or null
 *   shapeOf(file, node)     { names, from } of a module, or of what a function answers, as an expression in this file; or null
 */
function readShapes(files) {
  const trees = new Map(Object.entries(files).map(([file, text]) => [file, parse(text)]));
  const functions = new Map(), taken = new Map(), values = new Map(), exported = new Map(), answers = new Map();
  const put = (map, name, value) => { if (!map.has(name)) map.set(name, []); map.get(name).push(value); };

  const requires = (file, node) => {
    if (node?.type !== 'CallExpression' || node.callee.name !== 'require' || !/^\.\.?\//.test(node.arguments[0]?.value)) return null;
    const at = path.posix.join(path.posix.dirname(file), node.arguments[0].value);
    return [at, `${at}.js`, `${at}/index.js`].find((name) => trees.has(name)) || null;
  };

  for (const [file, tree] of trees) {
    const [own, names, given] = [new Map(), new Map(), new Map()];
    let keys = null;
    visit(tree, (node) => {
      if (node.type === 'FunctionDeclaration' && node.id) put(own, node.id.name, node);
      if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier') {
        if (isFunction(node.init)) put(own, node.id.name, node.init);
        else if (node.init && !(node.init.type === 'Literal' && node.init.value === null)) put(given, node.id.name, node.init);
        if (requires(file, node.init)) names.set(node.id.name, [requires(file, node.init), null]);
      }
      if (node.type === 'VariableDeclarator' && node.id.type === 'ObjectPattern' && requires(file, node.init)) {
        for (const one of node.id.properties) if (keyOf(one)) names.set(one.value.left?.name || one.value.name, [requires(file, node.init), keyOf(one)]);
      }
      if (node.type === 'AssignmentExpression' && node.left.type === 'Identifier') put(given, node.left.name, node.right);
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && node.left.object.name === 'module' && node.left.property.name === 'exports') {
        keys = node.right.type === 'ObjectExpression' && node.right.properties.every(keyOf) ? new Set(node.right.properties.map(keyOf)) : null;
      }
    });
    functions.set(file, own);
    taken.set(file, names);
    values.set(file, given);
    exported.set(file, keys);
  }

  const functionOf = (file, name) => { const all = functions.get(file)?.get(name); return all?.length === 1 ? all[0] : null; };

  function madeBy(file, call) {
    const { callee } = call;
    let found = null;
    if (callee.type === 'Identifier') found = taken.get(file).get(callee.name) || [file, callee.name];
    else if (callee.type === 'MemberExpression' && !callee.computed) {
      const from = requires(file, callee.object) || (taken.get(file).get(callee.object.name)?.[1] === null && taken.get(file).get(callee.object.name)[0]);
      if (from) found = [from, callee.property.name];
    }
    return found && found[1] && functionOf(...found) ? found : null;
  }

  /** The names in the object a function answers. null when its text does not tell all of them. */
  function answerOf(file, name) {
    const id = `${file}:${name}`;
    if (answers.has(id)) return answers.get(id);
    answers.set(id, null); // one that calls itself
    const fn = functionOf(file, name);
    const names = new Set(), own = new Map();
    let clear = !fn.async, some = false;
    const take = (value) => {
      const object = value?.type === 'Identifier' ? own.get(value.name) : value;
      if (object?.type !== 'ObjectExpression') { clear = false; return; }
      some = true;
      for (const one of object.properties) if (keyOf(one)) names.add(keyOf(one)); else clear = false;
    };
    const look = (node) => {
      if (!node || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach(look); return; }
      if (typeof node.type !== 'string' || isFunction(node)) return;
      if (node.type === 'VariableDeclarator' && node.id.name) own.set(node.id.name, node.init);
      if (node.type === 'ReturnStatement') take(node.argument);
      for (const key of Object.keys(node)) if (key !== 'loc') look(node[key]);
    };
    if (fn.body.type === 'BlockStatement') look(fn.body); else take(fn.body);
    const answer = some && clear ? names : null;
    answers.set(id, answer);
    return answer;
  }

  function shapeOf(file, node, depth = 0) {
    if (!node || depth > 3) return null;
    if (node.type === 'Identifier') {
      const module = taken.get(file).get(node.name);
      if (module) return module[1] === null && exported.get(module[0]) ? { names: exported.get(module[0]), from: module[0] } : null;
      const given = values.get(file).get(node.name);
      return given?.length === 1 ? shapeOf(file, given[0], depth + 1) : null; // two of that name: it may be the other
    }
    if (node.type !== 'CallExpression') return null;
    const module = requires(file, node);
    if (module) return exported.get(module) ? { names: exported.get(module), from: module } : null;
    const made = madeBy(file, node);
    const names = made && answerOf(...made);
    return names ? { names, from: `${made[0]} ${made[1]}()` } : null;
  }

  return { trees, functionOf, requires, madeBy, shapeOf };
}

/** The text of every script in these folders: { "workers/search.js": text }. */
function readScripts(folders) {
  return Object.fromEntries(folders.flatMap((folder) => {
    const at = path.join(ROOT, folder);
    return fs.existsSync(at) ? fs.readdirSync(at).filter((name) => name.endsWith('.js') && !name.endsWith('-bundle.js'))
      .map((name) => [path.posix.join(folder, name), fs.readFileSync(path.join(at, name), 'utf8')]) : [];
  }));
}

module.exports = { parse, visit, isFunction, keyOf, line, readShapes, readScripts };
