'use strict';
// What links to what between the known notes (link-index.js). No disk: paths are only text here,
// so Windows paths are tested on every system.

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { execFileSync } = require('child_process');
const { createLinkIndex } = require('../link-index');

const HOME = '/h/.claude/projects';
function setup(platform = 'linux', projectsDir = HOME) {
  const index = createLinkIndex({ projectsDir, platform });
  const put = (kind, file, text = '', more = {}) => index.set(kind, file, { text, title: file, where: kind, ...more });
  const to = (file, key) => index.resolve(file, key).map((n) => n.path);
  const back = async (file) => (await index.backlinks(file)).map((n) => n.path).sort();
  return { index, put, to, back };
}

test('[[name]]: the same memory folder first, by frontmatter name or file name, then any project; all that match are kept', () => {
  const { put, to } = setup();
  put('memory', `${HOME}/-w-app/memory/from.md`);
  put('memory', `${HOME}/-w-app/memory/other.md`, '---\nname: Tide Table\n---');
  put('memory', `${HOME}/-w-app/CLAUDE.md`);
  for (const p of ['b', 'c']) put('memory', `${HOME}/-w-${p}/memory/shared.md`);
  put('memory', `${HOME}/-w-c/memory/other.md`);
  const from = `${HOME}/-w-app/memory/from.md`;
  assert.deepEqual(to(from, 'n:tide table'), [`${HOME}/-w-app/memory/other.md`]);
  assert.deepEqual(to(from, 'n:OTHER.md'), [`${HOME}/-w-app/memory/other.md`], 'the one of the same folder hides the other');
  assert.deepEqual(to(from, 'n:shared'), [`${HOME}/-w-b/memory/shared.md`, `${HOME}/-w-c/memory/shared.md`]);
  assert.deepEqual(to(from, 'n:claude'), [`${HOME}/-w-app/CLAUDE.md`]);
  assert.deepEqual(to(from, 'n:nothing'), []);
  assert.deepEqual(to('/not/known.md', 'n:shared'), [], 'a file that is not a note has no links');
});

test('[[name]] reaches the other sources, a plan last, and a folder in the name narrows it', () => {
  const { put, to } = setup();
  put('memory', `${HOME}/-w-app/memory/from.md`);
  put('kb', '/kb/one/topic.md', '', { group: '/kb' });
  put('kb', '/kb/two/topic.md', '', { group: '/kb' });
  put('kb', '/kb/two/near.md', '', { group: '/kb' });
  put('plan', '/h/.claude/plans/topic.md');
  put('plan', '/h/.claude/plans/ship.md');
  assert.deepEqual(to(`${HOME}/-w-app/memory/from.md`, 'n:topic'), ['/kb/one/topic.md', '/kb/two/topic.md']);
  assert.deepEqual(to(`${HOME}/-w-app/memory/from.md`, 'n:one/topic'), ['/kb/one/topic.md']);
  assert.deepEqual(to('/kb/two/near.md', 'n:topic'), ['/kb/two/topic.md']);
  assert.deepEqual(to('/kb/two/near.md', 'n:ship'), ['/h/.claude/plans/ship.md']);
});

test('a relative link is read from the folder of the file, and leads to known notes only', () => {
  const { put, to } = setup();
  put('kb', '/kb/a/from.md');
  put('kb', '/kb/b/to one.md');
  put('plan', '/h/.claude/plans/x.md');
  put('memory', `${HOME}/-w-app/memory/m.md`);
  assert.deepEqual(to('/kb/a/from.md', 'f:../b/to one.md'), ['/kb/b/to one.md']);
  assert.deepEqual(to('/kb/a/from.md', 'f:from.md'), ['/kb/a/from.md']);
  assert.deepEqual(to(`${HOME}/-w-app/memory/m.md`, 'f:../../../plans/x.md'), ['/h/.claude/plans/x.md']);
  for (const key of ['f:../../etc/passwd.md', 'f:../b/none.md', 'f:\0.md', 'f:', 'x:y', '', null, 'constructor']) assert.deepEqual(to('/kb/a/from.md', key), []);
});

test('memory:project/file.md: every project folder that ends with the name', () => {
  const { put, to } = setup();
  put('kb', '/kb/from.md');
  put('memory', `${HOME}/-w-my-app/memory/n.md`);
  put('memory', `${HOME}/-w-app/memory/n.md`);
  put('memory', `${HOME}/-w-app/n.md`);
  put('memory', `${HOME}/-w-happ/memory/n.md`);
  put('memory', '/w/app/CLAUDE.md');
  assert.deepEqual(to('/kb/from.md', 'm:app/n.md'), [`${HOME}/-w-my-app/memory/n.md`, `${HOME}/-w-app/memory/n.md`]);
  assert.deepEqual(to('/kb/from.md', 'm:my app/n.md'), [`${HOME}/-w-my-app/memory/n.md`], 'a project is named as Claude names its folder');
  assert.deepEqual(to('/kb/from.md', 'm:app/CLAUDE.md'), []);
  assert.deepEqual(to('/kb/from.md', 'm:app/../-w-happ/memory/n.md'), []);
});

test('Windows: paths and names without regard to case, either slash', async () => {
  const { put, to, back } = setup('win32', 'C:\\Users\\me\\.claude\\projects');
  put('kb', 'D:\\Notes\\Sub\\From.md', '[a](../Other.md) [[OTHER]] memory:App/N.md');
  put('kb', 'D:\\Notes\\other.md');
  put('memory', 'C:\\Users\\me\\.claude\\projects\\C--work-App\\memory\\n.md');
  assert.deepEqual(to('d:\\notes\\sub\\from.md', 'f:../OTHER.md'), ['D:\\Notes\\other.md']);
  assert.deepEqual(await back('D:/Notes/other.md'), ['D:\\Notes\\Sub\\From.md']);
  assert.deepEqual(await back('C:\\Users\\me\\.claude\\projects\\C--work-App\\memory\\n.md'), ['D:\\Notes\\Sub\\From.md']);
});

test('backlinks and dead links follow the change of one file', async () => {
  const { index, put, to, back } = setup();
  put('kb', '/kb/a.md', '[[b]] [[b]] [x](b.md) [[gone]] [y](gone.md)');
  put('kb', '/kb/b.md', '[[b]] [[a]]');
  assert.deepEqual(await back('/kb/b.md'), ['/kb/a.md'], 'once for each note, and not from itself');
  assert.deepEqual([...await index.deadLinks()], [['/kb/a.md', 2]]);

  put('kb', '/kb/gone.md');                   // a file that comes answers the links of others
  assert.deepEqual([...await index.deadLinks()], []);
  assert.deepEqual(await back('/kb/gone.md'), ['/kb/a.md']);
  put('kb', '/kb/a.md', '[[a new one]]');     // a changed text takes its old links away
  assert.deepEqual(await back('/kb/b.md'), []);
  index.remove('kb', '/kb/b.md');
  assert.deepEqual(to('/kb/a.md', 'n:b'), []);
  assert.equal(index.get('/kb/b.md'), null);
  put('kb', '/kb/c.md', '---\nname: a new one\n---');
  assert.deepEqual(await back('/kb/c.md'), ['/kb/a.md']);
  put('kb', '/kb/c.md', '---\nname: renamed\n---');
  assert.deepEqual(await back('/kb/c.md'), []);
});

test('keep: the notes of one kind that are not in the list go, others stay', () => {
  const { index, put } = setup();
  put('kb', '/kb/a.md');
  put('kb', '/kb/b.md');
  put('memory', '/m/a.md');
  index.keep('kb', ['/kb/b.md']);
  assert.deepEqual(index.paths('kb'), ['/kb/b.md']);
  assert.deepEqual(index.paths('memory'), ['/m/a.md']);
});

test('a file that is a memory note and lies in a knowledge folder is one note, the memory note', async () => {
  const { index, put, to, back } = setup();
  put('kb', '/w/app/CLAUDE.md', '[[x]]');
  put('memory', '/w/app/CLAUDE.md', '[[x]]');
  put('kb', '/w/app/x.md', '[[claude]]');
  assert.equal(index.get('/w/app/CLAUDE.md').kind, 'memory');
  assert.equal(to('/w/app/x.md', 'n:claude').length, 1);
  assert.deepEqual(await back('/w/app/x.md'), ['/w/app/CLAUDE.md']);
  index.remove('memory', '/w/app/CLAUDE.md');
  assert.equal(index.get('/w/app/CLAUDE.md').kind, 'kb');
});

test('many notes of one name: neither question holds the main thread for long', async () => {
  const { index, put } = setup();
  for (let i = 0; i < 3000; i++) put('kb', `/kb/${i}/readme.md`, '[[readme]] [[none]]', { group: '/kb' });
  let longest = 0;
  let last = performance.now();
  const tick = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 1);
  assert.equal((await index.deadLinks()).size, 3000);
  await index.backlinks('/kb/7/readme.md');
  clearInterval(tick);
  assert.ok(longest < 200, `${Math.round(longest)} ms`);
});

test('graph(): every note and link once; missing ones are named, a plan is there when it is linked', async () => {
  const { index, put } = setup();
  put('memory', `${HOME}/-w-app/memory/a.md`, '[[b]] [[b.md]] [[a]] [[ship]] [[Not Yet]]', { where: 'w/app' });
  put('memory', `${HOME}/-w-app/memory/b.md`, '[[a]] [[not yet]]', { where: 'w/app' });
  put('kb', '/kb/x/deep/c.md', '[gone](../gone.md)', { group: '/kb', where: 'kb/x/deep' });
  put('kb', '/kb/x/d.md', '[gone](gone.md) [[a]]', { group: '/kb', where: 'kb/x' });
  for (const p of ['ship', 'unlinked']) put('plan', `/h/.claude/plans/${p}.md`);
  const { folders, notes, missing, links, isCut } = await index.graph();
  const name = (at) => (at < notes.length ? notes[at].path.split('/').pop() : `?${missing[at - notes.length]}`);
  const pairs = [];
  for (let l = 0; l < links.length; l += 2) pairs.push(`${name(links[l])}>${name(links[l + 1])}`);
  assert.deepEqual(pairs.sort(), ['a.md>?Not Yet', 'a.md>b.md', 'a.md>ship.md', 'b.md>?Not Yet', 'b.md>a.md', 'c.md>?gone.md', 'd.md>?gone.md', 'd.md>a.md']);
  assert.deepEqual(notes.map((n) => [n.path.split('/').pop(), folders[n.folder]]),
    [['a.md', 'w/app'], ['b.md', 'w/app'], ['c.md', 'kb/x'], ['d.md', 'kb/x'], ['ship.md', 'Plans']]);
  assert.equal(isCut, false);
  assert.equal((await index.graph({ mostLinks: 2 })).links.length, 4);
  assert.equal((await index.graph({ mostLinks: 2 })).isCut, true);
  const [first] = notes;
  assert.ok(!(await index.graph({ without: new Set([first.path]) })).notes.some((note) => note.path === first.path));
});

test('a path in a file that lies in a project is not said to lead nowhere: what is there is not known here', async () => {
  const { index, put, to } = setup();
  put('memory', '/w/app/CLAUDE.md', '[a](docs/a.md) [[none]] [b](notes.md)');
  put('memory', '/w/app/notes.md');
  put('memory', `${HOME}/-w-app/memory/x.md`, '[a](gone.md)');
  assert.deepEqual([...await index.deadLinks()].sort(), [[`${HOME}/-w-app/memory/x.md`, 1], ['/w/app/CLAUDE.md', 1]]);
  assert.deepEqual((await index.graph()).missing, ['none', 'gone.md']);
  assert.deepEqual(to('/w/app/CLAUDE.md', 'f:notes.md'), ['/w/app/notes.md']);
});

test('no piece of a note keeps its whole text in memory', () => {
  // In a process of its own: only there can the garbage be collected at will.
  const code = `
    const { createLinkIndex } = require(${JSON.stringify(path.join(__dirname, '..', 'link-index'))});
    const { noteTitle } = require(${JSON.stringify(path.join(__dirname, '..', 'public', 'note-markup'))});
    const links = createLinkIndex({ projectsDir: '/p' });
    for (let i = 0; i < 40; i++) {
      const text = Buffer.from('---\\nname: a name of some length ' + i + '\\n---\\n# A title of some length ' + i + '\\n[[a link of some length ' + i + ']]\\n' + 'x'.repeat(2 ** 20)).toString();
      links.set('kb', '/k/' + i + '.md', { text, title: noteTitle(text), where: 'k' });
    }
    gc();
    console.log(String(process.memoryUsage().heapUsed + process.memoryUsage().external));`;
  const used = Number(execFileSync(process.execPath, ['--expose-gc', '-e', code], { encoding: 'utf8' }));
  assert.ok(used < 25 * 2 ** 20, `${Math.round(used / 2 ** 20)} MB are held of 40`);
});

test('a link to a name that thousands of notes have, spelled in a thousand ways, is looked up once', async () => {
  const links = createLinkIndex({ projectsDir: '/p' });
  for (let i = 0; i < 3000; i++) links.set('kb', `/k/${i}/abcdefghij.md`, { title: 'x', where: 'k', group: 'k' });
  const spelled = Array.from({ length: 1024 }, (_, m) => `[[${[...'abcdefghij'].map((c, i) => (m >> i & 1 ? c.toUpperCase() : c)).join('')}]]`);
  links.set('kb', '/k/all.md', { text: spelled.join('\n'), title: 'all', where: 'k', group: 'k' });
  const from = performance.now();
  assert.equal((await links.deadLinks()).size, 0);
  assert.equal((await links.graph()).links.length, 40);
  assert.ok(performance.now() - from < 1000);
});
