'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { bundlesOf, buildStaleBundles } = require('../page-bundles');

const APP_DIR = path.join(__dirname, '..');
const scripts = { start: 'npm run bundle:a && electron .', 'bundle:a': 'esbuild public/a-setup.js --bundle --outfile=public/a.js --minify', 'bundle:none': 'node x.js' };

function withRoot(body) {
  return () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-bundles-'));
    const at = (name, seconds) => { const file = path.join(root, 'public', name); fs.writeFileSync(file, name); fs.utimesSync(file, seconds, seconds); };
    fs.mkdirSync(path.join(root, 'public'));
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts }));
    const said = [];
    const log = { info: (...a) => said.push(['info', a.join(' ')]), error: (...a) => said.push(['error', a.join(' ')]) };
    try { body({ root, at, log, said }); } finally { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
  };
}

test('page bundles: the commands of package.json are found, and the pages load what they make', () => {
  assert.deepEqual(bundlesOf(scripts), [{ outfile: 'public/a.js', args: ['public/a-setup.js', '--bundle', '--outfile=public/a.js', '--minify'] }]);
  const own = bundlesOf(require('../package.json').scripts);
  assert.ok(own.some(({ outfile }) => outfile === 'public/codemirror-bundle.js'));
  for (const { args } of own) assert.match(args[0], /^public\/[\w-]+-setup\.js$/, 'its age is looked at');
});

test('page bundles: one is built when it is missing or older than any source, and then not again', withRoot(({ root, at, log }) => {
  const calls = [];
  const build = (args) => { calls.push(args[0]); fs.writeFileSync(path.join(root, 'public', 'a.js'), 'built'); };
  const run = () => buildStaleBundles({ root, log, build });
  at('a-setup.js', 1000); at('b-setup.js', 1000);
  assert.deepEqual(run(), ['public/a.js']);
  assert.deepEqual(run(), []);
  at('a.js', 2000);
  assert.deepEqual(run(), []);
  at('b-setup.js', 3000); // a file it imports
  assert.deepEqual(run(), ['public/a.js']);
  // esbuild leaves a file alone that would be the same
  at('a.js', 2000);
  const same = () => buildStaleBundles({ root, log, build: () => calls.push('same') });
  assert.deepEqual(same(), ['public/a.js']);
  assert.deepEqual(same(), []);
  assert.equal(calls.length, 3);
}));

test('page bundles: a build that fails is in the log and does not stop the start', withRoot(({ root, at, log, said }) => {
  at('a-setup.js', 1000);
  assert.deepEqual(buildStaleBundles({ root, log, build: () => { throw Object.assign(new Error('x'), { stderr: Buffer.from('no such module') }); } }), []);
  assert.equal(said[0][0], 'error');
  assert.match(said[0][1], /npm ci.*no such module/);
  fs.rmSync(path.join(root, 'package.json'));
  assert.deepEqual(buildStaleBundles({ root, log }), []);
}));

test('page bundles: the real command builds the real bundle', () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-bundle-'));
  const file = path.join(out, 'made.js');
  const root = path.join(out, 'app');
  try {
    fs.mkdirSync(path.join(root, 'public'), { recursive: true });
    fs.symlinkSync(path.join(APP_DIR, 'node_modules'), path.join(root, 'node_modules'), 'junction');
    fs.writeFileSync(path.join(root, 'public', 'a-setup.js'), 'window.made = 1;');
    fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ scripts: { 'bundle:a': 'esbuild public/a-setup.js --bundle --outfile=../made.js' } }));
    const errors = [];
    assert.deepEqual(buildStaleBundles({ root, log: { info() {}, error: (...a) => errors.push(a.join(' ')) } }), ['../made.js'], errors.join());
    assert.match(fs.readFileSync(file, 'utf8'), /made = 1/);
  } finally { fs.rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
});

test('page bundles: main.js looks before it makes the first window', () => {
  const main = fs.readFileSync(path.join(APP_DIR, 'main.js'), 'utf8');
  const at = main.indexOf("if (!app.isPackaged) require('./page-bundles').buildStaleBundles(");
  assert.ok(at > 0 && at < main.indexOf('const firstWindow = createWindow('));
});
