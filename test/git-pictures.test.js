const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const git = require('../git');
const { createGitGraphService } = require('../git-graph-service');
const { gitIn, initRepo, commitAll } = require('../test-support/git-repo');
const { gitIsPicture, gitPictureBytes, readGitPictures } = require('../public/git-pictures');

// A changed picture, before and after, as the Changes view and the History view get it.

// Not a picture that can be drawn, but bytes that are not text: read as text they would come out as others.
const bytes = (n) => Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff, 0xfe, n]);
const seen = (side) => side && (side.error || [side.mimeType, side.bytes, Buffer.from(side.base64, 'base64').at(-1)]);
const both = ({ before, after }) => [seen(before), seen(after)];

function repoIn(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pictures-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const repo = initRepo(path.join(dir, 'repo'));
  return { repo, put: (name, content) => { fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true }); fs.writeFileSync(path.join(repo, name), content); } };
}

test('on disk: changed, new, deleted, renamed, from a subfolder, and byte for byte', async (t) => {
  const { repo, put } = repoIn(t);
  put('a.png', bytes(1)); put('gone.gif', bytes(2)); put('docs/ä b.jpg', bytes(3)); put('big.webp', bytes(4));
  commitAll(repo, 'one');
  put('a.png', bytes(5)); put('new.ico', bytes(6)); fs.rmSync(path.join(repo, 'gone.gif'));
  gitIn(repo, 'mv', 'big.webp', 'small.webp');
  assert.deepEqual(both(await git.filePictures(repo, 'a.png')), [['image/png', 12, 1], ['image/png', 12, 5]]);
  assert.deepEqual(both(await git.filePictures(repo, 'new.ico')), [null, ['image/x-icon', 12, 6]]);
  assert.deepEqual(both(await git.filePictures(repo, 'gone.gif')), [['image/gif', 12, 2], null]);
  assert.deepEqual(both(await git.filePictures(repo, 'small.webp', 'big.webp')), [['image/webp', 12, 4], ['image/webp', 12, 4]]);
  assert.deepEqual(both(await git.filePictures(path.join(repo, 'docs'), path.join(repo, 'docs/ä b.jpg'))), [['image/jpeg', 12, 3], ['image/jpeg', 12, 3]]);
});

test('before the first commit there is only the new one', async (t) => {
  const { repo, put } = repoIn(t);
  put('a.png', bytes(1));
  assert.deepEqual(both(await git.filePictures(repo, 'a.png')), [null, ['image/png', 12, 1]]);
});

test('too large, in Git LFS, a link, an ignored file, no picture, outside: said or refused, never read', async (t) => {
  const { repo, put } = repoIn(t);
  put('lfs.png', 'version https://git-lfs.github.com/spec/v1\noid sha256:' + 'a'.repeat(64) + '\nsize 12345\n');
  put('large.png', bytes(1));
  put('.gitignore', 'secret.png\n');
  put('secret.png', bytes(9));
  fs.writeFileSync(path.join(repo, '..', 'outside.png'), bytes(9));
  if (process.platform !== 'win32') fs.symlinkSync('../outside.png', path.join(repo, 'link.png'));
  commitAll(repo, 'one');
  put('lfs.png', bytes(2));
  fs.truncateSync(path.join(repo, 'large.png'), 33 * 1024 * 1024);
  assert.deepEqual(both(await git.filePictures(repo, 'lfs.png')), ['Kept in Git LFS, which is not read here.', ['image/png', 12, 2]]);
  assert.deepEqual(both(await git.filePictures(repo, 'large.png')), [['image/png', 12, 1], 'Too large to be shown here.']);
  assert.deepEqual(both(await git.filePictures(repo, 'secret.png')), [null, null]);
  if (process.platform !== 'win32') {
    const [before, after] = both(await git.filePictures(repo, 'link.png'));
    assert.equal(before, 'A link to another file.');
    assert.match(after, /outside/);
  }
  await assert.rejects(git.filePictures(repo, '.gitignore'), /not a picture/);
  await assert.rejects(git.filePictures(repo, '../outside.png'), /outside/);
});

test('a picture over the limit in the repository is not read', async () => {
  const { picturesOf } = require('../git-pictures');
  const asked = [];
  const read = async (args) => { asked.push(args[0]); return { stdout: args[0] === 'ls-tree' ? `100644 blob ${'a'.repeat(40)} ${33 * 1024 * 1024}\ta.png\0` : '' }; };
  const { before } = await picturesOf(read, '/r', { from: 'h', to: 'h2', name: 'a.png' });
  assert.deepEqual([before.error, asked.includes('cat-file')], ['Too large to be shown here.', false]);
});

test('in the history: between two commits, the first commit, against the disk, and a new file of a stash', async (t) => {
  const { repo, put } = repoIn(t);
  const service = createGitGraphService();
  put('a.png', bytes(1));
  const one = commitAll(repo, 'one');
  put('a.png', bytes(2));
  const two = commitAll(repo, 'two');
  put('a.png', bytes(3)); put('new.png', bytes(4));
  assert.deepEqual(both(await service.filePictures(repo, { from: one, to: two, path: 'a.png' })), [['image/png', 12, 1], ['image/png', 12, 2]]);
  assert.deepEqual(both(await service.filePictures(repo, { from: null, to: one, path: 'a.png' })), [null, ['image/png', 12, 1]]);
  assert.deepEqual(both(await service.filePictures(repo, { from: two, to: null, path: 'a.png' })), [['image/png', 12, 2], ['image/png', 12, 3]]);
  gitIn(repo, 'stash', 'push', '-q', '-u');
  const stash = gitIn(repo, 'rev-parse', 'stash@{0}');
  assert.deepEqual(both(await service.filePictures(repo, { from: two, to: stash, path: 'new.png' })), [null, ['image/png', 12, 4]]);
  await assert.rejects(service.filePictures(repo, { from: '--output=x', to: two, path: 'a.png' }), /not a commit hash/);
});

// --- The page ---

test('which files, and their sizes in words', () => {
  for (const name of ['a.png', 'b/C.JPEG', 'x.svg', 'x.ico']) assert.ok(gitIsPicture(name), name);
  for (const name of ['a.png.txt', 'png', 'a.pdf', 'a.pngx']) assert.ok(!gitIsPicture(name), name);
  assert.deepEqual([12, 1536, 20480, 3 * 1048576].map(gitPictureBytes), ['12 bytes', '1.5 KB', '20 KB', '3.0 MB']);
});

test('the page asks for pictures only, and a failure is said', async () => {
  let asked = 0;
  assert.equal(await readGitPictures('a.txt', () => asked++), null);
  assert.equal(asked, 0);
  assert.match((await readGitPictures('a.png', async () => ({ ok: false, error: 'no' }))).error, /could not be read: no$/);
  assert.match((await readGitPictures('a.png', async () => { throw new Error('gone'); })).error, /gone$/);
});

test('side by side with names and sizes, one alone for a new or deleted one, and texts are only text', () => {
  const make = (tag) => ({
    tag, children: [], listeners: {}, className: '', textContent: '',
    append(...kids) { this.children.push(...kids); }, addEventListener(name, fn) { this.listeners[name] = fn; },
    replaceWith(other) { this.replaced = other; },
  });
  const context = vm.createContext({ document: { createElement: make } });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'git-pictures.js'), 'utf8'), context);
  const side = { mimeType: 'image/png', bytes: 2048, base64: 'AAAA' };
  const el = context.gitPicturesEl('<b>.png', { before: side, after: { error: '<i>no</i>' } });
  const [before, after] = el.children;
  const [caption, img] = before.children;
  assert.deepEqual([caption.children[0].textContent, caption.children[2].textContent], ['Before', '2.0 KB']);
  assert.deepEqual([img.src, img.alt], ['data:image/png;base64,AAAA', 'Before: <b>.png']);
  Object.assign(img, { naturalWidth: 30, naturalHeight: 20 });
  img.listeners.load();
  assert.equal(caption.children[2].textContent, '30 × 20 px, 2.0 KB');
  img.listeners.error();
  assert.match(img.replaced.textContent, /cannot be shown/);
  assert.equal(after.children[1].textContent, '<i>no</i>');
  const names = (answer) => Array.from(context.gitPicturesEl('a.png', answer).children, (f) => f.children[0].children[0].textContent);
  assert.deepEqual([names({ before: null, after: side }), names({ before: side, after: null })], [['New'], ['Deleted']]);
  assert.equal(context.gitPicturesEl('a.png', { before: null, after: null }), null);
  assert.equal(context.gitPicturesEl('a.txt', null), null);
});
