const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const { findFiles, codesignFile, installElectron } = require('../scripts/postinstall');

const SPECIAL_NAMES = ['some file.node', 'some"file.node', 'native\\addon.node'];

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'postinstall-test-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

for (const name of SPECIAL_NAMES) {
  test(`findFiles returns the exact, unmangled path for filename: ${name}`, {
    // Quotes are invalid and backslashes are path separators on Windows.
    skip: process.platform === 'win32' && /["\\]/.test(name),
  }, () => {
    withTempDir(dir => {
      const expected = path.join(dir, name);
      fs.writeFileSync(expected, '');
      const results = findFiles(dir, '.node');
      assert.deepEqual(results, [expected]);
      // The regressed behavior stripped \\ and / from the name, breaking the path.
      assert.ok(fs.existsSync(results[0]));
    });
  });
}

test('findFiles descends into directories whose name contains a backslash', {
  skip: process.platform === 'win32',
}, () => {
  withTempDir(dir => {
    const subdir = path.join(dir, 'sub\\dir');
    fs.mkdirSync(subdir);
    const expected = path.join(subdir, 'addon.node');
    fs.writeFileSync(expected, '');
    const results = findFiles(dir, '.node');
    assert.deepEqual(results, [expected]);
  });
});

for (const name of SPECIAL_NAMES) {
  test(`codesignFile passes filename unchanged to the signer for: ${name}`, () => {
    // A stubbed signer only needs a path string, not a real filesystem entry.
    const file = path.join(os.tmpdir(), name);
    const calls = [];
    const stubSign = (...args) => calls.push(args);
    codesignFile(file, stubSign);
    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], [
      'codesign',
      ['--sign', '-', '--force', file],
      { stdio: 'ignore' },
    ]);
  });
}

// Electron 42 dropped its own postinstall download: the binary now arrives at
// the first require('electron'). node --test runs files in parallel, so on a
// clean install several of them downloaded into one dist folder at once, and
// scripts/launcher.cs starts dist\electron.exe without asking the package.
test('installElectron runs the electron package\'s own installer with this Node', () => {
  withTempDir(root => {
    const installer = path.join(root, 'node_modules', 'electron', 'install.js');
    fs.mkdirSync(path.dirname(installer), { recursive: true });
    fs.writeFileSync(installer, '');
    const calls = [];
    assert.equal(installElectron(root, (...args) => calls.push(args)), true);
    assert.deepEqual(calls, [[process.execPath, [installer], { stdio: 'inherit' }]]);
  });
});

test('installElectron does nothing where electron is not installed (npm ci --omit=dev)', () => {
  withTempDir(root => {
    assert.equal(installElectron(root, () => assert.fail('nothing to run')), false);
  });
});

test('installElectron lets a failed download fail the install', () => {
  withTempDir(root => {
    const installer = path.join(root, 'node_modules', 'electron', 'install.js');
    fs.mkdirSync(path.dirname(installer), { recursive: true });
    fs.writeFileSync(installer, '');
    assert.throws(() => installElectron(root, () => { throw new Error('no network'); }), /no network/);
  });
});

// better-sqlite3 13 has a binding.gyp, no install script and "gypfile": false.
// The lockfile does not carry gypfile, so npm ci would compile the package
// although it ships prebuilds, and fails where there is no C++ toolchain.
test('npm is told not to compile better-sqlite3, which ships prebuilds', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.allowScripts?.['better-sqlite3'], false);
});

// The call itself, not only the function: postinstall.js run as npm runs it, in
// a folder with a stand-in for electron's installer. PATH is empty, so the
// electron-builder step finds no npx; its failure is reported and survived.
test('postinstall.js, run as a script, runs the electron installer', () => {
  withTempDir(root => {
    const script = path.join(root, 'scripts', 'postinstall.js');
    const installer = path.join(root, 'node_modules', 'electron', 'install.js');
    fs.mkdirSync(path.dirname(script), { recursive: true });
    fs.mkdirSync(path.dirname(installer), { recursive: true });
    fs.copyFileSync(path.join(__dirname, '..', 'scripts', 'postinstall.js'), script);
    fs.writeFileSync(installer, "require('fs').writeFileSync(require('path').join(__dirname, 'ran'), '')");
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.toLowerCase() === 'path') env[key] = '';
    execFileSync(process.execPath, [script], { cwd: root, env, stdio: 'ignore' });
    assert.ok(fs.existsSync(path.join(path.dirname(installer), 'ran')));
  });
});
