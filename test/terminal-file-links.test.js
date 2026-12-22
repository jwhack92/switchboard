'use strict';
// terminal-file-links.js: what a printed file reference is read as, and which
// files on disk it may name.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const {
  splitFileLocation, parseTerminalFileReference, parseRelativeReference,
  resolveFileReferences, resolveTerminalFiles, needsFolders,
} = require('../terminal-file-links');

const win32 = { platform: 'win32' };
const posix = { platform: 'linux' };

const outer = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-links-'));
test.after(() => fs.rmSync(outer, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

function tree(name, files) {
  const root = path.join(outer, name);
  fs.mkdirSync(root, { recursive: true });
  for (const file of files) {
    const full = path.join(root, file);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, 'x');
  }
  return root;
}

const one = async (reference, options) => (await resolveFileReferences([reference], options))[0];

// A disk that is only a list of file paths, so a case can be run for either
// platform on any machine.
function fakeDisk(files, { hang = () => false } = {}) {
  const calls = [];
  const set = new Set(files);
  return {
    calls,
    stat(file) {
      calls.push(file);
      if (hang(file)) return new Promise(() => {});
      if (set.has(file)) return Promise.resolve({ isFile: () => true });
      return Promise.reject(Object.assign(new Error('ENOENT'), { code: 'ENOENT' }));
    },
    realpath: (file) => Promise.resolve(file),
  };
}

test('splitFileLocation reads lines, columns and ranges', () => {
  assert.deepEqual(splitFileLocation('a.js'), { path: 'a.js' });
  assert.deepEqual(splitFileLocation('a.js:12'), { path: 'a.js', line: 12, column: 1 });
  assert.deepEqual(splitFileLocation('a.js:12:3'), { path: 'a.js', line: 12, column: 3 });
  assert.deepEqual(splitFileLocation('a.js:300-320'), { path: 'a.js', line: 300, column: 1, endLine: 320 });
  assert.deepEqual(splitFileLocation('a.js:300:5-320:9'), { path: 'a.js', line: 300, column: 5, endLine: 320 });
  assert.deepEqual(splitFileLocation('a.js#L10-L20'), { path: 'a.js', line: 10, column: 1, endLine: 20 });
  assert.deepEqual(splitFileLocation('a.js#L10C2-L20C4'), { path: 'a.js', line: 10, column: 2, endLine: 20 });
  assert.deepEqual(splitFileLocation('a.js:20-10'), { path: 'a.js', line: 20, column: 1 }, 'an end below the start is dropped');
  assert.deepEqual(splitFileLocation('a.js:0'), { path: 'a.js:0' });
});

test('the absolute route keeps its rules and passes endLine on', () => {
  assert.deepEqual(parseTerminalFileReference('C:\\work\\a.js:3-9', win32), [
    { filePath: 'C:\\work\\a.js:3-9' },
    { filePath: 'C:\\work\\a.js', line: 3, column: 1, endLine: 9 },
  ]);
  assert.deepEqual(parseTerminalFileReference('file:///work/app/a.js#L3-L9', posix), [
    { filePath: '/work/app/a.js', line: 3, column: 1, endLine: 9 },
  ]);
  assert.deepEqual(parseTerminalFileReference('src/a.js', posix), []);
  assert.deepEqual(parseTerminalFileReference('\\\\srv\\s\\a.js', win32), []);
});

test('parseRelativeReference gives each shape its form, kind and location', () => {
  for (const platform of [win32, posix]) {
    assert.deepEqual(parseRelativeReference('src/app.js:42', platform).at(-1), { relative: 'src/app.js', kind: 'path', line: 42, column: 1 });
    assert.deepEqual(parseRelativeReference('./docs/x.md', platform), [{ relative: './docs/x.md', kind: 'explicit' }]);
    assert.deepEqual(parseRelativeReference('public/file-panel.js:300-320', platform).at(-1),
      { relative: 'public/file-panel.js', kind: 'path', line: 300, column: 1, endLine: 320 });
    assert.deepEqual(parseRelativeReference('main.js', platform), [{ relative: 'main.js', kind: 'name' }]);
    assert.deepEqual(parseRelativeReference('../x.js', platform), [{ relative: '../x.js', kind: 'explicit' }]);
    assert.deepEqual(parseRelativeReference('a/src/x.js', platform), [
      { relative: 'a/src/x.js', kind: 'path' }, { relative: 'src/x.js', kind: 'path' },
    ]);
    assert.deepEqual(parseRelativeReference('@src/a.js', platform), [
      { relative: '@src/a.js', kind: 'path' }, { relative: 'src/a.js', kind: 'path' },
    ]);
    assert.deepEqual(parseRelativeReference('b/a.js', platform).at(-1), { relative: 'a.js', kind: 'name' });
  }
  assert.deepEqual(parseRelativeReference('..\\lib\\a.js', win32), [{ relative: '..\\lib\\a.js', kind: 'explicit' }]);
  // As a name first: elsewhere a file can have a backslash in it.
  assert.deepEqual(parseRelativeReference('..\\lib\\a.js', posix), [
    { relative: '..\\lib\\a.js', kind: 'name' }, { relative: '../lib/a.js', kind: 'explicit' },
  ]);
});

test('the whole text is tried as a name before its location is split off', () => {
  assert.deepEqual(parseRelativeReference('notes#L10', win32), [
    { relative: 'notes#L10', kind: 'name' }, { relative: 'notes', kind: 'name', line: 10, column: 1 },
  ]);
  // On win32 a colon would name an NTFS stream, so only the split form is left.
  assert.deepEqual(parseRelativeReference('a.js:12', win32), [{ relative: 'a.js', kind: 'name', line: 12, column: 1 }]);
  assert.deepEqual(parseRelativeReference('a.js:12', posix), [
    { relative: 'a.js:12', kind: 'name' }, { relative: 'a.js', kind: 'name', line: 12, column: 1 },
  ]);
});

test('parseRelativeReference refuses what is not a relative file', () => {
  const both = [
    'C:x.js', '\\\\srv\\s\\x.js', '//srv/x.js', '/work/x.js', '-x.js', '~/x.js', '~x.js',
    'javascript:alert(1)', 'https://h/x.js', 'https://h/x.js:12', 'file:///x.js', 'src/**/*.js', 'a?.js',
    'a|b.js', 'a<b.js', '"a.js"', 'a\0.js', 'a\n.js', 'x'.repeat(1022) + '.js', '',
  ];
  for (const platform of [win32, posix]) {
    for (const reference of both) assert.deepEqual(parseRelativeReference(reference, platform), [], JSON.stringify(reference));
    for (const value of [null, undefined, 3, {}]) assert.deepEqual(parseRelativeReference(value, platform), []);
  }
  assert.deepEqual(parseRelativeReference('a.txt:stream', win32), []);
  assert.deepEqual(parseRelativeReference('dir/a.txt:stream:12', win32), []);
  assert.deepEqual(parseRelativeReference('\\x.js', win32), []);
  assert.deepEqual(parseRelativeReference('C:\\x.js', win32), []);
  // A form that would be rooted or a flag once its prefix is stripped is left out.
  for (const literal of ['a/\\\\srv/x.js', '@/etc/x', '@-x.js']) {
    assert.deepEqual(parseRelativeReference(literal, win32).map(form => form.relative), [literal]);
  }
  assert.equal(parseRelativeReference('x'.repeat(1021) + '.js', posix).length, 1, '1,024 characters are allowed');
});

test('a/src/x.js opens the real a/src/x.js when it exists, else src/x.js', async () => {
  const both = tree('t3a', ['a/src/x.js', 'src/x.js']);
  const only = tree('t3b', ['src/x.js']);
  assert.deepEqual(await one('a/src/x.js', { bases: [both] }), { filePath: path.join(both, 'a', 'src', 'x.js') });
  assert.deepEqual(await one('a/src/x.js:7', { bases: [only] }), { filePath: path.join(only, 'src', 'x.js'), line: 7, column: 1 });
});

test('one match in the second folder opens it', async () => {
  const empty = tree('t4a', []);
  const second = tree('t4b', ['main.js']);
  assert.deepEqual(await one('main.js', { bases: [empty, second] }), { filePath: path.join(second, 'main.js') });
});

test('the same relative path in two folders gives two choices in folder order', async () => {
  const first = tree('t4c', ['lib/x.js']);
  const second = tree('t4d', ['lib/x.js']);
  const answer = await one('lib/x.js:4-6', { bases: [{ path: first, label: 'Current folder' }, second] });
  assert.deepEqual(answer, { choices: [
    { filePath: path.join(first, 'lib', 'x.js'), label: 'Current folder', line: 4, column: 1, endLine: 6 },
    { filePath: path.join(second, 'lib', 'x.js'), label: second, line: 4, column: 1, endLine: 6 },
  ] });
});

test('the same file through two spellings of a folder is one target', async () => {
  const real = tree('t4e', ['x.js']);
  const link = path.join(outer, 't4e-link');
  fs.symlinkSync(real, link, 'junction');
  assert.deepEqual(await one('x.js', { bases: [real, link] }), { filePath: path.join(real, 'x.js') });
});

test('on win32, two spellings that differ only in case are one target', async () => {
  const disk = fakeDisk(['C:\\Work\\App\\x.js', 'c:\\work\\app\\x.js']);
  assert.deepEqual(await one('x.js', { platform: 'win32', bases: ['C:\\Work\\App', 'c:\\work\\app'], ...disk }),
    { filePath: 'C:\\Work\\App\\x.js' });
});

test('../x.js resolves against the folder and may leave it', async () => {
  const root = tree('t5', ['x.js', 'sub/y.js']);
  assert.deepEqual(await one('../x.js', { bases: [path.join(root, 'sub')] }), { filePath: path.join(root, 'x.js') });
});

test('a Markdown link means beside the document first', async () => {
  const beside = tree('t6a', ['docs/y.md']);
  const other = tree('t6b', ['docs/y.md', 'only.md']);
  const options = { mode: 'link', fromDir: beside, rootDir: other, bases: [beside, other] };
  assert.deepEqual(await one('docs/y.md', options), { filePath: path.join(beside, 'docs', 'y.md') });
  assert.deepEqual(await one('only.md', options), { filePath: path.join(other, 'only.md') });
  assert.equal((await one('docs/y.md', { ...options, mode: undefined })).choices.length, 2, 'inline code asks');
});

test('a link starting with / means the repository root', async () => {
  const beside = tree('t6c', ['docs/x.md']);
  const root = tree('t6d', ['docs/x.md']);
  assert.deepEqual(await one('/docs/x.md:2', { mode: 'link', fromDir: beside, rootDir: root, bases: [beside, root] }),
    { filePath: path.join(root, 'docs', 'x.md'), line: 2, column: 1 });
  assert.equal(await one('/docs/x.md', { fromDir: beside, rootDir: root, bases: [beside, root] }), null, 'only in a link');
});

test('a match only in guesses comes back as a choice of one', async () => {
  const empty = tree('t7a', []);
  const recent = tree('t7b', ['src/x.js', 'main.js']);
  assert.deepEqual(await one('src/x.js', { bases: [empty], guesses: [{ path: recent, label: 'Recent project' }] }),
    { choices: [{ filePath: path.join(recent, 'src', 'x.js'), label: 'Recent project' }], guessed: true });
  assert.equal(await one('main.js', { bases: [empty], guesses: [recent] }), null, 'a bare name is never guessed');
  const own = tree('t7c', ['src/x.js']);
  assert.deepEqual(await one('src/x.js', { bases: [own], guesses: [recent] }), { filePath: path.join(own, 'src', 'x.js') });
});

test('a stat that never answers: the call returns by the deadline and says the search stopped', async () => {
  const disk = fakeDisk(['/work/b/x.js'], { hang: (file) => file.startsWith('/work/a/') });
  const started = Date.now();
  const answers = await resolveFileReferences(['x.js', 'nothing.js', '/work/a/abs.js'],
    { platform: 'linux', bases: ['/work/a', '/work/b'], deadlineMs: 60, ...disk });
  assert.ok(Date.now() - started < 5000);
  const unfinished = { choices: [], partial: true };
  assert.deepEqual(answers, [{ choices: [{ filePath: '/work/b/x.js', label: '/work/b' }], partial: true }, unfinished, unfinished],
    'nothing found in time is not the same as no such file');
});

test('a realpath that never answers does not hold the call', async () => {
  const disk = fakeDisk(['/work/a/x.js', '/work/b/x.js']);
  disk.realpath = () => new Promise(() => {});
  const answer = await one('x.js', { platform: 'linux', bases: ['/work/a', '/work/b'], deadlineMs: 40, ...disk });
  assert.equal(answer.choices.length, 2);
});

test('no more than 16 stat calls are ever in flight', async () => {
  let active = 0;
  let most = 0;
  const bases = Array.from({ length: 8 }, (_, i) => `/work/f${i}`);
  const references = Array.from({ length: 32 }, (_, i) => `file${i}.js`);
  const stat = () => new Promise((_resolve, reject) => {
    most = Math.max(most, ++active);
    setImmediate(() => { active--; reject(new Error('ENOENT')); });
  });
  const answers = await resolveFileReferences(references, { platform: 'linux', bases, guesses: bases, stat });
  assert.equal(most, 16);
  assert.equal(answers.length, 32);
});

test('nothing is started after the deadline', async () => {
  let calls = 0;
  const stat = () => { calls++; return new Promise(() => {}); };
  const bases = Array.from({ length: 8 }, (_, i) => `/work/f${i}`);
  const references = Array.from({ length: 32 }, (_, i) => `file${i}.js`);
  await resolveFileReferences(references, { platform: 'linux', bases, stat, deadlineMs: 30 });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(calls, 16);
});

test('at most 20 choices, and more counts the rest', async () => {
  const bases = Array.from({ length: 23 }, (_, i) => `/work/f${i}`);
  const disk = fakeDisk(bases.map(base => `${base}/x.js`));
  const answer = await one('x.js', { platform: 'linux', bases, ...disk });
  assert.equal(answer.choices.length, 20);
  assert.equal(answer.more, 3);
});

test('a folder is found, a missing file and the root of a disk are not', async () => {
  const root = tree('folders', ['src/lib/a.js', '.github/x.yml']);
  const bases = [root];
  const folder = (relative) => ({ filePath: path.join(root, relative), directory: true });
  for (const reference of ['src/', './src', 'src/lib', 'src/lib/', '@src/lib', '.github']) {
    assert.deepEqual(await one(reference, { bases }), folder(path.join('.', reference.replace(/^@/, '').replace(/\/$/, ''))), reference);
  }
  assert.deepEqual(await one(root), { filePath: root, directory: true }, 'absolute');
  assert.deepEqual(await one('../src/lib', { mode: 'link', fromDir: path.join(root, 'src') }), folder('src/lib'));
  assert.equal(await one('src/none/', { bases }), null);
  assert.equal(await one(path.parse(root).root), null);
  // A socket or a device is neither.
  assert.equal(await one('/dev/x', { ...posix, stat: async () => ({ isFile: () => false, isDirectory: () => false }) }), null);
});

test('a file wins over a folder of the same name', async () => {
  const [a, b] = [tree('same-a', ['lib/x.js/deep.txt']), tree('same-b', ['lib/x.js'])];
  assert.deepEqual(await one('lib/x.js', { bases: [a, b] }), { filePath: path.join(b, 'lib/x.js') });
  assert.equal((await one('lib/x.js', { bases: [a] })).directory, true);
});

test('what only another worktree has is asked about, and only then', async () => {
  const here = tree('wt-here', ['src/both.js']);
  const [side, old, oldest] = ['side', 'old', 'oldest'].map(name => tree(`wt-${name}`, ['src/both.js', `src/${name}.js`, 'top.js']));
  const asked = [];
  const names = { lookup: async (roots, name) => {
    asked.push(roots);
    const matches = roots.filter(root => fs.existsSync(path.join(root, 'src', name))).map(root => ({ root, relative: `src/${name}` }));
    return { matches, total: matches.length, partial: false };
  } };
  const options = { bases: [here], names, indexRoots: [here], worktrees: [side, old, oldest].map(folder => ({ path: folder, label: path.basename(folder) })) };
  assert.deepEqual(await one('src/both.js', options), { filePath: path.join(here, 'src/both.js') });
  assert.deepEqual(await one('src/oldest.js:3', options),
    { choices: [{ filePath: path.join(oldest, 'src/oldest.js'), label: 'wt-oldest', line: 3, column: 1 }], worktrees: true });
  assert.equal((await one('top.js', options)).choices.length, 3);
  asked.length = 0;
  assert.deepEqual((await one('side.js', options)).choices.map(choice => choice.label), ['wt-side']);
  assert.deepEqual(asked, [[here], [side, old]], 'the index has room for two more trees');
  assert.equal(await one('nowhere.js', options), null);
  assert.equal(await one('src/', { ...options, bases: [] }), null, 'every worktree has the same folders');
});

test('a folder that is not local and absolute is dropped before any stat', async () => {
  const disk = fakeDisk([]);
  const bad = ['\\\\srv\\share', '//srv/share', '\\\\?\\C:\\work', 'relative\\dir', '\\rooted', 'C:drive-relative', 7, null, { label: 'no path' }];
  await resolveFileReferences(['x.js', '/docs/x.md', 'a/b.js'],
    { platform: 'win32', bases: bad, guesses: bad, fromDir: bad[0], rootDir: bad[1], mode: 'link', ...disk });
  assert.deepEqual(disk.calls, []);
});

test('bad input answers nothing', async () => {
  assert.deepEqual(await resolveFileReferences('x.js'), []);
  assert.deepEqual(await resolveFileReferences(Array(33).fill('x.js')), []);
  assert.deepEqual(await resolveFileReferences([null, 5]), [null, null]);
  const root = tree('t-bad', ['x.js']);
  assert.deepEqual(await one('x.js', { bases: root }), null, 'bases that are not a list are ignored');
});

test('resolveTerminalFiles stays, and without folders only absolute paths resolve', async () => {
  const root = tree('t-abs', ['x.js']);
  assert.equal(resolveTerminalFiles, resolveFileReferences);
  assert.deepEqual(await resolveTerminalFiles([path.join(root, 'x.js') + ':3', 'x.js']),
    [{ filePath: path.join(root, 'x.js'), line: 3, column: 1 }, null]);
});

test('the resolver and the folder lookup run nothing and mark nothing savable', () => {
  for (const file of ['terminal-file-links.js', 'session-folders.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    for (const banned of ['child_process', 'shell.', '.surface(']) assert.ok(!source.includes(banned), `${file}: ${banned}`);
  }
});

test('folders that could not all be looked up make a match uncertain, except an absolute path and one beside the document', async () => {
  const disk = fakeDisk(['/work/a/x.js', '/work/docs/y.md']);
  const options = { platform: 'linux', bases: ['/work/a'], incomplete: true, ...disk };
  assert.deepEqual(await one('x.js', options), { choices: [{ filePath: '/work/a/x.js', label: '/work/a' }], partial: true });
  assert.deepEqual(await one('nope.js', options), { choices: [], partial: true });
  assert.deepEqual(await one('/work/a/x.js', options), { filePath: '/work/a/x.js' });
  assert.deepEqual(await one('y.md', { ...options, fromDir: '/work/docs', mode: 'link' }), { filePath: '/work/docs/y.md' });
});

test('only a relative reference, or a link, needs the session folders', () => {
  assert.equal(needsFolders(['C:\\w\\a.js:3', '~/x.md'], undefined, { ...win32, home: 'C:\\Users\\x' }), false);
  assert.equal(needsFolders(['C:\\w\\a.js', 'a.js'], {}, win32), true);
  assert.equal(needsFolders(['/docs/x.md'], { mode: 'link' }, posix), true, 'a link means the repository root');
  assert.equal(needsFolders('x.js', {}, posix), false, 'not a list');
});

test('a file on a drive that does not answer may be there: the answer does not say that there is none', async () => {
  const stat = async () => { throw Object.assign(new Error('Drive N: cannot be reached.'), { code: 'NOT_REACHABLE' }); };
  assert.deepEqual(await resolveFileReferences(['N:\\work\\a.js'], { platform: 'win32', stat }), [{ choices: [], partial: true }]);
});

test('a path that begins with the name of the project is read in it, one beside the project is asked about', async () => {
  const harbor = tree('beside/harbor', ['src/a.js', 'src/harbor/x.js']);
  const pier = tree('beside/pier', ['src/b.js']);
  const bases = [{ path: harbor, label: 'Current folder' }];
  assert.deepEqual(await one('harbor/src/a.js:3', { bases }), { filePath: path.join(harbor, 'src', 'a.js'), line: 3, column: 1 });
  const asked = await one('pier/src/b.js', { bases });
  assert.equal(asked.beside, true);
  assert.deepEqual(asked.choices.map(choice => choice.filePath), [path.join(pier, 'src', 'b.js')]);
  assert.equal(await one('pier/src', { bases }), null, 'two words with a slash are no file');
  assert.equal(await one('pier/src/gone.js', { bases }), null);
});

test('nothing is looked for beside a project at the top of a disk', async () => {
  const disk = fakeDisk(['C:\\Windows\\win.ini']);
  assert.equal(await one('Windows/win.ini', { bases: ['C:\\work'], ...win32, ...disk }), null);
});

test('a path as Git Bash prints it is a link on Windows, and only there', () => {
  const at = (reference, platform) => parseTerminalFileReference(reference, { platform }).map(({ filePath, line }) => [filePath, line]);
  assert.deepEqual(at('/c/Users/me/a.js', 'win32'), [['c:\\Users\\me\\a.js', undefined]]);
  assert.deepEqual(at('/D/work/a.js:12', 'win32').at(-1), ['D:\\work\\a.js', 12]);
  assert.deepEqual(at('/usr/bin/a.js', 'win32'), []);
  assert.deepEqual(at('//c/share/a.js', 'win32'), []);
  assert.deepEqual(at('/c/Users/me/a.js', 'linux'), [['/c/Users/me/a.js', undefined]]);
});
