'use strict';
// Calls that do not fit together any more. The page scripts share one scope and
// speak to main through preload.js. When one branch takes a parameter, a channel
// or a member away and another still uses it, git joins the two, and the call
// goes wrong only when somebody clicks there. Read from the texts, nothing runs.
// That each name exists at all is test/undefined-names.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const acorn = require('acorn');

const { ROOT } = require('../test-support/source-cut');
const { kids, visit, pageScripts, calls } = require('../test-support/page-calls');

const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8');
const scriptNames = [...read('public/index.html').replace(/<!--[^]*?-->/g, '').matchAll(/<script\b[^>]*\bsrc="([\w-]+\.js)"/g)]
  .map((m) => m[1]).filter((name) => !name.endsWith('-bundle.js'));
const page = pageScripts(scriptNames.map((name) => [name, read(`public/${name}`)]));
let followed = null;
const callsOfPage = () => { followed ||= calls(page); return followed; };

const mainFiles = ['.', 'workers', 'harnesses'].flatMap((folder) => fs.readdirSync(path.join(ROOT, folder))
  .filter((name) => name.endsWith('.js') && !/preload\.js$/.test(name)).map((name) => path.join(folder, name)));

/** { name of window.api: { params, rest, channel, kind } } */
function apiOf(preload) {
  const api = new Map();
  visit(acorn.parse(preload, { ecmaVersion: 'latest', locations: true }), (node) => {
    if (node.type !== 'Property' || node.computed || !/Function/.test(node.value.type)) return;
    const one = { params: node.value.params.length, rest: node.value.params.some((p) => p.type === 'RestElement'), channel: null, kind: null };
    visit(node.value.body, (inner) => {
      if (inner.type === 'CallExpression' && inner.callee.object?.name === 'ipcRenderer' && inner.arguments[0]?.type === 'Literal') {
        one.kind ??= inner.callee.property.name;
        one.channel ??= inner.arguments[0].value;
      }
    });
    api.set(node.key.name, one);
  });
  return api;
}

const api = apiOf(read('preload.js'));

test('no name stands twice in preload.js', () => {
  // Two branches each bring one, git keeps both, and the second wins without a word.
  const twice = [];
  visit(acorn.parse(read('preload.js'), { ecmaVersion: 'latest' }), (node) => {
    if (node.type !== 'ObjectExpression') return;
    const names = node.properties.filter((p) => p.type === 'Property' && !p.computed).map((p) => p.key.name ?? p.key.value);
    twice.push(...names.filter((name, i) => names.indexOf(name) !== i));
  });
  assert.deepEqual(twice, []);
});

test('no function of the page is given more than it takes', () => {
  assert.ok(page.length > 150, 'the scripts were read');
  const found = callsOfPage();
  assert.ok(found.known > 5000, `only ${found.known} calls lead to a function that is known`);
  assert.deepEqual(found.tooMany, []);
});

test('no option is given that the function does not know', () => {
  assert.deepEqual(callsOfPage().unknownOptions, []);
});

test('nothing in the page gives window.api more than preload.js passes on', () => {
  const wrong = [];
  let seen = 0;
  for (const { file, tree } of page) {
    visit(tree, (node) => {
      const { callee } = node;
      if (node.type !== 'CallExpression' || callee.type !== 'MemberExpression' || callee.object.property?.name !== 'api') return;
      const one = api.get(callee.property.name);
      if (!one) return;
      seen += 1;
      if (!one.rest && node.arguments.length > one.params) wrong.push(`${file}:${node.loc.start.line} ${callee.property.name} takes ${one.params}, gets ${node.arguments.length}`);
    });
  }
  assert.ok(seen > 300, `only ${seen} calls were seen`);
  assert.deepEqual(wrong, []);
});

test('every channel of preload.js has somebody in main, and main speaks on no other', () => {
  const main = mainFiles.map((file) => [file, read(file)]);
  const all = main.map(([, text]) => text).join('\n');
  // The small window for answers has a preload of its own.
  const named = new Set([...(read('preload.js') + read('answer-box-preload.js')).matchAll(/'([\w:-]+)'/g)].map((m) => m[1]));
  const wrong = [];
  for (const [name, { channel }] of api) if (channel && !all.includes(`'${channel}'`)) wrong.push(`window.api.${name}: main has no '${channel}'`);
  for (const [file, text] of main) {
    for (const [, channel] of text.matchAll(/ipcMain\.(?:handle|on)\(\s*'([^']+)'/g)) if (!named.has(channel)) wrong.push(`${file} answers '${channel}', and nobody asks`);
    for (const [, channel] of text.matchAll(/(?:webContents\.send|\.broadcast|\.sendTo)\(\s*(?:[^,'()]+,\s*)?'([\w:-]+)'/g)) if (!named.has(channel)) wrong.push(`${file} sends '${channel}', and nobody hears it`);
  }
  assert.deepEqual(wrong, []);
});

test('the small window for answers: each of its calls is used by its page, and answered by its part of main', () => {
  const main = read('answer-box.js');
  const own = read('public/answer-box.js') + read('public/question-card.js') + read('public/typed-drafts.js');
  const calls = apiOf(read('answer-box-preload.js'));
  assert.ok(calls.size >= 10);
  for (const [name, { channel }] of calls) {
    assert.ok(main.includes(`'${channel}'`), `${name}: main has no '${channel}'`);
    assert.ok(own.includes(`window.api.${name}(`), `${name} is used by nobody`);
  }
  for (const [, name] of own.matchAll(/window\.api\.(\w+)\(/g)) assert.ok(calls.has(name), `the page asks for ${name}`);
});

test('nothing in preload.js is there for nobody', () => {
  const pages = fs.readdirSync(path.join(ROOT, 'public')).filter((name) => /\.(js|html)$/.test(name) && !name.endsWith('-bundle.js')).map((name) => read(`public/${name}`)).join('\n');
  const used = new Set(pages.match(/\w+/g));
  assert.deepEqual([...api.keys()].filter((name) => !used.has(name)), []);
});

test('every CSS variable that is asked for is set somewhere', () => {
  const files = fs.readdirSync(path.join(ROOT, 'public')).filter((name) => /\.(css|js|html)$/.test(name) && !name.endsWith('-bundle.js'));
  const texts = files.map((name) => [name, read(`public/${name}`).replace(/\/\*[^]*?\*\//g, '')]);
  const all = texts.map(([, text]) => text).join('\n');
  const set = new Set([...all.matchAll(/(--[\w-]+)\s*:|['"](--[\w-]+)['"]/g)].map((m) => m[1] || m[2])); // in a sheet, or by its name in a script
  const missing = texts.flatMap(([name, text]) => [...text.matchAll(/var\((--[\w-]*\w)\s*[,)]/g)].filter(([, one]) => !set.has(one)).map(([, one]) => `${name}: ${one}`));
  assert.deepEqual([...new Set(missing)], []);
});

test('what shows or hides the page of a project also sets the title of the window', () => {
  // The title names the project while its page is on screen, and else the session (window-title.js).
  const without = [];
  let places = 0;
  for (const { file, tree } of page) {
    (function look(node, fn) {
      const here = /Function/.test(node.type) ? node : fn;
      if (node.type === 'AssignmentExpression' && node.left.type === 'MemberExpression' && node.left.property.name === 'display' && node.left.object.object?.name === 'projectViewer') {
        places += 1;
        let told = false;
        visit(here, (inner) => { if (inner.type === 'CallExpression' && (inner.callee.name || inner.callee.property?.name) === 'showWindowTitle') told = true; });
        if (!told) without.push(`${file}:${node.loc.start.line}`);
      }
      for (const child of kids(node)) look(child, here);
    })(tree, tree);
  }
  assert.ok(places > 4, `only ${places} places were found`);
  assert.deepEqual(without, []);
});

// --- The check itself ---

const found = (files) => calls(pageScripts(Object.entries(files)));

test('a call is followed to a function of another script, of an object there, and of what is on window', () => {
  const other = "function one(a, b = 1) {} const Two = (() => { const go = () => {}; return { go, all(...x) {} }; })(); window.three = { say(a) {} }; function old() { return arguments; } let four = () => {}; four = (a) => a;";
  const { tooMany } = found({ 'a.js': 'one(1, 2, 3);\nTwo.go(1);\nTwo.all(1, 2);\nwindow.three.say(1, 2);\nold(1);\nfour(1);\none(...x);\nfunction f(one) { one(1, 2, 3); }', 'b.js': other });
  assert.deepEqual(tooMany, ['a.js:1 one takes 2, gets 3', 'a.js:2 Two.go takes 0, gets 1', 'a.js:4 window.three.say takes 1, gets 2']);
});

test('an option nobody takes is told, with a rest or a spread nothing is', () => {
  const { unknownOptions } = found({ 'a.js': 'open(1, { focus: true, gone: 1 });\nopen(1, { ...x, gone: 1 });\nloose({ any: 1 });', 'b.js': 'function open(id, { focus = false } = {}) {} function loose({ a, ...rest }) {}' });
  assert.deepEqual(unknownOptions, ['a.js:1 open has no option gone', 'a.js:2 open has no option gone']);
});

test('the children of a node are its nodes', () => {
  assert.deepEqual([...kids(acorn.parse('a + b', { ecmaVersion: 'latest', locations: true }).body[0].expression)].map((one) => one.name), ['a', 'b']);
});
