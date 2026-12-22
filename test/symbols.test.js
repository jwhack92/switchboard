'use strict';
// public/symbols-setup.js: the functions, classes and headings of a file, from the real
// parsers. It is bundled in memory; the built bundle is never loaded.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const esbuild = require('esbuild');

const PUBLIC = path.join(__dirname, '..', 'public');
const { symbolsOf, EditorState, LanguageDescription, languages } = (() => {
  const built = esbuild.buildSync({
    stdin: { resolveDir: PUBLIC, contents: `
      export { symbolsOf } from './symbols-setup.js';
      export { EditorState } from '@codemirror/state';
      export { LanguageDescription } from '@codemirror/language';
      export { languages } from '@codemirror/language-data';` },
    bundle: true, write: false, format: 'cjs', platform: 'browser', logLevel: 'silent',
  });
  const module = { exports: {} };
  new Function('module', 'exports', built.outputFiles[0].text)(module, module.exports);
  return module.exports;
})();

async function read(name, text) {
  const support = await LanguageDescription.matchFilename(languages, name).load();
  return symbolsOf(EditorState.create({ doc: text, extensions: [support] }));
}
/** "  kind name", two spaces for each one around it. */
const listed = async (name, text) => (await read(name, text)).symbols.map(({ name: one, kind, depth }) => `${'  '.repeat(depth)}${kind} ${one}`);

test('JavaScript and TypeScript: functions, also those in a constant or an object, classes and their methods', async () => {
  assert.deepEqual(await listed('a.js', `
const LIMIT = 3, other = 4;
export const add = (a, b) => { const inner = 1; return a + b; };
function outer() {
  const local = 5;
  const run = async function () {};
  function inside() {}
}
export class Boat extends Ship { #speed = 1; constructor() { super(); } get name() { return 1; } sail = () => {}; }
const api = { start() {}, stop: function () {}, wait: 5 };
module.exports = { api };
`), ['constant LIMIT', 'function add', 'function outer', '  function run', '  function inside', 'class Boat', '  method constructor', '  method name', '  method sail', 'constant api', '  method start', '  method stop']);
  assert.deepEqual(await listed('a.ts', 'interface Shape { area(): number }\ntype Id = string;\nenum Color { Red }\nnamespace Deep { export function f(): void {} }\nabstract class A<T> { private m(x: T): void {} }\n'),
    ['interface Shape', 'type Id', 'enum Color', 'namespace Deep', '  function f', 'class A', '  method m']);
});

test('Markdown: headings by their level, not what looks like one in a block of code', async () => {
  assert.deepEqual(await listed('a.md', '# One #\n\ntext\n\n## Two `x`\n\n```sh\n# no heading\nfunction f() {}\n```\n\nThree\n-----\n\n#### Four\n'),
    ['heading One', '  heading Two `x`', '  heading Three', '      heading Four']);
});

test('Python, Go, Rust, Java, C++, PHP', async () => {
  assert.deepEqual(await listed('a.py', 'class A(B):\n    @prop\n    def f(self):\n        def g(): pass\n\nasync def h(): pass\n'), ['class A', '  function f', '    function g', 'function h']);
  assert.deepEqual(await listed('a.go', 'package p\n\ntype T struct { a int }\n\nfunc (t *T) M() {}\n\nfunc F() {}\n'), ['type T', 'method M', 'function F']);
  assert.deepEqual(await listed('a.rs', 'struct S;\nimpl Show for S {\n  fn f(&self) {}\n}\nmod m { pub enum E { A } }\ntrait T {}\nmacro_rules! mac { () => {} }\n'),
    ['struct S', 'impl Show for S', '  function f', 'module m', '  enum E', 'trait T', 'macro mac']);
  assert.deepEqual(await listed('a.java', 'class A { A() {} int f(int a) { return 1; } interface I {} enum E { X } }\n'), ['class A', '  method A', '  method f', '  interface I', '  enum E']);
  assert.deepEqual(await listed('a.cpp', 'namespace n { class A { int f(); }; }\nint n::A::f() { return 1; }\nstatic char *g(int a) { return 0; }\nstruct S { int a; };\n'),
    ['namespace n', '  class A', 'function n::A::f', 'function g', 'struct S']);
  assert.deepEqual(await listed('a.php', '<?php\nfunction f() {}\nclass A { function m() {} }\n'), ['function f', 'class A', '  method m']);
});

test('CSS, HTML, JSON, YAML and SQL: what a reader looks for there', async () => {
  assert.deepEqual(await listed('a.css', '.a,\n.b > c { color: red }\n@media (max-width: 3px) { .d { top: 0 } }\n'), ['rule .a, .b > c', 'rule @media (max-width: 3px)', '  rule .d']);
  assert.deepEqual(await listed('a.html', '<body><h1>Big <b>one</b></h1><div id="main" class="x"><p>no</p></div><script>function f() {}</script></body>'), ['element h1 Big one', 'element div #main', 'function f']);
  assert.deepEqual(await listed('a.json', '{ "scripts": { "test": { "deep": 1 } }, "a": [1, { "b": 2 }] }'), ['key scripts', '  key test', 'key a', '  key b']);
  assert.deepEqual(await listed('a.yaml', 'on:\n  push:\n    branches: [a]\njobs: 1\n'), ['key on', '  key push', 'key jobs']);
  assert.deepEqual(await listed('a.sql', 'select 1;\nCREATE TABLE people (\n  id int\n);\n'), ['statement CREATE TABLE people']);
});

test('a language that only has colors: what they call a definition', async () => {
  assert.deepEqual(await listed('a.rb', 'class Boat\n  def sail(x)\n  end\nend\n'), ['definition sail']);
  assert.deepEqual(await listed('a.ini', '[one]\na=1\n[two]\n'), ['heading [one]', 'heading [two]']);
});

test('shell, PowerShell and TOML: by the line', async () => {
  assert.deepEqual(await listed('a.sh', 'x=1\nstart() {\n  echo "no() {"\n}\nfunction stop {\n:\n}\n'), ['function start', 'function stop']);
  assert.deepEqual(await listed('a.ps1', 'function Get-Boat { }\n$function = 1\n'), ['function Get-Boat']);
  assert.deepEqual(await listed('a.toml', 'a = 1\n[one]\n[[two.three]]\n'), ['table one', 'table two.three']);
});

test('a name is one line of text and has its place; a file without any has none', async () => {
  const { symbols, line } = await read('a.js', 'let x;\n\nfunction there() {}\n');
  assert.deepEqual(symbols.at(-1), { name: 'there', kind: 'function', from: 17, depth: 0 });
  assert.equal(line, undefined);
  assert.deepEqual((await read('a.css', '')).symbols, []);
  assert.deepEqual(symbolsOf(EditorState.create({ doc: 'plain\n' })).symbols, []);
});

test('C++: a function has its own name, not that of the type it gives back', async () => {
  assert.deepEqual(await listed('a.cpp', 'Foo make() { return {}; }\nstd::string text(int a) { return ""; }\nFoo *Bar::next() { return 0; }\nBar::Bar() {}\ntemplate<class T> T max(T a) { return a; }\n'),
    ['function make', 'function text', 'function Bar::next', 'function Bar::Bar', 'function max']);
});

test('a file with more symbols than are listed says up to where they are', async () => {
  const { symbols, line } = await read('a.sh', 'f() { :; }\n'.repeat(5001));
  assert.deepEqual([symbols.length, line], [5000, 5000]);
  assert.equal((await read('b.sh', 'f() { :; }\n'.repeat(5000))).line, undefined);
});
