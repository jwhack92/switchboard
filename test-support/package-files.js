'use strict';
// test-support/package-files.js: what the installed app gets, and what it asks
// for, both from the source and without a build.
//
//   packaged(options)   what electron-builder would copy: (file) => boolean
//   unpacked(build)     which of them lie beside app.asar, as real files: (file) => boolean
//   usedFiles(start, without)  what the files from `start` on load, and what those
//                       load: { used: Map file -> the file that names it, unclear:
//                       ['file:line', ...] }. without: names that are not followed
//
// Files are written from the folder of the app, with "/". Read are the requires
// with a plain name, the paths made from __dirname, the scripts, styles and
// pictures of a page, and the url() of a style. acorn reads the text, nothing
// is run. As source-cut.js this file asserts nothing.

const fs = require('fs');
const path = require('path');
const { isBuiltin, createRequire } = require('module');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');
const slashes = (file) => file.split(path.sep).join('/');
const BUILT_IN = new Set(['electron', 'original-fs']); // of Electron
// In a worktree node_modules can be a link to the folder of another checkout.
const MODULES = fs.realpathSync(path.join(ROOT, 'node_modules'));
const nameOf = (file) => slashes(file.startsWith(MODULES + path.sep)
  ? path.join('node_modules', path.relative(MODULES, file)) : path.relative(ROOT, file));

// electron-builder's own reading of the patterns. It is not a public part of it, so the
// test fails with a clear "Cannot find module" should an update move it.
const { FileMatcher, getMainFileMatchers, getNodeModuleFileMatcher } = require(path.join(ROOT, 'node_modules', 'app-builder-lib', 'out', 'fileMatcher.js'));

const isIn = (file, filter) => {
  // As the copy does it: a folder that is left out is not looked into.
  // node_modules itself always answers no, the copy begins with what is in it.
  const parts = file.split('/');
  return parts.every((part, i) => {
    if (part === 'node_modules') return true;
    const isFile = i === parts.length - 1;
    return filter(path.join(ROOT, ...parts.slice(0, i + 1)), { isDirectory: () => !isFile, isFile: () => isFile });
  });
};

/** build: the "build" of package.json. lock: package-lock.json, which knows what only the development needs. */
function packaged({ build, lock, platform = 'linux' }) {
  const packager = {
    projectDir: ROOT, buildResourcesDir: 'build', config: build, isPrepackedAppAsar: false, debugLogger: { isEnabled: false },
  };
  const same = (text) => text;
  const own = build[platform] || {};
  const [main] = getMainFileMatchers(ROOT, ROOT, same, own, { info: packager }, path.join(ROOT, 'dist'), false);
  const modules = getNodeModuleFileMatcher(ROOT, ROOT, same, own, packager);
  const ofApp = main.createFilter();
  const ofModules = modules.isEmpty() ? () => true : modules.createFilter();
  return (file) => {
    if (!file.startsWith('node_modules/')) return isIn(file, ofApp);
    const folder = /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/.exec(file)[0];
    const entry = lock.packages[folder];
    return !!entry && !entry.dev && isIn(file, ofModules);
  };
}

function unpacked(build) {
  const filter = new FileMatcher(ROOT, ROOT, (text) => text, build.asarUnpack).createFilter();
  return (file) => filter(path.join(ROOT, file), { isDirectory: () => false });
}

function* childrenOf(node) {
  for (const value of Object.values(node)) {
    for (const child of Array.isArray(value) ? value : [value]) if (child && typeof child.type === 'string') yield child;
  }
}

const textOf = (node) => (node?.type === 'Literal' && typeof node.value === 'string' ? node.value
  : node?.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null);
const isDirname = (node) => node?.type === 'Identifier' && node.name === '__dirname';

/** What a script names: requires [{ name, line, tried }] (name null: only known when it runs) and paths [{ parts, line }]. */
function readScript(text) {
  const requires = [];
  const paths = [];
  const tree = acorn.parse(text, { ecmaVersion: 'latest', locations: true, allowHashBang: true, allowReturnOutsideFunction: true });
  (function visit(node, tried) {
    const line = node.loc.start.line;
    if (node.type === 'CallExpression') {
      const { callee, arguments: given } = node;
      const method = callee.type === 'MemberExpression' && callee.property.name;
      const isRequire = (callee.type === 'Identifier' && callee.name === 'require')
        || (method === 'resolve' && callee.object.name === 'require');
      if (isRequire && !isDirname(given[0]?.arguments?.[0])) requires.push({ name: textOf(given[0]), line, tried });
      else if ((method === 'join' || method === 'resolve') && isDirname(given[0])) paths.push({ parts: given.slice(1).map(textOf), line });
    } else if (node.type === 'BinaryExpression' && node.operator === '+' && isDirname(node.left)) {
      paths.push({ parts: [textOf(node.right)], line });
    }
    for (const child of childrenOf(node)) visit(child, tried || (node.type === 'TryStatement' && child === node.block));
  })(tree, false);
  return { requires, paths };
}

const isAddress = (name) => /^(?:[a-z][a-z0-9+.-]*:|#|\/\/)/i.test(name);

/** The files a page or a style names. */
function readPage(file, text) {
  const styles = [...text.replace(/\/\*[\s\S]*?\*\//g, '').matchAll(/url\(\s*(["']?)(.*?)\1\s*\)|@import\s+(["'])(.*?)\3/g)].map((m) => m[2] || m[4]);
  const tags = file.endsWith('.html')
    ? [...text.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(?:script|link|img|iframe|source)\b[^>]*?\s(?:src|href)\s*=\s*(["'])(.*?)\1/g)].map((m) => m[2]) : [];
  return [...tags, ...styles].filter((name) => name && !isAddress(name)).map((name) => name.replace(/[?#].*$/, ''));
}

function usedFiles(start, without = []) {
  const used = new Map(start.map((file) => [file, 'the start']));
  const unclear = [];
  const add = (file, by) => {
    // A program that is started may be named without its ending.
    const name = !fs.existsSync(path.join(ROOT, file)) && fs.existsSync(path.join(ROOT, `${file}.js`)) ? `${file}.js` : file;
    if (!used.has(name) && !without.includes(name)) used.set(name, by);
  };
  for (const [file] of used) { // a Map also gives what is added on the way
    const full = path.join(ROOT, file);
    const ofModule = file.startsWith('node_modules/');
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) continue;
    const beside = (name) => nameOf(path.resolve(path.dirname(full), name));
    if (/\.(html|css)$/.test(file)) {
      for (const name of readPage(file, fs.readFileSync(full, 'utf8'))) add(beside(name), file);
    }
    // The scripts of a page load nothing themselves.
    if (!file.endsWith('.js') || file.startsWith('public/') || used.get(file).endsWith('.html')) continue;
    const { requires, paths } = readScript(fs.readFileSync(full, 'utf8'));
    for (const { parts, line } of paths) {
      if (parts.includes(null)) { if (!ofModule) unclear.push(`${file}:${line}`); } else add(beside(path.join('.', ...parts)), `${file}:${line}`);
    }
    for (const { name, line, tried } of requires) {
      const by = `${file}:${line}`;
      if (name === null) { if (!ofModule) unclear.push(by); continue; }
      if (BUILT_IN.has(name) || isBuiltin(name) || without.includes(name)) continue;
      let found = null;
      try { found = nameOf(createRequire(full).resolve(name)); } catch { /* not there */ }
      // A library tries what may be missing. The app's own requires are all meant.
      if (ofModule && (tried || !found)) continue;
      add(found || (name.startsWith('.') ? beside(name) : `node_modules/${name}`), by);
      const folder = found && /^(?:.*\/)?node_modules\/(?:@[^/]+\/)?[^/]+/.exec(found);
      if (folder) add(`${folder[0]}/package.json`, by);
    }
  }
  return { used, unclear };
}

module.exports = { packaged, unpacked, usedFiles, readScript, readPage };
