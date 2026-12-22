// The store Git LFS gets while the app only looks (git-lfs-store.js). That
// Git LFS itself uses it is tested in git-filters.test.js.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { withOwnStore } = require('../git-lfs-store');

const storeIn = (args) => args[1].replace(/^lfs\.storage=/, '');

test('a command that reads the files on disk gets a store that goes with it, also when it fails', async () => {
  const seen = [];
  const run = async (args) => {
    const store = storeIn(args);
    assert.equal(fs.statSync(store).isDirectory(), true);
    fs.mkdirSync(path.join(store, 'objects'));
    fs.writeFileSync(path.join(store, 'objects', 'a'), 'x');
    seen.push(store);
    assert.deepEqual([args[0], ...args.slice(2)], ['-c', '-c', 'filter.z.clean=diff', 'status', '-z']);
    if (seen.length === 1) return 'answer';
    throw new Error('no');
  };
  const args = ['-c', 'filter.z.clean=diff', 'status', '-z'];
  assert.equal(await withOwnStore(args, run), 'answer');
  await assert.rejects(withOwnStore(args, run), /^Error: no$/);
  assert.notEqual(seen[0], seen[1]);
  assert.deepEqual(seen.map(store => fs.existsSync(store)), [false, false]);
});

test('any other command runs as it is', async () => {
  for (const args of [['log', 'status'], ['-c', 'x.y=status', 'config', 'diff'], ['--git-dir=NUL', 'config', '-z']]) {
    assert.equal(await withOwnStore(args, async all => all), args);
  }
});

test('without a temp folder the command still runs, and has no store it could write to', async (t) => {
  for (const name of ['TEMP', 'TMP', 'TMPDIR']) {
    const before = process.env[name];
    process.env[name] = path.join(__dirname, 'no-such-folder');
    t.after(() => { if (before === undefined) delete process.env[name]; else process.env[name] = before; });
  }
  assert.equal(os.tmpdir(), path.join(__dirname, 'no-such-folder'));
  const store = storeIn(await withOwnStore(['diff'], async all => all));
  assert.throws(() => fs.mkdirSync(store, { recursive: true }));
});
