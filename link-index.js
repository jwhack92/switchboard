'use strict';
// link-index.js: what links to what between the notes the Notes page knows.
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
const MOST_HELD = 100000;   // targets that one question remembers
const SLICE_MS = 10;

/** A copy. A piece of a text holds all of the text in memory, and a note can have 2 MB. */
const own = (text) => JSON.parse(JSON.stringify(text));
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
   * `found`: the links in `text`, when they were read before (readLinks). `name`: its name, when the text is not here.
   */
  function set(kind, file, { text = '', found = findLinks(text), name = noteName(text), title, where, group = '' }) {
    remove(kind, file);
    const id = idOf(file);
    const inProjects = kind === 'memory' && id.startsWith(projectsId);
    const note = {
      kind, id, path: file, title: own(title), where, dir: paths.dirname(id),
      group: inProjects ? id.slice(projectsId.length).split(paths.sep)[0] : group,
      inProject: inProjects ? id.slice(projectsId.length).split(paths.sep).slice(1).join('/') : null,
      name: own(fold(name)),
      tail: '/' + withoutMd(fold(id.replace(/\\/g, '/'))),
      keys: new Map(),
    };
    note.names = new Set([lastPart(note.tail), lastPart(note.name)].filter(Boolean));
    for (const key of [...new Set(found.map((link) => link.key))].slice(0, MOST_KEYS).map(own)) {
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

  /**
   * A path in a file that lies in a project, such as its CLAUDE.md, mostly leads to other files of the
   * project, which are no notes. Whether one is there is not known here, so it is not said to be missing.
   */
  const isUnsure = (from, key) => from.kind === 'memory' && from.inProject === null && key.startsWith('f:');

  function targets(from, key) {
    if (key.startsWith('n:') && key.length > 2) return byName(from, key);
    if (key.startsWith('m:') && key.includes('/')) return byProject(key);
    if (!key.startsWith('f:') || key.length === 2) return [];
    const note = find(idOf(paths.join(from.dir, key.slice(2))));
    return note ? [note] : [];
  }

  /**
   * targets(), remembered for one question: the answer depends only on the key and the folder, and of a
   * name only on how it is compared. Thousands of notes of one name fit thousands of links to it.
   */
  function remembered() {
    const known = new Map();
    let held = 0;
    return (from, key) => {
      const at = (key.startsWith('n:') ? 'n:' + nameIn(key) : key) + '\0' + from.dir;
      const old = known.get(at);
      if (old) return old;
      const found = new Set(targets(from, key));
      held += found.size;
      if (held > MOST_HELD) { known.clear(); held = found.size; }
      known.set(at, found);
      return found;
    };
  }

  /** [id, name] of the group a note has in the graph: its project, or its knowledge folder and the subfolder there. */
  function folderOf({ kind, group, where, inProject }) {
    if (kind === 'plan') return ['plans', 'Plans'];
    if (kind === 'handoff') return ['handoffs', 'Handoffs'];
    if (kind === 'memory') return [`memory\0${inProject === null ? '' : group}`, where];
    const name = where.split('/').slice(0, 2).join('/');
    return [`kb\0${group}\0${name}`, name];
  }

  /** [id, name] of what a link without a target asks for. Two links to one missing file ask for the same. */
  function missingOf(from, key) {
    if (key.startsWith('f:')) {
      const file = paths.join(from.dir, key.slice(2));
      return ['f:' + idOf(file), paths.basename(file) || key.slice(2)];
    }
    return [fold(withoutMd(key)), key.slice(2)];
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
            for (const key of keys) if (!to(from, key).size && !isUnsure(from, key)) count++;
          }
          if (count) dead.set(from.path, count);
        }
      }
      return dead;
    },
    /**
     * All of it at once, for the graph: { folders, notes, missing, links, isCut }.
     *   notes     { kind, path, title, where, folder }, folder being a place in `folders` (names).
     *             A plan is among them only when a note links to it.
     *   missing   the names links ask for and no note has; they count on after the notes
     *   links     [from, to, from, to, ...], each pair once
     * A link that several notes match leads to each of them, as in backlinks(), up to `mostChoices`.
     * without: paths of notes that are left out.
     */
    async graph({ mostLinks = 50000, mostChoices = 20, without = new Set() } = {}) {
      const folders = [];
      const list = [];
      const missing = [];
      const links = [];
      const folderAt = new Map();
      const noteAt = new Map();
      const missingAt = new Map();
      const pause = slices();
      let isCut = false;
      const add = (note) => {
        const [id, name] = folderOf(note);
        if (!folderAt.has(id)) folderAt.set(id, folders.push(name) - 1);
        noteAt.set(note, list.push({ ...answer(note), folder: folderAt.get(id) }) - 1);
      };
      for (const kind of KINDS) {
        if (kind === 'plan') continue;
        for (const note of [...notes.get(kind).values()]) {
          await pause();
          if (isShown(note) && !without.has(note.path)) add(note);
        }
      }
      const to = remembered();
      for (const from of [...noteAt.keys()]) {
        const seen = new Set();
        const lead = (target) => {
          if (seen.has(target)) return;
          seen.add(target);
          if (links.length >= mostLinks * 2) isCut = true;
          else links.push(noteAt.get(from), target);
        };
        for (const key of [...from.keys.values()].flat()) {
          await pause();
          const found = [...to(from, key)];
          if (found.length > mostChoices) isCut = true;
          for (const note of found.slice(0, mostChoices)) {
            if (note.kind === 'plan' && !noteAt.has(note)) add(note);
            // One that came while this ran is in the next answer.
            if (note !== from && noteAt.has(note)) lead(noteAt.get(note));
          }
          if (found.length || isUnsure(from, key)) continue;
          const [id, name] = missingOf(from, key);
          if (!missingAt.has(id)) missingAt.set(id, missing.push(name) - 1);
          lead(-1 - missingAt.get(id));
        }
      }
      return { folders, notes: list, missing, links: links.map((at) => (at < 0 ? list.length - 1 - at : at)), isCut };
    },
  };
}

module.exports = { createLinkIndex, slices, own };
