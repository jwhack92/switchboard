'use strict';
// Which files the Memory tab takes from a knowledge folder and from the handoffs (knowledge-scan.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { walkFolder, chainEnds, inChains, createHandoffScan } = require('../knowledge-scan');

function folder(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-kb-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const write = (rel, text = 'x', time) => {
    const file = path.join(root, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    if (time) fs.utimesSync(file, time, time);
    return file;
  };
  return { root, write };
}
const names = (files) => files.map((f) => f.rel);

test('a folder: every level, .md only, no folder that starts with . or _', async (t) => {
  const { root, write } = folder(t);
  for (const rel of ['b.md', 'A.MD', 'x.txt', 'sub/c.md', 'sub/deep/d.md', '.git/e.md', '_drafts/f.md', 'sub/_x/g.md', '_top.md', 'dir.md/h.md']) write(rel);
  const found = await walkFolder(root);
  assert.equal(found.state, 'ok');
  assert.deepEqual(names(found.files), ['A.MD', '_top.md', 'b.md', 'dir.md/h.md', 'sub/c.md', 'sub/deep/d.md']);
  assert.equal(found.files[0].path, path.join(root, 'A.MD'));
  assert.deepEqual(found.leftOut, { more: false, large: 0, links: 0, unread: 0 });
});

test('a folder: symbolic links are not followed, large files and those over the limit are left out, and it is said', async (t) => {
  const { root, write } = folder(t);
  const other = folder(t);
  other.write('secret.md');
  write('a.md');
  write('big.md', 'x'.repeat(101));
  fs.symlinkSync(other.root, path.join(root, 'linked'), 'junction');
  if (process.platform !== 'win32') fs.symlinkSync(path.join(other.root, 'secret.md'), path.join(root, 'l.md'));
  const found = await walkFolder(root, { maxBytes: 100 });
  assert.deepEqual(names(found.files), ['a.md']);
  assert.deepEqual([found.leftOut.large, found.leftOut.links], [1, process.platform === 'win32' ? 1 : 2]);

  for (let i = 0; i < 8; i++) write(`n${i}.md`);
  const few = await walkFolder(root, { maxFiles: 5 });
  assert.equal(few.files.length, 5);
  assert.equal(few.leftOut.more, true);
  assert.equal((await walkFolder(root, { maxFiles: 10 })).leftOut.more, false, 'exactly the limit is not over it');
});

test('a folder that is missing, or is a file, says so; one inside another is left to itself', async (t) => {
  const { root, write } = folder(t);
  assert.equal((await walkFolder(path.join(root, 'gone'))).state, 'missing');
  const file = write('a.md');
  const notAFolder = await walkFolder(file);
  assert.equal(notAFolder.state, 'failed');
  assert.ok(notAFolder.error);
  write('inner/b.md');
  assert.deepEqual(names((await walkFolder(root, { without: (dir) => dir === path.join(root, 'inner') })).files), ['a.md']);
});

const dir = '/h/.claude/handoffs';
const file = (name, mtimeMs = 1000) => ({ path: `${dir}/${name}.md`, mtimeMs });
const entry = (session, name, consumedBy = null, at = '2026-01-01T00:00:00Z') => ({ session_id: session, path: `${dir}/${name}.md`, written_at: at, consumed_by: consumedBy });
const ends = (files, entries, more = {}) => chainEnds({ dir, files, latest: [{ slug: '-w-app', entries }], platform: 'linux', ...more }).map((h) => path.posix.basename(h.path, '.md'));

test('chains: an entry is an end when nobody took it, or a session that wrote none itself did', () => {
  const files = ['a', 'b', 'c', 'd', 'alone'].map((n) => file(n));
  assert.deepEqual(ends(files, [
    entry('s1', 'a', 's2'), entry('s2', 'b', 's3'), entry('s3', 'c'),   // a → b → c
    entry('s8', 'd', 's9'),                                             // taken, and nothing came after
  ]).sort(), ['alone', 'c', 'd']);
});

test('chains: over several projects, a file written again, and a session that took its own', () => {
  const latest = [{ slug: 'p1', entries: [entry('s1', 'a', 's2')] }, { slug: 'p2', entries: [entry('s2', 'b')] }];
  assert.deepEqual(chainEnds({ dir, files: [file('a'), file('b')], latest, platform: 'linux' }).map((h) => [path.posix.basename(h.path), h.slug]), [['b.md', 'p2']]);
  const again = chainEnds({ dir, files: [file('a')], latest: [{ slug: 'p', entries: [entry('s1', 'a', 's2'), entry('s2', 'x'), entry('s1', 'a', null, '2026-02-01T00:00:00Z')] }], platform: 'linux' });
  assert.deepEqual(again.map((h) => h.when), [Date.parse('2026-02-01T00:00:00Z')]);
  assert.deepEqual(ends([file('a')], [entry('s1', 'a', 's1')]), ['a']);
});

test('chains: newest first by written_at, else by the time of the file; entries without a file count for the chain only', () => {
  const files = [file('old', 5000), file('timed', 1), file('none', Date.parse('2026-01-02T00:00:00Z'))];
  assert.deepEqual(ends(files, [entry('s1', 'timed', null, '2026-01-03T00:00:00Z'), entry('s2', 'old', null, 'not a date'), entry('s3', 'missing')]), ['timed', 'none', 'old']);
  assert.deepEqual(ends([file('old')], [entry('s1', 'old', 's2'), entry('s2', 'missing')]), []);
});

test('chains: damaged entries are skipped, and paths are compared as Windows does there', () => {
  assert.deepEqual(ends([file('a')], [null, 5, 'x', [], {}, { path: 7 }, { path: null, session_id: 's' }, entry('s1', 'a', { odd: 1 })]), ['a']);
  assert.deepEqual(ends([file('a')], { not: 'a list' }), ['a']);
  const win = (p) => chainEnds({
    dir: 'C:\\U\\.claude\\handoffs', platform: 'win32',
    files: [{ path: 'C:\\U\\.claude\\handoffs\\A.md', mtimeMs: 1 }, { path: 'C:\\U\\.claude\\handoffs\\b.md', mtimeMs: 2 }],
    latest: [{ slug: 'x', entries: [{ session_id: 's1', path: p, consumed_by: 's2' }, { session_id: 's2', path: 'C:\\U\\.claude\\handoffs\\b.md' }] }],
  }).map((h) => path.win32.basename(h.path));
  for (const p of ['c:/u/.CLAUDE/handoffs/a.md', 'C:\\U\\.claude\\handoffs\\A.md', '/c/U/.claude/handoffs/A.md']) assert.deepEqual(win(p), ['b.md'], p);
});

test('all handoffs are listed, and those that a later one followed say so', () => {
  const all = inChains({ dir, files: [file('a'), file('b'), file('alone', 500)], latest: [{ slug: '-w-app', entries: [entry('s1', 'a', 's2'), entry('s2', 'b', null, '2026-01-02T00:00:00Z')] }], platform: 'linux' });
  assert.deepEqual(all.map((h) => [path.posix.basename(h.path, '.md'), h.slug, h.followed]), [['b', '-w-app', false], ['a', '-w-app', true], ['alone', '', false]]);
});

test('the handoffs on disk: a damaged list keeps what it said before, a missing folder is empty', async (t) => {
  const { root, write } = folder(t);
  const scan = createHandoffScan({ dir: root });
  write('a.md');
  write('b.md');
  write('notes.txt');
  write('sub/c.md');
  const say = (text) => write('latest/-w-app.json', text);
  const list = async () => (await scan()).files.filter((f) => !f.followed).map((f) => path.basename(f.path)).sort();
  say(JSON.stringify({ entries: [{ session_id: 's1', path: path.join(root, 'a.md'), consumed_by: 's2' }, { session_id: 's2', path: path.join(root, 'b.md') }] }));
  assert.deepEqual(await list(), ['b.md']);
  say('{"entries": [{"sess');
  assert.deepEqual(await list(), ['b.md'], 'it is being written just now');
  assert.deepEqual((await createHandoffScan({ dir: root })()).files.map((f) => f.followed), [false, false], 'never read: every file is a chain of its own');
  fs.rmSync(path.join(root, 'latest'), { recursive: true });
  assert.deepEqual(await list(), ['a.md', 'b.md']);
  assert.deepEqual(await createHandoffScan({ dir: path.join(root, 'gone') })(), { state: 'ok', error: '', real: path.join(root, 'gone'), files: [], older: 0, large: 0 });
});

test('the handoffs on disk: the newest ones only, and how many older ones there are', async (t) => {
  const { root, write } = folder(t);
  for (let i = 0; i < 7; i++) write(`h${i}.md`, 'x', new Date(1e12 + i * 1000));
  const { files, older } = await createHandoffScan({ dir: root, most: 3 })();
  assert.deepEqual(files.map((f) => f.rel), ['h6.md', 'h5.md', 'h4.md']);
  assert.equal(older, 4);
});

test('a folder: installed packages are passed over, and there is a limit of bytes too', async (t) => {
  const { root, write } = folder(t);
  for (const rel of ['a.md', 'b.md', 'node_modules/x/README.md', 'sub/node_modules/y.md', 'sub/c.md']) write(rel, 'x'.repeat(10));
  assert.deepEqual(names((await walkFolder(root)).files), ['a.md', 'b.md', 'sub/c.md']);
  const found = await walkFolder(root, { maxTotal: 25 });
  assert.deepEqual([names(found.files), found.leftOut.more], [['a.md', 'b.md'], true]);
});
