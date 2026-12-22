const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

// The scripts of public/index.html are classic scripts: they share one scope.
// Two functions of one name do not throw there, the later file silently
// replaces the earlier one's.

const PUBLIC = path.join(__dirname, '..', 'public');

// app.js has the merged copy of this one, and says so where it stands.
const KNOWN = ['onTaskLogShown'];

/** The names a script declares at the start of a line, which is its top level. */
function topLevelNames(source) {
  const names = [];
  for (const [, plain, list] of source.matchAll(/^(?:(?:async\s+)?function\s*\*?\s*|(?:const|let|var|class)\s+)(?:([\w$]+)|[{[]([^}\]]*)[}\]]\s*=)/gm)) {
    if (plain) names.push(plain);
    else for (const part of list.split(',')) names.push(part.split('=')[0].split(':').pop().replace('...', '').trim());
  }
  return new Set(names.filter(Boolean));
}

test('the names are found in every form of declaration, and only at the top level', () => {
  const source = 'function a() {\n  const no = 1;\n}\nasync function b() {}\nlet c = 1;\nconst { d, e: f } = x;\nclass G {}\nvar $h;\n// function nor() {}\n';
  assert.deepEqual([...topLevelNames(source)], ['a', 'b', 'c', 'd', 'f', 'G', '$h']);
});

test('no top-level name is declared in two scripts of the page', () => {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const files = [...html.matchAll(/<script src="([\w-]+\.js)"><\/script>/g)].map((m) => m[1])
    .filter((file) => file !== 'codemirror-bundle.js'); // built, and one closed function
  assert.ok(files.length > 40 && files.includes('app.js') && files.includes('sidebar.js'), String(files));
  const places = new Map();
  for (const file of files) {
    for (const name of topLevelNames(fs.readFileSync(path.join(PUBLIC, file), 'utf8'))) places.set(name, [...(places.get(name) || []), file]);
  }
  const twice = [...places].filter(([, where]) => where.length > 1);
  assert.deepEqual(twice.filter(([name]) => !KNOWN.includes(name)).map(([name, where]) => `${name}: ${where.join(', ')}`), []);
  assert.deepEqual(twice.map(([name]) => name).filter((name) => KNOWN.includes(name)), KNOWN, 'an exception that is gone leaves the list');
});
