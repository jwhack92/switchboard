'use strict';
// No file of the main process starts a program itself: the call holds the thread that every
// window and every terminal waits for, on Windows for up to 0.9 s (spawn-off-main.js).
//
// It fails on your file? Take spawn, fork or execFile from spawn-off-main.js, execOffMain from
// exec-off-main.js for one answer of one program, or runGit from git-off-main.js. A file that
// has to do it itself goes on a list below, with the reason.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const acorn = require('acorn');

const ROOT = path.join(__dirname, '..');

// Not of the main thread, though they lie beside its files.
const ELSEWHERE = {
  'git-child.js': 'only workers/run-git.js loads it',
  'terminal-holder.js': 'a process of its own: the one that keeps the sessions',
};
const ALLOWED = {
  'driver-custody.js': 'what a stop, a quit or a start after a crash ends must be gone before the next step, so it waits on purpose; nothing is started when no run is left over',
  'claude-auth.js': 'macOS only: the keychain is asked by a small program, and nothing there looks at each start',
  'page-bundles.js': 'only a start from the source folder after a checkout, before there is a window, which must not load the old files',
};
// node-pty makes its terminals in the thread that has them. pty-spawn.js takes the slow part of that off it.
const TERMINALS = ['main.js', 'task-manager.js', 'terminal-holder.js'];

/** The lines of a text where one of these modules, or Electron's own way to start one, is named. */
function starters(text) {
  const found = { programs: [], terminals: [] };
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    const at = node.loc?.start.line;
    const name = node.type === 'Literal' ? node.value : node.type === 'TemplateLiteral' && !node.expressions.length ? node.quasis[0].value.cooked : null;
    if (typeof name === 'string' && /^(?:node:)?child_process$/.test(name)) found.programs.push(at);
    if (node.type === 'CallExpression' && node.callee.name === 'require' && node.arguments[0]?.value === 'node-pty') found.terminals.push(at);
    if (node.type === 'Identifier' && node.name === 'utilityProcess') found.programs.push(at);
    for (const key of Object.keys(node)) if (key !== 'loc') walk(node[key]);
  };
  walk(acorn.parse(text, { ecmaVersion: 'latest', sourceType: 'script', allowHashBang: true, allowReturnOutsideFunction: true, locations: true }));
  return found;
}

const files = [...fs.readdirSync(ROOT), ...fs.readdirSync(path.join(ROOT, 'harnesses')).map((name) => `harnesses/${name}`)].filter((name) => name.endsWith('.js'));
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const all = new Map(files.map((file) => [file, starters(read(file))]));

test('no file of the main process starts a program itself, but for the ones on the list', () => {
  assert.ok(files.length > 200);
  const others = [...all].filter(([file, { programs }]) => programs.length && !(file in ALLOWED) && !(file in ELSEWHERE));
  assert.deepEqual(others.map(([file, { programs }]) => `${file}:${programs[0]}`), []);
  assert.deepEqual([...all].filter(([, { terminals }]) => terminals.length).map(([file]) => file).sort(), TERMINALS);
});

test('the lists name only files that do', () => {
  for (const file of [...Object.keys(ALLOWED), ...Object.keys(ELSEWHERE)]) assert.ok(all.get(file)?.programs.length, `${file} starts nothing any more: take it off the list`);
});

test('what is said to run elsewhere is not loaded by the main process', () => {
  for (const file of Object.keys(ELSEWHERE)) {
    const asked = new RegExp(`require\\(['"]\\.{1,2}/${file.replace(/\.js$/, '')}(?:\\.js)?['"]\\)`);
    assert.deepEqual(files.filter((other) => asked.test(read(other))), [], file);
  }
});

test('the look at a file sees each way to ask for the module', () => {
  const lines = (text) => starters(text).programs;
  for (const text of ["require('child_process')", 'const { spawn } = require("node:child_process")', 'require(`child_process`)', "import('child_process')", "const { utilityProcess } = require('electron')", "require('electron').utilityProcess.fork('a')"]) assert.deepEqual([...new Set(lines(text))], [1], text);
  assert.deepEqual(lines("// child_process\nconst a = 'a child_process of it';"), []);
});
