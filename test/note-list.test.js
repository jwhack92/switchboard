'use strict';
// What the Memory tab shows for what main answered (public/note-list.js): sections, groups and words.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { noteSections, leftOutText } = require('../public/note-list');

const file = (name, more) => ({ path: '/kb/' + name, rel: name, title: name, modified: '2026-01-01T00:00:00.000Z', ...more });
const kb = (files, more) => ({ path: '/kb', name: 'kb', state: 'ok', error: '', leftOut: { more: false, large: 0, links: 0, unread: 0 }, files, ...more });
const memory = { global: { files: [{ filePath: '/m/CLAUDE.md', filename: 'CLAUDE.md' }] }, projects: [{ folder: '-w-app', shortName: 'w/app', files: [{ filePath: '/m/n.md', filename: 'n.md' }] }] };
const handoffs = (files, more) => ({ state: 'ok', error: '', older: 0, large: 0, files, ...more });
const notes = (folders, more) => ({ reading: false, dead: [], folders, handoffs: handoffs([]), ...more });
const shape = (sections) => sections.map((s) => [s.title, s.groups.map((g) => [g.label, g.count, g.isOpen])]);
const none = () => undefined;

test('the projects as before, then a group for each folder, then the handoffs', () => {
  const sections = noteSections({ memory, notes: notes([kb([file('a.md')])], { handoffs: handoffs([file('h.md', { project: 'w/app' })]) }), openState: none });
  assert.deepEqual(shape(sections), [['', [['Global', 1, true], ['w/app', 1, true]]], ['Knowledge', [['kb', 1, true]]], ['', [['Handoffs', 1, true]]]]);
});

test('a folder has a group for each subfolder; a group with more than 30 files starts closed, and a choice is kept', () => {
  const many = Array.from({ length: 31 }, (_, i) => file(`sub/deep/${i}.md`));
  const at = (openState) => noteSections({ memory, notes: notes([kb([file('a.md'), file('sub/b.md'), ...many])]), openState })[1].groups[0];
  const group = at(none);
  assert.deepEqual([group.count, group.isOpen, group.files.map((f) => f.rel)], [33, false, ['a.md']]);
  assert.deepEqual(group.groups.map((g) => [g.label, g.count, g.isOpen]), [['sub', 1, true], ['sub/deep', 31, false]]);
  assert.equal(at((key) => (key === group.key ? true : undefined)).isOpen, true);
  assert.equal(at((key) => (key === group.groups[0].key ? false : undefined)).groups[0].isOpen, false);
});

test('every state is said in words', () => {
  const said = (given) => { const s = noteSections({ openState: none, memory, ...given }); return JSON.stringify(s.map((x) => [x.words, x.groups.map((g) => g.words)])); };
  assert.match(said({ memory: null, notes: null }), /Loading/);
  assert.match(said({ notes: null }), /Loading/);
  assert.match(said({ notes: notes([]) }), /No knowledge folder/);
  assert.equal(noteSections({ memory, notes: notes([]), openState: none })[1].offersSettings, true);
  assert.match(said({ notes: notes([kb([], { state: 'loading' })]) }), /being read/);
  assert.match(said({ notes: notes([kb([], { state: 'missing' })]) }), /not found/);
  assert.match(said({ notes: notes([kb([], { state: 'failed', error: 'EACCES' })]) }), /could not be read.*EACCES/);
  assert.match(said({ notes: notes([kb([])]) }), /No \.md file/);
  assert.match(said({ notes: notes([kb([file('a.md')], { leftOut: { more: true, large: 1, links: 2, unread: 0 } })]) }), /Left out/);
  assert.match(said({ notes: notes([]) }), /No handoff/);
  assert.match(said({ notes: notes([], { handoffs: handoffs([], { state: 'failed', error: 'EACCES' }) }) }), /could not be read/);
  assert.match(said({ notes: notes([], { handoffs: handoffs([file('h.md')], { older: 12 }) }) }), /12 older/);
  assert.match(said({ memory: { global: { files: [] }, projects: [] }, notes: notes([]) }), /No agent files yet/);
  assert.match(said({ memory: 'failed', notes: 'failed' }), /could not be read.*could not be read/);
});

test('what was left out', () => {
  assert.equal(leftOutText({ more: false, large: 0, links: 0, unread: 0 }), '');
  assert.equal(leftOutText({ more: true, large: 1, links: 2, unread: 1 }),
    'Left out: files past the first 5,000 or 100 MB; 1 file over 2 MB; 2 symbolic links; 1 file or folder that could not be read.');
  assert.equal(leftOutText(null), '');
});

test('a search shows the hits of every source, open, with the name of the source, and nothing else', () => {
  const all = notes([kb([file('a.md'), file('sub/b.md'), file('c.md')]), kb([], { path: '/gone', state: 'missing' })], { handoffs: handoffs([file('h.md')]) });
  const search = (ids, more) => noteSections({ memory, notes: all, openState: () => false, search: { query: 'tide', ids: new Set(ids), ...more } });
  const sections = search(['/m/n.md', '/kb/sub/b.md', '/kb/h.md']);
  assert.deepEqual(shape(sections), [['', [['w/app', 1, true]]], ['Knowledge', [['kb', 1, true]]], ['', [['Handoffs', 1, true]]]]);
  assert.deepEqual(sections.map((s) => s.source), ['Agent file', 'Knowledge', 'Handoff']);
  assert.match(search([])[0].words, /Nothing found for .tide/);
  assert.equal(noteSections({ memory, notes: all, openState: none, search: { query: 'ti', ids: new Set() } })[0].words, 'Nothing found for “ti”.', 'one or two letters are searched like any others');
  assert.match(search([], { failed: true })[0].words, /could not be searched/);
  assert.equal(search(['/m/n.md'])[0].words, '');
});

test('a search puts the best file first in its group, and the group with the best file first', () => {
  const all = notes([kb([file('a.md'), file('b.md'), file('one/c.md'), file('two/d.md')])]);
  const two = { global: { files: [{ filePath: '/g.md' }] }, projects: [{ folder: 'p', shortName: 'w/app', files: [{ filePath: '/p1.md' }, { filePath: '/p2.md' }] }] };
  const [own, book] = noteSections({ memory: two, notes: all, openState: none, search: { query: 'x', ids: new Set(['/p2.md', '/g.md', '/p1.md', '/kb/b.md', '/kb/two/d.md', '/kb/a.md', '/kb/one/c.md']) } });
  assert.deepEqual(own.groups.map((g) => [g.label, g.files.map((f) => f.filePath)]), [['w/app', ['/p2.md', '/p1.md']], ['Global', ['/g.md']]]);
  assert.deepEqual([book.groups[0].files.map((f) => f.rel), book.groups[0].groups.map((g) => g.label)], [['b.md', 'a.md'], ['two', 'one']]);
});

test('a search with very many hits starts with its large groups closed, and keeps what the user opens', () => {
  const files = Array.from({ length: 400 }, (_, i) => file(`big/${i}.md`)).concat(file('small/a.md'));
  const open = new Map();
  const isOpen = () => {
    const { groups: [kb0] } = noteSections({ memory, notes: notes([kb(files)]), openState: () => true, search: { query: 'x', ids: new Set(files.map((f) => f.path)), open } })[0];
    return [kb0, ...kb0.groups].map((g) => g.isOpen);
  };
  assert.deepEqual(isOpen(), [false, false, true]);
  open.set('kb:/kb', true).set('kb:/kb\u001fsmall', false);
  assert.deepEqual(isOpen(), [true, false, false]);
});

test('the groups that another window opened are kept when this one opens another', () => {
  const store = new Map();
  const localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  const page = () => load(cut('public/plans-memory-view.js', 'const MEMORY_GROUPS_KEY', 'async function loadMemoryFiles'), { file: 'public/plans-memory-view.js', globals: { localStorage } });
  const [one, two] = [page(), page()];
  one.keepMemoryGroup('a', true);
  two.keepMemoryGroup('b', false);
  one.keepMemoryGroup('a', false);
  assert.deepEqual(JSON.parse(store.get('memoryGroups')), [['b', false], ['a', false]]);
});
