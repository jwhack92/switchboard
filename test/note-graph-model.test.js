'use strict';
// The notes graph as data (public/note-graph-model.js): neighbors, the filter, the colors.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { buildNoteGraph, neighborsOf, partOf, matching, graphColors, contrast, MOST_COLORS } = require('../public/note-graph-model');

/** links: 'a>b c>d'; a name in capitals does not exist. */
function graphOf(names, links, folders = {}) {
  const missing = names.filter((n) => n === n.toUpperCase());
  const notes = names.filter((n) => !missing.includes(n));
  const all = [...notes, ...missing];
  const where = [...new Set(notes.map((n) => folders[n] || 'one'))];
  return buildNoteGraph({
    folders: where, missing,
    notes: notes.map((n) => ({ kind: 'kb', path: `/${n}.md`, title: `Note ${n}`, where: folders[n] || 'one', folder: where.indexOf(folders[n] || 'one') })),
    links: links.split(' ').filter(Boolean).flatMap((l) => l.split('>').map((n) => all.indexOf(n))),
  });
}
const names = (graph, places) => places.map((at) => graph.notes[at].title.replace('Note ', '')).join('');
const at = (graph, name) => graph.notes.findIndex((n) => n.path === `/${name}.md`);

test('neighbors: 1 to 3 steps, whichever way the links go, in a circle too', () => {
  const graph = graphOf(['a', 'b', 'c', 'd', 'e', 'f', 'X'], 'a>b c>b c>d d>e e>d b>a f>f d>X');
  const near = (steps) => names(graph, neighborsOf(graph, at(graph, 'a'), steps));
  assert.equal(near(1), 'ab');
  assert.equal(near(2), 'abc');
  assert.equal(near(3), 'abcd');
  assert.equal(near(4), 'abcdeX');
  assert.equal(names(graph, neighborsOf(graph, at(graph, 'f'), 3)), 'f');
});

test('a part has only its own links, and a pair that links both ways once', () => {
  const graph = graphOf(['a', 'b', 'c', 'd'], 'a>b b>a b>c c>d');
  const part = partOf(graph, neighborsOf(graph, at(graph, 'a'), 2));
  assert.equal(part.notes.length, 3);
  assert.deepEqual([...part.links], [0, 1, 1, 2]);
  assert.deepEqual(part.near.map((set) => set.size), [1, 2, 1]);
  assert.ok(part.radii[1] > part.radii[0]);
});

test('the order in which main found the notes changes nothing', () => {
  const plain = (graph) => graph.notes.map((n) => [n.title, n.to, n.from]);
  assert.deepEqual(plain(graphOf(['c', 'a', 'X', 'b'], 'c>a a>X')), plain(graphOf(['a', 'b', 'c', 'X'], 'a>X c>a')));
});

test('two missing notes of one name stay two', () => {
  const graph = buildNoteGraph({ folders: ['f'], notes: [{ kind: 'kb', path: '/a', title: 'a', where: 'f', folder: 0 }], missing: ['x.md', 'x.md'], links: [0, 1, 0, 2] });
  const part = partOf(graph, neighborsOf(graph, 0, 1));
  assert.deepEqual([part.notes.length, part.links.length], [3, 4]);
});

test('the filter: every word, in the title or the folder, in any case', () => {
  const { notes } = graphOf(['tide', 'boat'], '', { tide: 'Harbor/sea', boat: 'yard' });
  const hits = (query) => { const found = matching(notes, query); return found && notes.filter((_n, i) => found[i]).map((n) => n.title); };
  assert.equal(hits('  '), null);
  assert.deepEqual(hits('HARBOR tid'), ['Note tide']);
  assert.deepEqual(hits('harbor boat'), []);
});

test('the largest folders have a color of their own, the others share one', () => {
  const letters = [...'abcdefghij'];
  const graph = graphOf(letters, '', Object.fromEntries(letters.map((l, i) => [l, i < 3 ? 'large' : `folder ${l}`])));
  assert.deepEqual(graph.folders.map((f) => f.color), [0, 1, 2, 3, 4, 5, -1, -1]);
  assert.deepEqual([graph.folders[0].name, graph.folders[0].count], ['large', 3]);
  assert.equal(graph.notes[0].folder, 0);
});

test('in every theme, and a light one, text and dots can be seen', () => {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/terminal-themes.js'), 'utf8'), context);
  const themes = vm.runInContext('TERMINAL_THEMES', context);
  for (const [name, theme] of Object.entries({ ...themes, light: { ...themes.solarizedDark, background: '#fdf6e3', foreground: '#586e75' } })) {
    const colors = graphColors(theme);
    assert.equal(colors.folders.length, MOST_COLORS);
    assert.equal(colors.isDark, name !== 'light' && name !== 'switchboardLight');
    const on = (color) => contrast(color, colors.background);
    assert.ok(on(colors.text) >= 7, name);
    assert.ok(on(colors.muted) >= 4.5 && on(colors.accent) >= 4.5 && on(colors.missing) >= 4.5, name);
    for (const color of [...colors.folders, colors.other]) assert.ok(on(color) >= 3, `${name} ${color}`);
  }
});
