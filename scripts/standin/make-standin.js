#!/usr/bin/env node
'use strict';

// Builds a stand-in page of the app: a copy of <src>/public and the library
// files index.html names, with window.api stubbed (stub-api.js) and filled
// from scenarios.js. No Electron, no main process, no real data.
//
//   node scripts/standin/make-standin.js --src . --out <dir>
//
// The whole app boots against the stub (app.js included), so there is no
// second, cut-down page. <dir>/public/index.html#scenario=<name> opens in any
// browser; &owner=b shows the second window, &width=185 sets the sidebar.
// shoot.js takes the screenshots and runs the checks.

const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const MARKER = '.standin';
const HARNESS_FILES = ['scenarios.js', 'stub-api.js'];
const REF_RE = /(?:src|href)="\.\.\/(node_modules\/[^"]+)"/g;

function nodeModuleRefs(html) {
  return [...html.matchAll(REF_RE)].map(m => m[1]);
}

// The stub goes before the first app script, not only before app.js: some
// scripts call window.api while they load.
function rewriteIndex(html, { codemirror }) {
  let page = codemirror ? html : html.replace(/[ \t]*<script src="codemirror-bundle\.js"><\/script>\r?\n/, '');
  const first = page.match(/<script src="(?!\.\.\/)[^"]+"><\/script>/);
  if (!first) throw new Error('index.html has no app script tag');
  const tags = HARNESS_FILES.map(f => `<script src="${f}"></script>`).join('\n  ');
  return page.slice(0, first.index) + tags + '\n  ' + page.slice(first.index);
}

function contains(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

// Why <out> may not be written, or null. The build removes <out>/public and
// <out>/node_modules, so it must never reach the source tree.
function refuseOut(src, out) {
  const a = path.resolve(src);
  const b = path.resolve(out);
  if (contains(a, b) || contains(b, a)) return 'the output folder and the source folder overlap';
  return null;
}

function makeStandin(src, out) {
  const why = refuseOut(src, out);
  if (why) throw new Error(why);
  if (fs.existsSync(out) && !fs.existsSync(path.join(out, MARKER)) && fs.readdirSync(out).length > 0) {
    throw new Error(`${out} is not empty and is not a stand-in folder`);
  }
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, MARKER), '');
  for (const sub of ['public', 'node_modules']) fs.rmSync(path.join(out, sub), { recursive: true, force: true });

  const publicOut = path.join(out, 'public');
  fs.cpSync(path.join(src, 'public'), publicOut, { recursive: true });
  const indexPath = path.join(publicOut, 'index.html');
  const html = fs.readFileSync(indexPath, 'utf8');
  for (const ref of nodeModuleRefs(html)) {
    const to = path.join(out, ref);
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(path.join(src, ref), to);
  }
  const codemirror = fs.existsSync(path.join(publicOut, 'codemirror-bundle.js'));
  fs.writeFileSync(indexPath, rewriteIndex(html, { codemirror }));
  for (const file of HARNESS_FILES) fs.copyFileSync(path.join(__dirname, file), path.join(publicOut, file));
  if (fs.existsSync(path.join(src, 'folder-groups.js'))) fs.appendFileSync(path.join(publicOut, 'scenarios.js'), mainModules(src));
  return indexPath;
}

/** What main keeps of the order and the groups of the folders, as it is, for stub-api.js. */
function mainModules(src) {
  const module = (file, given) => `((require) => { const module = { exports: {} }; ${fs.readFileSync(path.join(src, file), 'utf8')}\nreturn module.exports; })(${given})`;
  return `\nwindow.STANDIN_MAIN = () => {
  const worktrees = ${module('public/worktree-groups.js', 'null')};
  const parts = { crypto: { randomUUID: () => crypto.randomUUID() }, './public/worktree-groups': worktrees };
  return { ...${module('project-order.js', 'null')}, ...${module('folder-groups.js', '(name) => parts[name]')} };
};\n`;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1];
  return args;
}

module.exports = { makeStandin, rewriteIndex, nodeModuleRefs, refuseOut, parseArgs };

if (require.main === module) {
  const { src, out } = parseArgs(process.argv.slice(2));
  if (!src || !out) {
    console.error('usage: make-standin.js --src <repo> --out <dir>');
    process.exit(2);
  }
  const indexPath = makeStandin(path.resolve(src), path.resolve(out));
  console.log(`open ${pathToFileURL(indexPath).href}#scenario=today`);
}
