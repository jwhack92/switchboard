'use strict';
// link-index.js: what links to what between the notes the Memory tab knows.
//
// Each note is kept with the keys of its links (public/note-markup.js), under the last part of the
// names in them. A key is resolved when it is asked for, against the notes of that moment. So a
// changed file costs its own text only, and a file that comes or goes answers the links of all others.
//
// It knows only what it was given: a link to any other file, wherever its path leads, resolves to
// nothing. No disk, no Electron.

const path = require('path');
const { findLinks, noteName } = require('./public/note-markup');

// A file can be more than one of these, a CLAUDE.md in a knowledge folder: the first counts, because
// a memory note can be edited.
const KINDS = ['memory', 'kb', 'handoff', 'plan'];
const MOST_KEYS = 5000;      // of one note; a generated file can hold any number
const SLICE_MS = 10;

const fold = (text) => text.normalize('NFC').toLowerCase();
const withoutMd = (text) => text.replace(/\.md$/i, '');
const lastPart = (text) => text.slice(text.lastIndexOf('/') + 1);

/** A pause for the main thread, taken only when the work has run for a while since the last one. */
function slices() {
  let from = performance.now();
  return async () => {
    if (performance.now() - from < SLICE_MS) return;
    await new Promise(setImmediate);
    from = performance.now();
  };
}

/** projectsDir: where Claude Code keeps a folder for each project. */
function createLinkIndex({ projectsDir, platform = process.platform }) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const idOf = (file) => (platform === 'win32' ? paths.resolve(file).toLowerCase() : paths.resolve(file));
  const projectsId = idOf(projectsDir) + paths.sep;

  const notes = new Map(KINDS.map((kind) => [kind, new Map()])); // kind → id → note
  const named = new Map();   // last part of a name → the notes that have it
  const linking = new Map(); // last part of a name → the notes with a link to it

  const addTo = (map, part, note) => { if (!map.has(part)) map.set(part, new Set()); map.get(part).add(note); };
  const takeFrom = (map, part, note) => { const set = map.get(part); set?.delete(note); if (set?.size === 0) map.delete(part); };

  const find = (id) => { for (const kind of KINDS) { const note = notes.get(kind).get(id); if (note) return note; } return null; };
  const isShown = (note) => find(note.id) === note;
  const answer = ({ kind, path: file, title, where }) => ({ kind, path: file, title, where });

  const nameIn = (key) => fold(withoutMd(key.slice(2).replace(/\\/g, '/').replace(/^(?:\.?\/)+/, '')));

  function remove(kind, file) {
    const id = idOf(file);
    const note = notes.get(kind).get(id);
    if (!note) return;
    notes.get(kind).delete(id);
    for (const part of note.names) takeFrom(named, part, note);
    for (const part of note.keys.keys()) takeFrom(linking, part, note);
  }

  /**
   * `where` says in words where the note is. `group`: the knowledge folder; notes of one group are near.
   * `found`: the links in `text`, when they were read before (readLinks).
   */
  function set(kind, file, { text = '', found = findLinks(text), title, where, group = '' }) {
    remove(kind, file);
    const id = idOf(file);
    const inProjects = kind === 'memory' && id.startsWith(projectsId);
    const note = {
      kind, id, path: file, title, where, dir: paths.dirname(id),
      group: inProjects ? id.slice(projectsId.length).split(paths.sep)[0] : group,
      inProject: inProjects ? id.slice(projectsId.length).split(paths.sep).slice(1).join('/') : null,
      name: fold(noteName(text)),
      tail: '/' + withoutMd(fold(id.replace(/\\/g, '/'))),
      keys: new Map(),
    };
    note.names = new Set([lastPart(note.tail), lastPart(note.name)].filter(Boolean));
    for (const key of [...new Set(found.map((link) => link.key))].slice(0, MOST_KEYS)) {
      if (!key) continue;
      const part = lastPart(nameIn(key));
      if (!note.keys.has(part)) note.keys.set(part, []);
      note.keys.get(part).push(key);
    }
    notes.get(kind).set(id, note);
    for (const part of note.names) addTo(named, part, note);
    for (const part of note.keys.keys()) addTo(linking, part, note);
  }

  /** How far a note is from the one with the link; the nearest ones are what [[name]] means. */
  function distance(from, note) {
    if (note.dir === from.dir) return 0;
    if (note.kind === 'plan') return 4;
    if (note.kind !== from.kind) return 3;
    return from.group && note.group === from.group ? 1 : 2;
  }

  function byName(from, key) {
    const name = nameIn(key);
    let nearest = [];
    let least = Infinity;
    for (const note of named.get(lastPart(name)) || []) {
      if (note.name !== name && !note.tail.endsWith('/' + name)) continue;
      const far = distance(from, note);
      if (far > least || !isShown(note)) continue;
      if (far < least) nearest = [];
      least = far;
      nearest.push(note);
    }
    return nearest;
  }

  function byProject(key) {
    const slash = key.indexOf('/');
    // Claude Code writes every letter that is not one of these as "-" in the name of a project's folder.
    const project = '-' + key.slice(2, slash).replace(/[^a-zA-Z0-9]/g, '-').toLowerCase();
    const file = fold(key.slice(slash + 1));
    const found = [...named.get(lastPart(withoutMd(file))) || []].filter((note) => note.inProject !== null
      && ('-' + note.group.toLowerCase()).endsWith(project));
    const inMemory = found.filter((note) => fold(note.inProject) === 'memory/' + file);
    return inMemory.length ? inMemory : found.filter((note) => fold(note.inProject) === file);
  }

  function targets(from, key) {
    if (key.startsWith('n:') && key.length > 2) return byName(from, key);
    if (key.startsWith('m:') && key.includes('/')) return byProject(key);
    if (!key.startsWith('f:') || key.length === 2) return [];
    const note = find(idOf(paths.join(from.dir, key.slice(2))));
    return note ? [note] : [];
  }

  /** targets(), remembered for one question: the answer depends only on the key and the folder. */
  function remembered() {
    const known = new Map();
    return (from, key) => {
      const at = key + '\0' + from.dir;
      if (!known.has(at)) known.set(at, new Set(targets(from, key)));
      return known.get(at);
    };
  }

  return {
    set, remove,
    /** Drops the notes of one kind that are not in `files`. */
    keep(kind, files) {
      const ids = new Set(Array.from(files, idOf));
      for (const [id, note] of [...notes.get(kind)]) if (!ids.has(id)) remove(kind, note.path);
    },
    paths: (kind) => [...notes.get(kind).values()].map((note) => note.path),
    /** { kind, path, title, where } of a known file, or null. */
    get(file) { const note = typeof file === 'string' ? find(idOf(file)) : null; return note && answer(note); },
    /** The notes a link in `file` leads to. More than one: the user has to choose. */
    resolve(file, key) {
      const from = typeof file === 'string' && typeof key === 'string' ? find(idOf(file)) : null;
      return from ? targets(from, key).map(answer) : [];
    },
    /** The other notes with a link that leads to `file`. */
    async backlinks(file) {
      const note = typeof file === 'string' ? find(idOf(file)) : null;
      if (!note) return [];
      const found = new Set();
      const to = remembered();
      const pause = slices();
      for (const part of note.names) {
        for (const from of [...linking.get(part) || []]) {
          await pause();
          if (from.id !== note.id && isShown(from) && from.keys.get(part).some((key) => to(from, key).has(note))) found.add(from);
        }
      }
      return [...found].map(answer);
    },
    /** Map of path → how many of its links lead nowhere, for the notes that have one. */
    async deadLinks() {
      const dead = new Map();
      const to = remembered();
      const pause = slices();
      for (const kind of KINDS) {
        for (const from of [...notes.get(kind).values()]) {
          if (!isShown(from)) continue;
          let count = 0;
          for (const keys of from.keys.values()) {
            await pause();
            for (const key of keys) if (!to(from, key).size) count++;
          }
          if (count) dead.set(from.path, count);
        }
      }
      return dead;
    },
  };
}

module.exports = { createLinkIndex, slices };
