'use strict';
// What the Notes page shows for what main answered (public/note-list.js): sections, groups and words.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load } = require('../test-support/source-cut');
const { noteSections, rowName, noteView, NOTE_KINDS, leftOutText } = require('../public/note-list');

const file = (name, more) => ({ path: '/kb/' + name, rel: name, title: name, modified: '2026-01-01T00:00:00.000Z', ...more });
const kb = (files, more) => ({ path: '/kb', name: 'kb', state: 'ok', error: '', leftOut: { more: false, large: 0, links: 0, unread: 0 }, files, ...more });
const memory = { global: { files: [{ filePath: '/m/CLAUDE.md', filename: 'CLAUDE.md' }] }, projects: [{ folder: '-w-app', shortName: 'w/app', files: [{ filePath: '/m/n.md', filename: 'n.md' }] }] };
const handoffs = (files, more) => ({ state: 'ok', error: '', older: 0, large: 0, files, ...more });
const notes = (folders, more) => ({ reading: false, dead: [], folders, handoffs: handoffs([]), ...more });
const shape = (sections) => sections.map((s) => [s.title, s.groups.map((g) => [g.label, g.count, g.isOpen])]);
const none = () => undefined;

test('the row of a handoff begins with what it is about', () => {
  const name = (title, kind = 'handoff') => rowName(kind, title);
  for (const before of ['Handoff: ', 'Handoff from session 1a2b3c4d: ', 'Handoff from session 1a2b3c4d (paint-the-pier): ', 'Handoff from session 1a2b3c4d (paint the pier), ', 'Handoff \u2014 ']) {
    assert.equal(name(`${before}Paint the pier: the left side`), 'Paint the pier: the left side', before);
  }
  for (const title of ['Handoffs are read twice', 'Handoff', 'Handoff: ', 'Paint: the pier', 'handoff-of-monday.md']) assert.equal(name(title), title);
  assert.equal(name('Handoff: how it works', 'kb'), 'Handoff: how it works');
});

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
  assert.match(said({ memory: { global: { files: [] }, projects: [] }, notes: notes([]) }), /No memory files yet/);
  assert.match(said({ memory: 'failed', notes: 'failed' }), /could not be read.*could not be read/);
});

// ---- What a kind shows ----

const day = (n) => `2026-01-0${n}T00:00:00.000Z`;
const world = () => ({
  memory: { global: { files: [{ filePath: '/g/CLAUDE.md', filename: 'CLAUDE.md', modified: day(1) }] },
    projects: [{ folder: '-w-app', shortName: 'w/app', files: [{ filePath: '/m/n.md', filename: 'n.md', modified: day(5) }, { filePath: '/s/SKILL.md', filename: 'SKILL.md', name: 'paint', modified: day(2) }] },
      { folder: '-w-app2', shortName: 'w/again', files: [{ filePath: '/m/n.md', filename: 'n.md', modified: day(5) }] }] },
  plans: [{ filename: 'calm-red-boat.md', path: '/p/calm-red-boat.md', title: 'Build a pier', modified: day(4) }],
  notes: notes([kb([file('sub/a.md', { title: 'Tides', modified: day(3) })])], { handoffs: handoffs([file('h.md', { title: 'Paint it', project: 'w/app', modified: day(6) })]) }),
  openState: none, planWhere: (plan) => (plan.filename === 'calm-red-boat.md' ? 'w/pier' : ''),
});
const said = ({ rows }) => rows.map((row) => [row.kind, row.title, row.where]);

test('All is every kind in one list, the newest first, each file once, with its kind and its project', () => {
  const all = noteView({ kind: 'all', ...world() });
  assert.deepEqual(said(all), [['handoff', 'Paint it', 'w/app'], ['memory', 'n.md', 'w/app'], ['plan', 'Build a pier', 'w/pier'],
    ['kb', 'Tides', 'kb/sub'], ['memory', 'paint', 'w/app'], ['memory', 'CLAUDE.md', 'Global']]);
  assert.deepEqual([all.words, all.left, all.sections], ['', 0, []]);
  assert.deepEqual(NOTE_KINDS.map((one) => one.label), ['All', 'Memory', 'Plans', 'Handoffs', 'Knowledge']);
});

test('the first rows only, and how many are left', () => {
  const { rows, left } = noteView({ kind: 'all', most: 2, ...world() });
  assert.deepEqual([rows.map((row) => row.title), left], [['Paint it', 'n.md'], 4]);
  assert.equal(noteView({ kind: 'all', most: 6, ...world() }).left, 0);
});

test('Plans and Handoffs are lists of their own; Memory and Knowledge keep their groups, without a title over them', () => {
  const at = (kind) => noteView({ kind, ...world() });
  assert.deepEqual(said(at('plan')), [['plan', 'Build a pier', 'w/pier']]);
  assert.deepEqual(said(at('handoff')), [['handoff', 'Paint it', 'w/app']]);
  assert.deepEqual(shape(at('memory').sections), [['', [['Global', 1, true], ['w/app', 2, true], ['w/again', 1, true]]]]);
  assert.deepEqual(shape(at('kb').sections), [['', [['kb', 1, true]]]]);
  assert.deepEqual([at('memory').rows, at('kb').rows], [[], []]);
});

test('All waits until every kind is there; one that failed is said, and the others are listed', () => {
  for (const late of ['memory', 'plans', 'notes']) assert.deepEqual([noteView({ kind: 'all', ...world(), [late]: null })].map((v) => [v.rows.length, v.words]), [[0, 'Loading…']], late);
  const reading = world();
  reading.notes.handoffs.state = 'loading';
  assert.equal(noteView({ kind: 'all', ...reading }).words, 'Loading…', 'the handoffs would come on top a moment later');
  assert.equal(noteView({ kind: 'plan', ...world(), memory: null, notes: null }).rows.length, 1, 'the plans wait for the plans only');
  const failed = noteView({ kind: 'all', ...world(), notes: 'failed' });
  assert.match(failed.words, /handoffs could not be read/);
  assert.equal(failed.rows.length, 4);
  assert.match(noteView({ kind: 'plan', ...world(), plans: 'failed' }).words, /plans could not be read/);
});

test('All says which handoffs or knowledge folders could not be read, and lists the others', () => {
  const words = (more) => {
    const all = world();
    more(all.notes);
    const view = noteView({ kind: 'all', ...all });
    assert.ok(view.rows.length);
    return view.words;
  };
  assert.equal(words(() => {}), '');
  assert.equal(words((n) => { n.handoffs = handoffs([], { state: 'failed', error: 'EPERM' }); }), 'The handoffs could not be read: EPERM.');
  assert.equal(words((n) => { n.folders[0].state = 'missing'; }), 'The knowledge folder \u201ckb\u201d was not found.');
  assert.equal(words((n) => { Object.assign(n.folders[0], { state: 'failed', error: 'its drive or share does not answer' }); }), 'The knowledge folder \u201ckb\u201d could not be read: its drive or share does not answer.');
  assert.equal(words((n) => { n.folders[0].state = 'loading'; }), '');
});

test('an empty kind says so', () => {
  const nothing = { memory: { global: { files: [] }, projects: [] }, plans: [], notes: notes([]), openState: none };
  const words = (kind) => { const view = noteView({ kind, ...nothing }); return view.words || view.sections[0].words; };
  assert.match(words('all'), /No notes yet/);
  assert.match(words('memory'), /No memory files yet/);
  assert.match(words('plan'), /No plans yet/);
  assert.match(words('handoff'), /No handoff was written yet/);
  assert.match(words('kb'), /No knowledge folder was chosen yet/);
});

test('a search goes through every kind; a kind shows its own hits, and says when only others have some', () => {
  const find = (kind, ids, more) => noteView({ kind, ...world(), search: { query: 'tide', ids: new Set(ids), ...more } });
  assert.deepEqual(find('all', ['/p/calm-red-boat.md', '/m/n.md', '/kb/h.md']).sections.map((s) => [s.source, s.groups[0].label]),
    [['Memory', 'w/app'], ['Plan', 'Plans'], ['Handoff', 'Handoffs']]);
  assert.deepEqual(shape(find('plan', ['/p/calm-red-boat.md', '/m/n.md']).sections), [['', [['Plans', 1, true]]]]);
  const none = find('kb', ['/m/n.md', '/p/calm-red-boat.md']);
  assert.deepEqual([none.sections, none.words, none.others], [[], 'Nothing found in Knowledge for “tide”.', 2]);
  assert.equal(find('kb', []).others, 0);
  assert.match(find('plan', [], { failed: true }).sections[0].words, /could not be searched/);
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
  assert.deepEqual(sections.map((s) => s.source), ['Memory', 'Knowledge', 'Handoff']);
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
